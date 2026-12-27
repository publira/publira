package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

const (
	// Twelve is what the strip under a series and the panel at the end of an
	// episode show. The maximum stays the one every other catalogue list uses,
	// so a "see more" view pages on from the strip instead of asking a
	// different RPC.
	defaultRelatedSeriesPageSize = int32(12)
	maxRelatedSeriesPageSize     = int32(100)
)

// The ListRelatedSeries cursor carries the series it was scored against, then
// the sort keys of the query in order: the relatedness score, the ranking
// position that breaks a tie on it, and the publication date and id that order
// the rest. Token rules: proto/README.md.
//
// The series id leads for the same reason an order name leads elsewhere: the
// same row sits somewhere else in another series' list, so a token from one
// cannot be continued in another. The score and the rank are the ones the query
// reported for that row, never values recomputed here — a token built on
// something the scan did not sort by points at a page that does not exist.
func encodeRelatedSeriesCursor(
	direction pagination.Direction,
	seriesID string,
	sortKeys relatedSeriesSortKeys,
	row dbmodels.ListActiveSeriesByIDsRow,
) string {
	return pagination.Encode(
		direction,
		seriesID,
		strconv.FormatInt(int64(sortKeys.score), 10),
		strconv.FormatInt(int64(sortKeys.sortRank), 10),
		row.PublishedAt.Time.UTC().Format(time.RFC3339Nano),
		row.ID.String(),
	)
}

// A recovery token includes the boundary once, so the boundary row stays in
// the page when the rows beyond it were unpublished after the original token
// was issued.
func encodeRelatedSeriesRecoveryToken(
	direction pagination.Direction,
	seriesID string,
	keys relatedSeriesCursorKeys,
) string {
	return pagination.Encode(
		direction,
		seriesID,
		strconv.FormatInt(int64(keys.score.Int32), 10),
		strconv.FormatInt(int64(keys.sortRank.Int32), 10),
		keys.publishedAt.Time.UTC().Format(time.RFC3339Nano),
		keys.id.UUID.String(),
		pagination.InclusiveKey,
	)
}

// relatedSeriesCursorKeys is the decoded token, in the shape the keyset queries
// take.
type relatedSeriesCursorKeys struct {
	score       sql.NullInt32
	sortRank    sql.NullInt32
	publishedAt sql.NullTime
	id          uuid.NullUUID
	inclusive   bool
}

func decodeRelatedSeriesCursorKeys(cursor pagination.Cursor, seriesID string) (relatedSeriesCursorKeys, error) {
	cursor, err := cursor.Unbind(seriesID)
	if err != nil {
		return relatedSeriesCursorKeys{}, err
	}
	reader := cursor.Reader()
	score := reader.Int32()
	sortRank := reader.Int32()
	publishedAt := reader.Time()
	id := reader.UUID()
	inclusive, err := reader.EndInclusive()
	if err != nil {
		return relatedSeriesCursorKeys{}, err
	}
	return relatedSeriesCursorKeys{
		id:          uuid.NullUUID{UUID: id, Valid: true},
		inclusive:   inclusive,
		publishedAt: sql.NullTime{Time: publishedAt, Valid: true},
		score:       sql.NullInt32{Int32: score, Valid: true},
		sortRank:    sql.NullInt32{Int32: sortRank, Valid: true},
	}, nil
}

// relatedSeriesSortKeys is what the scan reported about one row beyond its id:
// the score it was scored at, and the ranking position it sorted under.
type relatedSeriesSortKeys struct {
	score    int32
	sortRank int32
}

