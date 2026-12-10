package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publishedseries"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultSeriesPageSize = int32(20)
	maxSeriesPageSize     = int32(100)
	defaultLabelPageSize  = int32(20)
	maxLabelPageSize      = int32(100)
	seriesInclusiveKey    = "inclusive"
	labelInclusiveKey     = "inclusive"
)

var seriesOrders = map[publirav1.SeriesOrder]publishedseries.Order{
	publirav1.SeriesOrder_SERIES_ORDER_UNSPECIFIED:            publishedseries.PublishedAtDesc,
	publirav1.SeriesOrder_SERIES_ORDER_PUBLISHED_AT_DESC:      publishedseries.PublishedAtDesc,
	publirav1.SeriesOrder_SERIES_ORDER_PUBLISHED_AT_ASC:       publishedseries.PublishedAtAsc,
	publirav1.SeriesOrder_SERIES_ORDER_TITLE_ASC:              publishedseries.TitleAsc,
	publirav1.SeriesOrder_SERIES_ORDER_TITLE_DESC:             publishedseries.TitleDesc,
	publirav1.SeriesOrder_SERIES_ORDER_LATEST_EPISODE_AT_DESC: publishedseries.LatestEpisodeAtDesc,
}

func resolveSeriesOrder(requested publirav1.SeriesOrder) (publishedseries.Order, error) {
	order, ok := seriesOrders[requested]
	if !ok {
		return publishedseries.Order{}, connect.NewError(connect.CodeInvalidArgument, "order is not supported")
	}
	return order, nil
}

// seriesCursorKeys is the decoded cursor, in the shape the keyset queries take.
type seriesCursorKeys struct {
	publishedAt     sql.NullTime
	title           sql.NullString
	latestEpisodeAt sql.NullTime
	id              uuid.NullUUID
	inclusive       bool
}

// seriesFilterRequest is the filter fields ListPublishedSeries and
// SearchPublishedSeries both take, read off either request.
type seriesFilterRequest struct {
	hasFreeEpisodes bool
	genrePublicID   string
	tagSlug         string
	status          publirattypesv1.SeriesStatus
	weekday         *int32
}

// resolveSeriesFilters turns the request's filter fields into what the query
// takes, and refuses the ones that name nothing.
//
// A genre or tag the tenant does not have is not_found rather than an empty
// list: the storefront asked for a page that does not exist, and answering with
// zero series would show the reader an empty genre instead of the 404 a deleted
// one deserves. Reading it through the tenant also keeps a foreign genre
// indistinguishable from one that was never there.
func (s *apiServer) resolveSeriesFilters(
	ctx context.Context,
	tenantID uuid.UUID,
	req seriesFilterRequest,
) (publishedseries.Filter, error) {
	filters := publishedseries.Filter{HasFreeEpisodes: req.hasFreeEpisodes}

	if req.genrePublicID != "" {
		if _, err := s.queriesFor(ctx).GetGenreIDByPublicIDForTenant(ctx, dbmodels.GetGenreIDByPublicIDForTenantParams{
			TenantID: tenantID,
			PublicID: req.genrePublicID,
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return publishedseries.Filter{}, connect.NewError(connect.CodeNotFound, "genre not found")
			}
			return publishedseries.Filter{}, s.internalDBError(ctx, "failed to resolve the genre filter", err, "tenant_id", tenantID.String())
		}
		filters.GenrePublicID = sql.NullString{String: req.genrePublicID, Valid: true}
	}

	if req.tagSlug != "" {
		if _, err := s.queriesFor(ctx).GetTagBySlugForTenant(ctx, dbmodels.GetTagBySlugForTenantParams{
			TenantID: tenantID,
			Slug:     req.tagSlug,
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return publishedseries.Filter{}, connect.NewError(connect.CodeNotFound, "tag not found")
			}
			return publishedseries.Filter{}, s.internalDBError(ctx, "failed to resolve the tag filter", err, "tenant_id", tenantID.String())
		}
		filters.TagSlug = sql.NullString{String: req.tagSlug, Valid: true}
	}

	// An unspecified status filters nothing. It is the one place the enum's
	// zero does not mean the column's default: a list nobody narrowed holds
	// every state, where a series nobody edited is running.
	if req.status != publirattypesv1.SeriesStatus_SERIES_STATUS_UNSPECIFIED {
		status, err := protomapper.SeriesStatusToStored(req.status)
		if err != nil {
			return publishedseries.Filter{}, connect.NewError(connect.CodeInvalidArgument, "status is not supported")
		}
		filters.Status = sql.NullString{String: status, Valid: true}
	}

	if req.weekday != nil {
		weekday := *req.weekday
		if weekday < 0 || weekday > 6 {
			return publishedseries.Filter{}, connect.NewError(connect.CodeInvalidArgument, "weekday must be an EXTRACT(DOW) number from 0 to 6")
		}
		filters.Weekday = sql.NullInt16{Int16: int16(weekday), Valid: true}
	}

	return filters, nil
}

// seriesBoundary is the row a token is built from: the display row, plus the
// sort value the keyset scan computed for it when the order has no column of
// its own. A list whose order is a column of series leaves latestEpisodeAt
// zero, because nothing reads it.
type seriesBoundary struct {
	row             dbmodels.ListActiveSeriesByIDsRow
	latestEpisodeAt time.Time
}

// The ListPublishedSeries cursor carries the list it was built for, then the
// sort keys of the query in order: the sorted column, then the id that breaks
// its ties. Token rules: proto/README.md.
func encodeSeriesCursor(
	direction pagination.Direction,
	order publishedseries.Order,
	filters publishedseries.Filter,
	locale string,
	boundary seriesBoundary,
) string {
	var sortValue string
	switch order.Column {
	case publishedseries.ColumnTitle:
		sortValue = boundary.row.Title
	case publishedseries.ColumnLatestEpisodeAt:
		sortValue = boundary.latestEpisodeAt.UTC().Format(time.RFC3339Nano)
	default:
		sortValue = boundary.row.PublishedAt.Time.UTC().Format(time.RFC3339Nano)
	}
	return pagination.Encode(direction, publishedseries.ListKeyIn(order, filters, locale), sortValue, boundary.row.ID.String())
}

// A recovery token includes the boundary once. That keeps the boundary row in
// the page when rows beyond it were deleted after the original token was issued.
func encodeSeriesRecoveryToken(direction pagination.Direction, order publishedseries.Order, filters publishedseries.Filter, locale string, keys seriesCursorKeys) string {
	var sortValue string
	switch order.Column {
	case publishedseries.ColumnTitle:
		sortValue = keys.title.String
	case publishedseries.ColumnLatestEpisodeAt:
		sortValue = keys.latestEpisodeAt.Time.UTC().Format(time.RFC3339Nano)
	default:
		sortValue = keys.publishedAt.Time.UTC().Format(time.RFC3339Nano)
	}
	return pagination.Encode(direction, publishedseries.ListKeyIn(order, filters, locale), sortValue, keys.id.UUID.String(), seriesInclusiveKey)
}

