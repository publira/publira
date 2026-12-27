package publicapi

import (
	"context"
	"database/sql"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/platformconfig"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/recommendfeatures"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenanttz"
)

// The two orders ListMyRecommendedSeries can answer in, named in the first key
// of every token it hands back. A reader's features appear and disappear only
// when the daily batch runs, so a traversal almost always stays in one order;
// a token from the other one points at a position that order does not have.
const (
	readerRecommendedOrderKey = "reader_features"
	tenantRecommendedOrderKey = "tenant_ranking"
)

// bindRecommendedOrderTokens puts the order a page was built in in front of
// each token the response hands back. An empty token stays empty.
func bindRecommendedOrderTokens(order string, tokens ...*string) {
	pagination.BindTokens(order, tokens...)
}

// decodeRecommendedOrderToken decodes a token of the given order, and refuses
// one built in the other order.
func decodeRecommendedOrderToken[K any](raw, surface, order string, decode func(pagination.Cursor) (K, error)) (pagination.Cursor, K, error) {
	return decodeSurfacePageToken(raw, surface, func(cursor pagination.Cursor) (K, error) {
		inner, err := cursor.Unbind(order)
		if err != nil {
			var none K
			return none, err
		}
		return decode(inner)
	})
}

// readerRecommendedSortKeys is what the scan reported about one row beyond its
// id: whether the reader already engaged with it, the score it was scored at,
// and the tenant-wide popularity that breaks a tie on that score.
type readerRecommendedSortKeys struct {
	engaged    int32
	score      int64
	popularity int64
}

// The reader-order cursor carries the sort keys of the query in order. They
// are the values the query reported for that row, never ones recomputed here:
// a token built on something the scan did not sort by points at a page that
// does not exist. Token rules: proto/README.md.
func encodeReaderRecommendedCursor(
	direction pagination.Direction,
	sortKeys readerRecommendedSortKeys,
	row dbmodels.ListActiveSeriesByIDsRow,
) string {
	return pagination.Encode(
		direction,
		strconv.FormatInt(int64(sortKeys.engaged), 10),
		strconv.FormatInt(sortKeys.score, 10),
		strconv.FormatInt(sortKeys.popularity, 10),
		row.PublishedAt.Time.UTC().Format(time.RFC3339Nano),
		row.ID.String(),
	)
}

// A recovery token includes the boundary once, so the boundary row stays in
// the page when the rows beyond it were unpublished after the original token
// was issued.
func encodeReaderRecommendedRecoveryToken(direction pagination.Direction, keys readerRecommendedCursorKeys) string {
	return pagination.Encode(
		direction,
		strconv.FormatInt(int64(keys.engaged.Int32), 10),
		strconv.FormatInt(keys.score.Int64, 10),
		strconv.FormatInt(keys.popularity.Int64, 10),
		keys.publishedAt.Time.UTC().Format(time.RFC3339Nano),
		keys.id.UUID.String(),
		pagination.InclusiveKey,
	)
}

// readerRecommendedCursorKeys is the decoded token, in the shape the keyset
// queries take.
type readerRecommendedCursorKeys struct {
	engaged     sql.NullInt32
	score       sql.NullInt64
	popularity  sql.NullInt64
	publishedAt sql.NullTime
	id          uuid.NullUUID
	inclusive   bool
}

func decodeReaderRecommendedCursorKeys(cursor pagination.Cursor) (readerRecommendedCursorKeys, error) {
	reader := cursor.Reader()
	engaged := reader.Int32()
	score := reader.Int64()
	popularity := reader.Int64()
	publishedAt := reader.Time()
	id := reader.UUID()
	inclusive, err := reader.EndInclusive()
	if err != nil {
		return readerRecommendedCursorKeys{}, err
	}
	if engaged != 0 && engaged != 1 {
		return readerRecommendedCursorKeys{}, pagination.ErrInvalidToken
	}
	return readerRecommendedCursorKeys{
		engaged:     sql.NullInt32{Int32: engaged, Valid: true},
		id:          uuid.NullUUID{UUID: id, Valid: true},
		inclusive:   inclusive,
		popularity:  sql.NullInt64{Int64: popularity, Valid: true},
		publishedAt: sql.NullTime{Time: publishedAt, Valid: true},
		score:       sql.NullInt64{Int64: score, Valid: true},
	}, nil
}

func (s *apiServer) readerRecommendedPageRows(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface, timeZone string,
	reversed bool,
	keys readerRecommendedCursorKeys,
	limit int32,
) ([]dbmodels.ListMyRecommendedSeriesIDsAscRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListMyRecommendedSeriesIDsAscParams{
		CursorEngaged:     keys.engaged,
		CursorID:          keys.id,
		CursorInclusive:   keys.inclusive,
		CursorPopularity:  keys.popularity,
		CursorPublishedAt: keys.publishedAt,
		CursorScore:       keys.score,
		FeatureVersion:    recommendfeatures.FeatureVersion,
		Limit:             limit,
		Surface:           surface,
		TenantID:          tenantID,
		TimeZone:          timeZone,
		UserID:            userID,
	}
	if reversed {
		backward, err := queries.ListMyRecommendedSeriesIDsDesc(ctx, dbmodels.ListMyRecommendedSeriesIDsDescParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListMyRecommendedSeriesIDsAscRow, 0, len(backward))
		for _, row := range backward {
			rows = append(rows, dbmodels.ListMyRecommendedSeriesIDsAscRow(row))
		}
		return rows, nil
	}

	return queries.ListMyRecommendedSeriesIDsAsc(ctx, params)
}

