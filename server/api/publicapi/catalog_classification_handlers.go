package publicapi

import (
	"context"
	"database/sql"
	"strconv"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/contentranking"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

const (
	defaultGenrePageSize = int32(20)
	maxGenrePageSize     = int32(100)
	defaultTagPageSize   = int32(20)
	maxTagPageSize       = int32(100)
	// genreFeaturedSeriesLimit fills the 2×2 mosaic a genre's tile draws.
	genreFeaturedSeriesLimit = int32(4)
)

// publishedGenrePage runs the keyset query for one page, naming each genre in
// readerLocale. The list reads in the tenant's own order, so a backward page is
// scanned by the descending query and put back into display order by
// pagination.Page.
func (s *apiServer) publishedGenrePage(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	readerLocale string,
	keys pagination.CountUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.ListPublishedGenresByTenantAscRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListPublishedGenresByTenantAscParams{
		TenantID:           tenantID,
		Surface:            surface,
		Locale:             readerLocale,
		CursorID:           uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive:    keys.Inclusive,
		CursorDisplayOrder: sql.NullInt32{Int32: int32(keys.Count), Valid: keys.Valid},
		Limit:              limit,
	}
	if direction == pagination.Backward {
		descending, err := queries.ListPublishedGenresByTenantDesc(ctx, dbmodels.ListPublishedGenresByTenantDescParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListPublishedGenresByTenantAscRow, 0, len(descending))
		for _, row := range descending {
			rows = append(rows, dbmodels.ListPublishedGenresByTenantAscRow(row))
		}
		return rows, nil
	}

	return queries.ListPublishedGenresByTenantAsc(ctx, params)
}

// genreFeaturedSeries reads the covers of a whole page of genres in one query,
// each titled in locale.
// The weekly leaderboard orders them, since a daily one cut per genre is
// mostly empty and would reshuffle the tiles every day.
func (s *apiServer) genreFeaturedSeries(
	ctx context.Context,
	images protomapper.ImageOrigin,
	tenantID uuid.UUID,
	surface string,
	locale string,
	genres []dbmodels.ListPublishedGenresByTenantAscRow,
	includeAgeRated bool,
) (map[uuid.UUID][]*publirav1.PublishedGenreFeaturedSeries, error) {
	if len(genres) == 0 {
		return nil, nil
	}
	genreIDs := make([]uuid.UUID, 0, len(genres))
	for _, genre := range genres {
		genreIDs = append(genreIDs, genre.ID)
	}

	rows, err := s.queriesFor(ctx).ListGenreFeaturedSeries(ctx, dbmodels.ListGenreFeaturedSeriesParams{
		IncludeAgeRated: includeAgeRated,
		GenreIds:        genreIDs,
		TenantID:        tenantID,
		Surface:         surface,
		Locale:          locale,
		SeriesLimit:     genreFeaturedSeriesLimit,
		RankingKey:      contentranking.WeeklyRankingKey,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list genre featured series", err, "tenant_id", tenantID.String())
	}

	imageIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		if row.EyeCatchImageID.Valid {
			imageIDs = append(imageIDs, row.EyeCatchImageID.UUID)
		}
	}
	variantsByImageID, err := s.ownerImageVariants(ctx, seriesImages, images, tenantID, imageIDs)
	if err != nil {
		return nil, err
	}

	featured := make(map[uuid.UUID][]*publirav1.PublishedGenreFeaturedSeries, len(genres))
	for _, row := range rows {
		ageRating, err := protomapper.SeriesAgeRatingFromStored(row.AgeRating)
		if err != nil {
			return nil, s.internalError(ctx, "failed to map a featured series age rating", err, "tenant_id", tenantID.String())
		}
		series := &publirav1.PublishedGenreFeaturedSeries{
			PublicId:  row.PublicID,
			Title:     row.Title,
			Locale:    row.TitleLocale,
			AgeRating: ageRating,
		}
		if row.EyeCatchImageID.Valid {
			series.EyeCatchImageVariants = variantsByImageID[row.EyeCatchImageID.UUID]
		}
		featured[row.GenreID] = append(featured[row.GenreID], series)
	}
	return featured, nil
}

// ListPublishedGenres hands the storefront the classification a reader browses
// by: the tenant's genres, in the order the console put them in, each with how
// many of its series are published right now.
func (s *apiServer) ListPublishedGenres(
	ctx context.Context,
	req *publirav1.ListPublishedGenresRequest,
) (*publirav1.ListPublishedGenresResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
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
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultGenrePageSize, maxGenrePageSize)
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, pagination.DecodeInt32CountUUID)
	if err != nil {
		return nil, err
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.publishedGenrePage(ctx, tenant.ID, surface, readerLocale, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published genres", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	featured, err := s.genreFeaturedSeries(ctx, images, tenant.ID, surface, readerLocale, rows, req.IncludeAgeRatedFeaturedSeries)
	if err != nil {
		return nil, err
	}
	imageIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		if row.EyeCatchImageID.Valid {
			imageIDs = append(imageIDs, row.EyeCatchImageID.UUID)
		}
	}
	eyeCatches, err := s.ownerImageVariants(ctx, genreImages, images, tenant.ID, imageIDs)
	if err != nil {
		return nil, err
	}

	genres := make([]*publirav1.PublishedGenre, 0, len(rows))
	for _, row := range rows {
		genre := &publirav1.PublishedGenre{
			PublicId:             row.PublicID,
			Name:                 row.Name,
			Slug:                 row.Slug,
			PublishedSeriesCount: row.PublishedSeriesCount,
			FeaturedSeries:       featured[row.ID],
			Locale:               row.NameLocale,
		}
		if row.EyeCatchImageID.Valid {
			genre.EyeCatchImageVariants = eyeCatches[row.EyeCatchImageID.UUID]
		}
		genres = append(genres, genre)
	}

	res := &publirav1.ListPublishedGenresResponse{Genres: genres}
	res.PreviousToken, res.NextToken = pagination.CountUUIDTokens(pagination.ListKey{}, cursor, keys, rows, hasMore, func(row dbmodels.ListPublishedGenresByTenantAscRow) (int64, uuid.UUID) {
		return int64(row.DisplayOrder), row.ID
	})

	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return res, nil
}

