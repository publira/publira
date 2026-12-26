package adminapi

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const (
	defaultTenantUserListLimit = int32(20)
	maxTenantUserListLimit     = int32(100)
)

type tenantUserPageRow struct {
	id        uuid.UUID
	publicID  string
	name      string
	role      string
	createdAt time.Time
}

func mapTenantUserDescRows(rows []dbmodels.ListTenantUsersDescRow) []tenantUserPageRow {
	mapped := make([]tenantUserPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, tenantUserPageRow{
			id:        row.UserID,
			publicID:  row.PublicID,
			name:      row.Name,
			role:      row.Role,
			createdAt: row.CreatedAt,
		})
	}
	return mapped
}

func mapTenantUserAscRows(rows []dbmodels.ListTenantUsersAscRow) []tenantUserPageRow {
	mapped := make([]tenantUserPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, tenantUserPageRow{
			id:        row.UserID,
			publicID:  row.PublicID,
			name:      row.Name,
			role:      row.Role,
			createdAt: row.CreatedAt,
		})
	}
	return mapped
}

// tenantUserPage loads one over-fetched page. Admin ListTenantUsers is sorted
// (created_at, id) DESC. Forward uses the DESC query; backward uses ASC so the
// index can be scanned in reverse. pagination.Page flips ASC rows back into
// display order.
func (s *adminServer) tenantUserPage(
	ctx context.Context,
	tenantID uuid.UUID,
	keyword string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]tenantUserPageRow, error) {
	queries := s.queriesFor(ctx)
	query := sql.NullString{String: keyword, Valid: keyword != ""}
	if direction == pagination.Backward {
		rows, err := queries.ListTenantUsersAsc(ctx, dbmodels.ListTenantUsersAscParams{
			TenantID:        tenantID,
			Query:           query,
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
		if err != nil {
			return nil, err
		}
		return mapTenantUserAscRows(rows), nil
	}

	rows, err := queries.ListTenantUsersDesc(ctx, dbmodels.ListTenantUsersDescParams{
		TenantID:        tenantID,
		Query:           query,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
	if err != nil {
		return nil, err
	}
	return mapTenantUserDescRows(rows), nil
}

func (s *adminServer) ListTenantUsers(
	ctx context.Context,
	req *publiraadminv1.ListTenantUsersRequest,
) (*publiraadminv1.ListTenantUsersResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultTenantUserListLimit, maxTenantUserListLimit)
	keyword := strings.TrimSpace(req.Query)
	listKey := pagination.NewListKey("created_at_desc").Value("query", keyword)
	cursor, keys, err := rpcerrors.DecodePageToken(req.Token, listKey.DecodeTimeUUID)
	if err != nil {
		return nil, err
	}

	rows, err := s.tenantUserPage(ctx, tenant.ID, keyword, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenant users", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	users := make([]*publiraadminv1.AdminTenantUser, 0, len(rows))
	for _, row := range rows {
		users = append(users, &publiraadminv1.AdminTenantUser{
			Id:       row.id.String(),
			PublicId: row.publicID,
			Name:     row.name,
			Role:     row.role,
		})
	}

	res := &publiraadminv1.ListTenantUsersResponse{Users: users}
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(listKey, cursor, keys, rows, hasMore, func(row tenantUserPageRow) (time.Time, uuid.UUID) {
		return row.createdAt, row.id
	})

	return res, nil
}
