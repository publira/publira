package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	userStatusActive    = "active"
	userStatusSuspended = "suspended"
	userStatusInactive  = "inactive"
)

// endUserAlreadySuspendedError and endUserNotSuspendedError refuse a
// moderation action that would change nothing, as SuspendOperator and
// UnsuspendOperator do, so the audit log records only changes that happened.
// Each call builds its own error because interceptors may write to its
// metadata.
func endUserAlreadySuspendedError() *connect.Error {
	return connect.NewError(connect.CodeFailedPrecondition, "user is already suspended")
}

func endUserNotSuspendedError() *connect.Error {
	return connect.NewError(connect.CodeFailedPrecondition, "user is not suspended")
}

// endUserTenant is the tenant an end user belongs to, all zero for a user
// with none.
type endUserTenant struct {
	id       uuid.NullUUID
	publicID string
	name     string
}

func newEndUser(id uuid.UUID, publicID, name, email, status string, createdAt time.Time, tenant endUserTenant, tenantMember bool) *publirasplatformv1.EndUser {
	user := &publirasplatformv1.EndUser{
		Id:             id.String(),
		PublicId:       publicID,
		Name:           name,
		Email:          email,
		Status:         status,
		CreatedAt:      createdAt.UTC().Format("2006-01-02T15:04:05Z"),
		TenantIds:      []string{}, //nolint:staticcheck // the previous release's console reads only this field
		TenantName:     tenant.name,
		TenantMember:   tenantMember,
		TenantPublicId: tenant.publicID,
	}
	if tenant.publicID != "" {
		user.TenantIds = []string{tenant.publicID} //nolint:staticcheck // the previous release's console reads only this field
	}
	if tenant.id.Valid {
		user.TenantId = tenant.id.UUID.String()
	}
	return user
}

type endUserPageRow struct {
	id        uuid.UUID
	publicID  string
	name      string
	email     string
	status    string
	createdAt time.Time
	tenant    endUserTenant
}

func endUserPageFromDesc(row dbmodels.ListEndUsersDescAcrossTenantsRow) endUserPageRow {
	return endUserPageRow{
		id:        row.ID,
		publicID:  row.PublicID,
		name:      row.Name,
		email:     row.Email,
		status:    row.Status,
		createdAt: row.CreatedAt,
		tenant:    endUserTenant{id: row.TenantID, publicID: row.TenantPublicID, name: row.TenantName},
	}
}

func endUserPageFromAsc(row dbmodels.ListEndUsersAscAcrossTenantsRow) endUserPageRow {
	return endUserPageRow{
		id:        row.ID,
		publicID:  row.PublicID,
		name:      row.Name,
		email:     row.Email,
		status:    row.Status,
		createdAt: row.CreatedAt,
		tenant:    endUserTenant{id: row.TenantID, publicID: row.TenantPublicID, name: row.TenantName},
	}
}

// endUserFromListRow builds the list's EndUser, which is never a tenant
// member: the list query leaves those accounts out.
func endUserFromListRow(u endUserPageRow) *publirasplatformv1.EndUser {
	return newEndUser(u.id, u.publicID, u.name, u.email, u.status, u.createdAt, u.tenant, false)
}

func (s *platformServer) endUserTenant(ctx context.Context, userID uuid.UUID) (endUserTenant, error) {
	tenant, err := s.queriesFor(ctx).GetTenantByUserIDAcrossTenants(ctx, userID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return endUserTenant{}, nil
		}
		return endUserTenant{}, s.internalDBError(ctx, "failed to get tenant by user id", err, "user_id", userID.String())
	}
	return endUserTenant{id: uuid.NullUUID{UUID: tenant.ID, Valid: true}, publicID: tenant.PublicID, name: tenant.Name}, nil
}

// writeEndUserEntry files action on the end user under actor and the user's
// tenant, on q, the transaction that makes the change, so the change and its
// entry commit together or not at all.
func (s *platformServer) writeEndUserEntry(ctx context.Context, q auditlog.Querier, actor platformActor, action string, tenantID, userID uuid.UUID) error {
	if err := auditlog.WritePlatform(ctx, q, s.logger, actor.audit(ctx).Entry(auditlog.PlatformEntry{
		TenantID:   tenantID,
		Action:     action,
		TargetType: "user",
		TargetID:   userID.String(),
		Outcome:    auditlog.OutcomeSuccess,
	})); err != nil {
		return s.internalDBError(ctx, "failed to write the end user audit entry", err, "action", action, "user_id", userID.String())
	}
	return nil
}