// decodeSeriesCursorKeys reads a token into the keyset the query compares
// against. A token built for another order or another filter, or for a title
// order in another locale, is rejected rather than reinterpreted: its keys
// point into a page that does not exist in the requested list.
func decodeSeriesCursorKeys(cursor pagination.Cursor, order publishedseries.Order, filters publishedseries.Filter, locale string) (seriesCursorKeys, error) {
	invalid := connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	if len(cursor.Keys) != 3 && len(cursor.Keys) != 4 {
		return seriesCursorKeys{}, invalid
	}
	inclusive := len(cursor.Keys) == 4
	if inclusive && cursor.Keys[3] != seriesInclusiveKey {
		return seriesCursorKeys{}, invalid
	}
	if cursor.Keys[0] != publishedseries.ListKeyIn(order, filters, locale) {
		return seriesCursorKeys{}, connect.NewError(connect.CodeInvalidArgument, "token was issued for another order or filter")
	}

	seriesID, err := uuid.Parse(cursor.Keys[2])
	if err != nil {
		return seriesCursorKeys{}, invalid
	}
	keys := seriesCursorKeys{id: uuid.NullUUID{UUID: seriesID, Valid: true}, inclusive: inclusive}

	if order.Column == publishedseries.ColumnTitle {
		keys.title = sql.NullString{String: cursor.Keys[1], Valid: true}
		return keys, nil
	}

	at, err := time.Parse(time.RFC3339Nano, cursor.Keys[1])
	if err != nil {
		return seriesCursorKeys{}, invalid
	}
	if order.Column == publishedseries.ColumnLatestEpisodeAt {
		keys.latestEpisodeAt = sql.NullTime{Time: at.UTC(), Valid: true}
		return keys, nil
	}
	keys.publishedAt = sql.NullTime{Time: at.UTC(), Valid: true}

	return keys, nil
}

// activeSeriesPage runs the keyset half of the page. `descending` is the
// direction actually scanned: the sort order and the page direction folded
// together.
func (s *apiServer) activeSeriesPage(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	order publishedseries.Order,
	filters publishedseries.Filter,
	descending bool,
	keys seriesCursorKeys,
	limit int32,
) ([]publishedseries.Row, error) {
	return publishedseries.Page(ctx, s.queriesFor(ctx), publishedseries.Scan{
		TenantID:   tenantID,
		Surface:    surface,
		Locale:     locale,
		Order:      order,
		Filter:     filters,
		Descending: descending,
		Keys: publishedseries.Keys{
			PublishedAt:     keys.publishedAt,
			Title:           keys.title,
			LatestEpisodeAt: keys.latestEpisodeAt,
			ID:              keys.id,
			Inclusive:       keys.inclusive,
		},
		Limit: limit,
	})
}

// activeSeriesRowsInOrder fetches the display rows for a page, titled in
// locale, and puts them back in the order the keyset query decided; the detail
// query is unordered.
func (s *apiServer) activeSeriesRowsInOrder(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	ids []uuid.UUID,
) ([]dbmodels.ListActiveSeriesByIDsRow, error) {
	if len(ids) == 0 {
		return nil, nil
	}

	rows, err := s.queriesFor(ctx).ListActiveSeriesByIDs(ctx, dbmodels.ListActiveSeriesByIDsParams{
		TenantID: tenantID,
		Surface:  surface,
		Locale:   locale,
		Ids:      ids,
	})
	if err != nil {
		return nil, err
	}

	byID := make(map[uuid.UUID]dbmodels.ListActiveSeriesByIDsRow, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}

	ordered := make([]dbmodels.ListActiveSeriesByIDsRow, 0, len(ids))
	for _, id := range ids {
		// A series unpublished between the two queries simply drops out.
		if row, ok := byID[id]; ok {
			ordered = append(ordered, row)
		}
	}

	return ordered, nil
}

type creatorJSON struct {
	ID                     string     `json:"id"`
	PublicID               string     `json:"public_id"`
	Name                   string     `json:"name"`
	RolePublicID           string     `json:"role_public_id"`
	RoleName               string     `json:"role_name"`
	ProfileText            string     `json:"profile_text"`
	IconImageID            *uuid.UUID `json:"icon_image_id"`
	IconImageFileSizeBytes int64      `json:"icon_image_file_size_bytes"`
	IconImageUpdatedAt     string     `json:"icon_image_updated_at"`
}

// creatorFromJSON rebuilds one credit of a series row. The credits arrive
// already in role priority order, so nothing here reorders them.
func creatorFromJSON(images protomapper.ImageOrigin, creator creatorJSON) *publirattypesv1.Creator {
	mapped := &publirattypesv1.Creator{
		Id:                     creator.ID,
		PublicId:               creator.PublicID,
		Name:                   creator.Name,
		ProfileText:            creator.ProfileText,
		IconImageFileSizeBytes: creator.IconImageFileSizeBytes,
		IconImageUpdatedAt:     creator.IconImageUpdatedAt,
	}
	if creator.IconImageID != nil {
		mapped.IconImageUrl = protomapper.CreatorIconURL(images, *creator.IconImageID)
	}
	// A credit written before roles existed carries none: the aggregate reads
	// null for both columns, and the field stays unset rather than naming an
	// empty role.
	if creator.RolePublicID != "" {
		mapped.Role = &publirattypesv1.CreatorRole{
			PublicId: creator.RolePublicID,
			Name:     creator.RoleName,
		}
	}
	return mapped
}

type genreJSON struct {
	PublicID string `json:"public_id"`
	Name     string `json:"name"`
	Locale   string `json:"locale"`
	Slug     string `json:"slug"`
}

type tagJSON struct {
	Name string `json:"name"`
	Slug string `json:"slug"`
}

// seriesGenresFromJSON and seriesTagsFromJSON read the classification the
// catalog queries collect per series. Both arrive already ordered — genres in
// the tenant's own order, tags by name — so a series presents them the same way
// wherever it is read.
func seriesGenresFromJSON(raw []byte) ([]*publirattypesv1.Genre, error) {
	rows := make([]genreJSON, 0)
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &rows); err != nil {
			return nil, err
		}
	}
	genres := make([]*publirattypesv1.Genre, 0, len(rows))
	for _, row := range rows {
		genres = append(genres, &publirattypesv1.Genre{PublicId: row.PublicID, Name: row.Name, Locale: row.Locale, Slug: row.Slug})
	}
	return genres, nil
}

func seriesTagsFromJSON(raw []byte) ([]*publirattypesv1.Tag, error) {
	rows := make([]tagJSON, 0)
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &rows); err != nil {
			return nil, err
		}
	}
	tags := make([]*publirattypesv1.Tag, 0, len(rows))
	for _, row := range rows {
		tags = append(tags, &publirattypesv1.Tag{Name: row.Name, Slug: row.Slug})
	}
	return tags, nil
}

type episodeJSON struct {
	ID                 string  `json:"id"`
	PublicID           string  `json:"public_id"`
	Title              string  `json:"title"`
	Locale             string  `json:"locale"`
	OrderIndex         int32   `json:"order_index"`
	Price              int32   `json:"price"`
	ReadingPeriodHours *int32  `json:"reading_period_hours"`
	RentalPrice        *int32  `json:"rental_price"`
	RentalPeriodHours  *int32  `json:"rental_period_hours"`
	Status             string  `json:"status"`
	ScheduledAt        *string `json:"scheduled_at"`
	PublishedAt        *string `json:"published_at"`
	// Resolved through the series and the tenant, so never empty.
	PurchaseAvailability string `json:"purchase_availability"`
	// The end of the free window open on the episode, and nil when none is.
	FreeUntil *time.Time `json:"free_until"`
	// The campaign open on the episode, and nil both when none is.
	CampaignPrice  *int32     `json:"campaign_price"`
	CampaignEndsAt *time.Time `json:"campaign_ends_at"`
}

