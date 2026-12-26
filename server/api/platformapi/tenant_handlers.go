package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/platformtenants"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/tenanttz"
)

const (
	defaultListLimit = 20
	maxListLimit     = 100
)

// tenantToProto renders a tenant row. platformDefaultTimezone yields the
// platform-wide default and is consulted only when the stored value is unusable.
func tenantToProto(t dbmodels.Tenant, platformDefaultTimezone func() string) *publirasplatformv1.Tenant {
	adminDomain := ""
	if t.AdminDomain.Valid {
		adminDomain = strings.TrimSpace(t.AdminDomain.String)
	}
	imageDomain := ""
	if t.ImageDomain.Valid {
		imageDomain = strings.TrimSpace(t.ImageDomain.String)
	}

	return &publirasplatformv1.Tenant{
		Id:          t.ID.String(),
		PublicId:    t.PublicID,
		Name:        t.Name,
		Status:      tenantstatus.Of(t),
		CreatedAt:   apitime.Format(t.CreatedAt),
		Domain:      t.Domain,
		AdminDomain: adminDomain,
		ImageDomain: imageDomain,
		Timezone:    tenanttz.Resolve(t.Timezone, platformDefaultTimezone),
	}
}

func (s *platformServer) ListTenants(
	ctx context.Context,
	req *publirasplatformv1.ListTenantsRequest,
) (*publirasplatformv1.ListTenantsResponse, error) {
	limit := pagination.NormalizeLimit(req.Limit, defaultListLimit, maxListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	filterName := strings.TrimSpace(req.Name)
	filterStatus := strings.TrimSpace(req.Status)
	listKey := pagination.NewListKey("created_at_desc").
		Value("name", filterName).
		Value("status", filterStatus)
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	tenants, err := s.tenantPage(ctx, filterName, filterStatus, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenants", err)
	}
	tenants, hasMore := pagination.Page(tenants, limit, cursor.Direction)

	resp := &publirasplatformv1.ListTenantsResponse{
		Tenants: make([]*publirasplatformv1.Tenant, len(tenants)),
	}
	platformDefaultTimezone := platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))
	for i, t := range tenants {
		resp.Tenants[i] = tenantToProto(t, platformDefaultTimezone)
	}
	switch {
	case len(tenants) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			resp.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, tenants[0].CreatedAt, tenants[0].ID)
		}
		if hasNext {
			last := tenants[len(tenants)-1]
			resp.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.ID)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		resp.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		resp.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return resp, nil
}

