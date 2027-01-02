package episodeimages

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/cenkalti/backoff/v7"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/archiveimages"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/episodetext"
	"github.com/publira/publira/server/internal/epubimages"
	"github.com/publira/publira/server/internal/imageproc"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/storage"
)

const (
	imageProcessingTimeout          = 15 * time.Second
	imagePersistenceRetryMax        = 3
	imagePersistenceRetryBackoff    = 100 * time.Millisecond
	imagePersistenceRetryMultiplier = 2
	maxArchiveEntries               = 1000
	// MaxUploadBytes is the most one upload carries: its archive, or its
	// images taken together. A whole episode's pages fit in one ZIP or ePub of
	// that size, around a hundred pages of a megabyte each, and an episode of
	// larger pages goes up in several uploads.
	//
	// The process holds the message, the archive, and every page it unpacks to
	// at once, in the process that answers readers: a ZIP of this size took
	// about 1 GiB of resident memory to unpack and build its variants, and one
	// of twice the size about 1.6 GiB, measured with four-megabyte JPEG pages.
	// The console holds its uploads to the same number.
	MaxUploadBytes = 128 << 20
	// maxArchiveUnpackedBytes is the most one archive may unpack to, its pages
	// taken together. MaxUploadBytes bounds what is sent and says nothing of
	// what that inflates to: deflate shrinks a run of zeros about a
	// thousandfold, so a ZIP within it could otherwise hold a thousand pages of
	// the 20 MiB each may be, 20 GiB in the process that answers readers.
	//
	// Twice MaxUploadBytes, because a page is rarely incompressible: deflate
	// took under a tenth from a PNG and up to a third from a JPEG of little
	// detail, and a ZIP of real pages at the upload limit is not to be refused
	// for what it unpacks to. It stays within the memory measured above.
	maxArchiveUnpackedBytes = 2 * MaxUploadBytes
	// MaxPagesPerEpisode is the most pages one episode has, however many
	// uploads they arrive in: the console lists and reorders all of them at
	// once. An archive of maxArchiveEntries images still fits in an episode
	// with no pages.
	MaxPagesPerEpisode = maxArchiveEntries
)

var errPageLimit = fmt.Errorf("an episode has at most %d pages", MaxPagesPerEpisode)

// PageCounter counts the pages an episode has.
type PageCounter interface {
	CountEpisodeImagesByEpisodeID(ctx context.Context, arg dbmodels.CountEpisodeImagesByEpisodeIDParams) (int32, error)
}

// CheckRoom refuses adding more pages than the episode has room for. Its
// answer holds only while the caller keeps other uploads from adding pages,
// which a WritePage does by locking the episode first.
func CheckRoom(ctx context.Context, q PageCounter, tenantID, episodeID uuid.UUID, adding int) error {
	count, err := q.CountEpisodeImagesByEpisodeID(ctx, dbmodels.CountEpisodeImagesByEpisodeIDParams{TenantID: tenantID, EpisodeID: episodeID})
	if err != nil {
		return fmt.Errorf("count episode pages: %w", err)
	}
	if int(count)+adding > MaxPagesPerEpisode {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errPageLimit, rpcerrors.ReasonEpisodePageLimit)
	}
	return nil
}

type Querier interface {
	PageCounter
	CreateEpisodeImage(ctx context.Context, arg dbmodels.CreateEpisodeImageParams) (dbmodels.EpisodeImage, error)
	CreateEpisodeImageVariant(ctx context.Context, arg dbmodels.CreateEpisodeImageVariantParams) (dbmodels.EpisodeImageVariant, error)
	GetEpisodeSeriesByIDForTenant(ctx context.Context, arg dbmodels.GetEpisodeSeriesByIDForTenantParams) (dbmodels.GetEpisodeSeriesByIDForTenantRow, error)
	GetMaxEpisodeImageDisplayOrderByEpisodeID(ctx context.Context, arg dbmodels.GetMaxEpisodeImageDisplayOrderByEpisodeIDParams) (int32, error)
}

// Service stores the pages of an episode. A failure the caller can act on — a
// request it got wrong, an episode that is not there, a platform with no object
// store saved — comes back as a *connect.Error. Any other comes back uncoded,
// for the handler to log and answer without its text.
type Service struct {
	Queries Querier
	Storage storage.Provider
	// Processor makes the renditions of a page. A nil one leaves them to
	// imageproc, in this process.
	Processor *Processor
}

