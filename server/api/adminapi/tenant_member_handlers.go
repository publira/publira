package adminapi

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
)

const (
	defaultTenantMemberListLimit = 20
	maxTenantMemberListLimit     = 100
)

func tenantMemberToProto(member tenantmembers.Member) *publiraadminv1.TenantMember {
	return &publiraadminv1.TenantMember{
		UserPublicId: member.PublicID,
		UserId:       member.UserID.String(),
		Name:         member.Name,
		Email:        member.Email,
		Role:         member.Role,
		Status:       member.Status,
		CreatedAt:    member.CreatedAt.UTC().Format(time.RFC3339),
	}
}

func tenantAdminInvitationToProto(invitation dbmodels.TenantAdminInvitation, now time.Time) *publiraadminv1.TenantAdminInvitation {
	acceptedAt := ""
	if invitation.AcceptedAt.Valid {
		acceptedAt = invitation.AcceptedAt.Time.UTC().Format(time.RFC3339)
	}
	canceledAt := ""
	if invitation.CanceledAt.Valid {
		canceledAt = invitation.CanceledAt.Time.UTC().Format(time.RFC3339)
	}
	return &publiraadminv1.TenantAdminInvitation{
		Id:         invitation.ID.String(),
		Email:      invitation.Email,
		Status:     tenantmembers.InvitationStatus(invitation, now),
		CreatedAt:  invitation.CreatedAt.UTC().Format(time.RFC3339),
		ExpiresAt:  invitation.ExpiresAt.UTC().Format(time.RFC3339),
		AcceptedAt: acceptedAt,
		CanceledAt: canceledAt,
		Role:       invitation.Role,
	}
}

// roleGrantedReason is the reason an audit entry that grants a console role
// records, naming the role the way [auditlog.TenantEntry.Reason] keeps the
// detail of a successful change.
func roleGrantedReason(role string) string {
	return "role=" + role
}

// tenantMembersError maps what tenantmembers refuses to this API's codes;
// anything else is a database failure.
func (s *adminServer) tenantMembersError(ctx context.Context, msg string, err error, keyvals ...any) error {
	var connectErr *connect.Error
	switch {
	case errors.As(err, &connectErr):
		return connectErr
	case errors.Is(err, tenantmembers.ErrLastAdmin):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonLastTenantAdmin)
	case errors.Is(err, tenantmembers.ErrUserPublicIDRequired),
		errors.Is(err, tenantmembers.ErrUserOrEmailRequired),
		errors.Is(err, tenantmembers.ErrInvalidRole),
		errors.Is(err, tenantmembers.ErrEmailRequired),
		errors.Is(err, tenantmembers.ErrInvalidEmail):
		return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrMemberNotFound), errors.Is(err, tenantmembers.ErrInvitationNotFound):
		return connect.NewError(connect.CodeNotFound, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrAlreadyMember), errors.Is(err, tenantmembers.ErrRoleAlreadyHeld):
		return connect.NewError(connect.CodeAlreadyExists, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrInvitationAccepted):
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case errors.Is(err, tenantmembers.ErrInvitationWasCanceled):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonInvitationCanceled)
	case errors.Is(err, tenantmembers.ErrAccountSuspended):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonAccountSuspended)
	case errors.Is(err, tenantmembers.ErrAccountUnconfirmed):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonAccountUnconfirmed)
	default:
		return s.internalDBError(ctx, msg, err, keyvals...)
	}
}

// writeTenantMemberChange writes the entry of a change to the staff or their
// invitations on queries, the querier of the transaction that makes it.
func (s *adminServer) writeTenantMemberChange(ctx context.Context, queries auditlog.Querier, tenant dbmodels.Tenant, session rpcmiddleware.SessionContext, action, targetType, targetID, reason string) error {
	return s.writeChangeAudit(ctx, queries, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: session.User.ID,
		ActorRole:   session.Role,
		Action:      action,
		TargetType:  targetType,
		TargetID:    targetID,
		Outcome:     auditlog.OutcomeSuccess,
		Reason:      reason,
		ClientIP:    clientip.FromContext(ctx),
	})
}

