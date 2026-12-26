package adminapi

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	_ "golang.org/x/image/webp"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/catalogindex"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

func parsePublishedAtOrZero(value string) (sql.NullTime, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullTime{}, nil
	}
	t, err := time.Parse(time.RFC3339, trimmed)
	if err != nil {
		return sql.NullTime{}, connect.NewError(connect.CodeInvalidArgument, "published_at must be RFC3339")
	}
	return sql.NullTime{Time: t.UTC(), Valid: true}, nil
}

type normalizedEyeCatchImage struct {
	ContentType string
	Data        []byte
}

// normalizeEyeCatchImage accepts an eye-catch upload and reports the content
// type to store it under, or nil when the request carried no image. The field
// names are arguments because the same checks guard both the whole-eye-catch
// image on the create/update requests and the per-ratio image on its own RPC.
func normalizeEyeCatchImage(data []byte, contentType, dataField, contentTypeField string) (*normalizedEyeCatchImage, error) {
	if len(data) == 0 {
		return nil, nil
	}
	if len(data) > imageproc.EyeCatchMaxBytes {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s exceeds 10MB", dataField), dataField)
	}

	normalizedContentType := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	if normalizedContentType == "" {
		normalizedContentType = strings.ToLower(strings.TrimSpace(http.DetectContentType(data)))
	}
	if normalizedContentType != "image/jpeg" && normalizedContentType != "image/png" && normalizedContentType != "image/webp" {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s must be image/jpeg, image/png, or image/webp", contentTypeField), contentTypeField)
	}

	return &normalizedEyeCatchImage{
		ContentType: normalizedContentType,
		Data:        data,
	}, nil
}

// syncSeriesCredits writes the whole credit list of a series. replace is false
// on create, where there is nothing to clear first.
//
// A creator is searchable through the series that credit it, so the creators
// the list drops and the ones it holds now all have their search documents
// re-read.
//
// display_order is the position in the request, which orders the creators who
// share a role: the read sorts by role priority first, so a global index keeps
// the order the editor gave within each role without carrying a second
// counter.
func (s *adminServer) syncSeriesCredits(
	ctx context.Context,
	tenantID, seriesID uuid.UUID,
	credits []creatorCredit,
	replace bool,
) ([]*publirattypesv1.Creator, []*publiraadminv1.SeriesCreatorCredit, error) {
	var indexed []catalogindex.Ref
	if replace {
		previous, err := s.queriesFor(ctx).DeleteSeriesCreatorsBySeriesID(ctx, dbmodels.DeleteSeriesCreatorsBySeriesIDParams{TenantID: tenantID, SeriesID: seriesID})
		if err != nil {
			return nil, nil, s.internalDBError(ctx, "failed to delete series creators", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
		}
		for _, creatorID := range previous {
			indexed = append(indexed, catalogindex.CreatorRef(creatorID))
		}
	}
	for _, credit := range credits {
		indexed = append(indexed, catalogindex.CreatorRef(credit.creator.ID))
	}
	if err := catalogindex.Queue(ctx, s.queriesFor(ctx), tenantID, indexed...); err != nil {
		return nil, nil, s.internalDBError(ctx, "failed to queue the search index sync for the series creators", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
	}
	ordered := slices.SortedStableFunc(slices.Values(credits), func(left, right creatorCredit) int {
		return cmp.Compare(left.role.DisplayPriority, right.role.DisplayPriority)
	})
	items := make([]*publirattypesv1.Creator, 0, len(ordered))
	records := make([]*publiraadminv1.SeriesCreatorCredit, 0, len(ordered))
	for index, credit := range ordered {
		err := s.queriesFor(ctx).CreateSeriesCreator(ctx, dbmodels.CreateSeriesCreatorParams{
			TenantID:     tenantID,
			SeriesID:     seriesID,
			CreatorID:    credit.creator.ID,
			RoleID:       credit.role.ID,
			DisplayOrder: int32(index),
			ShareBps:     credit.shareBps,
		})
		if err != nil {
			return nil, nil, s.internalDBError(ctx, "failed to create series creator", err, "tenant_id", tenantID.String(), "series_id", seriesID.String(), "creator_id", credit.creator.ID.String())
		}
		items = append(items, &publirattypesv1.Creator{
			Id:          credit.creator.ID.String(),
			PublicId:    credit.creator.PublicID,
			Name:        credit.creator.Name,
			ProfileText: credit.creator.ProfileText.String,
			Role: &publirattypesv1.CreatorRole{
				Id:       credit.role.ID.String(),
				PublicId: credit.role.PublicID,
				Name:     credit.role.Name,
			},
		})
		records = append(records, &publiraadminv1.SeriesCreatorCredit{
			CreatorId: credit.creator.ID.String(),
			RoleId:    credit.role.ID.String(),
			ShareBps:  credit.shareBps,
		})
	}
	return items, records, nil
}

func (s *adminServer) seriesCreatorsBySeriesIDs(
	ctx context.Context,
	tenantID uuid.UUID,
	seriesIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.Creator, error) {
	rows, err := s.seriesCreatorRows(ctx, tenantID, seriesIDs)
	if err != nil {
		return nil, err
	}
	return seriesCreatorsFromRows(rows), nil
}

func (s *adminServer) seriesCreatorRows(
	ctx context.Context,
	tenantID uuid.UUID,
	seriesIDs []uuid.UUID,
) ([]dbmodels.ListSeriesCreatorsBySeriesIDsRow, error) {
	if len(seriesIDs) == 0 {
		return nil, nil
	}
	rows, err := s.queriesFor(ctx).ListSeriesCreatorsBySeriesIDs(ctx, dbmodels.ListSeriesCreatorsBySeriesIDsParams{TenantID: tenantID, SeriesIds: seriesIDs})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list series creators", err)
	}
	return rows, nil
}

func seriesCreatorsFromRows(rows []dbmodels.ListSeriesCreatorsBySeriesIDsRow) map[uuid.UUID][]*publirattypesv1.Creator {
	items := make(map[uuid.UUID][]*publirattypesv1.Creator)
	for _, row := range rows {
		creator := &publirattypesv1.Creator{
			Id:       row.CreatorID.String(),
			PublicId: row.PublicID,
			Name:     row.Name,
		}
		// A credit written before roles existed carries none, and says so by
		// leaving the field unset rather than by naming an empty role.
		if row.RolePublicID.Valid {
			creator.Role = &publirattypesv1.CreatorRole{
				Id:       nullUUIDString(row.RoleID),
				PublicId: row.RolePublicID.String,
				Name:     row.RoleName.String,
			}
		}
		items[row.SeriesID] = append(items[row.SeriesID], creator)
	}
	return items
}

func seriesCreatorCreditsFromRows(rows []dbmodels.ListSeriesCreatorsBySeriesIDsRow) []*publiraadminv1.SeriesCreatorCredit {
	credits := make([]*publiraadminv1.SeriesCreatorCredit, 0, len(rows))
	for _, row := range rows {
		credits = append(credits, &publiraadminv1.SeriesCreatorCredit{
			CreatorId: row.CreatorID.String(),
			RoleId:    nullUUIDString(row.RoleID),
			ShareBps:  row.ShareBps,
		})
	}
	return credits
}

// maxSeriesTags bounds how many tags one series carries. Tags exist to group
// series, and a series wearing more labels than a reader can take in groups it
// with everything and therefore with nothing.
const maxSeriesTags = 20

// resolveGenres reads the genres a save assigned, in the tenant's genre order.
// An identifier naming no genre of this tenant is a bad request rather than a
// silently dropped assignment.
func (s *adminServer) resolveGenres(
	ctx context.Context,
	tenantID uuid.UUID,
	genreIDs []string,
) ([]dbmodels.ListGenresByIDsForTenantRow, error) {
	ids := make([]uuid.UUID, 0, len(genreIDs))
	seen := make(map[uuid.UUID]struct{}, len(genreIDs))
	for _, value := range genreIDs {
		if strings.TrimSpace(value) == "" {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("genre_ids contains empty value"), "genre_ids")
		}
		id, err := recordIDArg(value, "genre_ids")
		if err != nil {
			return nil, err
		}
		if _, ok := seen[id]; ok {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("genre_ids contains duplicate value"), "genre_ids")
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return []dbmodels.ListGenresByIDsForTenantRow{}, nil
	}
	rows, err := s.queriesFor(ctx).ListGenresByIDsForTenant(ctx, dbmodels.ListGenresByIDsForTenantParams{TenantID: tenantID, Ids: ids})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list genres by ids", err, "tenant_id", tenantID.String())
	}
	if len(rows) != len(ids) {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("genre not found"), "genre_ids")
	}
	return rows, nil
}