// readerRecommendedSeriesPage answers one page of the reader's own order. Like
// tenantRecommendedSeriesPage it hands back tokens without the keys that bind
// them to a surface and an order.
//
// timeZone is the tenant's resolved zone, the one the batch counted the
// features' window in; the scan bounds the reader's own events by the start of
// that window, so it has to read the date the same way.
func (s *apiServer) readerRecommendedSeriesPage(
	ctx context.Context,
	images protomapper.ImageOrigin,
	tenantID, userID uuid.UUID,
	surface, locale, timeZone string,
	limit int32,
	cursor pagination.Cursor,
	keys readerRecommendedCursorKeys,
) (*publirav1.ListMyRecommendedSeriesResponse, error) {
	// One row past the page: its presence is what says another page exists.
	pageRows, err := s.readerRecommendedPageRows(
		ctx,
		tenantID,
		userID,
		surface,
		timeZone,
		cursor.Direction == pagination.Backward,
		keys,
		limit+1,
	)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's recommended series", err, "tenant_id", tenantID.String(), "user_id", userID.String())
	}
	pageRows, hasMore := pagination.Page(pageRows, limit, cursor.Direction)

	ids := make([]uuid.UUID, 0, len(pageRows))
	sortKeysByID := make(map[uuid.UUID]readerRecommendedSortKeys, len(pageRows))
	for _, pageRow := range pageRows {
		ids = append(ids, pageRow.ID)
		sortKeysByID[pageRow.ID] = readerRecommendedSortKeys{engaged: pageRow.Engaged, score: pageRow.Score, popularity: pageRow.Popularity}
	}

	rows, err := s.activeSeriesRowsInOrder(ctx, tenantID, surface, locale, ids)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's recommended series", err, "tenant_id", tenantID.String(), "user_id", userID.String())
	}
	items, err := s.publishedSeriesItems(ctx, tenantID, images, rows)
	if err != nil {
		return nil, err
	}

	res := &publirav1.ListMyRecommendedSeriesResponse{
		Series: items,
		Source: publirav1.RecommendationSource_RECOMMENDATION_SOURCE_READER_FEATURES,
	}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore,
		func(direction pagination.Direction, row dbmodels.ListActiveSeriesByIDsRow) string {
			return encodeReaderRecommendedCursor(direction, sortKeysByID[row.ID], row)
		},
		pagination.RecoverOnce(keys.inclusive, func(direction pagination.Direction) string {
			return encodeReaderRecommendedRecoveryToken(direction, keys)
		}),
	)
	return res, nil
}

// ListMyRecommendedSeries orders the tenant's published series for the
// authenticated member from the features the daily batch built for them, and
// pages through the result. The scoring rule is stated on the RPC and carried
// out by ListMyRecommendedSeriesIDsAsc.
//
// A member without current features is answered with exactly the page
// ListRecommendedSeries would give, so the only difference a new account sees
// between the two reads is that this one is private.
func (s *apiServer) ListMyRecommendedSeries(
	ctx context.Context,
	req *publirav1.ListMyRecommendedSeriesRequest,
) (*publirav1.ListMyRecommendedSeriesResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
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
	limit := pagination.NormalizeLimit(req.Limit, defaultRecommendedSeriesPageSize, maxRecommendedSeriesPageSize)
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	hasFeatures, err := s.queriesFor(ctx).HasUserRecommendFeatures(ctx, dbmodels.HasUserRecommendFeaturesParams{
		FeatureVersion: recommendfeatures.FeatureVersion,
		TenantID:       tenant.ID,
		UserID:         user.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the reader's recommendation features", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	order := tenantRecommendedOrderKey
	if hasFeatures {
		order = readerRecommendedOrderKey
	}

	var res *publirav1.ListMyRecommendedSeriesResponse
	if hasFeatures {
		cursor, keys, err := decodeRecommendedOrderToken(req.Token, surface, order, decodeReaderRecommendedCursorKeys)
		if err != nil {
			return nil, err
		}
		zone := tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx)))
		res, err = s.readerRecommendedSeriesPage(ctx, images, tenant.ID, user.ID, surface, readerLocale, zone, limit, cursor, keys)
		if err != nil {
			return nil, err
		}
	} else {
		cursor, keys, err := decodeRecommendedOrderToken(req.Token, surface, order, decodeRecommendedCursorKeys)
		if err != nil {
			return nil, err
		}
		page, err := s.tenantRecommendedSeriesPage(ctx, images, tenant.ID, surface, readerLocale, limit, cursor, keys)
		if err != nil {
			return nil, err
		}
		res = &publirav1.ListMyRecommendedSeriesResponse{
			Series:        page.Series,
			PreviousToken: page.PreviousToken,
			NextToken:     page.NextToken,
			Source:        page.Source,
		}
	}
	bindRecommendedOrderTokens(order, &res.PreviousToken, &res.NextToken)
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return noStorePrivateResponse(ctx, res), nil
}