func decodeTimeUUIDToken(token string) (pagination.Cursor, pagination.TimeUUIDKeys, error) {
	cursor, err := pagination.Decode(token)
	if err != nil {
		return pagination.Cursor{}, pagination.TimeUUIDKeys{}, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeTimeUUID(cursor)
		if err != nil {
			return pagination.Cursor{}, pagination.TimeUUIDKeys{}, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}
	return cursor, keys, nil
}

func (s *adminServer) ListTenantMembers(
	ctx context.Context,
	req *publiraadminv1.ListTenantMembersRequest,
) (*publiraadminv1.ListTenantMembersResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultTenantMemberListLimit, maxTenantMemberListLimit)
	cursor, keys, err := decodeTimeUUIDToken(req.Token)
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

	res := &publiraadminv1.ListTenantMembersResponse{Members: make([]*publiraadminv1.TenantMember, len(rows))}
	for i, row := range rows {
		res.Members[i] = tenantMemberToProto(row)
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].UserID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.UserID)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return res, nil
}

func (s *adminServer) UpdateTenantMemberRole(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantMemberRoleRequest,
) (*publiraadminv1.UpdateTenantMemberRoleResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	userID, err := memberUserID(req.UserId)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update tenant member role transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := tenantmembers.UpdateRole(ctx, tx, tenantmembers.UpdateRoleParams{
		TenantID:    tenant.ID,
		UserID:      userID,
		Role:        req.Role,
		KeepAnAdmin: true,
	})
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to update tenant member role", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeTenantMemberChange(ctx, dbmodels.New(tx), tenant, session, "tenant_member_role_updated", "user", member.PublicID, roleGrantedReason(member.Role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update tenant member role", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publiraadminv1.UpdateTenantMemberRoleResponse{Member: tenantMemberToProto(member)}, nil
}

func (s *adminServer) AddTenantMember(
	ctx context.Context,
	req *publiraadminv1.AddTenantMemberRequest,
) (*publiraadminv1.AddTenantMemberResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	// The console names the user by address alone, so an empty one is the
	// address missing rather than tenantmembers' user-or-address refusal.
	if strings.TrimSpace(req.Email) == "" {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, tenantmembers.ErrEmailRequired, tenantmembers.FieldEmail)
	}
	params := tenantmembers.AddParams{TenantID: tenant.ID, Email: req.Email, Role: req.Role}
	if err := params.Validate(); err != nil {
		return nil, s.tenantMembersError(ctx, "invalid add tenant member request", err, "tenant_id", tenant.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin add tenant member transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := tenantmembers.Add(ctx, tx, params)
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to add tenant member", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeTenantMemberChange(ctx, dbmodels.New(tx), tenant, session, "tenant_member_added", "user", member.PublicID, roleGrantedReason(member.Role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit add tenant member", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publiraadminv1.AddTenantMemberResponse{Member: tenantMemberToProto(member)}, nil
}

func (s *adminServer) RemoveTenantMember(
	ctx context.Context,
	req *publiraadminv1.RemoveTenantMemberRequest,
) (*publiraadminv1.RemoveTenantMemberResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	userID, err := memberUserID(req.UserId)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin remove tenant member transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	member, err := tenantmembers.Remove(ctx, tx, tenantmembers.RemoveParams{
		TenantID:    tenant.ID,
		UserID:      userID,
		KeepAnAdmin: true,
	})
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to remove tenant member", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeTenantMemberChange(ctx, dbmodels.New(tx), tenant, session, "tenant_member_removed", "user", member.PublicID, ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit remove tenant member", err, "tenant_id", tenant.ID.String(), "user_id", member.UserID.String())
	}

	return &publiraadminv1.RemoveTenantMemberResponse{UserPublicId: member.PublicID, UserId: member.UserID.String()}, nil
}

func memberUserID(raw string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("user_id is required"), "user_id")
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("user_id must be a UUID"), "user_id")
	}
	return id, nil
}