func publishedSeriesFromRow(images protomapper.ImageOrigin, row dbmodels.ListActiveSeriesByIDsRow) (*publirattypesv1.Series, error) {
	item := &publirattypesv1.Series{
		Id:               row.ID.String(),
		PublicId:         row.PublicID,
		Title:            row.Title,
		Synopsis:         row.Synopsis,
		Locale:           row.TitleLocale,
		ScheduleWeekdays: protomapper.ScheduleWeekdaysFromStored(row.ScheduleWeekdays),
		FreeEpisodeCount: row.FreeEpisodeCount,
	}
	if row.Status.Valid {
		status, err := protomapper.SeriesStatusFromStored(row.Status.String)
		if err != nil {
			return nil, err
		}
		item.Status = status
	}
	if row.AgeRating.Valid {
		ageRating, err := protomapper.SeriesAgeRatingFromStored(row.AgeRating.String)
		if err != nil {
			return nil, err
		}
		item.AgeRating = ageRating
	}
	if row.EyeCatchImageUpdatedAt.Valid {
		item.EyeCatchImageUpdatedAt = row.EyeCatchImageUpdatedAt.Time.UTC().Format(time.RFC3339)
	}
	creators := make([]creatorJSON, 0)
	if len(row.Creators) > 0 {
		if err := json.Unmarshal(row.Creators, &creators); err != nil {
			return nil, err
		}
	}
	item.Creators = make([]*publirattypesv1.Creator, 0, len(creators))
	for _, creator := range creators {
		item.Creators = append(item.Creators, creatorFromJSON(images, creator))
	}
	genres, err := seriesGenresFromJSON(row.Genres)
	if err != nil {
		return nil, err
	}
	item.Genres = genres
	tags, err := seriesTagsFromJSON(row.Tags)
	if err != nil {
		return nil, err
	}
	item.Tags = tags

	if len(row.LabelInfo) > 0 && string(row.LabelInfo) != "{}" {
		var labelInfo map[string]any
		if err := json.Unmarshal(row.LabelInfo, &labelInfo); err == nil {
			if publicIDVal, ok := labelInfo["public_id"].(string); ok {
				label := &publirattypesv1.Label{
					PublicId: publicIDVal,
				}
				if nameVal, ok := labelInfo["name"].(string); ok {
					label.Name = nameVal
				}
				if eyeCatchImageUpdatedAtVal, ok := labelInfo["eye_catch_image_updated_at"].(string); ok {
					label.EyeCatchImageUpdatedAt = eyeCatchImageUpdatedAtVal
				}
				item.Label = label
			}
		}
	}

	return item, nil
}

func (s *apiServer) publishedSeriesItems(
	ctx context.Context,
	images protomapper.ImageOrigin,
	rows []dbmodels.ListActiveSeriesByIDsRow,
) ([]*publirattypesv1.Series, error) {
	items := make([]*publirattypesv1.Series, 0, len(rows))
	imageIDs := make([]uuid.UUID, 0)
	for _, row := range rows {
		item, err := publishedSeriesFromRow(images, row)
		if err != nil {
			return nil, s.internalError(ctx, "failed to read a published series", err, "series_id", row.ID.String())
		}
		if row.EyeCatchImageID.Valid {
			imageIDs = append(imageIDs, row.EyeCatchImageID.UUID)
		}
		items = append(items, item)
	}
	if len(imageIDs) == 0 {
		return items, nil
	}

	variantsByImageID, err := s.seriesEyeCatchVariantsByImageIDs(ctx, images, imageIDs)
	if err != nil {
		// Variants decorate the series; the page itself is still usable.
		slog.WarnContext(ctx, "eye catch variants unavailable", "error", err)
		return items, nil
	}
	for i, row := range rows {
		if row.EyeCatchImageID.Valid {
			if variants, ok := variantsByImageID[row.EyeCatchImageID.UUID]; ok {
				items[i].EyeCatchImageVariants = variants
			}
		}
	}
	return items, nil
}

func mapSeriesEyeCatchVariants(images protomapper.ImageOrigin, seriesImageID uuid.UUID, rows []dbmodels.ListSeriesImageVariantsByImageIDsRow) []*publirattypesv1.SeriesEyeCatchVariant {
	items := make([]*publirattypesv1.SeriesEyeCatchVariant, 0, len(rows))
	for _, row := range rows {
		items = append(items, &publirattypesv1.SeriesEyeCatchVariant{
			Label:         row.Label,
			VariantType:   row.VariantType,
			Url:           protomapper.EyeCatchVariantURL(images, "series", seriesImageID, row.VariantType, row.Width, row.ID),
			ContentType:   row.ContentType,
			Width:         row.Width,
			Height:        row.Height,
			FileSizeBytes: row.FileSizeBytes,
		})
	}
	return items
}

func (s *apiServer) seriesEyeCatchVariantsByImageIDs(
	ctx context.Context,
	images protomapper.ImageOrigin,
	imageIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant, error) {
	if len(imageIDs) == 0 {
		return map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant{}, nil
	}

	rows, err := s.queriesFor(ctx).ListSeriesImageVariantsByImageIDs(ctx, imageIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list series image variants", err, "image_count", len(imageIDs))
	}

	byImageID := make(map[uuid.UUID][]dbmodels.ListSeriesImageVariantsByImageIDsRow, len(imageIDs))
	for _, row := range rows {
		byImageID[row.SeriesImageID] = append(byImageID[row.SeriesImageID], row)
	}

	mapped := make(map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant, len(byImageID))
	for imageID, variants := range byImageID {
		mapped[imageID] = mapSeriesEyeCatchVariants(images, imageID, variants)
	}

	return mapped, nil
}

// fillEpisodeEyeCatches puts each episode's own eye-catch onto it, with one
// statement for all of them. An episode without one keeps both fields empty,
// and the client draws its series' eye-catch in its place — which is also
// what a failed read leaves, so it is logged rather than failing the page.
func (s *apiServer) fillEpisodeEyeCatches(ctx context.Context, images protomapper.ImageOrigin, tenantID uuid.UUID, episodes ...*publirattypesv1.Episode) error {
	if len(episodes) == 0 {
		return nil
	}
	ids, err := protomapper.EpisodeIDs(episodes)
	if err != nil {
		return s.internalError(ctx, "episode response carries an id that is not one", err, "tenant_id", tenantID.String())
	}
	rows, err := s.queriesFor(ctx).ListEpisodeEyeCatchVariantsByEpisodeIDs(ctx, dbmodels.ListEpisodeEyeCatchVariantsByEpisodeIDsParams{
		TenantID:   tenantID,
		EpisodeIds: ids,
	})
	if err != nil {
		slog.WarnContext(ctx, "episode eye catch variants unavailable", "error", err, "tenant_id", tenantID.String())
		return nil
	}
	protomapper.SetEpisodeEyeCatches(images, episodes, rows)
	return nil
}

