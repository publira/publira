package publicapi

import (
	"context"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publishedseries"
)

// titleOrderedSeriesList is what sets one title-ordered series list apart from
// another: whose series it reads, and how a failure to read them is logged.
type titleOrderedSeriesList struct {
	// pageIDs runs the list's keyset query for one page, scanning titles from
	// the end when descending.
	pageIDs func(ctx context.Context, descending bool, keys seriesCursorKeys, limit int32) ([]uuid.UUID, error)
	// failure is the message a database error is logged under, and failureAttrs
	// name the list's owner beside it.
	failure      string
	failureAttrs []any
}

// titleOrderedSeriesPage answers one page of the published series of a creator
// or a label, with the tokens of the pages around it. Title ascending is the
// only order; the scan direction and the page direction fold the same way
// ListPublishedCreators does.
func (s *apiServer) titleOrderedSeriesPage(
	ctx context.Context,
	images protomapper.ImageOrigin,
	tenantID uuid.UUID,
	surface string,
	locale string,
	list titleOrderedSeriesList,
	requestedLimit int32,
	token string,
) ([]*publirattypesv1.Series, string, string, error) {
	order := seriesOrders[publirav1.SeriesOrder_SERIES_ORDER_TITLE_ASC]
	limit := pagination.NormalizeLimit(requestedLimit, defaultSeriesPageSize, maxSeriesPageSize)
	cursor, err := decodeSurfaceToken(token, surface)
	if err != nil {
		return nil, "", "", connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys seriesCursorKeys
	if !cursor.IsZero() {
		keys, err = decodeSeriesCursorKeys(cursor, order, publishedseries.Filter{}, locale)
		if err != nil {
			return nil, "", "", err
		}
	}
	descending := cursor.Direction == pagination.Backward
	ids, err := list.pageIDs(ctx, descending, keys, limit+1)
	if err != nil {
		return nil, "", "", s.internalDBError(ctx, list.failure, err, list.failureAttrs...)
	}
	ids, hasMore := pagination.Page(ids, limit, cursor.Direction)
	rows, err := s.activeSeriesRowsInOrder(ctx, tenantID, surface, locale, ids)
	if err != nil {
		return nil, "", "", s.internalDBError(ctx, list.failure, err, list.failureAttrs...)
	}
	items, err := s.publishedSeriesItems(ctx, tenantID, images, rows)
	if err != nil {
		return nil, "", "", err
	}

	var previousToken, nextToken string
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			previousToken = encodeSeriesCursor(pagination.Backward, order, publishedseries.Filter{}, locale, seriesBoundary{row: rows[0]})
		}
		if hasNext {
			nextToken = encodeSeriesCursor(pagination.Forward, order, publishedseries.Filter{}, locale, seriesBoundary{row: rows[len(rows)-1]})
		}
	case cursor.Direction == pagination.Forward && !keys.inclusive:
		previousToken = encodeSeriesRecoveryToken(pagination.Backward, order, publishedseries.Filter{}, locale, keys)
	case cursor.Direction == pagination.Backward && !keys.inclusive:
		nextToken = encodeSeriesRecoveryToken(pagination.Forward, order, publishedseries.Filter{}, locale, keys)
	}
	bindSurfaceTokens(surface, &previousToken, &nextToken)
	return items, previousToken, nextToken, nil
}