// labelIDArg resolves the label a series save names. A request naming none
// names no label.
func (s *adminServer) labelIDArg(ctx context.Context, tenantID uuid.UUID, rawID string) (uuid.NullUUID, error) {
	id, err := recordIDArg(rawID, "label_id")
	if err != nil || id == uuid.Nil {
		return uuid.NullUUID{}, err
	}
	if _, err := s.queriesFor(ctx).GetLabelByIDForTenant(ctx, dbmodels.GetLabelByIDForTenantParams{TenantID: tenantID, ID: id}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return uuid.NullUUID{}, connect.NewError(connect.CodeInvalidArgument, "label not found")
		}
		return uuid.NullUUID{}, s.internalDBError(ctx, "failed to get label for series", err, "tenant_id", tenantID.String())
	}
	return uuid.NullUUID{UUID: id, Valid: true}, nil
}

// syncSeriesGenres writes the whole genre assignment of a series. replace is
// false only on create, where there is nothing to clear.
func (s *adminServer) syncSeriesGenres(
	ctx context.Context,
	tenantID, seriesID uuid.UUID,
	genres []dbmodels.ListGenresByIDsForTenantRow,
	replace bool,
) ([]*publirattypesv1.Genre, error) {
	if replace {
		if err := s.queriesFor(ctx).DeleteSeriesGenresBySeriesID(ctx, dbmodels.DeleteSeriesGenresBySeriesIDParams{TenantID: tenantID, SeriesID: seriesID}); err != nil {
			return nil, s.internalDBError(ctx, "failed to delete series genres", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
		}
	}
	items := make([]*publirattypesv1.Genre, 0, len(genres))
	for _, genre := range genres {
		if err := s.queriesFor(ctx).CreateSeriesGenre(ctx, dbmodels.CreateSeriesGenreParams{
			TenantID: tenantID,
			SeriesID: seriesID,
			GenreID:  genre.ID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to create series genre", err, "tenant_id", tenantID.String(), "series_id", seriesID.String(), "genre_id", genre.ID.String())
		}
		items = append(items, &publirattypesv1.Genre{Id: genre.ID.String(), PublicId: genre.PublicID, Name: genre.Name, Slug: genre.Slug})
	}
	return items, nil
}

// normalizeTagNames turns what the editor typed into the tags to store: each
// name trimmed and slugged, and two names that share a slug counted once, so
// "Fantasy" alongside "fantasy" is one tag rather than a rejected save.
func normalizeTagNames(names []string) ([]normalizedCatalogName, error) {
	tags := make([]normalizedCatalogName, 0, len(names))
	seen := make(map[string]struct{}, len(names))
	for _, name := range names {
		normalized, err := normalizeCatalogName(name, "tag_names")
		if err != nil {
			return nil, err
		}
		if _, ok := seen[normalized.slug]; ok {
			continue
		}
		seen[normalized.slug] = struct{}{}
		tags = append(tags, normalized)
	}
	if len(tags) > maxSeriesTags {
		return nil, rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			fmt.Errorf("tag_names must hold at most %d tags", maxSeriesTags),
			"tag_names",
		)
	}
	return tags, nil
}

// syncSeriesTags writes the whole tag assignment of a series, creating the tags
// being used for the first time and deleting the ones this series was the last
// to carry.
func (s *adminServer) syncSeriesTags(
	ctx context.Context,
	tenantID, seriesID uuid.UUID,
	tags []normalizedCatalogName,
	replace bool,
) ([]*publirattypesv1.Tag, error) {
	if replace {
		if err := s.queriesFor(ctx).DeleteSeriesTagsBySeriesID(ctx, dbmodels.DeleteSeriesTagsBySeriesIDParams{TenantID: tenantID, SeriesID: seriesID}); err != nil {
			return nil, s.internalDBError(ctx, "failed to delete series tags", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
		}
	}
	for _, tag := range tags {
		tagID, err := uuid.NewV7()
		if err != nil {
			return nil, s.internalError(ctx, "failed to generate a series tag ID", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
		}
		stored, err := s.queriesFor(ctx).UpsertTagForTenant(ctx, dbmodels.UpsertTagForTenantParams{
			ID:       tagID,
			TenantID: tenantID,
			Name:     tag.name,
			Slug:     tag.slug,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to upsert tag", err, "tenant_id", tenantID.String(), "tag_slug", tag.slug)
		}
		if err := s.queriesFor(ctx).CreateSeriesTag(ctx, dbmodels.CreateSeriesTagParams{
			TenantID: tenantID,
			SeriesID: seriesID,
			TagID:    stored.ID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to create series tag", err, "tenant_id", tenantID.String(), "series_id", seriesID.String(), "tag_id", stored.ID.String())
		}
	}
	if replace {
		// The links this save removed may have been the last ones a tag had.
		// Nothing else keeps a tag alive, so it goes with them — but only after
		// the candidates are locked and re-checked, which is what keeps a save
		// committing alongside this one from losing the tag it just took. The
		// reasoning is in db/query/tag.sql.
		unused, err := s.queriesFor(ctx).LockUnusedTagsForTenant(ctx, tenantID)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to lock unused tags", err, "tenant_id", tenantID.String())
		}
		if len(unused) > 0 {
			if err := s.queriesFor(ctx).DeleteUnusedTagsByIDsForTenant(ctx, dbmodels.DeleteUnusedTagsByIDsForTenantParams{
				TenantID: tenantID,
				Ids:      unused,
			}); err != nil {
				return nil, s.internalDBError(ctx, "failed to delete unused tags", err, "tenant_id", tenantID.String())
			}
		}
	}
	if len(tags) == 0 {
		return []*publirattypesv1.Tag{}, nil
	}
	// Read the assignment back through the query the read path uses, so a save
	// answers with the names actually stored, in the order the next read will
	// hand them back — the database sorts them, and only it knows its own
	// collation.
	tagsBySeriesID, err := s.seriesTagsBySeriesIDs(ctx, tenantID, []uuid.UUID{seriesID})
	if err != nil {
		return nil, err
	}
	items := tagsBySeriesID[seriesID]
	if items == nil {
		items = []*publirattypesv1.Tag{}
	}
	return items, nil
}

func (s *adminServer) seriesGenresBySeriesIDs(
	ctx context.Context,
	tenantID uuid.UUID,
	seriesIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.Genre, error) {
	if len(seriesIDs) == 0 {
		return map[uuid.UUID][]*publirattypesv1.Genre{}, nil
	}
	rows, err := s.queriesFor(ctx).ListSeriesGenresBySeriesIDs(ctx, dbmodels.ListSeriesGenresBySeriesIDsParams{TenantID: tenantID, SeriesIds: seriesIDs})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list series genres", err)
	}
	items := make(map[uuid.UUID][]*publirattypesv1.Genre, len(seriesIDs))
	for _, row := range rows {
		items[row.SeriesID] = append(items[row.SeriesID], &publirattypesv1.Genre{
			Id:       row.GenreID.String(),
			PublicId: row.PublicID,
			Name:     row.Name,
			Slug:     row.Slug,
		})
	}
	return items, nil
}

func (s *adminServer) seriesTagsBySeriesIDs(
	ctx context.Context,
	tenantID uuid.UUID,
	seriesIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.Tag, error) {
	if len(seriesIDs) == 0 {
		return map[uuid.UUID][]*publirattypesv1.Tag{}, nil
	}
	rows, err := s.queriesFor(ctx).ListSeriesTagsBySeriesIDs(ctx, dbmodels.ListSeriesTagsBySeriesIDsParams{TenantID: tenantID, SeriesIds: seriesIDs})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list series tags", err)
	}
	items := make(map[uuid.UUID][]*publirattypesv1.Tag, len(seriesIDs))
	for _, row := range rows {
		items[row.SeriesID] = append(items[row.SeriesID], &publirattypesv1.Tag{
			Name: row.Name,
			Slug: row.Slug,
		})
	}
	return items, nil
}

// seriesListingMetadata is the part of a series the tenant states about the
// series itself: whether it is still running, when a new episode is expected,
// and who it is meant for.
type seriesListingMetadata struct {
	status           string
	scheduleWeekdays []int32
	ageRating        string
	commentMode      sql.NullString
	readingDirection string
	spreadStartIndex int32
}

// normalizeSeriesListingMetadata validates the listing fields of a create or
// update request. An unspecified enum stores the column's default, and for the
// comment mode that default is no value at all, which is the series following
// whatever its tenant has chosen.
func normalizeSeriesListingMetadata(
	status publirattypesv1.SeriesStatus,
	scheduleWeekdays []int32,
	ageRating publirattypesv1.SeriesAgeRating,
	commentMode publirattypesv1.CommentMode,
	readingDirection publirattypesv1.ReadingDirection,
	spreadStartIndex *int32,
) (seriesListingMetadata, error) {
	storedStatus, err := protomapper.SeriesStatusToStored(status)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "status")
	}
	storedWeekdays, err := protomapper.ScheduleWeekdaysToStored(scheduleWeekdays)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "schedule_weekdays")
	}
	storedAgeRating, err := protomapper.SeriesAgeRatingToStored(ageRating)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "age_rating")
	}
	storedCommentMode, err := protomapper.CommentModeOverrideToStored(commentMode)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "comment_mode")
	}
	storedReadingDirection, err := protomapper.SeriesReadingDirectionToStored(readingDirection)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "reading_direction")
	}
	storedSpreadStartIndex, err := protomapper.SeriesSpreadStartIndexToStored(spreadStartIndex)
	if err != nil {
		return seriesListingMetadata{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "spread_start_index")
	}
	return seriesListingMetadata{
		status:           storedStatus,
		scheduleWeekdays: storedWeekdays,
		ageRating:        storedAgeRating,
		commentMode:      storedCommentMode,
		readingDirection: storedReadingDirection,
		spreadStartIndex: storedSpreadStartIndex,
	}, nil
}