type UploadRequest struct {
	Tenant dbmodels.Tenant
	// SeriesID is uuid.Nil where the upload names no series. An archive needs
	// one, and a series named must be the episode's own.
	SeriesID        uuid.UUID
	EpisodeID       uuid.UUID
	Images          []*publiraadminv1.EpisodeImageUpload
	ArchiveData     []byte
	ArchiveFilename string
	ArchiveType     string
	// WritePage, when set, writes each page: it runs insert in a transaction,
	// on that transaction's context and querier, and commits it with whatever
	// else it writes there. The first page's transaction is where what the
	// upload owes once is written, such as the audit entry saying who made it,
	// and where whatever has to change before the new pages can be seen
	// changes, such as taking back the approval of an episode waiting to be
	// published, so an upload that stores no page leaves no entry and the
	// approval as it was. An error it returns ends the upload. Without it the
	// rows are written on Service.Queries.
	WritePage func(ctx context.Context, page PageTarget, insert func(txCtx context.Context, q PageWriter) error) error
}

// PageTarget is what WritePage is told of the page it writes: the episode the
// page is added to, and whether it is the first page the upload writes.
type PageTarget struct {
	EpisodeID       uuid.UUID
	EpisodePublicID string
	First           bool
}

// StoredPage is the rows of one page an upload stored: the page's own, and its
// last rendition's, which is the one a page is shown by in an answer.
type StoredPage struct {
	Image   dbmodels.EpisodeImage
	Variant dbmodels.EpisodeImageVariant
}

// storageUploadError answers a platform with no object store saved as a
// precondition the Platform Console resolves, and returns any other storage
// failure uncoded, like every other internal failure of a Service.
func storageUploadError(err error) error {
	if errors.Is(err, storage.ErrNotConfigured) {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, storage.ErrNotConfigured, rpcerrors.ReasonStorageNotConfigured)
	}
	return err
}

// Upload stores the pages after the episode's last one and answers with them
// and the episode they were added to.
//
// The pages are written one at a time, each page's rows in a write of their
// own once its objects are stored, so a failure part way leaves the pages
// before it stored. The episode
// is therefore answered beside the error too whenever a page row was written,
// and is uuid.Nil only when the upload failed before writing anything: a caller
// that owes something for every stored page — a cache answering with the
// episode's pages — owes it on that error as well.
func (s Service) Upload(ctx context.Context, req UploadRequest) ([]StoredPage, uuid.UUID, error) {
	imageInputs, err := collectInputs(req.Images, req.ArchiveData, req.ArchiveFilename, req.ArchiveType, req.SeriesID != uuid.Nil, s.Processor != nil)
	if err != nil {
		return nil, uuid.Nil, err
	}

	// Asked before anything is stored, so an episode whose body is text costs no
	// upload. WritePage asks again once it holds the episode.
	episodeID, episodePublicID, err := s.resolveEpisode(ctx, req.Tenant.ID, req.SeriesID, req.EpisodeID)
	if err != nil {
		return nil, uuid.Nil, err
	}

	if err := CheckRoom(ctx, s.Queries, req.Tenant.ID, episodeID, len(imageInputs)); err != nil {
		return nil, uuid.Nil, err
	}

	// Every variant of every image goes to the one store resolved here.
	if s.Storage, err = storage.Pin(ctx, s.Storage); err != nil {
		return nil, uuid.Nil, storageUploadError(err)
	}
	pages, wrote, err := s.storeImages(ctx, req.Tenant, episodeID, episodePublicID, imageInputs, req.WritePage)
	if err != nil {
		if wrote {
			return nil, episodeID, err
		}
		return nil, uuid.Nil, err
	}
	return pages, episodeID, nil
}