func parseEndUserID(raw string) (uuid.UUID, error) {
	id := strings.TrimSpace(raw)
	if id == "" {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "user_id is required")
	}
	parsed, err := uuid.Parse(id)
	if err != nil {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "user_id is not an identifier")
	}
	return parsed, nil
}

// ensureManageableEndUser reads the user a request names, refusing a tenant
// member, whom only the tenant manages.
func (s *platformServer) ensureManageableEndUser(ctx context.Context, userID uuid.UUID) (dbmodels.User, error) {
	user, err := s.queriesFor(ctx).GetUserByIDAcrossTenants(ctx, userID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.User{}, connect.NewError(connect.CodeNotFound, "user not found")
		}
		return dbmodels.User{}, s.internalDBError(ctx, "failed to get user", err, "user_id", userID.String())
	}
	// Every write that follows names the account's tenant, and no account is
	// created without one.
	if !user.TenantID.Valid {
		return dbmodels.User{}, connect.NewError(connect.CodeNotFound, "user not found")
	}

	member, err := s.isTenantMember(ctx, user.TenantID, user.ID)
	if err != nil {
		return dbmodels.User{}, err
	}
	if member {
		return dbmodels.User{}, connect.NewError(connect.CodePermissionDenied, "cannot operate tenant member users")
	}

	return user, nil
}

// isTenantMember reports whether the user holds a role on tenantID, which
// makes the account one that only the tenant manages. EndUser.tenant_member
// reports it from here, so it answers what ensureManageableEndUser refuses.
func (s *platformServer) isTenantMember(ctx context.Context, tenantID uuid.NullUUID, userID uuid.UUID) (bool, error) {
	if !tenantID.Valid {
		return false, nil
	}
	tenantRoles, err := s.queriesFor(ctx).ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID.UUID, UserID: userID})
	if err != nil {
		return false, s.internalDBError(ctx, "failed to list tenant user roles", err, "user_id", userID.String())
	}
	return len(tenantRoles) > 0, nil
}

// parseUserIDs reads the user_ids filter, refusing a value that is not a
// primary key rather than matching nothing for it.
func parseUserIDs(values []string) ([]uuid.UUID, error) {
	ids := make([]uuid.UUID, 0, len(values))
	seen := make(map[uuid.UUID]struct{}, len(values))
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			continue
		}
		id, err := uuid.Parse(trimmed)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "user_ids contains a value that is not an identifier")
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return ids, nil
}

func uuidStrings(ids []uuid.UUID) []string {
	values := make([]string, len(ids))
	for index, id := range ids {
		values[index] = id.String()
	}
	return values
}

type endUserQueryFilters struct {
	createdAfter   sql.NullTime
	createdBefore  sql.NullTime
	userIDs        []uuid.UUID
	status         sql.NullString
	tenantPublicID sql.NullString
	tenantID       uuid.NullUUID
	email          sql.NullString
}