// labelDisplay is the part of a label every public list puts on the wire.
// ListPublishedLabels and SearchPublishedLabels show a label the same way and
// differ only in what they sort and page by, so the display half is shared and
// the cursor half stays with each list.
type labelDisplay struct {
	publicID               string
	name                   string
	eyeCatchImageID        uuid.NullUUID
	eyeCatchImageUpdatedAt sql.NullTime
	publishedSeriesCount   int32
}

type labelPageRow struct {
	labelDisplay
	id        uuid.UUID
	createdAt time.Time
}

func labelPageFromDesc(row dbmodels.ListPublishedLabelsDescRow) labelPageRow {
	return labelPageRow{
		labelDisplay: labelDisplay{
			publicID:               row.PublicID,
			name:                   row.Name,
			eyeCatchImageID:        row.EyeCatchImageID,
			eyeCatchImageUpdatedAt: row.EyeCatchImageUpdatedAt,
			publishedSeriesCount:   row.PublishedSeriesCount,
		},
		id:        row.ID,
		createdAt: row.CreatedAt,
	}
}

func labelPageFromAsc(row dbmodels.ListPublishedLabelsAscRow) labelPageRow {
	return labelPageRow{
		labelDisplay: labelDisplay{
			publicID:               row.PublicID,
			name:                   row.Name,
			eyeCatchImageID:        row.EyeCatchImageID,
			eyeCatchImageUpdatedAt: row.EyeCatchImageUpdatedAt,
			publishedSeriesCount:   row.PublishedSeriesCount,
		},
		id:        row.ID,
		createdAt: row.CreatedAt,
	}
}

// labelItems maps label rows to the wire type and attaches every eye catch in
// one further query, so a page of labels costs two round trips whatever
// ordered it.
func (s *apiServer) labelItems(ctx context.Context, images protomapper.ImageOrigin, rows []labelDisplay) ([]*publirav1.PublishedLabel, error) {
	items := make([]*publirav1.PublishedLabel, 0, len(rows))
	imageIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		item := &publirav1.PublishedLabel{
			PublicId:             row.publicID,
			Name:                 row.name,
			PublishedSeriesCount: row.publishedSeriesCount,
		}
		if row.eyeCatchImageUpdatedAt.Valid {
			item.EyeCatchImageUpdatedAt = row.eyeCatchImageUpdatedAt.Time.UTC().Format(time.RFC3339)
		}
		if row.eyeCatchImageID.Valid {
			imageIDs = append(imageIDs, row.eyeCatchImageID.UUID)
		}
		items = append(items, item)
	}
	if len(imageIDs) == 0 {
		return items, nil
	}

	variantsByImageID, err := s.labelEyeCatchVariantsByImageIDs(ctx, images, imageIDs)
	if err != nil {
		return nil, err
	}
	for index, row := range rows {
		if !row.eyeCatchImageID.Valid {
			continue
		}
		if variants, ok := variantsByImageID[row.eyeCatchImageID.UUID]; ok {
			items[index].EyeCatchImageVariants = variants
		}
	}
	return items, nil
}

func toLabelPage[T any](rows []T, convert func(T) labelPageRow) []labelPageRow {
	page := make([]labelPageRow, len(rows))
	for index, row := range rows {
		page[index] = convert(row)
	}
	return page
}

// labelListKey names the label list a cursor points into. The order is fixed,
// so the only thing that tells two lists apart is the filter, and a list with
// it off keeps the plain token every label list has always carried.
func labelListKey(hasPublishedSeries bool) pagination.ListKey {
	return pagination.NewListKey("created_at_desc").Flag("has_published_series", hasPublishedSeries)
}

func (s *apiServer) labelPage(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	hasPublishedSeries bool,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]labelPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListPublishedLabelsAsc(ctx, dbmodels.ListPublishedLabelsAscParams{
			TenantID:           tenantID,
			Surface:            surface,
			HasPublishedSeries: hasPublishedSeries,
			CursorID:           uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive:    keys.Inclusive,
			CursorCreatedAt:    sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:              limit,
		})
		if err != nil {
			return nil, err
		}

		return toLabelPage(rows, labelPageFromAsc), nil
	}

	rows, err := queries.ListPublishedLabelsDesc(ctx, dbmodels.ListPublishedLabelsDescParams{
		TenantID:           tenantID,
		Surface:            surface,
		HasPublishedSeries: hasPublishedSeries,
		CursorID:           uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive:    keys.Inclusive,
		CursorCreatedAt:    sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:              limit,
	})
	if err != nil {
		return nil, err
	}

	return toLabelPage(rows, labelPageFromDesc), nil
}

func (s *apiServer) ListPublishedLabels(
	ctx context.Context,
	req *publirav1.ListPublishedLabelsRequest,
) (*publirav1.ListPublishedLabelsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultLabelPageSize, maxLabelPageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	hasPublishedSeries := req.HasPublishedSeries
	listKey := labelListKey(hasPublishedSeries)
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	rows, err := s.labelPage(ctx, tenant.ID, surface, hasPublishedSeries, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published labels", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	displays := make([]labelDisplay, 0, len(rows))
	for _, row := range rows {
		displays = append(displays, row.labelDisplay)
	}
	items, err := s.labelItems(ctx, images, displays)
	if err != nil {
		return nil, err
	}

	res := &publirav1.ListPublishedLabelsResponse{Labels: items}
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
	// An empty page means the boundary row was removed after the token was
	// issued. Hand back a token to where the client came from, so the only way
	// out is not to start over from the first page. A recovery token that comes
	// back empty means the boundary row is gone too: recover once, then leave
	// both tokens empty rather than bouncing the client between empty pages.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)

	return res, nil
}

func (s *apiServer) ListPublishedSeries(
	ctx context.Context,
	req *publirav1.ListPublishedSeriesRequest,
) (*publirav1.ListPublishedSeriesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	order, err := resolveSeriesOrder(req.Order)
	if err != nil {
		return nil, err
	}
	filters, err := s.resolveSeriesFilters(ctx, tenant.ID, seriesFilterRequest{
		hasFreeEpisodes: req.HasFreeEpisodes,
		genrePublicID:   req.GenrePublicId,
		tagSlug:         req.TagSlug,
		status:          req.Status,
		weekday:         req.Weekday,
	})
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultSeriesPageSize, maxSeriesPageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys seriesCursorKeys
	if !cursor.IsZero() {
		keys, err = decodeSeriesCursorKeys(cursor, order, filters, readerLocale)
		if err != nil {
			return nil, err
		}
	}
	// Walking back through the list runs against the sort order.
	descending := order.Descending != (cursor.Direction == pagination.Backward)
	// One id past the page: its presence is what says another page exists.
	pageRows, err := s.activeSeriesPage(ctx, tenant.ID, surface, readerLocale, order, filters, descending, keys, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published series", err, "tenant_id", tenant.ID.String())
	}
	pageRows, hasMore := pagination.Page(pageRows, limit, cursor.Direction)
	ids := make([]uuid.UUID, 0, len(pageRows))
	latestEpisodeAtByID := make(map[uuid.UUID]time.Time, len(pageRows))
	for _, pageRow := range pageRows {
		ids = append(ids, pageRow.ID)
		latestEpisodeAtByID[pageRow.ID] = pageRow.LatestEpisodeAt
	}
	rows, err := s.activeSeriesRowsInOrder(ctx, tenant.ID, surface, readerLocale, ids)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published series", err, "tenant_id", tenant.ID.String())
	}
	items, err := s.publishedSeriesItems(ctx, images, rows)
	if err != nil {
		return nil, err
	}

	res := &publirav1.ListPublishedSeriesResponse{Series: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			first := rows[0]
			res.PreviousToken = encodeSeriesCursor(pagination.Backward, order, filters, readerLocale, seriesBoundary{row: first, latestEpisodeAt: latestEpisodeAtByID[first.ID]})
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = encodeSeriesCursor(pagination.Forward, order, filters, readerLocale, seriesBoundary{row: last, latestEpisodeAt: latestEpisodeAtByID[last.ID]})
		}
	// An empty page means the boundary row was removed after the token was
	// issued. Hand back a token to where the client came from, so the only way
	// out is not to start over from the first page. A recovery token that comes
	// back empty means the boundary row is gone too: recover once, then leave
	// both tokens empty rather than bouncing the client between empty pages.
	case cursor.Direction == pagination.Forward && !keys.inclusive:
		res.PreviousToken = encodeSeriesRecoveryToken(pagination.Backward, order, filters, readerLocale, keys)
	case cursor.Direction == pagination.Backward && !keys.inclusive:
		res.NextToken = encodeSeriesRecoveryToken(pagination.Forward, order, filters, readerLocale, keys)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return res, nil
}

