package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantmembers"
)

func (s *adminServer) GetTenantAdminInvitationState(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceGetTenantAdminInvitationStateRequest,
) (*publiraadminv1.AdminAuthServiceGetTenantAdminInvitationStateResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}

	invitation, err := s.queriesFor(ctx).GetTenantAdminInvitationByHashForTenant(ctx, dbmodels.GetTenantAdminInvitationByHashForTenantParams{
		TenantID:  tenant.ID,
		TokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "invitation not found")
		}
		return nil, s.internalDBError(ctx, "failed to get tenant admin invitation", err, "tenant_id", tenant.ID.String())
	}

	user, userErr := s.queriesFor(ctx).GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    invitation.Email,
	})
	if userErr != nil && !errors.Is(userErr, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to get invitation user", userErr, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.AdminAuthServiceGetTenantAdminInvitationStateResponse{
		Email:     invitation.Email,
		Status:    tenantmembers.InvitationStatus(invitation, time.Now()),
		ExpiresAt: invitation.ExpiresAt.UTC().Format(time.RFC3339),
		// An account whose credentials are not proven answers as none, so the
		// invitee is asked for the name and password, or the provider account,
		// that replace its own.
		AccountExists: userErr == nil && tenantmembers.CredentialsProven(user),
		Role:          invitation.Role,
	}, nil
}

func (s *adminServer) AcceptTenantAdminInvitation(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest,
) (*publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}
	// Verified before the invitation is locked, since it may wait on the
	// provider's keys.
	var account *providerAccount
	if req.GetIdentity() != nil {
		if strings.TrimSpace(req.Password) != "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, "send either password or identity, not both")
		}
		verified, err := s.verifyProviderAccount(ctx, tenant.ID, req.GetIdentity(), "identity", false)
		if err != nil {
			return nil, refusalAnswer(err)
		}
		account = &verified
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant admin invitation acceptance", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The row lock makes a concurrent acceptance of the same invitation wait for
	// this one, then read it as accepted instead of creating the account twice.
	invitation, err := txq.LockTenantAdminInvitationByHashForTenant(ctx, dbmodels.LockTenantAdminInvitationByHashForTenantParams{
		TenantID:  tenant.ID,
		TokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "invitation not found")
		}
		return nil, s.internalDBError(ctx, "failed to get tenant admin invitation", err, "tenant_id", tenant.ID.String())
	}

	switch tenantmembers.InvitationStatus(invitation, time.Now()) {
	case tenantmembers.StatusAccepted:
		return &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationResponse{Accepted: true}, nil
	case tenantmembers.StatusCanceled:
		return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("invitation canceled"), rpcerrors.ReasonInvitationCanceled)
	case tenantmembers.StatusExpired:
		return nil, connect.NewError(connect.CodeFailedPrecondition, "invitation expired")
	}

	user, err := txq.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    invitation.Email,
	})
	accountCreated, handedOver := false, false
	name := strings.TrimSpace(req.Name)
	if name == "" && account != nil {
		name = account.claims.AccountName(invitation.Email, maxProviderNameRunes)
	}
	userID, userPublicID := user.ID, user.PublicID
	role := invitation.Role
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if name == "" || (account == nil && strings.TrimSpace(req.Password) == "") {
			return nil, connect.NewError(connect.CodeInvalidArgument, "name and password are required")
		}
		member, err := tenantmembers.CreateAccount(ctx, tx, tenantmembers.AccountParams{
			TenantID:        tenant.ID,
			Email:           invitation.Email,
			Name:            name,
			Password:        req.Password,
			WithoutPassword: account != nil,
			Role:            role,
		})
		if err != nil {
			// Only a sign-up with the same address can still take it here; a
			// retry finds that account and grants it the role.
			if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
				return nil, connectErr
			}
			return nil, s.internalDBError(ctx, "failed to create invitation user", err, "tenant_id", tenant.ID.String())
		}
		userID, userPublicID = member.UserID, member.PublicID
		accountCreated = true
	case err != nil:
		return nil, s.internalDBError(ctx, "failed to get invitation user", err, "tenant_id", tenant.ID.String())
	default:
		handedOver, err = tenantmembers.ClaimInvited(ctx, tx, tenantmembers.ClaimParams{
			TenantID:        tenant.ID,
			UserID:          user.ID,
			Name:            name,
			Password:        req.Password,
			WithoutPassword: account != nil,
		})
		if err != nil {
			if errors.Is(err, tenantmembers.ErrAccountSuspended) {
				return nil, connect.NewError(connect.CodePermissionDenied, "account is suspended")
			}
			if errors.Is(err, tenantmembers.ErrNameRequired) || errors.Is(err, tenantmembers.ErrPasswordRequired) {
				return nil, connect.NewError(connect.CodeInvalidArgument, "name and password are required")
			}
			if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
				return nil, connectErr
			}
			return nil, s.internalDBError(ctx, "failed to claim invitation user", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
		}
		// The account may have been given a role since it was invited, and
		// accepting never lowers it: an invitation as an Editor taking the role
		// from an administrator could leave the tenant with none.
		granted, err := tenantmembers.GrantAtLeast(ctx, tx, tenant.ID, user.ID, invitation.Role)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to grant invitation role", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
		}
		role = granted
	}

	if account != nil {
		member := mfaActor{Tenant: tenant, User: dbmodels.User{ID: userID, PublicID: userPublicID}, Role: role}
		mayLink := func() error {
			// Factors of whoever held the account before are not the invitee's
			// to prove.
			if handedOver {
				return nil
			}
			return s.refuseHeldSecondFactor(ctx, txq, member)
		}
		if _, err := s.linkForConsole(ctx, txq, member, *account, mayLink); err != nil {
			return nil, refusalAnswer(err)
		}
	} else {
		// Accepting would spend the only link that can give the member a way in
		// while the console takes no password.
		shutOut, err := consolesignin.ShutsOut(ctx, txq, tenant.ID, userID)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to check the invitee's way in", err, "tenant_id", tenant.ID.String(), "user_id", userID.String())
		}
		if shutOut {
			return nil, passwordSignInDisabledError()
		}
	}

	if _, err := txq.MarkTenantAdminInvitationAccepted(ctx, dbmodels.MarkTenantAdminInvitationAcceptedParams{
		TenantID: tenant.ID,
		ID:       invitation.ID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to mark tenant admin invitation accepted", err, "tenant_id", tenant.ID.String(), "invitation_id", invitation.ID.String())
	}
	if err := s.writeChangeAudit(ctx, txq, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: userID,
		ActorRole:   role,
		Action:      "tenant_admin_invite_accepted",
		TargetType:  "tenant_admin_invitation",
		TargetID:    invitation.Email,
		Outcome:     auditlog.OutcomeSuccess,
		Reason:      roleGrantedReason(role),
		ClientIP:    clientip.FromContext(ctx),
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant admin invitation acceptance", err, "tenant_id", tenant.ID.String(), "invitation_id", invitation.ID.String())
	}

	return &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationResponse{
		Accepted:       true,
		AccountCreated: accountCreated,
	}, nil
}