func (s *platformServer) endUserPage(
	ctx context.Context,
	filters endUserQueryFilters,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]endUserPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListEndUsersAscAcrossTenants(ctx, dbmodels.ListEndUsersAscAcrossTenantsParams{
			CreatedAfter:    filters.createdAfter,
			CreatedBefore:   filters.createdBefore,
			Ids:             filters.userIDs,
			Status:          filters.status,
			TenantPublicID:  filters.tenantPublicID,
			TenantID:        filters.tenantID,
			Email:           filters.email,
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
		if err != nil {
			return nil, err
		}

		return toPage(rows, endUserPageFromAsc), nil
	}

	rows, err := queries.ListEndUsersDescAcrossTenants(ctx, dbmodels.ListEndUsersDescAcrossTenantsParams{
		CreatedAfter:    filters.createdAfter,
		CreatedBefore:   filters.createdBefore,
		Ids:             filters.userIDs,
		Status:          filters.status,
		TenantPublicID:  filters.tenantPublicID,
		TenantID:        filters.tenantID,
		Email:           filters.email,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
	if err != nil {
		return nil, err
	}

	return toPage(rows, endUserPageFromDesc), nil
}

func (s *platformServer) ListEndUsers(
	ctx context.Context,
	req *publirasplatformv1.ListEndUsersRequest,
) (*publirasplatformv1.ListEndUsersResponse, error) {
	if _, err := s.requirePlatformActor(ctx, rpcmiddleware.RequestHeader(ctx)); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultListLimit, maxListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}

	var createdAfterFilter sql.NullTime
	if req.CreatedAfter != "" {
		t, parseErr := time.Parse(time.RFC3339, req.CreatedAfter)
		if parseErr != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "invalid created_after format")
		}
		createdAfterFilter = sql.NullTime{Time: t, Valid: true}
	}
	var createdBeforeFilter sql.NullTime
	if req.CreatedBefore != "" {
		t, parseErr := time.Parse(time.RFC3339, req.CreatedBefore)
		if parseErr != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "invalid created_before format")
		}
		createdBeforeFilter = sql.NullTime{Time: t, Valid: true}
	}

	userIDs, err := parseUserIDs(req.UserIds)
	if err != nil {
		return nil, err
	}
	filterStatus := strings.TrimSpace(req.Status)
	filterTenantID, err := idFilter(req.TenantId, "tenant_id")
	if err != nil {
		return nil, err
	}
	// The public ID twin is read only while tenant_id is empty, for the
	// console of the previous release that sends nothing else.
	var filterTenantPublicID string
	if !filterTenantID.Valid {
		filterTenantPublicID = strings.TrimSpace(req.TenantPublicId) //nolint:staticcheck // read the deprecated field for requests from the previous release
	}
	filterEmail := emailaddress.Canonical(strings.TrimSpace(req.Email))
	filters := endUserQueryFilters{
		createdAfter:   createdAfterFilter,
		createdBefore:  createdBeforeFilter,
		userIDs:        userIDs,
		status:         sql.NullString{String: filterStatus, Valid: filterStatus != ""},
		tenantPublicID: sql.NullString{String: filterTenantPublicID, Valid: filterTenantPublicID != ""},
		tenantID:       filterTenantID,
		email:          sql.NullString{String: filterEmail, Valid: filterEmail != ""},
	}
	listKey := pagination.NewListKey("created_at_desc").
		Time("created_after", createdAfterFilter.Time, createdAfterFilter.Valid).
		Time("created_before", createdBeforeFilter.Time, createdBeforeFilter.Valid).
		Value("status", filterStatus).
		Values("user_ids", uuidStrings(userIDs)).
		Value("tenant_public_id", filterTenantPublicID).
		Value("email", filterEmail).
		Value("tenant_id", idFilterKey(filterTenantID))
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	users, err := s.endUserPage(ctx, filters, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list end users", err)
	}
	users, hasMore := pagination.Page(users, limit, cursor.Direction)

	resp := &publirasplatformv1.ListEndUsersResponse{
		Users: make([]*publirasplatformv1.EndUser, 0, len(users)),
	}
	for _, u := range users {
		resp.Users = append(resp.Users, endUserFromListRow(u))
	}
	switch {
	case len(users) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			resp.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, users[0].createdAt, users[0].id)
		}
		if hasNext {
			last := users[len(users)-1]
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

func (s *platformServer) GetEndUser(
	ctx context.Context,
	req *publirasplatformv1.GetEndUserRequest,
) (*publirasplatformv1.GetEndUserResponse, error) {
	if _, err := s.requirePlatformActor(ctx, rpcmiddleware.RequestHeader(ctx)); err != nil {
		return nil, err
	}

	publicID := strings.TrimSpace(req.PublicId)
	if publicID == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "public_id is required")
	}

	user, err := s.queriesFor(ctx).GetUserByPublicIDAcrossTenants(ctx, publicID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		return nil, s.internalDBError(ctx, "failed to get end user", err, "public_id", publicID)
	}

	tenant, err := s.endUserTenant(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	member, err := s.isTenantMember(ctx, user.TenantID, user.ID)
	if err != nil {
		return nil, err
	}

	return &publirasplatformv1.GetEndUserResponse{
		User: newEndUser(user.ID, user.PublicID, user.Name, user.Email, user.Status, user.CreatedAt, tenant, member),
	}, nil
}

