package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

func publishedLabelFromRow(row dbmodels.GetPublishedLabelByPublicIDRow) *publirav1.PublishedLabel {
	label := &publirav1.PublishedLabel{
		PublicId:             row.PublicID,
		Name:                 row.Name,
		PublishedSeriesCount: row.PublishedSeriesCount,
	}
	if row.EyeCatchImageUpdatedAt.Valid {
		label.EyeCatchImageUpdatedAt = apitime.Format(row.EyeCatchImageUpdatedAt.Time)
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
		variants, err := s.ownerImageVariants(ctx, labelImages, images, tenant.ID, []uuid.UUID{row.EyeCatchImageID.UUID})
		if err != nil {
			return nil, err
		}
		label.EyeCatchImageVariants = variants[row.EyeCatchImageID.UUID]
	}

	series, previousToken, nextToken, err := s.titleOrderedSeriesPage(
		ctx,
		images,
		tenant.ID,
		surface,
		readerLocale,
		s.publishedLabelSeriesList(tenant.ID, surface, readerLocale, row.ID),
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

// publishedLabelSeriesList is the related-series half of GetPublishedLabelDetail.
func (s *apiServer) publishedLabelSeriesList(tenantID uuid.UUID, surface, locale string, labelID uuid.UUID) titleOrderedSeriesList {
	return titleOrderedSeriesList{
		pageIDs: func(ctx context.Context, descending bool, keys seriesCursorKeys, limit int32) ([]uuid.UUID, error) {
			queries := s.queriesFor(ctx)
			params := dbmodels.ListPublishedSeriesIDsByLabelTitleAscParams{
				Surface:         surface,
				Locale:          locale,
				LabelID:         labelID,
				TenantID:        tenantID,
				CursorID:        keys.id,
				CursorInclusive: keys.inclusive,
				CursorTitle:     keys.title,
				Limit:           limit,
			}
			if descending {
				return queries.ListPublishedSeriesIDsByLabelTitleDesc(ctx, dbmodels.ListPublishedSeriesIDsByLabelTitleDescParams(params))
			}
			return queries.ListPublishedSeriesIDsByLabelTitleAsc(ctx, params)
		},
		failure:      "failed to list published label series",
		failureAttrs: []any{"tenant_id", tenantID.String(), "label_id", labelID.String()},
	}
}