func (s *platformServer) tenantPage(
	ctx context.Context,
	filterName, filterStatus string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.Tenant, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		return queries.ListTenantsAsc(ctx, dbmodels.ListTenantsAscParams{
			FilterName:      sql.NullString{String: filterName, Valid: filterName != ""},
			FilterStatus:    sql.NullString{String: filterStatus, Valid: filterStatus != ""},
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
	}

	return queries.ListTenantsDesc(ctx, dbmodels.ListTenantsDescParams{
		FilterName:      sql.NullString{String: filterName, Valid: filterName != ""},
		FilterStatus:    sql.NullString{String: filterStatus, Valid: filterStatus != ""},
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
}

func (s *platformServer) GetTenant(
	ctx context.Context,
	req *publirasplatformv1.GetTenantRequest,
) (*publirasplatformv1.GetTenantResponse, error) {
	tenant, err := platformtenants.Get(ctx, s.queriesFor(ctx), req.PublicId)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to get tenant", err, "public_id", req.PublicId)
	}

	return &publirasplatformv1.GetTenantResponse{
		Tenant: tenantToProto(tenant, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

func (s *platformServer) CreateTenant(
	ctx context.Context,
	req *publirasplatformv1.CreateTenantRequest,
) (*publirasplatformv1.CreateTenantResponse, error) {
	creation, err := platformtenants.CreateParams{
		Name:               req.Name,
		Domain:             req.Domain,
		AdminDomain:        req.AdminDomain,
		ImageDomain:        req.ImageDomain,
		DefaultLocale:      req.DefaultLocale,
		SupportedLocales:   req.SupportedLocales,
		InitialAdminEmails: req.InitialAdminEmails,
	}.Validate()
	if err != nil {
		return nil, s.tenantError(ctx, "invalid create tenant request", err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}
	// A new tenant has no users yet, so every initial administrator is sent an
	// invitation, and each one is charged once the hosts are cleared and before
	// the tenant is written. The limits are read before the transaction opens,
	// while no connection or lock is held.
	mail, err := s.mail.Resolve(ctx, mailguard.PlatformScope)
	if err != nil {
		return nil, err
	}
	charge := func(ctx context.Context) error {
		return mail.AllowEach(ctx, creation.InitialAdminEmails())
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create tenant transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	created, err := platformtenants.Create(ctx, tx, s.logger, actor, creation, charge)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to create tenant", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create tenant", err, "tenant_id", created.Tenant.ID.String())
	}

	return &publirasplatformv1.CreateTenantResponse{
		Tenant: tenantToProto(created.Tenant, func() string { return created.Tenant.Timezone }),
	}, nil
}

// tenantError maps what platformtenants and tenantmembers refuse to this
// API's codes, naming the request field when the refusal has one. A Connect
// error, which is what the mail guard refuses with, passes through; anything
// else is a database failure.
func (s *platformServer) tenantError(ctx context.Context, msg string, err error, keyvals ...any) error {
	if fieldErr := rpcerrors.FromFieldError(err); fieldErr != nil {
		return fieldErr
	}
	var connectErr *connect.Error
	switch {
	case errors.As(err, &connectErr):
		return connectErr
	case errors.Is(err, platformtenants.ErrNoChange),
		errors.Is(err, errUserOrEmailRequired),
		errors.Is(err, errUserAndEmailBothSet):
		return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	case errors.Is(err, platformtenants.ErrNotFound),
		errors.Is(err, tenantmembers.ErrMemberNotFound),
		errors.Is(err, tenantmembers.ErrInvitationNotFound):
		return connect.NewError(connect.CodeNotFound, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrAlreadyMember), errors.Is(err, tenantmembers.ErrRoleAlreadyHeld):
		return connect.NewError(connect.CodeAlreadyExists, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrInvitationAccepted), errors.Is(err, tenantmembers.ErrInvitationWasCanceled):
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrAccountSuspended):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonAccountSuspended)
	case errors.Is(err, tenantmembers.ErrAccountUnconfirmed):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonAccountUnconfirmed)
	case errors.Is(err, platformtenants.ErrNotSuspended):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantNotSuspended)
	case errors.Is(err, platformtenants.ErrDeleting):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantDeleting)
	default:
		return s.internalDBError(ctx, msg, err, keyvals...)
	}
}