func (s *platformServer) SuspendEndUser(
	ctx context.Context,
	req *publirasplatformv1.SuspendEndUserRequest,
) (*publirasplatformv1.SuspendEndUserResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	userID, err := parseEndUserID(req.UserId)
	if err != nil {
		return nil, err
	}
	user, err := s.ensureManageableEndUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user.Status == userStatusSuspended {
		return nil, endUserAlreadySuspendedError()
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin end user suspension", err, "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The query matches no row once the account is suspended, which covers a
	// suspension committed after the check above.
	updated, err := txq.SuspendUserByID(ctx, dbmodels.SuspendUserByIDParams{TenantID: user.TenantID.UUID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, endUserAlreadySuspendedError()
		}
		return nil, s.internalDBError(ctx, "failed to suspend end user", err, "user_id", user.ID.String())
	}

	// Invalidate the existing sessions.
	if _, err := txq.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: user.TenantID.UUID, ID: updated.ID}); err != nil {
		return nil, s.internalDBError(ctx, "failed to bump end user credentials version", err, "user_id", updated.ID.String())
	}

	if err := s.writeEndUserEntry(ctx, txq, actor, "user_suspended", updated.TenantID.UUID, updated.ID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit end user suspension", err, "user_id", updated.ID.String())
	}

	tenant, err := s.endUserTenant(ctx, updated.ID)
	if err != nil {
		return nil, err
	}

	return &publirasplatformv1.SuspendEndUserResponse{
		// ensureManageableEndUser let the account through, so it holds no
		// tenant role.
		User: newEndUser(updated.ID, updated.PublicID, updated.Name, updated.Email, updated.Status, updated.CreatedAt, tenant, false),
	}, nil
}

func (s *platformServer) UnsuspendEndUser(
	ctx context.Context,
	req *publirasplatformv1.UnsuspendEndUserRequest,
) (*publirasplatformv1.UnsuspendEndUserResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	userID, err := parseEndUserID(req.UserId)
	if err != nil {
		return nil, err
	}
	user, err := s.ensureManageableEndUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user.Status != userStatusSuspended {
		return nil, endUserNotSuspendedError()
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin end user unsuspension", err, "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The query matches no row unless the account is suspended, which covers
	// an unsuspension committed after the check above.
	updated, err := txq.UnsuspendUserByID(ctx, dbmodels.UnsuspendUserByIDParams{TenantID: user.TenantID.UUID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, endUserNotSuspendedError()
		}
		return nil, s.internalDBError(ctx, "failed to unsuspend end user", err, "user_id", user.ID.String())
	}

	if err := s.writeEndUserEntry(ctx, txq, actor, "user_unsuspended", updated.TenantID.UUID, updated.ID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit end user unsuspension", err, "user_id", updated.ID.String())
	}

	tenant, err := s.endUserTenant(ctx, updated.ID)
	if err != nil {
		return nil, err
	}

	return &publirasplatformv1.UnsuspendEndUserResponse{
		// ensureManageableEndUser let the account through, so it holds no
		// tenant role.
		User: newEndUser(updated.ID, updated.PublicID, updated.Name, updated.Email, updated.Status, updated.CreatedAt, tenant, false),
	}, nil
}

func (s *platformServer) DeleteEndUser(
	ctx context.Context,
	req *publirasplatformv1.DeleteEndUserRequest,
) (*publirasplatformv1.DeleteEndUserResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	userID, err := parseEndUserID(req.UserId)
	if err != nil {
		return nil, err
	}
	user, err := s.ensureManageableEndUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin end user deletion", err, "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)
	// Queued before the delete takes the account's links, and the Apple tokens
	// they hold, with it, and leaves its subscriptions naming no one.
	if err := outbox.QueueAppleSignInTokenRevocationsForUser(ctx, txq, user.TenantID.UUID, user.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to queue the apple token revocations", err, "user_id", user.ID.String())
	}
	if err := outbox.QueueSubscriptionCancellationsForUser(ctx, txq, user.TenantID.UUID, user.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to queue the subscription cancellations", err, "user_id", user.ID.String())
	}
	if err := txq.DeleteUserByID(ctx, dbmodels.DeleteUserByIDParams{TenantID: user.TenantID.UUID, ID: user.ID}); err != nil {
		return nil, s.internalDBError(ctx, "failed to delete end user", err, "user_id", user.ID.String())
	}
	if err := s.writeEndUserEntry(ctx, txq, actor, "user_deleted", user.TenantID.UUID, user.ID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit end user deletion", err, "user_id", user.ID.String())
	}

	return &publirasplatformv1.DeleteEndUserResponse{
		PublicId: user.PublicID,
	}, nil
}