// collectInputs reads the pages out of what a request carries. A ZIP's entries
// in a format only the image processing service reads are pages when hasService,
// and passed over like any other file without it, while an image sent on its own
// in one is refused then.
func collectInputs(images []*publiraadminv1.EpisodeImageUpload, archiveData []byte, archiveFilename string, archiveType string, hasSeries, hasService bool) ([]archiveimages.Input, error) {
	hasArchive := len(archiveData) > 0
	if hasArchive && len(images) > 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "images and archive_data cannot be used together")
	}
	if hasArchive && !hasSeries {
		return nil, connect.NewError(connect.CodeInvalidArgument, "series_id is required when archive_data is provided")
	}
	if !hasArchive && len(images) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "images are required")
	}
	size := len(archiveData)
	for _, imageUpload := range images {
		size += len(imageUpload.GetData())
	}
	if size > MaxUploadBytes {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("an upload may carry at most %d bytes", MaxUploadBytes))
	}

	if hasArchive {
		var (
			archiveInputs []archiveimages.Input
			err           error
		)
		if shouldExtractFromEPUB(archiveFilename, archiveType) {
			archiveInputs, err = epubimages.ExtractImageInputs(archiveData, maxArchiveEntries, maxArchiveUnpackedBytes)
		} else {
			archiveInputs, err = archiveimages.ExtractImageInputs(archiveData, maxArchiveEntries, maxArchiveUnpackedBytes, hasService)
		}
		if err != nil {
			return nil, archiveRejectionError(err)
		}
		return archiveInputs, nil
	}

	inputs := make([]archiveimages.Input, 0, len(images))
	for index, imageUpload := range images {
		if !hasService {
			if err := checkReadHere(imageUpload.Data, imageUpload.ContentType, fmt.Sprintf("images[%d].content_type", index)); err != nil {
				return nil, err
			}
		}
		inputs = append(inputs, archiveimages.Input{
			Filename:    imageUpload.Filename,
			ContentType: imageUpload.ContentType,
			Data:        imageUpload.Data,
		})
	}
	return inputs, nil
}

func archiveRejectionError(err error) error {
	if rejection, ok := epubimages.RejectionOf(err); ok {
		switch rejection {
		case epubimages.RejectionInvalidEPUB:
			return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, err, rpcerrors.ReasonArchiveInvalidEPUB)
		case epubimages.RejectionInvalidEPUBSpine:
			return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, err, rpcerrors.ReasonArchiveInvalidEPUBSpine)
		case epubimages.RejectionInvalidPath:
			return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, err, rpcerrors.ReasonArchiveInvalidPath)
		}
	}
	if rejection, ok := archiveimages.RejectionOf(err); ok && rejection == archiveimages.RejectionInvalidPath {
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, err, rpcerrors.ReasonArchiveInvalidPath)
	}
	if entryErr, ok := errors.AsType[*archiveimages.EntryError](err); ok {
		return pageRefusedError(err, rpcerrors.ReasonImageRefused, entryErr.Path)
	}
	return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
}

// pageRefusedError refuses an upload for the page in the file filename. The
// pages of an archive are no fields of the request, so the page is told by its
// file, or its path in the archive. A ZIP may name one in another encoding.
func pageRefusedError(err error, reason, filename string) error {
	return rpcerrors.NewErrorInfoErrorWithMetadata(connect.CodeInvalidArgument, err, reason, map[string]string{
		rpcerrors.MetadataFilename: strings.ToValidUTF8(filename, "\uFFFD"),
	})
}

func shouldExtractFromEPUB(archiveFilename string, archiveContentType string) bool {
	filename := strings.ToLower(strings.TrimSpace(archiveFilename))
	if strings.HasSuffix(filename, ".epub") {
		return true
	}
	contentType := strings.ToLower(strings.TrimSpace(archiveContentType))
	return strings.Contains(contentType, "application/epub+zip")
}