// tagCursorKeys is the decoded tag cursor. A tag has no id of its own in the
// list — the slug is unique within the tenant and is what breaks a tie on the
// count — so this keyset is (count, slug) rather than the (count, uuid) pair
// pagination.CountUUIDKeys carries.
type tagCursorKeys struct {
	publishedSeriesCount sql.NullInt32
	slug                 sql.NullString
	inclusive            bool
}

func encodeTagCursor(direction pagination.Direction, count int32, slug string) string {
	return pagination.Encode(direction, strconv.FormatInt(int64(count), 10), slug)
}

// A recovery token includes the boundary once, so a tag whose neighbours were
// all let go of still comes back on the way out of an empty page.
func encodeTagRecoveryToken(direction pagination.Direction, keys tagCursorKeys) string {
	return pagination.Encode(
		direction,
		strconv.FormatInt(int64(keys.publishedSeriesCount.Int32), 10),
		keys.slug.String,
		pagination.InclusiveKey,
	)
}

func decodeTagCursorKeys(cursor pagination.Cursor) (tagCursorKeys, error) {
	reader := cursor.Reader()
	count := reader.Int32()
	slug := reader.Text()
	inclusive, err := reader.EndInclusive()
	if err != nil {
		return tagCursorKeys{}, err
	}
	return tagCursorKeys{
		publishedSeriesCount: sql.NullInt32{Int32: count, Valid: true},
		slug:                 sql.NullString{String: slug, Valid: true},
		inclusive:            inclusive,
	}, nil
}

// publishedTagPage runs the keyset query for one page. The list is ordered by
// how many published series carry each tag, so a backward page is scanned by
// the ascending query and put back into that order by pagination.Page.
func (s *apiServer) publishedTagPage(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	keys tagCursorKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.ListPublishedTagsByTenantDescRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListPublishedTagsByTenantDescParams{
		TenantID:                   tenantID,
		Surface:                    surface,
		CursorSlug:                 keys.slug,
		CursorPublishedSeriesCount: keys.publishedSeriesCount,
		CursorInclusive:            keys.inclusive,
		Limit:                      limit,
	}
	if direction == pagination.Backward {
		ascending, err := queries.ListPublishedTagsByTenantAsc(ctx, dbmodels.ListPublishedTagsByTenantAscParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListPublishedTagsByTenantDescRow, 0, len(ascending))
		for _, row := range ascending {
			rows = append(rows, dbmodels.ListPublishedTagsByTenantDescRow(row))
		}
		return rows, nil
	}

	return queries.ListPublishedTagsByTenantDesc(ctx, params)
}

// ListPublishedTags hands the storefront the tags at least one published series
// carries, the most-carried first. A tag nothing published carries is not in
// the list: it exists because a series carries it, so it has no page of its own
// to keep working.
func (s *apiServer) ListPublishedTags(
	ctx context.Context,
	req *publirav1.ListPublishedTagsRequest,
) (*publirav1.ListPublishedTagsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultTagPageSize, maxTagPageSize)
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, decodeTagCursorKeys)
	if err != nil {
		return nil, err
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.publishedTagPage(ctx, tenant.ID, surface, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published tags", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	tags := make([]*publirav1.PublishedTag, 0, len(rows))
	for _, row := range rows {
		tags = append(tags, &publirav1.PublishedTag{
			Name:                 row.Name,
			Slug:                 row.Slug,
			PublishedSeriesCount: row.PublishedSeriesCount,
		})
	}

	res := &publirav1.ListPublishedTagsResponse{Tags: tags}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore,
		func(direction pagination.Direction, row dbmodels.ListPublishedTagsByTenantDescRow) string {
			return encodeTagCursor(direction, row.PublishedSeriesCount, row.Slug)
		},
		pagination.RecoverOnce(keys.inclusive, func(direction pagination.Direction) string {
			return encodeTagRecoveryToken(direction, keys)
		}),
	)
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return res, nil
}