func seriesRevalidateTags(tenantID, seriesPublicID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	normalizedSeriesPublicID := strings.TrimSpace(seriesPublicID)
	return []string{
		fmt.Sprintf("tenant:%s:site", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:list", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:detail", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:%s", normalizedTenantID, normalizedSeriesPublicID),
		fmt.Sprintf("tenant:%s:creators", normalizedTenantID),
	}
}

func (s *adminServer) CreateSeries(
	ctx context.Context,
	req *publiraadminv1.CreateSeriesRequest,
) (*publiraadminv1.CreateSeriesResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	title, err := normalizeCatalogLine(req.Title, "title")
	if err != nil {
		return nil, err
	}
	if err := refuseTextOverBound(req.Synopsis, maxCatalogProseRunes, "synopsis"); err != nil {
		return nil, err
	}
	translationLocale, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if req.ReadingPeriodHours < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "reading_period_hours must be greater than or equal to 0")
	}
	if req.RentalPeriodHours < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "rental_period_hours must be greater than or equal to 0")
	}
	if err := validateBundleDiscountPercent(req.BundleDiscountPercent); err != nil {
		return nil, err
	}
	eyeCatchVariants, err := s.eyeCatchVariants(ctx, tenant.ID, req.EyeCatchImageData, req.EyeCatchImageContentType)
	if err != nil {
		return nil, err
	}
	listingMetadata, err := normalizeSeriesListingMetadata(req.Status, req.ScheduleWeekdays, req.AgeRating, req.CommentMode, req.ReadingDirection, req.SpreadStartIndex)
	if err != nil {
		return nil, err
	}
	availability, err := protomapper.SeriesSurfaceAvailabilityToStored(req.Availability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "availability")
	}
	purchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideToStored(req.PurchaseAvailability)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "purchase_availability")
	}
	publishedAt, err := parsePublishedAtOrZero(req.PublishedAt)
	if err != nil {
		return nil, err
	}
	if !publishedAt.Valid && req.IsPublished {
		publishedAt = sql.NullTime{Time: time.Now().UTC(), Valid: true}
	}
	labelID, err := s.labelIDArg(ctx, tenant.ID, req.LabelId)
	if err != nil {
		return nil, err
	}
	shares := make([]int32, len(req.CreatorCredits))
	for index, credit := range req.CreatorCredits {
		shares[index] = credit.GetShareBps()
	}
	if err := validateCreditShares(shares, "creator_credits"); err != nil {
		return nil, err
	}
	creditsToLink, err := s.resolveCreatorCredits(ctx, tenant.ID, creatorCreditPairs(req.CreatorCredits), "creator_credits")
	if err != nil {
		return nil, err
	}
	setCreatorCreditShares(creditsToLink, shares)
	if err := refuseCreditShareChange(ctx, nil, requestedCreditShares(creditsToLink), "creator_credits"); err != nil {
		return nil, err
	}
	genresToLink, err := s.resolveGenres(ctx, tenant.ID, req.GenreIds)
	if err != nil {
		return nil, err
	}
	tagsToLink, err := normalizeTagNames(req.TagNames)
	if err != nil {
		return nil, err
	}
	seriesID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate a series ID", err, "tenant_id", tenant.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create series transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))
	base, err := publicid.InsertTx(txCtx, tx, func(publicID string) (dbmodels.Series, error) {
		return s.queriesFor(txCtx).CreateSeriesBase(txCtx, dbmodels.CreateSeriesBaseParams{
			ID: seriesID, TenantID: tenant.ID, LabelID: labelID, PublicID: publicID, Availability: availability,
			PurchaseAvailability: purchaseAvailability,
		})
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create series", err, "tenant_id", tenant.ID.String())
	}
	if err := s.upsertSeriesTranslation(txCtx, tenant.ID, base.ID, translationLocale, title, new(storedSynopsis(req.Synopsis))); err != nil {
		return nil, err
	}
	_, err = s.queriesFor(txCtx).CreateSeriesListing(txCtx, dbmodels.CreateSeriesListingParams{
		TenantID:              tenant.ID,
		SeriesID:              base.ID,
		ReadingPeriodHours:    sql.NullInt32{Int32: req.ReadingPeriodHours, Valid: req.ReadingPeriodHours > 0},
		RentalPeriodHours:     sql.NullInt32{Int32: req.RentalPeriodHours, Valid: req.RentalPeriodHours > 0},
		BundleDiscountPercent: sql.NullInt32{Int32: req.BundleDiscountPercent, Valid: req.BundleDiscountPercent > 0},
		Status:                listingMetadata.status,
		ScheduleWeekdays:      listingMetadata.scheduleWeekdays,
		AgeRating:             listingMetadata.ageRating,
		CommentMode:           listingMetadata.commentMode,
		ReadingDirection:      listingMetadata.readingDirection,
		SpreadStartIndex:      listingMetadata.spreadStartIndex,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create series listing", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
	}
	// A series created public has no episode yet, so there is nothing for its
	// publication to announce.
	_, err = s.queriesFor(txCtx).UpdateSeriesPublication(txCtx, dbmodels.UpdateSeriesPublicationParams{
		TenantID:    tenant.ID,
		ID:          base.ID,
		PublishedAt: publishedAt,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update series publication", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
	}
	eyeCatchImageID, err := s.storeOptionalOwnerImage(txCtx, seriesImages, ownerImageRef(tenant, base.ID, base.PublicID), eyeCatchVariants)
	if err != nil {
		return nil, err
	}
	if eyeCatchImageID.Valid {
		if err := s.queriesFor(txCtx).UpdateSeriesEyeCatchImageID(txCtx, dbmodels.UpdateSeriesEyeCatchImageIDParams{
			TenantID:        tenant.ID,
			ID:              base.ID,
			EyeCatchImageID: eyeCatchImageID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to update series eye catch image", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
		}
	}
	creators, creatorCredits, err := s.syncSeriesCredits(txCtx, tenant.ID, base.ID, creditsToLink, false)
	if err != nil {
		return nil, err
	}
	genres, err := s.syncSeriesGenres(txCtx, tenant.ID, base.ID, genresToLink, false)
	if err != nil {
		return nil, err
	}
	tags, err := s.syncSeriesTags(txCtx, tenant.ID, base.ID, tagsToLink, false)
	if err != nil {
		return nil, err
	}
	if err := catalogindex.Queue(txCtx, s.queriesFor(txCtx), tenant.ID, catalogindex.SeriesRef(base.ID), catalogindex.LabelRef(labelID.UUID)); err != nil {
		return nil, s.internalDBError(ctx, "failed to queue the search index sync for the created series", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
	}
	// The drop is recorded in the transaction that publishes the series, so a
	// rollback takes it back and a crash after the commit still owes it.
	var owed revalidate.Owed
	if publishedAt.Valid && !publishedAt.Time.After(time.Now().UTC()) {
		owed, err = s.recordRevalidation(txCtx, tenant.ID, seriesRevalidateTags(tenant.ID.String(), base.PublicID))
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the created series", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
		}
	}
	if sessionCtx, ok := rpcmiddleware.SessionContextFromContext(ctx); ok {
		if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "series_created",
			TargetType:  "series",
			TargetID:    base.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			ClientIP:    clientip.FromContext(txCtx),
		}); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create series", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
	}
	s.reval.Send(ctx, owed)
	created, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenant.ID, ID: base.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get created series", err, "tenant_id", tenant.ID.String(), "series_id", base.ID.String())
	}
	series, err := protomapper.SeriesFromGetSeriesByIDForTenantRow(created)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", created.PublicID)
	}
	if created.EyeCatchImageID.Valid {
		variantsByImageID, variantErr := s.ownerImageVariants(ctx, seriesImages, tenant.ID, []uuid.UUID{created.EyeCatchImageID.UUID})
		if variantErr != nil {
			return nil, variantErr
		}
		series.EyeCatchImageVariants = variantsByImageID[created.EyeCatchImageID.UUID]
	}
	series.Creators = creators
	series.Genres = genres
	series.Tags = tags
	commentMode, err := protomapper.CommentModeOverrideFromStored(created.CommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", created.PublicID)
	}
	readingDirection, spreadStartIndex, err := protomapper.SeriesReadingLayoutFromStored(created.ReadingDirection, created.SpreadStartIndex)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", created.PublicID)
	}
	savedPurchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideFromStored(created.PurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "series holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", created.PublicID)
	}
	translations, err := s.seriesTranslations(ctx, tenant.ID, base.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.CreateSeriesResponse{
		Series:               series,
		CommentMode:          commentMode,
		ReadingDirection:     readingDirection,
		SpreadStartIndex:     spreadStartIndex,
		CreatorCredits:       creatorCredits,
		PurchaseAvailability: savedPurchaseAvailability,
		Translations:         translations,
		Revision:             created.Revision,
	}, nil
}

