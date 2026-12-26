package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

const (
	defaultCreatorPageSize = int32(20)
	maxCreatorPageSize     = int32(100)
	creatorInclusiveKey    = "inclusive"
)

// creatorCursorKeys is the decoded cursor for ListPublishedCreators. The list is
// name ascending, then id; a backward page scans the opposite way and is
// flipped back in pagination.Page.
type creatorCursorKeys struct {
	name      sql.NullString
	id        uuid.NullUUID
	inclusive bool
}

func encodeCreatorCursor(direction pagination.Direction, row dbmodels.ListPublishedCreatorsByIDsRow) string {
	return pagination.Encode(direction, row.Name, row.ID.String())
}

func encodeCreatorRecoveryToken(direction pagination.Direction, keys creatorCursorKeys) string {
	return pagination.Encode(direction, keys.name.String, keys.id.UUID.String(), creatorInclusiveKey)
}

func decodeCreatorCursorKeys(cursor pagination.Cursor) (creatorCursorKeys, error) {
	invalid := connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	if len(cursor.Keys) != 2 && len(cursor.Keys) != 3 {
		return creatorCursorKeys{}, invalid
	}
	inclusive := len(cursor.Keys) == 3
	if inclusive && cursor.Keys[2] != creatorInclusiveKey {
		return creatorCursorKeys{}, invalid
	}
	creatorRowID, err := uuid.Parse(cursor.Keys[1])
	if err != nil {
		return creatorCursorKeys{}, invalid
	}
	return creatorCursorKeys{
		name:      sql.NullString{String: cursor.Keys[0], Valid: true},
		id:        uuid.NullUUID{UUID: creatorRowID, Valid: true},
		inclusive: inclusive,
	}, nil
}

func publishedCreatorFromFields(
	images protomapper.ImageOrigin,
	id uuid.UUID,
	publicID string,
	name string,
	profileText sql.NullString,
	iconImageID uuid.NullUUID,
	iconImageFileSizeBytes int64,
	iconImageUpdatedAt sql.NullTime,
	publishedSeriesCount int32,
) *publirav1.PublishedCreator {
	creator := &publirav1.PublishedCreator{
		Id:                   id.String(),
		PublicId:             publicID,
		Name:                 name,
		PublishedSeriesCount: publishedSeriesCount,
	}
	if profileText.Valid {
		creator.ProfileText = profileText.String
	}
	if iconImageID.Valid {
		creator.IconImageUrl = protomapper.CreatorIconURL(images, iconImageID.UUID)
		creator.IconImageFileSizeBytes = iconImageFileSizeBytes
	}
	if iconImageUpdatedAt.Valid {
		creator.IconImageUpdatedAt = apitime.Format(iconImageUpdatedAt.Time)
	}
	return creator
}

func publishedCreatorFromListRow(images protomapper.ImageOrigin, row dbmodels.ListPublishedCreatorsByIDsRow) *publirav1.PublishedCreator {
	return publishedCreatorFromFields(
		images,
		row.ID,
		row.PublicID,
		row.Name,
		row.ProfileText,
		row.IconImageID,
		row.IconImageFileSizeBytes,
		row.IconImageUpdatedAt,
		row.PublishedSeriesCount,
	)
}

func publishedCreatorFromDetailRow(images protomapper.ImageOrigin, row dbmodels.GetPublishedCreatorForTenantRow) *publirav1.PublishedCreator {
	return publishedCreatorFromFields(
		images,
		row.ID,
		row.PublicID,
		row.Name,
		row.ProfileText,
		row.IconImageID,
		row.IconImageFileSizeBytes,
		row.IconImageUpdatedAt,
		row.PublishedSeriesCount,
	)
}

func (s *apiServer) publishedCreatorPageIDs(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	descending bool,
	keys creatorCursorKeys,
	limit int32,
) ([]uuid.UUID, error) {
	queries := s.queriesFor(ctx)
	if descending {
		return queries.ListPublishedCreatorIDsByNameDesc(ctx, dbmodels.ListPublishedCreatorIDsByNameDescParams{
			TenantID:        tenantID,
			Surface:         surface,
			CursorName:      keys.name,
			CursorID:        keys.id,
			CursorInclusive: keys.inclusive,
			Limit:           limit,
		})
	}
	return queries.ListPublishedCreatorIDsByNameAsc(ctx, dbmodels.ListPublishedCreatorIDsByNameAscParams{
		TenantID:        tenantID,
		Surface:         surface,
		CursorName:      keys.name,
		CursorID:        keys.id,
		CursorInclusive: keys.inclusive,
		Limit:           limit,
	})
}