func (s Service) resolveEpisode(ctx context.Context, tenantID, seriesID, episodeID uuid.UUID) (uuid.UUID, string, error) {
	episode, err := s.Queries.GetEpisodeSeriesByIDForTenant(ctx, dbmodels.GetEpisodeSeriesByIDForTenantParams{TenantID: tenantID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return uuid.Nil, "", connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return uuid.Nil, "", fmt.Errorf("get episode: %w", err)
	}
	if seriesID != uuid.Nil && episode.SeriesID != seriesID {
		return uuid.Nil, "", connect.NewError(connect.CodeNotFound, "episode not found")
	}
	if episode.HasText {
		return uuid.Nil, "", episodetext.RefusePages()
	}
	return episode.ID, episode.PublicID, nil
}

func (s Service) storeImages(
	ctx context.Context,
	tenant dbmodels.Tenant,
	episodeID uuid.UUID,
	episodePublicID string,
	imageInputs []archiveimages.Input,
	writePage func(ctx context.Context, page PageTarget, insert func(txCtx context.Context, q PageWriter) error) error,
) (pages []StoredPage, wrote bool, err error) {
	if writePage == nil {
		writePage = func(ctx context.Context, _ PageTarget, insert func(context.Context, PageWriter) error) error {
			return insert(ctx, s.Queries)
		}
	}
	maxDisplayOrder, err := s.Queries.GetMaxEpisodeImageDisplayOrderByEpisodeID(ctx, dbmodels.GetMaxEpisodeImageDisplayOrderByEpisodeIDParams{TenantID: tenant.ID, EpisodeID: episodeID})
	if err != nil {
		return nil, false, fmt.Errorf("get max episode image display order: %w", err)
	}

	pages = make([]StoredPage, 0, len(imageInputs))
	displayOrder := maxDisplayOrder

	for index, imageInput := range imageInputs {
		variants, buildErr := s.buildVariants(ctx, fmt.Sprintf("images[%d]", index), imageInput.ContentType, imageInput.Data)
		if errors.Is(buildErr, imageproc.ErrAnimated) {
			return nil, wrote, pageRefusedError(buildErr, rpcerrors.ReasonImageAnimated, imageInput.Filename)
		}
		if connect.CodeOf(buildErr) == connect.CodeInvalidArgument {
			return nil, wrote, pageRefusedError(buildErr, rpcerrors.ReasonImageRefused, imageInput.Filename)
		}
		if buildErr != nil {
			return nil, wrote, buildErr
		}

		// The renditions are stored before the page's rows, outside its
		// transaction, so the transaction holds nothing while the bucket is
		// written to. Objects of a page whose rows never commit are named by no
		// row, and the orphan image sweep deletes them.
		staged, stageErr := s.stageVariants(ctx, newObjectKeys(tenant.PublicID, episodePublicID), variants)
		if stageErr != nil {
			return nil, wrote, stageErr
		}
		displayOrder++
		var (
			createdImage dbmodels.EpisodeImage
			lastVariant  dbmodels.EpisodeImageVariant
		)
		if writeErr := writePage(ctx, PageTarget{EpisodeID: episodeID, EpisodePublicID: episodePublicID, First: !wrote}, func(txCtx context.Context, q PageWriter) error {
			var insertErr error
			createdImage, lastVariant, insertErr = staged.insert(txCtx, q, tenant.ID, episodeID, displayOrder)
			return insertErr
		}); writeErr != nil {
			return nil, wrote, writeErr
		}
		wrote = true

		pages = append(pages, StoredPage{Image: createdImage, Variant: lastVariant})
	}

	return pages, wrote, nil
}

// objectKeys names the objects of one page, its renditions and their master, from
// ids and a label alone, as every other image's objects are named, so a page
// stores whatever its file was called: nothing bounds a file name, and a key
// holding a long one would pass the 1,024 bytes S3 allows.
type objectKeys struct {
	tenantPublicID  string
	episodePublicID string
	baseID          string
}

func newObjectKeys(tenantPublicID, episodePublicID string) objectKeys {
	return objectKeys{
		tenantPublicID:  tenantPublicID,
		episodePublicID: episodePublicID,
		baseID:          uuid.NewString(),
	}
}

func (k objectKeys) of(label, extension string) string {
	return fmt.Sprintf("tenants/%s/episodes/%s/%s-%s%s", k.tenantPublicID, k.episodePublicID, k.baseID, label, extension)
}

// uploadObject stores one object of a page, retrying a failure but a store that
// is not configured, which no retry can fix.
func (s Service) uploadObject(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	ctx, cancel := context.WithTimeout(ctx, imageProcessingTimeout)
	defer cancel()
	return backoff.Retry(
		ctx,
		func() (storage.UploadResult, error) {
			uploaded, err := s.Storage.Upload(ctx, req)
			if errors.Is(err, storage.ErrNotConfigured) {
				return storage.UploadResult{}, backoff.Permanent(err)
			}
			return uploaded, err
		},
		backoff.WithBackOff(newObjectPersistenceBackOff()),
		backoff.WithMaxTries(imagePersistenceRetryMax),
	)
}

// newObjectPersistenceBackOff builds the retry schedule: imagePersistenceRetryBackoff
// doubling on every further attempt. The library's randomization, interval ceiling,
// and total elapsed limit are left at their defaults; the context of uploadObject
// owns the deadline that matters here.
func newObjectPersistenceBackOff() *backoff.ExponentialBackOff {
	bo := backoff.NewExponentialBackOff()
	bo.InitialInterval = imagePersistenceRetryBackoff
	bo.Multiplier = imagePersistenceRetryMultiplier
	return bo
}
