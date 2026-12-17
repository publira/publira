package adminapi

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantapikeys"
)

const (
	defaultAuditLogPageSize = int32(20)
	maxAuditLogPageSize     = int32(100)
)

type auditLogQueryFilters struct {
	tenantID          uuid.UUID
	actorUserID       uuid.NullUUID
	actorUserPublicID sql.NullString
	action            sql.NullString
	createdFrom       sql.NullTime
	createdTo         sql.NullTime
}

type auditLogPageRow struct {
	id                uuid.UUID
	actorUserID       uuid.NullUUID
	actorPublicID     string
	actorName         string
	actorAPIKeyID     uuid.NullUUID
	actorAPIKeyPrefix string
	actorRole         string
	action            string
	targetType        sql.NullString
	targetID          sql.NullString
	outcome           string
	reason            sql.NullString
	clientIP          sql.NullString
	createdAt         time.Time
}

func mapAuditLogDescRows(rows []dbmodels.ListAuditLogsByTenantDescRow) []auditLogPageRow {
	mapped := make([]auditLogPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, auditLogPageRow{
			id:                row.ID,
			actorUserID:       row.ActorUserID,
			actorPublicID:     row.ActorPublicID,
			actorName:         row.ActorName,
			actorAPIKeyID:     row.ActorApiKeyID,
			actorAPIKeyPrefix: row.ActorApiKeyPrefix,
			actorRole:         row.ActorRole,
			action:            row.Action,
			targetType:        row.TargetType,
			targetID:          row.TargetID,
			outcome:           row.Outcome,
			reason:            row.Reason,
			clientIP:          row.ClientIp,
			createdAt:         row.CreatedAt,
		})
	}
	return mapped
}

func mapAuditLogAscRows(rows []dbmodels.ListAuditLogsByTenantAscRow) []auditLogPageRow {
	mapped := make([]auditLogPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, auditLogPageRow{
			id:                row.ID,
			actorUserID:       row.ActorUserID,
			actorPublicID:     row.ActorPublicID,
			actorName:         row.ActorName,
			actorAPIKeyID:     row.ActorApiKeyID,
			actorAPIKeyPrefix: row.ActorApiKeyPrefix,
			actorRole:         row.ActorRole,
			action:            row.Action,
			targetType:        row.TargetType,
			targetID:          row.TargetID,
			outcome:           row.Outcome,
			reason:            row.Reason,
			clientIP:          row.ClientIp,
			createdAt:         row.CreatedAt,
		})
	}
	return mapped
}

func (s *adminServer) auditLogPage(
	ctx context.Context,
	filters auditLogQueryFilters,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]auditLogPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListAuditLogsByTenantAsc(ctx, dbmodels.ListAuditLogsByTenantAscParams{
			TenantID:                filters.tenantID,
			FilterActorUserID:       filters.actorUserID,
			FilterActorUserPublicID: filters.actorUserPublicID,
			FilterAction:            filters.action,
			FilterCreatedFrom:       filters.createdFrom,
			FilterCreatedTo:         filters.createdTo,
			CursorID:                uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorCreatedAt:         sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			CursorInclusive:         keys.Inclusive,
			Limit:                   limit,
		})
		if err != nil {
			return nil, err
		}
		return mapAuditLogAscRows(rows), nil
	}

	rows, err := queries.ListAuditLogsByTenantDesc(ctx, dbmodels.ListAuditLogsByTenantDescParams{
		TenantID:                filters.tenantID,
		FilterActorUserID:       filters.actorUserID,
		FilterActorUserPublicID: filters.actorUserPublicID,
		FilterAction:            filters.action,
		FilterCreatedFrom:       filters.createdFrom,
		FilterCreatedTo:         filters.createdTo,
		CursorID:                uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorCreatedAt:         sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:         keys.Inclusive,
		Limit:                   limit,
	})
	if err != nil {
		return nil, err
	}
	return mapAuditLogDescRows(rows), nil
}