func (s *adminServer) ListTenantAdminInvitations(
	ctx context.Context,
	req *publiraadminv1.ListTenantAdminInvitationsRequest,
) (*publiraadminv1.ListTenantAdminInvitationsResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultTenantMemberListLimit, maxTenantMemberListLimit)
	cursor, keys, err := decodeTimeUUIDToken(req.Token)
	if err != nil {
		return nil, err
	}

	rows, err := tenantmembers.ListInvitations(ctx, s.queriesFor(ctx), tenantmembers.ListParams{
		TenantID:  tenant.ID,
		Keys:      keys,
		Direction: cursor.Direction,
		Limit:     limit + 1,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenant admin invitations", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	now := time.Now()
	res := &publiraadminv1.ListTenantAdminInvitationsResponse{Invitations: make([]*publiraadminv1.TenantAdminInvitation, len(rows))}
	for i, row := range rows {
		res.Invitations[i] = tenantAdminInvitationToProto(row, now)
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.ID)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return res, nil
}

func (s *adminServer) CreateTenantAdminInvitation(
	ctx context.Context,
	req *publiraadminv1.CreateTenantAdminInvitationRequest,
) (*publiraadminv1.CreateTenantAdminInvitationResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant admin invitation transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	invited, err := tenantmembers.Invite(ctx, tx, tenantmembers.InviteParams{
		TenantID:  tenant.ID,
		Email:     req.Email,
		Role:      req.Role,
		AllowMail: s.allowInvitationMail(ctx, tenant),
	})
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to invite tenant admin", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeTenantMemberChange(ctx, dbmodels.New(tx), tenant, session, "tenant_admin_invited", "tenant_admin_invitation", invited.Email, roleGrantedReason(invited.Role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant admin invitation transaction", err, "tenant_id", tenant.ID.String())
	}

	if invited.RoleGrantedImmediately {
		return &publiraadminv1.CreateTenantAdminInvitationResponse{RoleGrantedImmediately: true}, nil
	}
	return &publiraadminv1.CreateTenantAdminInvitationResponse{
		Invitation: tenantAdminInvitationToProto(invited.Invitation, time.Now()),
	}, nil
}

func (s *adminServer) ResendTenantAdminInvitation(
	ctx context.Context,
	req *publiraadminv1.ResendTenantAdminInvitationRequest,
) (*publiraadminv1.ResendTenantAdminInvitationResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	invitationID, err := parseInvitationID(req.InvitationId)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin resend tenant admin invitation transaction", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	updated, err := tenantmembers.Resend(ctx, tx, tenantmembers.ResendParams{
		TenantID:     tenant.ID,
		InvitationID: invitationID,
		AllowMail:    s.allowInvitationMail(ctx, tenant),
	})
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to resend tenant admin invitation", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}
	if err := s.writeTenantMemberChange(ctx, dbmodels.New(tx), tenant, session, "tenant_admin_invite_resent", "tenant_admin_invitation", updated.Email, roleGrantedReason(updated.Role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit resend tenant admin invitation transaction", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}

	return &publiraadminv1.ResendTenantAdminInvitationResponse{
		Invitation: tenantAdminInvitationToProto(updated, time.Now()),
	}, nil
}

func (s *adminServer) CancelTenantAdminInvitation(
	ctx context.Context,
	req *publiraadminv1.CancelTenantAdminInvitationRequest,
) (*publiraadminv1.CancelTenantAdminInvitationResponse, error) {
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	invitationID, err := parseInvitationID(req.InvitationId)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin cancel tenant admin invitation transaction", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	updated, err := tenantmembers.Cancel(ctx, txq, tenantmembers.InvitationParams{TenantID: tenant.ID, InvitationID: invitationID})
	if err != nil {
		return nil, s.tenantMembersError(ctx, "failed to cancel tenant admin invitation", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}
	if err := s.writeTenantMemberChange(ctx, txq, tenant, session, "tenant_admin_invite_canceled", "tenant_admin_invitation", updated.Email, ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit cancel tenant admin invitation transaction", err, "tenant_id", tenant.ID.String(), "invitation_id", invitationID.String())
	}

	return &publiraadminv1.CancelTenantAdminInvitationResponse{
		Invitation: tenantAdminInvitationToProto(updated, time.Now()),
	}, nil
}

// allowInvitationMail charges the mail guard for an invitation mail. It runs
// after the lookups that decide whether a mail goes out, since an address that
// already has an account is granted the role and mailed nothing.
func (s *adminServer) allowInvitationMail(ctx context.Context, tenant dbmodels.Tenant) func(string) error {
	return func(email string) error {
		return s.mail.Allow(ctx, tenant.ID.String(), email)
	}
}

func parseInvitationID(raw string) (uuid.UUID, error) {
	id := strings.TrimSpace(raw)
	if id == "" {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "invitation_id is required")
	}
	parsed, err := uuid.Parse(id)
	if err != nil {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "invalid invitation_id")
	}
	return parsed, nil
}