func (s *apiServer) GetSeriesDetail(
	ctx context.Context,
	req *publirav1.GetSeriesDetailRequest,
) (*publirav1.GetSeriesDetailResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	row, err := s.queriesFor(ctx).GetSeriesDetail(ctx, dbmodels.GetSeriesDetailParams{PublicID: req.PublicId, TenantID: tenant.ID, Surface: surface, Locale: readerLocale})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return nil, s.internalDBError(ctx, "failed to get series detail", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}
	if !row.IsPublished || !row.PublishedAt.Valid || row.PublishedAt.Time.After(time.Now()) {
		return nil, connect.NewError(connect.CodePermissionDenied, "series is not published")
	}

	creators := make([]creatorJSON, 0)
	if len(row.Creators) > 0 {
		if err := json.Unmarshal(row.Creators, &creators); err != nil {
			return nil, s.internalError(ctx, "failed to decode series detail creators", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
		}
	}
	episodes := make([]episodeJSON, 0)
	if len(row.Episodes) > 0 {
		if err := json.Unmarshal(row.Episodes, &episodes); err != nil {
			return nil, s.internalError(ctx, "failed to decode series detail episodes", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
		}
	}
	genres, err := seriesGenresFromJSON(row.Genres)
	if err != nil {
		return nil, s.internalError(ctx, "failed to decode series detail genres", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}
	tags, err := seriesTagsFromJSON(row.Tags)
	if err != nil {
		return nil, s.internalError(ctx, "failed to decode series detail tags", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}
	requiredMinimumAge, err := s.requiredMinimumAgeForSeries(ctx, tenant.ID, row.AgeRating)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve the tenant age rule for a series", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}
	storedCommentMode, err := s.effectiveCommentMode(ctx, tenant.ID, row.CommentMode)
	if err != nil {
		return nil, err
	}
	// The resolved mode, so the page that asks whether to offer a comment
	// section gets one answer instead of the two it would have to combine.
	commentMode, err := protomapper.CommentModeFromStored(storedCommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "series comment mode is not a supported mode", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}
	rating, err := s.queriesFor(ctx).GetSeriesRating(ctx, dbmodels.GetSeriesRatingParams{
		TenantID: tenant.ID,
		SeriesID: row.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get the series rating", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}

	res := &publirav1.GetSeriesDetailResponse{
		RequiredMinimumAge: int32(requiredMinimumAge),
		CommentMode:        commentMode,
		PublishedLocales:   row.PublishedLocales,
		Series: &publirattypesv1.Series{
			Id:               row.ID.String(),
			PublicId:         row.PublicID,
			Title:            row.Title,
			Synopsis:         row.Synopsis,
			Locale:           row.TitleLocale,
			ScheduleWeekdays: protomapper.ScheduleWeekdaysFromStored(row.ScheduleWeekdays),
			FreeEpisodeCount: row.FreeEpisodeCount,
			Genres:           genres,
			Tags:             tags,
			RatingAverage:    rating.RatingAverage,
			RatingCount:      rating.RatingCount,
		},
		Episodes: make([]*publirattypesv1.Episode, 0, len(episodes)),
	}
	if row.Status.Valid {
		status, statusErr := protomapper.SeriesStatusFromStored(row.Status.String)
		if statusErr != nil {
			return nil, s.internalError(ctx, "series listing holds a value this build does not know", statusErr, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
		}
		res.Series.Status = status
	}
	if row.AgeRating.Valid {
		ageRating, ageRatingErr := protomapper.SeriesAgeRatingFromStored(row.AgeRating.String)
		if ageRatingErr != nil {
			return nil, s.internalError(ctx, "series listing holds a value this build does not know", ageRatingErr, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
		}
		res.Series.AgeRating = ageRating
	}
	if row.EyeCatchImageUpdatedAt.Valid {
		res.Series.EyeCatchImageUpdatedAt = row.EyeCatchImageUpdatedAt.Time.UTC().Format(time.RFC3339)
	}

	// Fill in the label.
	if row.LabelPublicID.Valid && row.LabelName.Valid {
		label := &publirattypesv1.Label{
			PublicId: row.LabelPublicID.String,
			Name:     row.LabelName.String,
		}

		res.Series.Label = label
	}
	if row.EyeCatchImageID.Valid {
		variants, err := s.seriesEyeCatchVariantsByImageIDs(ctx, images, []uuid.UUID{row.EyeCatchImageID.UUID})
		if err == nil && len(variants) > 0 {
			if imageVariants, ok := variants[row.EyeCatchImageID.UUID]; ok {
				res.Series.EyeCatchImageVariants = imageVariants
			}
		}
	}

	res.Series.Creators = make([]*publirattypesv1.Creator, 0, len(creators))
	for _, creator := range creators {
		res.Series.Creators = append(res.Series.Creators, creatorFromJSON(images, creator))
	}
	for _, episode := range episodes {
		item := &publirattypesv1.Episode{
			Id:         episode.ID,
			PublicId:   episode.PublicID,
			Title:      episode.Title,
			Locale:     episode.Locale,
			OrderIndex: episode.OrderIndex,
			Price:      episode.Price,
			Status:     episode.Status,
		}
		if episode.ReadingPeriodHours != nil {
			item.ReadingPeriodHours = *episode.ReadingPeriodHours
		}
		if episode.RentalPrice != nil && episode.RentalPeriodHours != nil {
			item.RentalPrice = *episode.RentalPrice
			item.RentalPeriodHours = *episode.RentalPeriodHours
		}
		if episode.ScheduledAt != nil {
			item.ScheduledAt = *episode.ScheduledAt
		}
		if episode.PublishedAt != nil {
			item.PublishedAt = *episode.PublishedAt
		}
		purchaseAvailability, purchaseErr := protomapper.SurfaceAvailabilityFromStored(episode.PurchaseAvailability)
		if purchaseErr != nil {
			return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", purchaseErr, "tenant_id", tenant.ID.String(), "episode_public_id", episode.PublicID)
		}
		item.PurchaseAvailability = purchaseAvailability
		if episode.FreeUntil != nil {
			item.FreeUntil = episode.FreeUntil.UTC().Format(time.RFC3339)
		}
		if episode.CampaignPrice != nil && episode.CampaignEndsAt != nil {
			item.CampaignPrice = *episode.CampaignPrice
			item.CampaignEndsAt = episode.CampaignEndsAt.UTC().Format(time.RFC3339)
		}
		res.Episodes = append(res.Episodes, item)
	}

	waitFree, offersWaitFree, err := s.seriesWaitFreeRule(ctx, tenant.ID, row.ID)
	if err != nil {
		return nil, err
	}
	if offersWaitFree {
		episodeIDs := make([]string, 0, len(res.Episodes))
		for _, episode := range res.Episodes {
			episodeIDs = append(episodeIDs, episode.Id)
		}
		res.WaitFree = waitFreeRuleFor(waitFree, episodeIDs)
	}
	if err := s.fillEpisodeEyeCatches(ctx, images, tenant.ID, res.Episodes...); err != nil {
		return nil, err
	}
	if res.Volumes, err = s.seriesVolumes(ctx, images, tenant.ID, row.ID, surface, res.Episodes); err != nil {
		return nil, err
	}
	coins, err := s.tenantCoinOffer(ctx, tenant.ID, readerLocale)
	if err != nil {
		return nil, err
	}
	for _, episode := range res.Episodes {
		setEpisodeCoinPrices(episode, coins)
	}

	return res, nil
}

func (s *apiServer) GetEpisodeDetail(
	ctx context.Context,
	req *publirav1.GetEpisodeDetailRequest,
) (*publirav1.GetEpisodeDetailResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	row, err := s.queriesFor(ctx).GetPublishedEpisodeForTenant(ctx, dbmodels.GetPublishedEpisodeForTenantParams{TenantID: tenant.ID, PublicID: publicIDKey(req.PublicId), Surface: surface, Locale: readerLocale})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode detail", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}

	// How old this series makes a reader be, decided before anything about the
	// reader in front of it is known. It is 0 for every series the tenant's
	// rule does not cover, which is the ordinary read and costs no extra query.
	requiredMinimumAge, err := s.requiredMinimumAgeForSeries(ctx, tenant.ID, row.SeriesAgeRating)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve the tenant age rule for a series", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}

	access := publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED
	entitlementSource := publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_UNSPECIFIED
	includeImages := false
	mediaToken := ""
	// A priced episode whose free window is open is as public as one that costs
	// nothing: published_free_episodes answers both, so the body, the token,
	// and the access state below follow one condition.
	freeToEveryone := row.IsFree

	// The session is resolved before any of that is acted on, because the age
	// rule reads the birth date off it even for a body that costs nothing.
	var reader dbmodels.User
	hasReader := false
	if _, hasBearer := auth.BearerTokenFromHeader(rpcmiddleware.RequestHeader(ctx)); hasBearer {
		// Optional auth: an invalid session reads as a guest. The RPC fails on
		// Internal only where the session is what gates the body — a paid
		// episode, or one the tenant's age rule covers — because a body that is
		// free and unrated must stay readable when attribution breaks.
		session, authErr := s.authenticateAccessToken(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
		if authErr != nil {
			if (!freeToEveryone || requiredMinimumAge > 0) && connect.CodeOf(authErr) == connect.CodeInternal {
				return nil, authErr
			}
			// A gated body stays closed and the view stays anonymous; log for operational tracing.
			slog.InfoContext(ctx, "episode detail: bearer session rejected, continuing without it",
				"tenant_id", tenant.ID,
				"episode_public_id", req.PublicId,
				"code", connect.CodeOf(authErr).String(),
			)
		} else {
			reader = session.User
			hasReader = true
		}
	}

	// The age rule outranks the price. A reader it stops is stopped whether the
	// body is free, priced, or already bought, so it is answered first and the
	// three states below are never reached.
	clearsAgeGate, err := s.readerClearsMinimumAge(ctx, tenant, requiredMinimumAge, reader.BirthDate)
	if err != nil {
		return nil, s.internalError(ctx, "failed to check the reader against the tenant age rule", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}

	switch {
	case !clearsAgeGate:
		// Withheld the way a locked body is: no images, and no token to fetch
		// them with.
		access = publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED
	case freeToEveryone:
		access = publirav1.EpisodeAccess_EPISODE_ACCESS_FREE
		includeImages = true
		token, tokenErr := s.freeBodyMediaToken(tenant, row.ID, requiredMinimumAge, reader)
		if tokenErr != nil {
			s.logger.ErrorContext(ctx, "failed to issue free episode media token",
				"tenant_id", tenant.ID.String(),
				"episode_public_id", req.PublicId,
				"error", tokenErr,
			)
			return nil, connect.NewError(connect.CodeInternal, "internal server error")
		}
		mediaToken = token
	case hasReader:
		grantKind, grantErr := s.queriesFor(ctx).GetEpisodeEntitlementSource(ctx, dbmodels.GetEpisodeEntitlementSourceParams{
			TenantID:  tenant.ID,
			UserID:    reader.ID,
			EpisodeID: row.ID,
		})
		if grantErr != nil && !errors.Is(grantErr, sql.ErrNoRows) {
			return nil, s.internalDBError(ctx, "failed to check episode content access", grantErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
		}
		if grantErr == nil {
			source, sourceErr := episodeEntitlementSourceFromGrantKind(grantKind)
			if sourceErr != nil {
				return nil, s.internalError(ctx, "episode grant holds a kind this build does not know", sourceErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
			}
			access = publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED
			entitlementSource = source
			includeImages = true
			// The reader fetches these images from image-server with an
			// <img>, which cannot carry the bearer this RPC was called
			// with. The token below is what makes that request identify
			// the same reader; image-server still checks the grant.
			token, _, tokenErr := s.tokens.IssueMediaToken(
				reader.PublicID,
				tenant.ID.String(),
				row.ID.String(),
				reader.CredentialsVersion,
				time.Now(),
			)
			if tokenErr != nil {
				s.logger.ErrorContext(ctx, "failed to issue episode media token",
					"tenant_id", tenant.ID.String(),
					"episode_public_id", req.PublicId,
					"error", tokenErr,
				)
				return nil, connect.NewError(connect.CodeInternal, "internal server error")
			}
			mediaToken = token
		}
	}

	series, err := protomapper.SeriesFromGetPublishedEpisodeForTenantRow(row)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}
	if row.SeriesEyeCatchImageID.Valid {
		// The artwork only decorates the neighbour links; the helper has logged
		// a failed lookup, and the episode is answered without it.
		variants, variantsErr := s.seriesEyeCatchVariantsByImageIDs(ctx, images, []uuid.UUID{row.SeriesEyeCatchImageID.UUID})
		if variantsErr == nil {
			series.EyeCatchImageVariants = variants[row.SeriesEyeCatchImageID.UUID]
		}
	}
	neighborRows, err := s.publishedEpisodeNeighborRows(ctx, tenant.ID, surface, readerLocale, row)
	if err != nil {
		return nil, err
	}
	nextFreeRow, hasNextFree, err := s.nextPublishedFreeEpisodeRow(ctx, tenant.ID, surface, readerLocale, row)
	if err != nil {
		return nil, err
	}
	// The episode and every episode it links to are credited in one read.
	// Every episode carries its own credits, so a series whose artist changed
	// part way through credits the next episode differently from this one, and
	// a link that named this episode's team would be wrong.
	episodeIDs := make([]uuid.UUID, 0, len(neighborRows)+2)
	episodeIDs = append(episodeIDs, row.ID)
	for _, neighborRow := range neighborRows {
		episodeIDs = append(episodeIDs, neighborRow.ID)
	}
	if hasNextFree {
		episodeIDs = append(episodeIDs, nextFreeRow.ID)
	}
	creditsByEpisodeID, err := s.episodeCreditsByEpisodeIDs(ctx, images, tenant.ID, episodeIDs)
	if err != nil {
		return nil, err
	}
	previousEpisode, nextEpisode, err := episodeNeighborsFromRows(neighborRows, creditsByEpisodeID)
	if err != nil {
		return nil, s.internalError(ctx, "episode neighbour holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}
	var nextFreeEpisode *publirav1.EpisodeNeighbor
	if hasNextFree {
		nextFreeEpisode, err = episodeNeighborFromNextFreeRow(nextFreeRow, creditsByEpisodeID)
		if err != nil {
			return nil, s.internalError(ctx, "next free episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
		}
	}

	episode := protomapper.EpisodeFromGetPublishedEpisodeForTenantRow(row)
	episode.Creators = creditsByEpisodeID[row.ID]
	if err := protomapper.SetResolvedReadingLayout(episode, protomapper.StoredReadingLayout{
		ReadingDirection:       row.ReadingDirection,
		SpreadStartIndex:       row.SpreadStartIndex,
		SeriesReadingDirection: row.SeriesReadingDirection,
		SeriesSpreadStartIndex: row.SeriesSpreadStartIndex,
	}); err != nil {
		return nil, s.internalError(ctx, "episode layout holds a value this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}
	episode.PurchaseAvailability, err = protomapper.SurfaceAvailabilityFromStored(row.PurchaseAvailability)
	if err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
	}
	res := &publirav1.GetEpisodeDetailResponse{
		Episode:           episode,
		Series:            series,
		Images:            make([]*publirattypesv1.EpisodeImage, 0),
		Access:            access,
		PreviousEpisode:   previousEpisode,
		NextEpisode:       nextEpisode,
		EntitlementSource: entitlementSource,
		PreviewImages:     make([]*publirattypesv1.EpisodeImage, 0),
		NextFreeEpisode:   nextFreeEpisode,
		PublishedLocales:  row.PublishedLocales,
		PreviewPages:      make([]*publirattypesv1.EpisodeImage, 0),
	}
	res.FreeUntil = episode.FreeUntil
	if includeImages {
		pages, listErr := s.queriesFor(ctx).ListEpisodeImagesByEpisodeID(ctx, row.ID)
		if listErr != nil {
			return nil, s.internalDBError(ctx, "failed to list episode images", listErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
		}
		res.Images = make([]*publirattypesv1.EpisodeImage, 0, len(pages))
		for _, page := range pages {
			mapped := protomapper.EpisodeImageFromEpisodeImage(images, page)
			mapped.ImageUrl = auth.WithMediaTokenQuery(mapped.ImageUrl, mediaToken)
			res.Images = append(res.Images, mapped)
		}
	}
	// A withheld body is answered with the preview of its opening pages, a
	// rating the tenant's rule covers included: the rendition is unreadable by
	// construction, so it is what any reader may hold in the body's place.
	if access == publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED || access == publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
		previews, listErr := s.queriesFor(ctx).ListEpisodePreviewImagesByEpisodeID(ctx, dbmodels.ListEpisodePreviewImagesByEpisodeIDParams{
			EpisodeID: row.ID,
			PageCount: imageproc.EpisodePreviewPageCount,
		})
		if listErr != nil {
			return nil, s.internalDBError(ctx, "failed to list episode preview images", listErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
		}
		res.PreviewImages = make([]*publirattypesv1.EpisodeImage, 0, len(previews))
		for _, preview := range previews {
			res.PreviewImages = append(res.PreviewImages, protomapper.EpisodePreviewImageFromRow(images, preview))
		}
	}
	// The pages a locked episode opens as a preview are served the way a free
	// body is, and carry the token a free body would: a reader the age rule
	// stopped is AGE_RESTRICTED and never reaches here, so the token is the
	// shared one unless the rule covers the series, and then the reader's own.
	if access == publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED && row.Price > 0 && row.PreviewPageCount > 0 {
		pages, listErr := s.queriesFor(ctx).ListEpisodePreviewPagesByEpisodeID(ctx, row.ID)
		if listErr != nil {
			return nil, s.internalDBError(ctx, "failed to list episode preview pages", listErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
		}
		if len(pages) > 0 {
			token, tokenErr := s.freeBodyMediaToken(tenant, row.ID, requiredMinimumAge, reader)
			if tokenErr != nil {
				return nil, s.internalError(ctx, "failed to issue episode preview media token", tokenErr, "tenant_id", tenant.ID.String(), "episode_public_id", req.PublicId)
			}
			res.PreviewPages = make([]*publirattypesv1.EpisodeImage, 0, len(pages))
			for _, page := range pages {
				mapped := protomapper.EpisodeImageFromEpisodeImage(images, dbmodels.ListEpisodeImagesByEpisodeIDRow(page))
				mapped.ImageUrl = auth.WithMediaTokenQuery(mapped.ImageUrl, token)
				res.PreviewPages = append(res.PreviewPages, mapped)
			}
		}
	}
	if err := s.fillEpisodeEyeCatches(ctx, images, tenant.ID, episode); err != nil {
		return nil, err
	}
	coins, err := s.tenantCoinOffer(ctx, tenant.ID, readerLocale)
	if err != nil {
		return nil, err
	}
	setEpisodeCoinPrices(episode, coins)
	tipAmounts, err := s.tenantTipAmounts(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}
	res.TipAmounts = tipAmounts

	return res, nil
}

// episodeEntitlementSourceFromGrantKind maps an episode_grants kind to
// the reason GetEpisodeDetail and GetSeriesEpisodeAccess report beside
// EPISODE_ACCESS_ENTITLED.
func episodeEntitlementSourceFromGrantKind(kind string) (publirav1.EpisodeEntitlementSource, error) {
	switch kind {
	case "purchase":
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_PURCHASE, nil
	case "access_ticket":
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_ACCESS_TICKET, nil
	case episodeGrantKindCreator:
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_CREATOR, nil
	case "subscription":
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_SUBSCRIPTION, nil
	case "staff":
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_STAFF, nil
	default:
		return publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_UNSPECIFIED, fmt.Errorf("unknown episode grant kind %q", kind)
	}
}

// publishedEpisodeNeighborRows reads the published episodes either side of the
// given one in its series. A missing side is a missing row, so the result
// holds none, one, or two.
//
// It is a read of its own rather than more columns on the episode row, because
// each side is found by comparing against that row's own (order_index, id):
// the episode has to be in hand before the episodes around it can be asked
// for.
func (s *apiServer) publishedEpisodeNeighborRows(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	row dbmodels.GetPublishedEpisodeForTenantRow,
) ([]dbmodels.ListPublishedEpisodeNeighborsForTenantRow, error) {
	rows, err := s.queriesFor(ctx).ListPublishedEpisodeNeighborsForTenant(ctx, dbmodels.ListPublishedEpisodeNeighborsForTenantParams{
		TenantID:   tenantID,
		Surface:    surface,
		Locale:     locale,
		SeriesID:   row.SeriesID,
		OrderIndex: row.OrderIndex,
		EpisodeID:  row.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode neighbors", err, "tenant_id", tenantID.String(), "episode_public_id", row.PublicID)
	}
	return rows, nil
}

// nextPublishedFreeEpisodeRow reads the first published episode after the
// given one in its series whose body is public right now. The boolean is
// false when the rest of the series has none.
func (s *apiServer) nextPublishedFreeEpisodeRow(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	row dbmodels.GetPublishedEpisodeForTenantRow,
) (dbmodels.GetNextPublishedFreeEpisodeForTenantRow, bool, error) {
	next, err := s.queriesFor(ctx).GetNextPublishedFreeEpisodeForTenant(ctx, dbmodels.GetNextPublishedFreeEpisodeForTenantParams{
		TenantID:   tenantID,
		SeriesID:   row.SeriesID,
		OrderIndex: row.OrderIndex,
		EpisodeID:  row.ID,
		Surface:    surface,
		Locale:     locale,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.GetNextPublishedFreeEpisodeForTenantRow{}, false, nil
	}
	if err != nil {
		return dbmodels.GetNextPublishedFreeEpisodeForTenantRow{}, false, s.internalDBError(ctx, "failed to get the next free episode", err, "tenant_id", tenantID.String(), "episode_public_id", row.PublicID)
	}
	return next, true, nil
}

// episodeNeighborFromNextFreeRow puts the next free episode into the shape the
// response carries the links of an episode detail in. The query only finds an
// episode whose body is public, so it is free by construction.
func episodeNeighborFromNextFreeRow(
	row dbmodels.GetNextPublishedFreeEpisodeForTenantRow,
	creditsByEpisodeID map[uuid.UUID][]*publirattypesv1.Creator,
) (*publirav1.EpisodeNeighbor, error) {
	purchaseAvailability, err := protomapper.SurfaceAvailabilityFromStored(row.PurchaseAvailability)
	if err != nil {
		return nil, err
	}
	return &publirav1.EpisodeNeighbor{
		PublicId:             row.PublicID,
		Title:                row.Title,
		Locale:               row.TitleLocale,
		OrderIndex:           row.OrderIndex,
		Price:                row.Price,
		IsFree:               true,
		Creators:             creditsByEpisodeID[row.ID],
		PurchaseAvailability: purchaseAvailability,
	}, nil
}

// episodeNeighborsFromRows puts the neighbour rows into the shape the response
// carries them in: nil where the series ends. The view behind the campaign
// columns has a row with both or none, as SetEpisodeCampaign reads it.
func episodeNeighborsFromRows(
	rows []dbmodels.ListPublishedEpisodeNeighborsForTenantRow,
	creditsByEpisodeID map[uuid.UUID][]*publirattypesv1.Creator,
) (previous, next *publirav1.EpisodeNeighbor, err error) {
	for _, neighbor := range rows {
		purchaseAvailability, availabilityErr := protomapper.SurfaceAvailabilityFromStored(neighbor.PurchaseAvailability)
		if availabilityErr != nil {
			return nil, nil, availabilityErr
		}
		mapped := &publirav1.EpisodeNeighbor{
			PublicId:             neighbor.PublicID,
			Title:                neighbor.Title,
			Locale:               neighbor.TitleLocale,
			OrderIndex:           neighbor.OrderIndex,
			Price:                neighbor.Price,
			IsFree:               neighbor.IsFree,
			Creators:             creditsByEpisodeID[neighbor.ID],
			PurchaseAvailability: purchaseAvailability,
		}
		if neighbor.CampaignPrice.Valid && neighbor.CampaignEndsAt.Valid {
			mapped.CampaignPrice = neighbor.CampaignPrice.Int32
			mapped.CampaignEndsAt = neighbor.CampaignEndsAt.Time.UTC().Format(time.RFC3339)
		}
		if neighbor.Direction < 0 {
			previous = mapped
			continue
		}
		next = mapped
	}

	return previous, next, nil
}

// episodeCreditsByEpisodeIDs reads the credits of the given episodes, grouped
// by the episode they are on. Nothing falls back to the series: an episode
// answers with the credits it carries, which is what the bake at creation
// writes and what an edit on the episode changes.
func (s *apiServer) episodeCreditsByEpisodeIDs(
	ctx context.Context,
	images protomapper.ImageOrigin,
	tenantID uuid.UUID,
	episodeIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.Creator, error) {
	if len(episodeIDs) == 0 {
		return map[uuid.UUID][]*publirattypesv1.Creator{}, nil
	}
	rows, err := s.queriesFor(ctx).ListEpisodeCreatorsByEpisodeIDs(ctx, episodeIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode credits", err, "tenant_id", tenantID.String())
	}
	return protomapper.EpisodeCreditsByEpisodeID(images, rows), nil
}

// labelEyeCatchVariantsByImageIDs fetches the variants of the given label
// images.
func (s *apiServer) labelEyeCatchVariantsByImageIDs(
	ctx context.Context,
	images protomapper.ImageOrigin,
	imageIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant, error) {
	if len(imageIDs) == 0 {
		return map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant{}, nil
	}

	rows, err := s.queriesFor(ctx).ListLabelImageVariantsByImageIDs(ctx, imageIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list label image variants", err, "image_count", len(imageIDs))
	}

	byImageID := make(map[uuid.UUID][]dbmodels.ListLabelImageVariantsByImageIDsRow, len(imageIDs))
	for _, row := range rows {
		byImageID[row.LabelImageID] = append(byImageID[row.LabelImageID], row)
	}

	mapped := make(map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant, len(byImageID))
	for imageID, variants := range byImageID {
		items := make([]*publirattypesv1.SeriesEyeCatchVariant, 0, len(variants))
		for _, row := range variants {
			items = append(items, &publirattypesv1.SeriesEyeCatchVariant{
				Label:         row.Label,
				VariantType:   row.VariantType,
				Url:           protomapper.EyeCatchVariantURL(images, "labels", imageID, row.VariantType, row.Width, row.ID),
				ContentType:   row.ContentType,
				Width:         row.Width,
				Height:        row.Height,
				FileSizeBytes: row.FileSizeBytes,
			})
		}
		mapped[imageID] = items
	}

	return mapped, nil
}
