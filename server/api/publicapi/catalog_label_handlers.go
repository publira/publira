package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publishedseries"
)

func publishedLabelFromRow(row dbmodels.GetPublishedLabelByPublicIDRow) *publirav1.PublishedLabel {
	label := &publirav1.PublishedLabel{
		PublicId:             row.PublicID,
		Name:                 row.Name,
		PublishedSeriesCount: row.PublishedSeriesCount,
	}
	if row.EyeCatchImageUpdatedAt.Valid {
		label.EyeCatchImageUpdatedAt = row.EyeCatchImageUpdatedAt.Time.UTC().Format(time.RFC3339)
	}
	return label
}

func (s *apiServer) GetPublishedLabelDetail(
	ctx context.Context,
	req *publirav1.GetPublishedLabelDetailRequest,
) (*publirav1.GetPublishedLabelDetailResponse, error) {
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
	row, err := s.queriesFor(ctx).GetPublishedLabelByPublicID(ctx, dbmodels.GetPublishedLabelByPublicIDParams{
		TenantID: tenant.ID,
		Surface:  surface,
		PublicID: req.PublicId,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "label not found")
		}
		return nil, s.internalDBError(ctx, "failed to get published label", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}

	label := publishedLabelFromRow(row)
	if row.EyeCatchImageID.Valid {
		variants, variantErr := s.labelEyeCatchVariantsByImageIDs(ctx, tenant.ID, images, []uuid.UUID{row.EyeCatchImageID.UUID})
		if variantErr != nil {
			// Variants decorate the label; the page itself is still usable.
			slog.WarnContext(ctx, "label eye catch variants unavailable", "error", variantErr)
		} else if imageVariants, ok := variants[row.EyeCatchImageID.UUID]; ok {
			label.EyeCatchImageVariants = imageVariants
		}
	}

	series, previousToken, nextToken, err := s.publishedLabelSeriesPage(
		ctx,
		images,
		tenant.ID,
		surface,
		readerLocale,
		row.ID,
		req.Limit,
		req.Token,
	)
	if err != nil {
		return nil, err
	}

	return &publirav1.GetPublishedLabelDetailResponse{
		Label:         label,
		Series:        series,
		PreviousToken: previousToken,
		NextToken:     nextToken,
	}, nil
}

// publishedLabelSeriesPage is the related-series half of GetPublishedLabelDetail.
// Title ascending is the only order; the scan direction and the page direction
// fold the same way GetPublishedCreatorDetail does.
func (s *apiServer) publishedLabelSeriesPage(
	ctx context.Context,
	images protomapper.ImageOrigin,
	tenantID uuid.UUID,
	surface string,
	locale string,
	labelID uuid.UUID,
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
	ids, err := s.publishedLabelSeriesPageIDs(ctx, tenantID, surface, locale, labelID, descending, keys, limit+1)
	if err != nil {
		return nil, "", "", s.internalDBError(ctx, "failed to list published label series", err, "tenant_id", tenantID.String(), "label_id", labelID.String())
	}
	ids, hasMore := pagination.Page(ids, limit, cursor.Direction)
	rows, err := s.activeSeriesRowsInOrder(ctx, tenantID, surface, locale, ids)
	if err != nil {
		return nil, "", "", s.internalDBError(ctx, "failed to list published label series", err, "tenant_id", tenantID.String(), "label_id", labelID.String())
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

func (s *apiServer) publishedLabelSeriesPageIDs(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	locale string,
	labelID uuid.UUID,
	descending bool,
	keys seriesCursorKeys,
	limit int32,
) ([]uuid.UUID, error) {
	queries := s.queriesFor(ctx)
	if descending {
		return queries.ListPublishedSeriesIDsByLabelTitleDesc(ctx, dbmodels.ListPublishedSeriesIDsByLabelTitleDescParams{
			Surface:         surface,
			Locale:          locale,
			LabelID:         labelID,
			TenantID:        tenantID,
			CursorID:        keys.id,
			CursorInclusive: keys.inclusive,
			CursorTitle:     keys.title,
			Limit:           limit,
		})
	}
	return queries.ListPublishedSeriesIDsByLabelTitleAsc(ctx, dbmodels.ListPublishedSeriesIDsByLabelTitleAscParams{
		Surface:         surface,
		Locale:          locale,
		LabelID:         labelID,
		TenantID:        tenantID,
		CursorID:        keys.id,
		CursorInclusive: keys.inclusive,
		CursorTitle:     keys.title,
		Limit:           limit,
	})
}
