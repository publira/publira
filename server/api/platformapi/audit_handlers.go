package platformapi

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

type platformAuditLogPageRow struct {
	id             uuid.UUID
	actorUserID    uuid.NullUUID
	actorPublicID  string
	actorName      string
	actorRole      string
	tenantPublicID string
	tenantName     string
	// tenantDomain and tenantAdminDomain are what the entries of a tenant's
	// deletion kept of it, empty on every other entry.
	tenantDomain      string
	tenantAdminDomain string
	action            string
	targetType        sql.NullString
	targetID          sql.NullString
	targetPublicID    string
	targetName        string
	outcome           string
	reason            sql.NullString
	clientIP          sql.NullString
	createdAt         time.Time
}

func platformAuditLogPageFromDesc(row dbmodels.ListPlatformAuditLogsDescAcrossTenantsRow) platformAuditLogPageRow {
	return platformAuditLogPageRow{
		id:                row.ID,
		actorUserID:       row.ActorPlatformUserID,
		actorPublicID:     row.ActorPublicID,
		actorName:         row.ActorName,
		actorRole:         row.ActorRole,
		tenantPublicID:    row.TenantPublicID,
		tenantName:        row.TenantName,
		tenantDomain:      row.TenantDomain.String,
		tenantAdminDomain: row.TenantAdminDomain.String,
		action:            row.Action,
		targetType:        row.TargetType,
		targetID:          row.TargetID,
		targetPublicID:    row.TargetPublicID,
		targetName:        row.TargetName,
		outcome:           row.Outcome,
		reason:            row.Reason,
		clientIP:          row.ClientIp,
		createdAt:         row.CreatedAt,
	}
}

func platformAuditLogPageFromAsc(row dbmodels.ListPlatformAuditLogsAscAcrossTenantsRow) platformAuditLogPageRow {
	return platformAuditLogPageRow{
		id:                row.ID,
		actorUserID:       row.ActorPlatformUserID,
		actorPublicID:     row.ActorPublicID,
		actorName:         row.ActorName,
		actorRole:         row.ActorRole,
		tenantPublicID:    row.TenantPublicID,
		tenantName:        row.TenantName,
		tenantDomain:      row.TenantDomain.String,
		tenantAdminDomain: row.TenantAdminDomain.String,
		action:            row.Action,
		targetType:        row.TargetType,
		targetID:          row.TargetID,
		targetPublicID:    row.TargetPublicID,
		targetName:        row.TargetName,
		outcome:           row.Outcome,
		reason:            row.Reason,
		clientIP:          row.ClientIp,
		createdAt:         row.CreatedAt,
	}
}

func platformAuditLogToProto(row platformAuditLogPageRow) *publirasplatformv1.PlatformAuditLog {
	item := &publirasplatformv1.PlatformAuditLog{
		ActorUserPublicId: row.actorPublicID,
		ActorRole:         row.actorRole,
		Action:            row.action,
		Outcome:           row.outcome,
		CreatedAt:         row.createdAt.UTC().Format(time.RFC3339),
		ActorName:         row.actorName,
		TenantName:        row.tenantName,
		TargetName:        row.targetName,
		TenantDomain:      row.tenantDomain,
		TenantAdminDomain: row.tenantAdminDomain,
	}
	if row.actorUserID.Valid {
		item.ActorUserId = row.actorUserID.UUID.String()
	}
	if row.tenantPublicID != "" {
		item.TenantPublicId = row.tenantPublicID
	}
	if row.targetType.Valid {
		item.TargetType = row.targetType.String
	}
	if row.targetID.Valid {
		item.TargetId = row.targetID.String
	}
	if row.targetPublicID != "" {
		item.TargetPublicId = row.targetPublicID
	}
	if row.reason.Valid {
		item.Reason = row.reason.String
	}
	if row.clientIP.Valid {
		item.ClientIp = row.clientIP.String
	}
	return item
}

// actorUserPublicIDFilter reads the deprecated twin of actor_user_id, which
// the previous release's console sends alone, only while the key is empty.
func actorUserPublicIDFilter(actorUserID uuid.NullUUID, publicID string) sql.NullString {
	if actorUserID.Valid {
		return sql.NullString{}
	}
	return nullStringFilter(publicID)
}

func nullStringFilter(value string) sql.NullString {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: trimmed, Valid: true}
}

// idFilterKey is a primary key filter as a list key's value: empty while the
// filter is off.
func idFilterKey(id uuid.NullUUID) string {
	if !id.Valid {
		return ""
	}
	return id.UUID.String()
}