func (s *apiServer) relatedSeriesPageRows(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	seriesID uuid.UUID,
	ranking seriesRanking,
	reversed bool,
	keys relatedSeriesCursorKeys,
	limit int32,
) ([]dbmodels.ListRelatedSeriesIDsDescRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListRelatedSeriesIDsDescParams{
		Surface:           surface,
		CursorID:          keys.id,
		CursorInclusive:   keys.inclusive,
		CursorPublishedAt: keys.publishedAt,
		CursorRank:        keys.sortRank,
		CursorScore:       keys.score,
		Limit:             limit,
		RankingItems:      ranking.items,
		SeriesID:          seriesID,
		TenantID:          tenantID,
	}
	if reversed {
		backward, err := queries.ListRelatedSeriesIDsAsc(ctx, dbmodels.ListRelatedSeriesIDsAscParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListRelatedSeriesIDsDescRow, 0, len(backward))
		for _, row := range backward {
			rows = append(rows, dbmodels.ListRelatedSeriesIDsDescRow(row))
		}
		return rows, nil
	}

	return queries.ListRelatedSeriesIDsDesc(ctx, params)
}

// ListRelatedSeries orders a tenant's other published series by what they share
// with one series, and pages through the result.
//
// The list runs past the related ones on purpose. A series sharing nothing
// still scores 0 and joins the tail in the storefront's own ranking order, so
// the strip under a brand new title shows what the tenant's readers are reading
// instead of nothing at all.
//
// Nothing here is read from the request's reader, so the response is the same
// for everyone who asks and can be cached and shared.
func (s *apiServer) ListRelatedSeries(
	ctx context.Context,
	req *publirav1.ListRelatedSeriesRequest,
) (*publirav1.ListRelatedSeriesResponse, error) {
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
	subjectID, err := requestRecordID("series_id", req.SeriesId)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultRelatedSeriesPageSize, maxRelatedSeriesPageSize)

	// The subject is resolved through the same read every member-facing series
	// RPC uses, so an unpublished, foreign, or missing series is one not_found
	// and none of them can be told apart.
	seriesID, err := s.queriesFor(ctx).GetPublishedSeriesID(ctx, dbmodels.GetPublishedSeriesIDParams{
		TenantID: tenant.ID,
		Surface:  surface,
		ID:       subjectID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, connect.NewError(connect.CodeNotFound, "series not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get the series to relate to", err, "tenant_id", tenant.ID.String(), "series_id", subjectID.String())
	}

	subject := seriesID.String()
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, func(cursor pagination.Cursor) (relatedSeriesCursorKeys, error) {
		return decodeRelatedSeriesCursorKeys(cursor, subject)
	})
	if err != nil {
		return nil, err
	}

	ranking, err := s.latestSeriesRanking(ctx, tenant.ID, surface)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the ranking snapshot", err, "tenant_id", tenant.ID.String())
	}

	// One row past the page: its presence is what says another page exists.
	pageRows, err := s.relatedSeriesPageRows(
		ctx,
		tenant.ID,
		surface,
		seriesID,
		ranking,
		cursor.Direction == pagination.Backward,
		keys,
		limit+1,
	)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list related series", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	pageRows, hasMore := pagination.Page(pageRows, limit, cursor.Direction)

	ids := make([]uuid.UUID, 0, len(pageRows))
	sortKeysByID := make(map[uuid.UUID]relatedSeriesSortKeys, len(pageRows))
	for _, pageRow := range pageRows {
		ids = append(ids, pageRow.ID)
		sortKeysByID[pageRow.ID] = relatedSeriesSortKeys{score: pageRow.Score, sortRank: pageRow.SortRank}
	}

	rows, err := s.activeSeriesRowsInOrder(ctx, tenant.ID, surface, readerLocale, ids)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list related series", err, "tenant_id", tenant.ID.String(), "series_id", seriesID.String())
	}
	items, err := s.publishedSeriesItems(ctx, tenant.ID, images, rows)
	if err != nil {
		return nil, err
	}

	res := &publirav1.ListRelatedSeriesResponse{Series: items}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore,
		func(direction pagination.Direction, row dbmodels.ListActiveSeriesByIDsRow) string {
			return encodeRelatedSeriesCursor(direction, subject, sortKeysByID[row.ID], row)
		},
		pagination.RecoverOnce(keys.inclusive, func(direction pagination.Direction) string {
			return encodeRelatedSeriesRecoveryToken(direction, subject, keys)
		}),
	)
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return res, nil
}