func (s *adminServer) UpdateSeries(
	ctx context.Context,
	req *publiraadminv1.UpdateSeriesRequest,
) (*publiraadminv1.UpdateSeriesResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	req, writes, err := applyUpdateSeriesMask(req)
	if err != nil {
		return nil, err
	}
	var title string
	if writes.title {
		title, err = normalizeCatalogLine(req.Title, "title")
		if err != nil {
			return nil, err
		}
	}
	if err := refuseTextOverBound(req.GetSynopsis(), maxCatalogProseRunes, "synopsis"); err != nil {
		return nil, err
	}
	translationLocale, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if req.GetReadingPeriodHours() < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "reading_period_hours must be greater than or equal to 0")
	}
	if req.GetRentalPeriodHours() < 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "rental_period_hours must be greater than or equal to 0")
	}
	if err := validateBundleDiscountPercent(req.GetBundleDiscountPercent()); err != nil {
		return nil, err
	}
	if req.ClearEyeCatchImage && len(req.EyeCatchImageData) > 0 {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("clear_eye_catch_image and eye_catch_image_data cannot be used together"), "eye_catch_image_data")
	}
	if req.ExpectedRevision < 0 {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("expected_revision must not be negative"), "expected_revision")
	}
	// An absent field normalizes to its default, which UpdateSeriesListing only
	// writes into a series that has no listing row yet.
	listingMetadata, err := normalizeSeriesListingMetadata(req.GetStatus(), req.GetWeeklySchedule().GetWeekdays(), req.GetAgeRating(), req.GetCommentMode(), req.GetReadingDirection(), req.SpreadStartIndex)
	if err != nil {
		return nil, err
	}
	eyeCatchVariants, err := s.eyeCatchVariants(ctx, tenant.ID, req.EyeCatchImageData, req.EyeCatchImageContentType)
	if err != nil {
		return nil, err
	}
	publishedAt, err := parsePublishedAtOrZero(req.PublishedAt)
	if err != nil {
		return nil, err
	}
	if !publishedAt.Valid && req.IsPublished {
		publishedAt = sql.NullTime{Time: time.Now().UTC(), Valid: true}
	}
	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}
	current, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenant.ID, ID: seriesID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to get series for update", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	availability := current.Availability
	if req.Availability != nil {
		availability, err = protomapper.SeriesSurfaceAvailabilityToStored(req.GetAvailability())
		if err != nil {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "availability")
		}
	}
	purchaseAvailability := current.PurchaseAvailability
	if req.PurchaseAvailability != nil {
		purchaseAvailability, err = protomapper.SurfaceAvailabilityOverrideToStored(req.GetPurchaseAvailability())
		if err != nil {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "purchase_availability")
		}
	}
	if !writes.publication {
		publishedAt = current.PublishedAt
	}
	labelID, err := s.labelIDArg(ctx, tenant.ID, req.LabelId)
	if err != nil {
		return nil, err
	}
	if !labelID.Valid && !writes.label {
		labelID = current.LabelID
	}
	var creditsToLink []creatorCredit
	if writes.credits {
		shares := make([]int32, len(req.CreatorCredits))
		for index, credit := range req.CreatorCredits {
			shares[index] = credit.GetShareBps()
		}
		if err := validateCreditShares(shares, "creator_credits"); err != nil {
			return nil, err
		}
		creditsToLink, err = s.resolveCreatorCredits(ctx, tenant.ID, creatorCreditPairs(req.CreatorCredits), "creator_credits")
		if err != nil {
			return nil, err
		}
		setCreatorCreditShares(creditsToLink, shares)
	}
	var genresToLink []dbmodels.ListGenresByIDsForTenantRow
	if writes.genres {
		genresToLink, err = s.resolveGenres(ctx, tenant.ID, req.GenreIds)
		if err != nil {
			return nil, err
		}
	}
	var tagsToLink []normalizedCatalogName
	if writes.tags {
		tagsToLink, err = normalizeTagNames(req.TagNames)
		if err != nil {
			return nil, err
		}
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update series transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))
	// Every value read from current above is the one the expected revision
	// stands for: a save committed since that read moved the revision, and
	// this one then matches no row.
	revision, err := s.queriesFor(txCtx).UpdateSeriesBase(txCtx, dbmodels.UpdateSeriesBaseParams{
		TenantID:             tenant.ID,
		ID:                   current.ID,
		LabelID:              labelID,
		Availability:         availability,
		PurchaseAvailability: purchaseAvailability,
		ExpectedRevision:     sql.NullInt64{Int64: req.ExpectedRevision, Valid: req.ExpectedRevision > 0},
	})
	if errors.Is(err, sql.ErrNoRows) {
		if req.ExpectedRevision > 0 {
			return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("the series was saved since this request read it"), rpcerrors.ReasonSeriesChanged)
		}
		return nil, connect.NewError(connect.CodeNotFound, "series not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
	}
	if writes.credits && !mayChangeCreditShares(ctx) {
		// Read after UpdateSeriesBase, whose row lock on the series keeps
		// another save from changing the shares between this read and the
		// rewrite below.
		storedCredits, err := s.seriesCreatorRows(txCtx, tenant.ID, []uuid.UUID{current.ID})
		if err != nil {
			return nil, err
		}
		stored := make(creditShares, len(storedCredits))
		for _, row := range storedCredits {
			stored[[2]uuid.UUID{row.CreatorID, row.RoleID.UUID}] = row.ShareBps
		}
		if err := refuseCreditShareChange(ctx, stored, requestedCreditShares(creditsToLink), "creator_credits"); err != nil {
			return nil, err
		}
	}
	var synopsis *string
	if req.Synopsis != nil {
		synopsis = new(storedSynopsis(req.GetSynopsis()))
	}
	switch {
	case writes.title:
		if err := s.upsertSeriesTranslation(txCtx, tenant.ID, current.ID, translationLocale, title, synopsis); err != nil {
			return nil, err
		}
	case synopsis != nil:
		written, err := s.queriesFor(txCtx).UpdateSeriesTranslationSynopsis(txCtx, dbmodels.UpdateSeriesTranslationSynopsisParams{
			Synopsis: *synopsis,
			TenantID: tenant.ID,
			SeriesID: current.ID,
			Locale:   translationLocale,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to write series synopsis", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String(), "locale", translationLocale)
		}
		if written == 0 {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the series has no translation in this locale yet, and one is written with its title"), "title")
		}
	}
	_, err = s.queriesFor(txCtx).UpdateSeriesListing(txCtx, dbmodels.UpdateSeriesListingParams{
		TenantID:                   tenant.ID,
		SeriesID:                   current.ID,
		ReadingPeriodHours:         sql.NullInt32{Int32: req.GetReadingPeriodHours(), Valid: req.GetReadingPeriodHours() > 0},
		RentalPeriodHours:          sql.NullInt32{Int32: req.GetRentalPeriodHours(), Valid: req.GetRentalPeriodHours() > 0},
		BundleDiscountPercent:      sql.NullInt32{Int32: req.GetBundleDiscountPercent(), Valid: req.GetBundleDiscountPercent() > 0},
		Status:                     listingMetadata.status,
		ScheduleWeekdays:           listingMetadata.scheduleWeekdays,
		AgeRating:                  listingMetadata.ageRating,
		CommentMode:                listingMetadata.commentMode,
		ReadingDirection:           listingMetadata.readingDirection,
		SpreadStartIndex:           listingMetadata.spreadStartIndex,
		WriteReadingPeriodHours:    req.ReadingPeriodHours != nil,
		WriteRentalPeriodHours:     req.RentalPeriodHours != nil,
		WriteBundleDiscountPercent: req.BundleDiscountPercent != nil,
		WriteStatus:                req.Status != nil,
		WriteScheduleWeekdays:      req.WeeklySchedule != nil,
		WriteAgeRating:             req.AgeRating != nil,
		WriteCommentMode:           req.CommentMode != nil,
		WriteReadingDirection:      req.ReadingDirection != nil,
		WriteSpreadStartIndex:      req.SpreadStartIndex != nil,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update series listing", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
	}
	var publication dbmodels.UpdateSeriesPublicationRow
	if writes.publication {
		publication, err = s.queriesFor(txCtx).UpdateSeriesPublication(txCtx, dbmodels.UpdateSeriesPublicationParams{
			TenantID:    tenant.ID,
			ID:          current.ID,
			PublishedAt: publishedAt,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update series publication", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
	}
	// The save that makes the series public announces the episodes published
	// while it was not, and owes the webhooks every episode it puts back on
	// the site, in place of the apply-series-publications job that would have
	// once a scheduled instant passed: the save marks the publication applied,
	// so the job no longer lists the series. The new dates ride this
	// transaction, ahead of the cache drop it records and of the events, which
	// carry them. The publication is named by when this save applied it,
	// unless the series was already public at an instant the job had yet to
	// apply: the save continues that publication, which the job names by its
	// instant. The job of the previous release may have announced it already
	// without marking it.
	if publication.AppliesPublication {
		if _, err := outbox.QueueSeriesPublicationAnnouncements(txCtx, s.queriesFor(txCtx), tenant.ID, current.ID); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the announcements of the series publication", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
		applied := publication.AppliedPublicationRevalidatedAt.Time
		if publication.ContinuesPublication {
			applied = publication.WithdrawnPublishedAt.Time
		}
		if err := tenantwebhooks.QueueSeriesPublished(txCtx, s.queriesFor(txCtx), tenant.ID, current.ID, applied); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the episode.published webhooks of the published series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
	}
	// The save that hides a public series takes every episode published in it
	// off the site with it. The publication it ends is named by when it was
	// applied, which differs each time the series is made public even with the
	// same instant, or by its instant while nothing has applied it yet.
	// UpdateSeriesBase above already holds the series row, so the statement
	// read the row it replaced rather than one a concurrent save had moved on
	// from.
	if publication.WithdrawsPublication {
		ended := publication.WithdrawnPublishedAt.Time
		if publication.WithdrawnPublicationRevalidatedAt.Valid {
			ended = publication.WithdrawnPublicationRevalidatedAt.Time
		}
		if err := tenantwebhooks.QueueSeriesUnpublished(txCtx, s.queriesFor(txCtx), tenant.ID, current.ID, ended); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the episode.unpublished webhooks of the hidden series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
	}
	eyeCatchImageID := current.EyeCatchImageID
	if req.ClearEyeCatchImage {
		eyeCatchImageID = uuid.NullUUID{}
	} else if len(eyeCatchVariants) > 0 {
		newEyeCatchImageID, uploadErr := s.storeOptionalOwnerImage(txCtx, seriesImages, ownerImageRef(tenant, current.ID, current.PublicID), eyeCatchVariants)
		if uploadErr != nil {
			return nil, uploadErr
		}
		eyeCatchImageID = newEyeCatchImageID
	}
	if eyeCatchImageID != current.EyeCatchImageID {
		if err := s.queriesFor(txCtx).UpdateSeriesEyeCatchImageID(txCtx, dbmodels.UpdateSeriesEyeCatchImageIDParams{
			TenantID:        tenant.ID,
			ID:              current.ID,
			EyeCatchImageID: eyeCatchImageID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to update series eye catch image", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
	}
	var (
		creators       []*publirattypesv1.Creator
		creatorCredits []*publiraadminv1.SeriesCreatorCredit
		genres         []*publirattypesv1.Genre
		tags           []*publirattypesv1.Tag
	)
	if writes.credits {
		creators, creatorCredits, err = s.syncSeriesCredits(txCtx, tenant.ID, current.ID, creditsToLink, true)
	} else {
		var rows []dbmodels.ListSeriesCreatorsBySeriesIDsRow
		rows, err = s.seriesCreatorRows(txCtx, tenant.ID, []uuid.UUID{current.ID})
		creators, creatorCredits = seriesCreatorsFromRows(rows)[current.ID], seriesCreatorCreditsFromRows(rows)
	}
	if err != nil {
		return nil, err
	}
	if writes.genres {
		genres, err = s.syncSeriesGenres(txCtx, tenant.ID, current.ID, genresToLink, true)
	} else {
		var bySeriesID map[uuid.UUID][]*publirattypesv1.Genre
		bySeriesID, err = s.seriesGenresBySeriesIDs(txCtx, tenant.ID, []uuid.UUID{current.ID})
		genres = bySeriesID[current.ID]
	}
	if err != nil {
		return nil, err
	}
	if writes.tags {
		tags, err = s.syncSeriesTags(txCtx, tenant.ID, current.ID, tagsToLink, true)
	} else {
		var bySeriesID map[uuid.UUID][]*publirattypesv1.Tag
		bySeriesID, err = s.seriesTagsBySeriesIDs(txCtx, tenant.ID, []uuid.UUID{current.ID})
		tags = bySeriesID[current.ID]
	}
	if err != nil {
		return nil, err
	}
	// The label the series leaves and the one it joins are both published
	// through it.
	if err := catalogindex.Queue(txCtx, s.queriesFor(txCtx), tenant.ID, catalogindex.SeriesRef(current.ID), catalogindex.LabelRef(current.LabelID.UUID), catalogindex.LabelRef(labelID.UUID)); err != nil {
		return nil, s.internalDBError(ctx, "failed to queue the search index sync for the updated series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
	}
	var owed revalidate.Owed
	if current.IsPublished || (publishedAt.Valid && !publishedAt.Time.After(time.Now().UTC())) {
		owed, err = s.recordRevalidation(txCtx, tenant.ID, seriesRevalidateTags(tenant.ID.String(), current.PublicID))
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the updated series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
	}
	if sessionCtx, ok := rpcmiddleware.SessionContextFromContext(ctx); ok {
		action := "series_updated"
		if publication.AppliesPublication {
			action = "series_published"
		} else if publication.WithdrawsPublication {
			action = "series_unpublished"
		}
		if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      action,
			TargetType:  "series",
			TargetID:    current.PublicID,
			Outcome:     auditlog.OutcomeSuccess,
			ClientIP:    clientip.FromContext(txCtx),
		}); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
	}
	s.reval.Send(ctx, owed)
	updated, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenant.ID, ID: current.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get updated series", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
	}
	series, err := protomapper.SeriesFromGetSeriesByIDForTenantRow(updated)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", updated.PublicID)
	}
	if updated.EyeCatchImageID.Valid {
		variantsByImageID, variantErr := s.ownerImageVariants(ctx, seriesImages, tenant.ID, []uuid.UUID{updated.EyeCatchImageID.UUID})
		if variantErr != nil {
			return nil, variantErr
		}
		series.EyeCatchImageVariants = variantsByImageID[updated.EyeCatchImageID.UUID]
	}
	series.Creators = creators
	series.Genres = genres
	series.Tags = tags
	commentMode, err := protomapper.CommentModeOverrideFromStored(updated.CommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", updated.PublicID)
	}
	readingDirection, spreadStartIndex, err := protomapper.SeriesReadingLayoutFromStored(updated.ReadingDirection, updated.SpreadStartIndex)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", updated.PublicID)
	}
	savedPurchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideFromStored(updated.PurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "series holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", updated.PublicID)
	}
	translations, err := s.seriesTranslations(ctx, tenant.ID, current.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateSeriesResponse{
		Series:               series,
		CommentMode:          commentMode,
		ReadingDirection:     readingDirection,
		SpreadStartIndex:     spreadStartIndex,
		CreatorCredits:       creatorCredits,
		PurchaseAvailability: savedPurchaseAvailability,
		Translations:         translations,
		// The revision this save wrote, not the reread's: a save committed
		// since would pair its revision with the credits, genres, and tags
		// read inside this one, and a client saving those back over it
		// would not be refused.
		Revision: revision,
	}, nil
}

const (
	defaultSeriesPageSize = int32(20)
	maxSeriesPageSize     = int32(100)
)

// seriesPageRow is one row of an admin series page, shared by the descending
// and ascending keyset queries so the handler reads a single shape.
type seriesPageRow struct {
	id                     uuid.UUID
	publicID               string
	title                  string
	labelPublicID          sql.NullString
	labelName              sql.NullString
	synopsis               string
	readingPeriodHours     sql.NullInt32
	rentalPeriodHours      sql.NullInt32
	bundleDiscountPercent  sql.NullInt32
	status                 sql.NullString
	scheduleWeekdays       []int32
	ageRating              sql.NullString
	availability           string
	isPublished            bool
	publishedAt            sql.NullTime
	createdAt              time.Time
	eyeCatchImageID        uuid.NullUUID
	eyeCatchImageUpdatedAt sql.NullTime
}

func mapSeriesDescRows(rows []dbmodels.ListSeriesByTenantDescRow) []seriesPageRow {
	mapped := make([]seriesPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, seriesPageRow{
			id:                     row.ID,
			publicID:               row.PublicID,
			title:                  row.Title,
			labelPublicID:          row.LabelPublicID,
			labelName:              row.LabelName,
			synopsis:               row.Synopsis,
			readingPeriodHours:     row.ReadingPeriodHours,
			rentalPeriodHours:      row.RentalPeriodHours,
			bundleDiscountPercent:  row.BundleDiscountPercent,
			status:                 row.Status,
			scheduleWeekdays:       row.ScheduleWeekdays,
			ageRating:              row.AgeRating,
			availability:           row.Availability,
			isPublished:            row.IsPublished,
			publishedAt:            row.PublishedAt,
			createdAt:              row.CreatedAt,
			eyeCatchImageID:        row.EyeCatchImageID,
			eyeCatchImageUpdatedAt: row.EyeCatchImageUpdatedAt,
		})
	}
	return mapped
}