// parseTimeFilter reads an RFC3339 instant a list request may filter by,
// answering NULL for an empty one.
func parseTimeFilter(name, value string) (sql.NullTime, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullTime{}, nil
	}

	parsed, err := time.Parse(time.RFC3339, trimmed)
	if err != nil {
		return sql.NullTime{}, connect.NewError(connect.CodeInvalidArgument, name+" must be RFC3339")
	}

	return sql.NullTime{Time: parsed.UTC(), Valid: true}, nil
}

func (s *adminServer) ListAuditLogs(
	ctx context.Context,
	req *publiraadminv1.ListAuditLogsRequest,
) (*publiraadminv1.ListAuditLogsResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultAuditLogPageSize, maxAuditLogPageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}

	createdFrom, err := parseTimeFilter("created_from", req.CreatedFrom)
	if err != nil {
		return nil, err
	}

	createdTo, err := parseTimeFilter("created_to", req.CreatedTo)
	if err != nil {
		return nil, err
	}

	if createdFrom.Valid && createdTo.Valid && !createdFrom.Time.Before(createdTo.Time) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "created_from must be before created_to")
	}

	actorUserID, actorUserPublicID, err := listFilterID(req.ActorUserId, req.ActorUserPublicId, "actor_user_id") //nolint:staticcheck // read the deprecated field for requests from the previous release
	if err != nil {
		return nil, err
	}

	// The list query is scoped to the tenant, so a primary key naming another
	// tenant's user is an empty list like one naming nothing.
	filters := auditLogQueryFilters{
		tenantID:          tenant.ID,
		actorUserID:       uuid.NullUUID{UUID: actorUserID, Valid: actorUserID != uuid.Nil},
		actorUserPublicID: sql.NullString{String: actorUserPublicID, Valid: actorUserPublicID != ""},
		action: sql.NullString{
			String: strings.TrimSpace(req.Action),
			Valid:  strings.TrimSpace(req.Action) != "",
		},
		createdFrom: createdFrom,
		createdTo:   createdTo,
	}
	// Each filter is keyed the way the request named it, so a token the
	// previous release issued still pages the list it was issued for.
	listKey := pagination.NewListKey("created_at_desc").
		Value("actor_user_public_id", filters.actorUserPublicID.String).
		Value("action", filters.action.String).
		Time("created_from", createdFrom.Time, createdFrom.Valid).
		Time("created_to", createdTo.Time, createdTo.Valid).
		Value("actor_user_id", nonNilID(actorUserID))
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	rows, err := s.auditLogPage(ctx, filters, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list audit logs", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	auditLogs := make([]*publiraadminv1.AdminAuditLog, 0, len(rows))
	for _, row := range rows {
		item := &publiraadminv1.AdminAuditLog{
			ActorUserPublicId: row.actorPublicID,
			ActorName:         row.actorName,
			ActorRole:         row.actorRole,
			Action:            row.action,
			Outcome:           row.outcome,
			CreatedAt:         row.createdAt.UTC().Format(time.RFC3339),
		}
		if row.targetType.Valid {
			item.TargetType = row.targetType.String
		}
		if row.targetID.Valid {
			item.TargetId = row.targetID.String
		}
		if row.reason.Valid {
			item.Reason = row.reason.String
		}
		if row.clientIP.Valid {
			item.ClientIp = row.clientIP.String
		}
		if row.actorUserID.Valid {
			item.ActorUserId = row.actorUserID.UUID.String()
		}
		if row.actorAPIKeyID.Valid {
			item.ActorApiKeyId = row.actorAPIKeyID.UUID.String()
			item.ActorApiKeyPrefix = tenantapikeys.DisplayPrefix(row.actorAPIKeyPrefix)
		}
		auditLogs = append(auditLogs, item)
	}

	res := &publiraadminv1.ListAuditLogsResponse{AuditLogs: auditLogs}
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
