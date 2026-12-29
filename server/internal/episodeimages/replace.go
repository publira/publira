package episodeimages

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imagemasters"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/storage"
)

// PageWriter is what Staged.Insert runs, on the querier of the write that puts
// the page in place.
type PageWriter interface {
	CreateEpisodeImage(ctx context.Context, arg dbmodels.CreateEpisodeImageParams) (dbmodels.EpisodeImage, error)
	CreateEpisodeImageVariant(ctx context.Context, arg dbmodels.CreateEpisodeImageVariantParams) (dbmodels.EpisodeImageVariant, error)
}

// Staged is one page's renditions, stored in the bucket and named by no row
// yet.
//
// A page's rows have to commit whole or not at all: with the audit entry of
// the upload that stores it, or in place of the page it replaces. Its objects
// are stored first, outside any transaction, and Insert writes the rows inside
// the caller's. A transaction that never commits leaves objects no row names,
// which the orphan image sweep deletes.
type Staged struct {
	variants []stagedVariant
}

type stagedVariant struct {
	variant  imageproc.Variant
	uploaded storage.UploadResult
	master   imagemasters.Columns
}

// Stage builds the renditions of one image and stores them as a page of the
// episode.
func (s Service) Stage(ctx context.Context, tenant dbmodels.Tenant, episodePublicID, contentType string, data []byte) (Staged, error) {
	if s.Processor == nil {
		if err := checkReadHere(data, contentType, "content_type"); err != nil {
			return Staged{}, err
		}
	}
	variants, err := s.buildVariants(ctx, "data", contentType, data)
	if err != nil {
		return Staged{}, err
	}

	// Every rendition goes to the one store resolved here.
	provider, err := storage.Pin(ctx, s.Storage)
	if err != nil {
		return Staged{}, storageUploadError(err)
	}
	s.Storage = provider

	return s.stageVariants(ctx, newObjectKeys(tenant.PublicID, episodePublicID), variants)
}

// stageVariants stores the renditions of one page, and the master they were made
// of when they have one, under keys, retrying each upload, and answers them for insert to name.
func (s Service) stageVariants(ctx context.Context, keys objectKeys, variants []imageproc.Variant) (Staged, error) {
	masters, err := imagemasters.Upload(ctx, variants, keys.of, s.uploadObject)
	if err != nil {
		return Staged{}, storageUploadError(fmt.Errorf("master upload failed: %w", err))
	}
	staged := Staged{variants: make([]stagedVariant, 0, len(variants))}
	for i, variant := range variants {
		uploaded, err := s.uploadObject(ctx, storage.UploadRequest{
			ObjectKey:   keys.of(variant.Label, variant.Extension),
			ContentType: variant.ContentType,
			Data:        variant.Data,
		})
		if err != nil {
			return Staged{}, storageUploadError(fmt.Errorf("variant upload failed: %w", err))
		}
		// The bytes are in the bucket now, and nothing below reads them.
		variant.Data, variant.Master = nil, nil
		staged.variants = append(staged.variants, stagedVariant{variant: variant, uploaded: uploaded, master: masters[i]})
	}
	return staged, nil
}

// Insert writes the page at displayOrder of the episode, naming the staged
// renditions.
func (st Staged) Insert(ctx context.Context, q PageWriter, tenantID, episodeID uuid.UUID, displayOrder int32) error {
	_, _, err := st.insert(ctx, q, tenantID, episodeID, displayOrder)
	return err
}

// insert is Insert answering the page's row and the row of its last
// rendition, which is the one a page is shown by in an answer.
func (st Staged) insert(ctx context.Context, q PageWriter, tenantID, episodeID uuid.UUID, displayOrder int32) (dbmodels.EpisodeImage, dbmodels.EpisodeImageVariant, error) {
	var last dbmodels.EpisodeImageVariant
	imageID, err := uuid.NewV7()
	if err != nil {
		return dbmodels.EpisodeImage{}, last, fmt.Errorf("generate episode image id: %w", err)
	}
	image, err := q.CreateEpisodeImage(ctx, dbmodels.CreateEpisodeImageParams{
		ID:           imageID,
		TenantID:     tenantID,
		EpisodeID:    episodeID,
		DisplayOrder: displayOrder,
	})
	if err != nil {
		return dbmodels.EpisodeImage{}, last, fmt.Errorf("create episode image: %w", err)
	}
	for _, staged := range st.variants {
		variantID, err := uuid.NewV7()
		if err != nil {
			return image, last, fmt.Errorf("generate episode image variant id: %w", err)
		}
		last, err = q.CreateEpisodeImageVariant(ctx, dbmodels.CreateEpisodeImageVariantParams{
			ID:              variantID,
			TenantID:        tenantID,
			EpisodeImageID:  image.ID,
			Label:           staged.variant.Label,
			StorageProvider: staged.uploaded.Provider,
			ObjectKey:       staged.uploaded.ObjectKey,
			ContentType:     staged.variant.ContentType,
			FileSizeBytes:   staged.uploaded.SizeBytes,
			Width:           int32(staged.variant.Width),
			Height:          int32(staged.variant.Height),
			MasterObjectKey: staged.master.ObjectKey, MasterContentType: staged.master.ContentType,
			MasterX: staged.master.X, MasterY: staged.master.Y,
			MasterWidth: staged.master.Width, MasterHeight: staged.master.Height,
		})
		if err != nil {
			return image, last, fmt.Errorf("create episode image variant %s: %w", staged.variant.Label, err)
		}
	}
	return image, last, nil
}