func mapSeriesAscRows(rows []dbmodels.ListSeriesByTenantAscRow) []seriesPageRow {
	mapped := make([]seriesPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, seriesPageRow{
			id:                     row.ID,
			publicID:               row.PublicID,
			title:                  row.Title,
			labelPublicID:          row.LabelPublicID,
			labelName:              row.LabelName,
			synopsis:               row.Synopsis,
			readingPeriodHours:     row.ReadingPeriodHours,
			rentalPeriodHours:      row.RentalPeriodHours,
			bundleDiscountPercent:  row.BundleDiscountPercent,
			status:                 row.Status,
			scheduleWeekdays:       row.ScheduleWeekdays,
			ageRating:              row.AgeRating,
			availability:           row.Availability,
			isPublished:            row.IsPublished,
			publishedAt:            row.PublishedAt,
			createdAt:              row.CreatedAt,
			eyeCatchImageID:        row.EyeCatchImageID,
			eyeCatchImageUpdatedAt: row.EyeCatchImageUpdatedAt,
		})
	}
	return mapped
}

// seriesPage runs the keyset query for one page. The list reads newest first, so
// a backward page is scanned by the ascending query and put back into display
// order by pagination.Page.
func (s *adminServer) seriesPage(
	ctx context.Context,
	tenantID uuid.UUID,
	filters seriesListFilters,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]seriesPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListSeriesByTenantAsc(ctx, dbmodels.ListSeriesByTenantAscParams{
			TenantID:        tenantID,
			Status:          filters.status,
			AgeRating:       filters.ageRating,
			LabelID:         filters.labelID,
			Query:           filters.query,
			QueryID:         filters.queryID,
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
		if err != nil {
			return nil, err
		}
		return mapSeriesAscRows(rows), nil
	}

	rows, err := queries.ListSeriesByTenantDesc(ctx, dbmodels.ListSeriesByTenantDescParams{
		TenantID:        tenantID,
		Status:          filters.status,
		AgeRating:       filters.ageRating,
		LabelID:         filters.labelID,
		Query:           filters.query,
		QueryID:         filters.queryID,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
	if err != nil {
		return nil, err
	}
	return mapSeriesDescRows(rows), nil
}

// seriesListFilters holds the optional classifications and the search text in
// the same shape the keyset queries accept. An unspecified enum means the
// editor has not narrowed that column, unlike a series write where it means the
// column default.
type seriesListFilters struct {
	ageRating sql.NullString
	labelID   uuid.NullUUID
	query     sql.NullString
	// queryID is query read as a primary key, unset when it is not one.
	queryID uuid.NullUUID
	status  sql.NullString
}

// key names the filtered list a cursor points into, so a token issued for
// another filter is refused.
func (filters seriesListFilters) key() pagination.ListKey {
	return pagination.NewListKey("created_at_desc").
		Value("status", filters.status.String).
		Value("age_rating", filters.ageRating.String).
		Value("label_id", filters.labelKey()).
		Value("query", filters.query.String)
}

// labelKey is the label filter as the list key spells it, empty when the list
// is not narrowed to one.
func (filters seriesListFilters) labelKey() string {
	if !filters.labelID.Valid {
		return ""
	}
	return filters.labelID.UUID.String()
}

func resolveSeriesListFilters(req *publiraadminv1.ListSeriesRequest) (seriesListFilters, error) {
	filters := seriesListFilters{}
	if req.Status != publirattypesv1.SeriesStatus_SERIES_STATUS_UNSPECIFIED {
		status, err := protomapper.SeriesStatusToStored(req.Status)
		if err != nil {
			return seriesListFilters{}, connect.NewError(connect.CodeInvalidArgument, "status is not supported")
		}
		filters.status = sql.NullString{String: status, Valid: true}
	}
	if req.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_UNSPECIFIED {
		ageRating, err := protomapper.SeriesAgeRatingToStored(req.AgeRating)
		if err != nil {
			return seriesListFilters{}, connect.NewError(connect.CodeInvalidArgument, "age_rating is not supported")
		}
		filters.ageRating = sql.NullString{String: ageRating, Valid: true}
	}
	labelID, err := recordIDArg(req.LabelId, "label_id")
	if err != nil {
		return seriesListFilters{}, err
	}
	if labelID != uuid.Nil {
		filters.labelID = uuid.NullUUID{UUID: labelID, Valid: true}
	}
	query := strings.TrimSpace(req.Query)
	if err := refuseTextOverBound(query, maxCatalogTitleRunes, "query"); err != nil {
		return seriesListFilters{}, err
	}
	filters.query = sql.NullString{String: query, Valid: query != ""}
	// The query is free text that may happen to be a series ID, so one that is
	// not an identifier is searched for as a title rather than refused.
	if id, err := uuid.Parse(query); err == nil {
		filters.queryID = uuid.NullUUID{UUID: id, Valid: true}
	}
	return filters, nil
}

func (s *adminServer) ListSeries(
	ctx context.Context,
	req *publiraadminv1.ListSeriesRequest,
) (*publiraadminv1.ListSeriesResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	filters, err := resolveSeriesListFilters(req)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultSeriesPageSize, maxSeriesPageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := filters.key()
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.seriesPage(ctx, tenant.ID, filters, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list series", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	items := make([]*publirattypesv1.Series, 0, len(rows))
	seriesIDs := make([]uuid.UUID, 0, len(rows))
	seriesImageIDs := make([]uuid.UUID, 0, len(rows))
	itemByID := make(map[uuid.UUID]*publirattypesv1.Series, len(rows))
	itemByImageID := make(map[uuid.UUID]*publirattypesv1.Series, len(rows))
	for _, row := range rows {
		item := &publirattypesv1.Series{
			Id:               row.id.String(),
			PublicId:         row.publicID,
			Title:            row.title,
			Synopsis:         row.synopsis,
			IsPublished:      row.isPublished,
			ScheduleWeekdays: protomapper.ScheduleWeekdaysFromStored(row.scheduleWeekdays),
		}
		if row.labelPublicID.Valid {
			item.Label = protomapper.Label(row.labelPublicID.String, row.labelName.String)
		}
		if row.readingPeriodHours.Valid {
			item.ReadingPeriodHours = row.readingPeriodHours.Int32
		}
		if row.rentalPeriodHours.Valid {
			item.RentalPeriodHours = row.rentalPeriodHours.Int32
		}
		item.BundleDiscountPercent = row.bundleDiscountPercent.Int32
		if row.status.Valid {
			status, statusErr := protomapper.SeriesStatusFromStored(row.status.String)
			if statusErr != nil {
				return nil, s.internalError(ctx, "series listing holds a value this build does not know", statusErr, "tenant_id", tenant.ID.String(), "series_public_id", row.publicID)
			}
			item.Status = status
		}
		if row.ageRating.Valid {
			ageRating, ageRatingErr := protomapper.SeriesAgeRatingFromStored(row.ageRating.String)
			if ageRatingErr != nil {
				return nil, s.internalError(ctx, "series listing holds a value this build does not know", ageRatingErr, "tenant_id", tenant.ID.String(), "series_public_id", row.publicID)
			}
			item.AgeRating = ageRating
		}
		availability, availabilityErr := protomapper.SurfaceAvailabilityFromStored(row.availability)
		if availabilityErr != nil {
			return nil, s.internalError(ctx, "series holds an availability this build does not know", availabilityErr, "tenant_id", tenant.ID.String(), "series_public_id", row.publicID)
		}
		item.Availability = availability
		if row.eyeCatchImageID.Valid {
			seriesImageIDs = append(seriesImageIDs, row.eyeCatchImageID.UUID)
			itemByImageID[row.eyeCatchImageID.UUID] = item
		}
		if row.eyeCatchImageUpdatedAt.Valid {
			item.EyeCatchImageUpdatedAt = row.eyeCatchImageUpdatedAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00")
		}
		if row.publishedAt.Valid {
			item.PublishedAt = row.publishedAt.Time.UTC().Format(time.RFC3339)
		}
		seriesIDs = append(seriesIDs, row.id)
		itemByID[row.id] = item
		items = append(items, item)
	}
	creatorsBySeriesID, err := s.seriesCreatorsBySeriesIDs(ctx, tenant.ID, seriesIDs)
	if err != nil {
		return nil, err
	}
	for seriesID, creators := range creatorsBySeriesID {
		if item, ok := itemByID[seriesID]; ok {
			item.Creators = creators
		}
	}
	genresBySeriesID, err := s.seriesGenresBySeriesIDs(ctx, tenant.ID, seriesIDs)
	if err != nil {
		return nil, err
	}
	for seriesID, genres := range genresBySeriesID {
		if item, ok := itemByID[seriesID]; ok {
			item.Genres = genres
		}
	}
	tagsBySeriesID, err := s.seriesTagsBySeriesIDs(ctx, tenant.ID, seriesIDs)
	if err != nil {
		return nil, err
	}
	for seriesID, tags := range tagsBySeriesID {
		if item, ok := itemByID[seriesID]; ok {
			item.Tags = tags
		}
	}
	eyeCatchVariantsByImageID, err := s.ownerImageVariants(ctx, seriesImages, tenant.ID, seriesImageIDs)
	if err != nil {
		return nil, err
	}
	for imageID, variants := range eyeCatchVariantsByImageID {
		if item, ok := itemByImageID[imageID]; ok {
			item.EyeCatchImageVariants = variants
		}
	}
	res := &publiraadminv1.ListSeriesResponse{
		Series: items,
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].createdAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.createdAt, last.id)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}

func (s *adminServer) GetSeries(
	ctx context.Context,
	req *publiraadminv1.GetSeriesRequest,
) (*publiraadminv1.GetSeriesResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	row, err := s.queriesFor(ctx).GetSeriesByPublicIDForTenant(ctx, dbmodels.GetSeriesByPublicIDForTenantParams{TenantID: tenant.ID, PublicID: req.PublicId})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to get series", err, "tenant_id", tenant.ID.String(), "series_public_id", req.PublicId)
	}
	creatorRows, err := s.seriesCreatorRows(ctx, tenant.ID, []uuid.UUID{row.ID})
	if err != nil {
		return nil, err
	}
	genresBySeriesID, err := s.seriesGenresBySeriesIDs(ctx, tenant.ID, []uuid.UUID{row.ID})
	if err != nil {
		return nil, err
	}
	tagsBySeriesID, err := s.seriesTagsBySeriesIDs(ctx, tenant.ID, []uuid.UUID{row.ID})
	if err != nil {
		return nil, err
	}
	series, err := protomapper.SeriesFromGetSeriesByPublicIDForTenantRow(row)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", row.PublicID)
	}
	if row.EyeCatchImageID.Valid {
		variantsByImageID, variantErr := s.ownerImageVariants(ctx, seriesImages, tenant.ID, []uuid.UUID{row.EyeCatchImageID.UUID})
		if variantErr != nil {
			return nil, variantErr
		}
		series.EyeCatchImageVariants = variantsByImageID[row.EyeCatchImageID.UUID]
	}
	series.Creators = seriesCreatorsFromRows(creatorRows)[row.ID]
	series.Genres = genresBySeriesID[row.ID]
	series.Tags = tagsBySeriesID[row.ID]
	commentMode, err := protomapper.CommentModeOverrideFromStored(row.CommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", row.PublicID)
	}
	readingDirection, spreadStartIndex, err := protomapper.SeriesReadingLayoutFromStored(row.ReadingDirection, row.SpreadStartIndex)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", row.PublicID)
	}
	purchaseAvailability, err := protomapper.SurfaceAvailabilityOverrideFromStored(row.PurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "series holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "series_public_id", row.PublicID)
	}
	translations, err := s.seriesTranslations(ctx, tenant.ID, row.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetSeriesResponse{
		Series:               series,
		CommentMode:          commentMode,
		ReadingDirection:     readingDirection,
		SpreadStartIndex:     spreadStartIndex,
		CreatorCredits:       seriesCreatorCreditsFromRows(creatorRows),
		PurchaseAvailability: purchaseAvailability,
		Translations:         translations,
		Revision:             row.Revision,
	}, nil
}

// validateBundleDiscountPercent refuses a bundle discount outside what a
// series stores: none, or a whole percent from 1 to 99, since a bundle that
// costs nothing would be no sale.
func validateBundleDiscountPercent(percent int32) error {
	if percent < 0 || percent > 99 {
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("bundle_discount_percent must be between 0 and 99"), "bundle_discount_percent")
	}
	return nil
}