// idFilter reads the record a request's field narrows a list to by primary
// key, answering NULL for an empty one.
func idFilter(raw, field string) (uuid.NullUUID, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return uuid.NullUUID{}, nil
	}
	parsed, err := uuid.Parse(trimmed)
	if err != nil {
		return uuid.NullUUID{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s is not an identifier", field), field)
	}
	return uuid.NullUUID{UUID: parsed, Valid: true}, nil
}

// auditTimeFilter reads an RFC3339 instant the list may be narrowed by,
// answering NULL for an empty one.
func auditTimeFilter(name, value string) (sql.NullTime, error) {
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

type platformAuditLogQueryFilters struct {
	tenantID          uuid.NullUUID
	actorUserID       uuid.NullUUID
	actorUserPublicID sql.NullString
	action            sql.NullString
	createdFrom       sql.NullTime
	createdTo         sql.NullTime
}

func (s *platformServer) platformAuditLogPage(
	ctx context.Context,
	filters platformAuditLogQueryFilters,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]platformAuditLogPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListPlatformAuditLogsAscAcrossTenants(ctx, dbmodels.ListPlatformAuditLogsAscAcrossTenantsParams{
			FilterTenantID:          filters.tenantID,
			FilterActorUserID:       filters.actorUserID,
			FilterActorUserPublicID: filters.actorUserPublicID,
			FilterAction:            filters.action,
			FilterCreatedFrom:       filters.createdFrom,
			FilterCreatedTo:         filters.createdTo,
			CursorID:                uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive:         keys.Inclusive,
			CursorCreatedAt:         sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:                   limit,
		})
		if err != nil {
			return nil, err
		}

		return toPage(rows, platformAuditLogPageFromAsc), nil
	}

	rows, err := queries.ListPlatformAuditLogsDescAcrossTenants(ctx, dbmodels.ListPlatformAuditLogsDescAcrossTenantsParams{
		FilterTenantID:          filters.tenantID,
		FilterActorUserID:       filters.actorUserID,
		FilterActorUserPublicID: filters.actorUserPublicID,
		FilterAction:            filters.action,
		FilterCreatedFrom:       filters.createdFrom,
		FilterCreatedTo:         filters.createdTo,
		CursorID:                uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive:         keys.Inclusive,
		CursorCreatedAt:         sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:                   limit,
	})
	if err != nil {
		return nil, err
	}

	return toPage(rows, platformAuditLogPageFromDesc), nil
}

func (s *platformServer) ListAuditLogs(
	ctx context.Context,
	req *publirasplatformv1.ListAuditLogsRequest,
) (*publirasplatformv1.ListAuditLogsResponse, error) {
	actor, err := s.requirePlatformActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := actor.requirePerson(); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultListLimit, maxListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	tenantID, err := idFilter(req.TenantId, "tenant_id")
	if err != nil {
		return nil, err
	}
	actorUserID, err := idFilter(req.ActorUserId, "actor_user_id")
	if err != nil {
		return nil, err
	}
	createdFrom, err := auditTimeFilter("created_from", req.CreatedFrom)
	if err != nil {
		return nil, err
	}
	createdTo, err := auditTimeFilter("created_to", req.CreatedTo)
	if err != nil {
		return nil, err
	}
	if createdFrom.Valid && createdTo.Valid && !createdFrom.Time.Before(createdTo.Time) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "created_from must be before created_to")
	}
	filters := platformAuditLogQueryFilters{
		tenantID:          tenantID,
		actorUserID:       actorUserID,
		actorUserPublicID: actorUserPublicIDFilter(actorUserID, req.ActorUserPublicId), //nolint:staticcheck // read the deprecated field for requests from the previous release
		action:            nullStringFilter(req.Action),
		createdFrom:       createdFrom,
		createdTo:         createdTo,
	}
	// Each filter is keyed the way the request named it, so a token the
	// previous release issued still pages the list it was issued for.
	listKey := pagination.NewListKey("created_at_desc").
		Value("tenant_id", idFilterKey(tenantID)).
		Value("actor_user_public_id", filters.actorUserPublicID.String).
		Value("action", filters.action.String).
		Time("created_from", createdFrom.Time, createdFrom.Valid).
		Time("created_to", createdTo.Time, createdTo.Valid).
		Value("actor_user_id", idFilterKey(actorUserID))
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	rows, err := s.platformAuditLogPage(ctx, filters, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list platform audit logs", err, "platform_user_id", actor.UserID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	resp := &publirasplatformv1.ListAuditLogsResponse{
		AuditLogs: make([]*publirasplatformv1.PlatformAuditLog, len(rows)),
	}
	for index, row := range rows {
		resp.AuditLogs[index] = platformAuditLogToProto(row)
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			resp.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].createdAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			resp.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.createdAt, last.id)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		resp.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		resp.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return resp, nil
}