func (s *platformServer) SuspendTenant(
	ctx context.Context,
	req *publirasplatformv1.SuspendTenantRequest,
) (*publirasplatformv1.SuspendTenantResponse, error) {
	tenant, err := s.setTenantStatus(ctx, req.TenantId, platformtenants.Suspend, "suspend tenant")
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.SuspendTenantResponse{
		Tenant: tenantToProto(tenant, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

func (s *platformServer) ResumeTenant(
	ctx context.Context,
	req *publirasplatformv1.ResumeTenantRequest,
) (*publirasplatformv1.ResumeTenantResponse, error) {
	tenant, err := s.setTenantStatus(ctx, req.TenantId, platformtenants.Resume, "resume tenant")
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.ResumeTenantResponse{
		Tenant: tenantToProto(tenant, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

func (s *platformServer) DeleteTenant(
	ctx context.Context,
	req *publirasplatformv1.DeleteTenantRequest,
) (*publirasplatformv1.DeleteTenantResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}
	tenant, err := s.setTenantStatus(ctx, req.TenantId, func(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, id uuid.UUID) (dbmodels.Tenant, error) {
		return platformtenants.Delete(ctx, tx, logger, actor, id, req.Name)
	}, "delete tenant")
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.DeleteTenantResponse{
		Tenant: tenantToProto(tenant, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

type tenantStatusChange func(context.Context, *sql.Tx, *slog.Logger, auditlog.PlatformActor, uuid.UUID) (dbmodels.Tenant, error)

func (s *platformServer) setTenantStatus(ctx context.Context, rawID string, change tenantStatusChange, what string) (dbmodels.Tenant, error) {
	tenantID, err := parseTenantID(rawID)
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return dbmodels.Tenant{}, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return dbmodels.Tenant{}, s.internalDBError(ctx, "failed to begin "+what+" transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	tenant, err := change(ctx, tx, s.logger, actor, tenantID)
	if err != nil {
		return dbmodels.Tenant{}, s.tenantError(ctx, "failed to "+what, err, "tenant_id", tenantID.String())
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.Tenant{}, s.internalDBError(ctx, "failed to commit "+what, err, "tenant_id", tenantID.String())
	}
	return tenant, nil
}

func (s *platformServer) UpdateTenant(
	ctx context.Context,
	req *publirasplatformv1.UpdateTenantRequest,
) (*publirasplatformv1.UpdateTenantResponse, error) {
	tenantID, err := parseTenantID(req.TenantId)
	if err != nil {
		return nil, err
	}
	// Only the fields the request carries change, so a form that edits the name
	// cannot write back a host it read before someone else changed it.
	change, err := platformtenants.UpdateParams{
		ID:          tenantID,
		Name:        req.Name,
		Domain:      req.Domain,
		AdminDomain: req.AdminDomain,
		ImageDomain: req.ImageDomain,
	}.Validate()
	if err != nil {
		return nil, s.tenantError(ctx, "invalid update tenant request", err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update tenant transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	tenant, err := platformtenants.Update(ctx, tx, s.logger, actor, change)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to update tenant", err, "tenant_id", tenantID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update tenant", err, "tenant_id", tenantID.String())
	}

	return &publirasplatformv1.UpdateTenantResponse{
		Tenant: tenantToProto(tenant, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

func tenantMemberToProto(member tenantmembers.Member) *publirasplatformv1.TenantMember {
	return &publirasplatformv1.TenantMember{
		UserId:       member.UserID.String(),
		UserPublicId: member.PublicID,
		Name:         member.Name,
		Email:        member.Email,
		Role:         member.Role,
		Status:       member.Status,
		CreatedAt:    apitime.Format(member.CreatedAt),
	}
}

func (s *platformServer) ListTenantMembers(
	ctx context.Context,
	req *publirasplatformv1.ListTenantMembersRequest,
) (*publirasplatformv1.ListTenantMembersResponse, error) {
	tenantID, err := parseTenantID(req.TenantId)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultListLimit, maxListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := pagination.NewListKey("created_at_desc").Value("tenant_id", tenantID.String())
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	tenant, err := s.tenant(ctx, tenantID)
	if err != nil {
		return nil, err
	}

	rows, err := tenantmembers.ListMembers(ctx, s.queriesFor(ctx), tenantmembers.ListParams{
		TenantID:  tenant.ID,
		Keys:      keys,
		Direction: cursor.Direction,
		Limit:     limit + 1,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenant members", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	resp := &publirasplatformv1.ListTenantMembersResponse{
		Members: make([]*publirasplatformv1.TenantMember, len(rows)),
	}
	for i, row := range rows {
		resp.Members[i] = tenantMemberToProto(row)
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			resp.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].UserID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			resp.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.UserID)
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

func (s *platformServer) AddTenantMember(
	ctx context.Context,
	req *publirasplatformv1.AddTenantMemberRequest,
) (*publirasplatformv1.AddTenantMemberResponse, error) {
	tenantID, err := parseTenantID(req.TenantId)
	if err != nil {
		return nil, err
	}
	userID, err := parseUserID(req.UserId)
	if err != nil {
		return nil, s.tenantError(ctx, "invalid add tenant member request", err)
	}
	params := tenantmembers.AddParams{
		UserID: userID,
		Email:  req.Email,
		Role:   req.Role,
	}
	if err := params.Validate(); err != nil {
		return nil, s.tenantError(ctx, "invalid add tenant member request", addMemberRefusal(err))
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	tenant, err := s.tenant(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	params.TenantID = tenant.ID

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin add tenant member transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := platformtenants.AddMember(ctx, tx, s.logger, actor, params)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to add tenant member", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit add tenant member", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publirasplatformv1.AddTenantMemberResponse{
		Member: tenantMemberToProto(member),
	}, nil
}

// UpdateTenantMemberRole and RemoveTenantMember do not keep a tenant_admin in
// place: the platform is how a tenant with none gets one back, and the operator
// has to be able to take the role from a compromised last administrator.
func (s *platformServer) UpdateTenantMemberRole(
	ctx context.Context,
	req *publirasplatformv1.UpdateTenantMemberRoleRequest,
) (*publirasplatformv1.UpdateTenantMemberRoleResponse, error) {
	tenantID, err := parseTenantID(req.TenantId)
	if err != nil {
		return nil, err
	}
	userID, err := requireUserID(req.UserId)
	if err != nil {
		return nil, s.tenantError(ctx, "invalid update tenant member role request", err)
	}
	params := tenantmembers.UpdateRoleParams{
		UserID: userID,
		Role:   req.Role,
	}
	if err := params.Validate(); err != nil {
		return nil, s.tenantError(ctx, "invalid update tenant member role request", err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	tenant, err := s.tenant(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	params.TenantID = tenant.ID

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update tenant member role transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := platformtenants.UpdateMemberRole(ctx, tx, s.logger, actor, params)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to update tenant member role", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update tenant member role", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publirasplatformv1.UpdateTenantMemberRoleResponse{
		Member: tenantMemberToProto(member),
	}, nil
}

func (s *platformServer) RemoveTenantMember(
	ctx context.Context,
	req *publirasplatformv1.RemoveTenantMemberRequest,
) (*publirasplatformv1.RemoveTenantMemberResponse, error) {
	tenantID, err := parseTenantID(req.TenantId)
	if err != nil {
		return nil, err
	}
	userID, err := requireUserID(req.UserId)
	if err != nil {
		return nil, s.tenantError(ctx, "invalid remove tenant member request", err)
	}
	params := tenantmembers.RemoveParams{UserID: userID}
	if err := params.Validate(); err != nil {
		return nil, s.tenantError(ctx, "invalid remove tenant member request", err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	tenant, err := s.tenant(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	params.TenantID = tenant.ID

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin remove tenant member transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := platformtenants.RemoveMember(ctx, tx, s.logger, actor, params)
	if err != nil {
		return nil, s.tenantError(ctx, "failed to remove tenant member", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit remove tenant member", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publirasplatformv1.RemoveTenantMemberResponse{
		UserId:       member.UserID.String(),
		UserPublicId: member.PublicID,
	}, nil
}

// parseTenantID reads the internal ID a request names its tenant by, refusing a
// blank or malformed one with a violation on tenant_id. The tenant header is not
// read: an operator belongs to no tenant, so the request alone says which one it
// acts on.
func parseTenantID(raw string) (uuid.UUID, error) {
	id, err := platformtenants.ParseID(raw)
	if err != nil {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, platformtenants.FieldTenantID)
	}
	return id, nil
}

// parseUserID parses the user_id a member request names, which AddTenantMember
// leaves blank when it names the user by email instead.
func parseUserID(raw string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return uuid.Nil, nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, &fielderr.Invalid{Field: fieldUserID, Err: errUserIDInvalid}
	}
	return id, nil
}

// requireUserID is [parseUserID] refusing a blank user_id.
func requireUserID(raw string) (uuid.UUID, error) {
	id, err := parseUserID(raw)
	if err == nil && id == uuid.Nil {
		return uuid.Nil, &fielderr.Invalid{Field: fieldUserID, Err: errUserIDRequired}
	}
	return id, err
}

const fieldUserID = "user_id"

var (
	errUserIDRequired      = errors.New("user_id is required")
	errUserIDInvalid       = errors.New("user_id must be a UUID")
	errUserOrEmailRequired = errors.New("user_id or email is required")
	errUserAndEmailBothSet = errors.New("user_id and email cannot both be set")
)

// addMemberRefusal words tenantmembers' user-or-email refusals with the field
// this API names the user by; tenantmembers speaks for its public-ID callers.
func addMemberRefusal(err error) error {
	switch {
	case errors.Is(err, tenantmembers.ErrUserOrEmailRequired):
		return errUserOrEmailRequired
	case errors.Is(err, tenantmembers.ErrUserAndEmailBothSet):
		return errUserAndEmailBothSet
	default:
		return err
	}
}