func (s *apiServer) publishedCreatorRowsInOrder(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	ids []uuid.UUID,
) ([]dbmodels.ListPublishedCreatorsByIDsRow, error) {
	if len(ids) == 0 {
		return nil, nil
	}

	rows, err := s.queriesFor(ctx).ListPublishedCreatorsByIDs(ctx, dbmodels.ListPublishedCreatorsByIDsParams{
		TenantID: tenantID,
		Surface:  surface,
		Ids:      ids,
	})
	if err != nil {
		return nil, err
	}

	byID := make(map[uuid.UUID]dbmodels.ListPublishedCreatorsByIDsRow, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}

	ordered := make([]dbmodels.ListPublishedCreatorsByIDsRow, 0, len(ids))
	for _, id := range ids {
		// A creator whose last published series disappeared between the two
		// queries simply drops out, the same way an unpublished series does.
		row, ok := byID[id]
		if !ok {
			continue
		}
		ordered = append(ordered, row)
	}
	return ordered, nil
}

func (s *apiServer) ListPublishedCreators(
	ctx context.Context,
	req *publirav1.ListPublishedCreatorsRequest,
) (*publirav1.ListPublishedCreatorsResponse, error) {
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
	limit := pagination.NormalizeLimit(req.Limit, defaultCreatorPageSize, maxCreatorPageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys creatorCursorKeys
	if !cursor.IsZero() {
		keys, err = decodeCreatorCursorKeys(cursor)
		if err != nil {
			return nil, err
		}
	}
	descending := cursor.Direction == pagination.Backward
	ids, err := s.publishedCreatorPageIDs(ctx, tenant.ID, surface, descending, keys, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published creators", err, "tenant_id", tenant.ID.String())
	}
	ids, hasMore := pagination.Page(ids, limit, cursor.Direction)
	rows, err := s.publishedCreatorRowsInOrder(ctx, tenant.ID, surface, ids)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list published creators", err, "tenant_id", tenant.ID.String())
	}

	items := make([]*publirav1.PublishedCreator, 0, len(rows))
	for _, row := range rows {
		items = append(items, publishedCreatorFromListRow(images, row))
	}

	res := &publirav1.ListPublishedCreatorsResponse{Creators: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = encodeCreatorCursor(pagination.Backward, rows[0])
		}
		if hasNext {
			res.NextToken = encodeCreatorCursor(pagination.Forward, rows[len(rows)-1])
		}
	case cursor.Direction == pagination.Forward && !keys.inclusive:
		res.PreviousToken = encodeCreatorRecoveryToken(pagination.Backward, keys)
	case cursor.Direction == pagination.Backward && !keys.inclusive:
		res.NextToken = encodeCreatorRecoveryToken(pagination.Forward, keys)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return res, nil
}

func (s *apiServer) GetPublishedCreatorDetail(
	ctx context.Context,
	req *publirav1.GetPublishedCreatorDetailRequest,
) (*publirav1.GetPublishedCreatorDetailResponse, error) {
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
	row, err := s.queriesFor(ctx).GetPublishedCreatorForTenant(ctx, dbmodels.GetPublishedCreatorForTenantParams{
		TenantID: tenant.ID,
		Surface:  surface,
		PublicID: publicIDKey(req.PublicId),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "creator not found")
		}
		return nil, s.internalDBError(ctx, "failed to get published creator", err, "tenant_id", tenant.ID.String(), "public_id", req.PublicId)
	}

	series, previousToken, nextToken, err := s.titleOrderedSeriesPage(
		ctx,
		images,
		tenant.ID,
		surface,
		readerLocale,
		s.publishedCreatorSeriesList(tenant.ID, surface, readerLocale, row.ID),
		req.Limit,
		req.Token,
	)
	if err != nil {
		return nil, err
	}

	return &publirav1.GetPublishedCreatorDetailResponse{
		Creator:       publishedCreatorFromDetailRow(images, row),
		Series:        series,
		PreviousToken: previousToken,
		NextToken:     nextToken,
	}, nil
}

// publishedCreatorSeriesList is the related-series half of GetPublishedCreatorDetail.
func (s *apiServer) publishedCreatorSeriesList(tenantID uuid.UUID, surface, locale string, creatorID uuid.UUID) titleOrderedSeriesList {
	return titleOrderedSeriesList{
		pageIDs: func(ctx context.Context, descending bool, keys seriesCursorKeys, limit int32) ([]uuid.UUID, error) {
			queries := s.queriesFor(ctx)
			params := dbmodels.ListPublishedSeriesIDsByCreatorTitleAscParams{
				Surface:         surface,
				Locale:          locale,
				CreatorID:       creatorID,
				TenantID:        tenantID,
				CursorID:        keys.id,
				CursorInclusive: keys.inclusive,
				CursorTitle:     keys.title,
				Limit:           limit,
			}
			if descending {
				return queries.ListPublishedSeriesIDsByCreatorTitleDesc(ctx, dbmodels.ListPublishedSeriesIDsByCreatorTitleDescParams(params))
			}
			return queries.ListPublishedSeriesIDsByCreatorTitleAsc(ctx, params)
		},
		failure:      "failed to list published creator series",
		failureAttrs: []any{"tenant_id", tenantID.String(), "creator_id", creatorID.String()},
	}
}
