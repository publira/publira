package adminapi

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantstatus"
)

const emailChangeTokenTTL = 24 * time.Hour

// queueAdminPasswordResetRequest records a reset asked for in the admin console.
// It is the handler's only write; the worker looks the address up.
func queueAdminPasswordResetRequest(ctx context.Context, queries dbmodels.Querier, tenantID uuid.UUID, email string) error {
	payload, err := json.Marshal(outbox.AdminPasswordResetRequestPayload{
		TenantID: tenantID.String(),
		Email:    email,
	})
	if err != nil {
		return fmt.Errorf("marshal admin password reset request event: %w", err)
	}
	requestID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate outbox event id: %w", err)
	}
	_, err = queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             requestID,
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outbox.EventTypeAdminPasswordResetRequest,
		Payload:        payload,
		IdempotencyKey: outbox.EventTypeAdminPasswordResetRequest + ":" + requestID.String(),
		AvailableAt:    time.Now().UTC(),
	})
	return err
}

// enqueueAdminEmailChangeConfirmationEmail queues the mail for one side of an
// address change. The key names the side, so the two events of one request
// stay distinct and each address is retried on its own.
func enqueueAdminEmailChangeConfirmationEmail(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, tokenID uuid.UUID,
	recipientKind, token string,
) error {
	payload, err := json.Marshal(outbox.AdminEmailChangeConfirmationEmailPayload{
		TenantID: tenantID.String(),
		TokenID:  tokenID.String(),
		Token:    token,
	})
	if err != nil {
		return fmt.Errorf("marshal admin email change confirmation email event: %w", err)
	}
	return insertAdminOutboxEvent(ctx, queries, tenantID, outbox.EventTypeAdminEmailChangeConfirmationEmail, payload,
		"admin_email_change_confirmation_email:"+tokenID.String()+":"+recipientKind)
}

func enqueueAdminEmailChangedNoticeEmail(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, tokenID uuid.UUID,
) error {
	payload, err := json.Marshal(outbox.AdminEmailChangedNoticeEmailPayload{
		TenantID: tenantID.String(),
		TokenID:  tokenID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal admin email changed notice email event: %w", err)
	}
	return insertAdminOutboxEvent(ctx, queries, tenantID, outbox.EventTypeAdminEmailChangedNoticeEmail, payload,
		outbox.AdminEmailChangedNoticeEmailIdempotencyKey(tokenID))
}

func insertAdminOutboxEvent(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	eventType string,
	payload []byte,
	idempotencyKey string,
) error {
	eventID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate outbox event id: %w", err)
	}
	_, err = queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             eventID,
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      eventType,
		Payload:        payload,
		IdempotencyKey: idempotencyKey,
		AvailableAt:    time.Now().UTC(),
	})
	// The insert is a no-op when the same key is already queued, and :one then
	// returns no rows.
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	return err
}

// tenantRole is the role userID acts as in the console, or "" when the
// account holds none of the tenant staff roles. An empty answer means the
// account may hold no console session at all: a reader of the tenant has a
// password and an active status too, and nothing else tells them apart.
func (s *adminServer) tenantRole(ctx context.Context, tenantID, userID uuid.UUID) (string, error) {
	roles, err := s.queriesFor(ctx).ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return "", s.internalDBError(ctx, "failed to list tenant user roles", err, "user_id", userID.String())
	}
	if !auth.IsTenantStaff(roles) {
		return "", nil
	}
	return auth.ResolveTenantRole(roles), nil
}

func (s *adminServer) currentUserFromSession(
	ctx context.Context,
	tenantCtx *publirattypesv1.TenantContext,
	headers *connect.Header,
) (dbmodels.Tenant, dbmodels.User, string, error) {
	authCtx, err := s.authenticateSession(ctx, tenantCtx, headers)
	if err != nil {
		return dbmodels.Tenant{}, dbmodels.User{}, "", err
	}
	return authCtx.Tenant, authCtx.User, authCtx.Role, nil
}

func (s *adminServer) Login(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceLoginRequest,
) (*publiraadminv1.AdminAuthServiceLoginResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "admin_login", "failure", "", "", "tenant_not_found")
		return nil, err
	}
	// Looked up as typed: the lookup matches any letter case, and the guard
	// normalizes the address for its own key.
	email := strings.TrimSpace(req.Email)
	// Charged before the address is looked up, so the refusal is the same
	// whether or not it holds an account and costs no bcrypt. The storefront
	// charges the same allowance for the same account.
	attempt, err := s.login.Begin(ctx, tenant.ID.String(), email, req.DeviceToken)
	if err != nil {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}
	user, err := s.queriesFor(ctx).GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true}, Email: email})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.RejectPassword(req.Password)
			auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, "", "invalid_credentials")
			return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
		}
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for login", err, "tenant_id", tenant.ID.String())
	}
	if !auth.VerifyUserPassword(req.Password, user.PasswordHash) {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "invalid_credentials")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	device := attempt.Verified(ctx)
	if user.Status != "active" {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "user_inactive")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	// A password set before anyone proved the address is not the owner's to
	// sign in with, whatever role the account has come to hold.
	if !tenantmembers.AddressConfirmed(user) {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "email_not_verified")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	role, err := s.tenantRole(ctx, tenant.ID, user.ID)
	if err != nil {
		return nil, err
	}
	// Answered like a wrong password, and before an MFA challenge could say
	// otherwise, so the console does not confirm which addresses are readers
	// with a password that works.
	if role == "" {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "no_tenant_role")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	if s.tokens == nil {
		return nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}

	// The password is right, but it is only half of what this account owes.
	// A challenge is handed out instead of a session, so nothing signed by
	// this request can act on the tenant until the factor is settled.
	challengeKind, methods, err := s.mfaChallengeKindFor(ctx, tenant, user, role)
	if err != nil {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "mfa_state_lookup_failed")
		return nil, err
	}
	if challengeKind != publiraadminv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED {
		challenge, err := s.mfaChallengeFor(ctx, tenant, user, challengeKind, methods)
		if err != nil {
			auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "mfa_challenge_issue_failed")
			return nil, err
		}
		auth.AuditEvent(ctx, "admin_login", "success", tenant.PublicID, user.PublicID, "mfa_challenge_issued")
		return &publiraadminv1.AdminAuthServiceLoginResponse{MfaChallenge: challenge, Device: device}, nil
	}

	token, expiresAt, err := s.tokens.Issue(user.PublicID, auth.AudienceAdmin, tenant.ID.String(), role, user.CredentialsVersion, time.Now())
	if err != nil {
		auth.AuditEvent(ctx, "admin_login", "failure", tenant.PublicID, user.PublicID, "token_issue_failed")
		return nil, s.internalError(ctx, "failed to issue an admin session token", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	resp := &publiraadminv1.AdminAuthServiceLoginResponse{
		User:        &publirattypesv1.User{PublicId: user.PublicID, Name: user.Name, Role: role},
		AccessToken: &publirattypesv1.AccessToken{Token: token, ExpiresAt: auth.FormatExpiresAt(expiresAt)},
		Device:      device,
	}
	auth.AuditEvent(ctx, "admin_login", "success", tenant.PublicID, user.PublicID, "token_issued")
	return resp, nil
}

func (s *adminServer) Logout(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceLogoutRequest,
) (*publiraadminv1.AdminAuthServiceLogoutResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "admin_logout", "failure", "", "", "tenant_not_found")
		return nil, err
	}
	headers := rpcmiddleware.RequestHeader(ctx)
	if _, ok := auth.BearerTokenFromHeader(headers); !ok {
		auth.AuditEvent(ctx, "admin_logout", "success", tenant.PublicID, "", "no_token")
		return &publiraadminv1.AdminAuthServiceLogoutResponse{}, nil
	}
	session, claims, err := s.verifySession(ctx, req.Tenant, headers)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeUnauthenticated {
			// Expired, signed out already, or never valid: there is no session
			// left to end, and the caller drops its copy either way.
			auth.AuditEvent(ctx, "admin_logout", "success", tenant.PublicID, "", "no_session")
			return &publiraadminv1.AdminAuthServiceLogoutResponse{}, nil
		}
		auth.AuditEvent(ctx, "admin_logout", "failure", tenant.PublicID, "", "session_check_failed")
		return nil, err
	}
	sessionID, expiresAt, ok := claims.SessionID()
	if !ok {
		auth.AuditEvent(ctx, "admin_logout", "success", tenant.PublicID, session.User.PublicID, "session_without_id")
		return &publiraadminv1.AdminAuthServiceLogoutResponse{}, nil
	}
	if err := s.queriesFor(ctx).RecordUserSessionSignedOut(ctx, dbmodels.RecordUserSessionSignedOutParams{
		Jti:       sessionID,
		TenantID:  tenant.ID,
		UserID:    session.User.ID,
		ExpiresAt: expiresAt,
	}); err != nil {
		auth.AuditEvent(ctx, "admin_logout", "failure", tenant.PublicID, session.User.PublicID, "session_record_failed")
		return nil, s.internalDBError(ctx, "failed to record the signed-out session", err, "tenant_id", tenant.ID.String(), "user_id", session.User.ID.String())
	}
	auth.AuditEvent(ctx, "admin_logout", "success", tenant.PublicID, session.User.PublicID, "session_ended")
	return &publiraadminv1.AdminAuthServiceLogoutResponse{}, nil
}

func (s *adminServer) RequestPasswordReset(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceRequestPasswordResetRequest,
) (*publiraadminv1.AdminAuthServiceRequestPasswordResetResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_request", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	email := strings.TrimSpace(req.Email)
	if email == "" {
		auth.AuditEvent(ctx, "admin_password_reset_request", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "email is required")
	}
	if _, err := mail.ParseAddress(email); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_request", "failure", tenant.PublicID, "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if err := s.mail.Allow(ctx, tenant.ID.String(), email); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_request", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}

	// Recorded for the worker whether or not the address has an account, so an
	// unknown address takes as long to answer as a registered one.
	if err := queueAdminPasswordResetRequest(ctx, s.queriesFor(ctx), tenant.ID, email); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_request", "failure", tenant.PublicID, "", "request_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue admin password reset request", err, "tenant_id", tenant.ID.String())
	}

	auth.AuditEvent(ctx, "admin_password_reset_request", "success", tenant.PublicID, "", "requested")
	return &publiraadminv1.AdminAuthServiceRequestPasswordResetResponse{Requested: true}, nil
}

func (s *adminServer) ConfirmPasswordReset(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest,
) (*publiraadminv1.AdminAuthServiceConfirmPasswordResetResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	token := strings.TrimSpace(req.Token)
	newPassword := req.NewPassword
	if token == "" || strings.TrimSpace(newPassword) == "" {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token and new_password are required")
	}
	if err := auth.CheckNewPassword(newPassword); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "new_password")
	}

	resetToken, err := s.queriesFor(ctx).GetUserPasswordResetTokenByHashForTenant(ctx, dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
		TenantID:  tenant.ID,
		TokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "password reset token not found")
		}
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get password reset token", err, "tenant_id", tenant.ID.String())
	}

	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: resetToken.UserID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for password reset confirm", err, "tenant_id", tenant.ID.String(), "user_id", resetToken.UserID.String())
	}
	// Readers share the reset links, so one sent by the storefront would work
	// here too. The console takes only its staff's, and answers any other as it
	// answers an unknown link.
	role, err := s.tenantRole(ctx, tenant.ID, user.ID)
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "role_lookup_failed")
		return nil, err
	}
	if role == "" {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "no_tenant_role")
		return nil, connect.NewError(connect.CodeNotFound, "password reset token not found")
	}

	if resetToken.CompletedAt.Valid {
		return &publiraadminv1.AdminAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if resetToken.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token expired")
	}

	passwordHash, err := auth.HashPassword(newPassword)
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the new password for password reset confirm", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	// The link is spent in the same transaction as the password it sets, so of
	// two requests carrying the same link the second waits for the first and then
	// finds nothing left to claim, and a failure after the claim leaves both the
	// password and the link as they were.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin password reset confirm transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The account row is locked before the link, in the order the worker takes
	// them when it replaces a link and a deletion takes them when it cascades:
	// claiming the link first would leave this transaction holding it while it
	// waits for the account, and either of those waiting for the link.
	if _, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for a password reset", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	claimed, err := txq.ClaimUserPasswordResetToken(ctx, dbmodels.ClaimUserPasswordResetTokenParams{TenantID: tenant.ID, ID: resetToken.ID})
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_complete_failed")
		return nil, s.internalDBError(ctx, "failed to claim password reset token", err, "tenant_id", tenant.ID.String(), "token_id", resetToken.ID.String())
	}
	if claimed == 0 {
		// The link was spent or withdrawn since it was read. Read again to tell
		// which: a spent link is answered as a replay is, confirmed with this
		// request's password never applied, and a withdrawn one as unknown.
		if _, err := txq.GetUserPasswordResetTokenByHashForTenant(ctx, dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
			TenantID:  tenant.ID,
			TokenHash: auth.HashToken(token),
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_not_found")
				return nil, connect.NewError(connect.CodeNotFound, "password reset token not found")
			}
			auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_lookup_failed")
			return nil, s.internalDBError(ctx, "failed to get password reset token", err, "tenant_id", tenant.ID.String())
		}
		return &publiraadminv1.AdminAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if _, err := txq.ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{
		TenantID:     tenant.ID,
		ID:           user.ID,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
	}); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "password_update_failed")
		return nil, s.internalDBError(ctx, "failed to update password", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if _, err := txq.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "credentials_version_bump_failed")
		return nil, s.internalDBError(ctx, "failed to bump credentials version", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "admin_password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit password reset confirm transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	auth.AuditEvent(ctx, "admin_password_reset_confirm", "success", tenant.PublicID, user.PublicID, "confirmed")
	return &publiraadminv1.AdminAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
}

func (s *adminServer) GetMe(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceGetMeRequest,
) (*publiraadminv1.AdminAuthServiceGetMeResponse, error) {
	_, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceGetMeResponse{User: &publirattypesv1.User{PublicId: user.PublicID, Name: user.Name, Role: role}}, nil
}

func (s *adminServer) GetTenant(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceGetTenantRequest,
) (*publiraadminv1.AdminAuthServiceGetTenantResponse, error) {
	ctx, err := s.withOperatorSession(ctx, req)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAuditor(ctx)
	if err != nil {
		return nil, err
	}
	tenant := session.Tenant

	adminDomain := ""
	if tenant.AdminDomain.Valid {
		adminDomain = tenant.AdminDomain.String
	}
	currency, err := s.paymentStore(ctx).Currency(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.AdminAuthServiceGetTenantResponse{
		Tenant: &publiraadminv1.AdminAuthServiceTenant{
			PublicId:    tenant.PublicID,
			Name:        tenant.Name,
			Domain:      tenant.Domain,
			AdminDomain: adminDomain,
			Currency:    currency,
		},
	}, nil
}

func (s *adminServer) GetTenantByDomain(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceGetTenantByDomainRequest,
) (*publiraadminv1.AdminAuthServiceGetTenantByDomainResponse, error) {
	domains := make([]string, 0, len(req.Domains))
	for _, candidate := range req.Domains {
		trimmed := strings.TrimSpace(candidate)
		if trimmed == "" {
			continue
		}
		domains = append(domains, strings.ToLower(trimmed))
	}
	if len(domains) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, "domains are required")
	}

	tenant, err := s.queriesFor(ctx).GetAdminTenantByDomains(ctx, domains)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "tenant not found")
		}
		return nil, s.internalDBError(ctx, "failed to get tenant by domain", err)
	}
	if tenantstatus.IsSuspended(tenant) {
		return nil, tenantstatus.Refusal()
	}

	defaultLocale, err := locale.Resolve(tenant.DefaultLocale)
	if err != nil {
		return nil, s.internalError(ctx, "tenant default locale is not a supported locale", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.AdminAuthServiceGetTenantByDomainResponse{
		TenantId:      tenant.ID.String(),
		DefaultLocale: defaultLocale,
	}, nil
}

func (s *adminServer) GetTenantConfig(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceGetTenantConfigRequest,
) (*publiraadminv1.AdminAuthServiceGetTenantConfigResponse, error) {
	ctx, err := s.withOperatorSession(ctx, req)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAuditor(ctx)
	if err != nil {
		return nil, err
	}
	tenant := session.Tenant

	code, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	siteCopy, err := s.queriesFor(ctx).GetTenantConfigTranslation(ctx, dbmodels.GetTenantConfigTranslationParams{
		TenantID: tenant.ID,
		Locale:   code,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to get tenant site copy", err, "tenant_id", tenant.ID.String(), "locale", code)
	}

	return &publiraadminv1.AdminAuthServiceGetTenantConfigResponse{
		CopyrightText:   siteCopy.CopyrightText,
		SiteDescription: siteCopy.SiteDescription,
		SiteTagline:     siteCopy.SiteTagline,
		Locale:          code,
	}, nil
}

// tenantSiteCopyRevalidateTags names the tenant read that carries the
// copyright notice, the site tagline, and the site description.
func tenantSiteCopyRevalidateTags(tenantID string) []string {
	return []string{fmt.Sprintf("tenant:%s:site", strings.TrimSpace(tenantID))}
}

// siteCopyField is a site copy field as it is stored: empty when it holds
// nothing but white space, which is what the console sends for a field left
// blank.
func siteCopyField(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	return raw
}

func (s *adminServer) UpdateTenantConfig(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceUpdateTenantConfigRequest,
) (*publiraadminv1.AdminAuthServiceUpdateTenantConfigResponse, error) {
	ctx, err := s.withOperatorSession(ctx, req)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant := session.Tenant

	code, err := offeredLocale(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	copyrightText := siteCopyField(req.CopyrightText)
	siteDescription := siteCopyField(req.SiteDescription)
	siteTagline := siteCopyField(req.SiteTagline)
	cleared := copyrightText == "" && siteDescription == "" && siteTagline == ""

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		queries := s.queriesFor(txCtx)
		// A locale with no row reads as empty copy, which is also what clearing
		// every field leaves.
		current, err := queries.LockTenantConfigTranslation(txCtx, dbmodels.LockTenantConfigTranslationParams{
			TenantID: tenant.ID,
			Locale:   code,
		})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, s.internalDBError(ctx, "failed to lock tenant site copy", err, "tenant_id", tenant.ID.String(), "locale", code)
		}
		if current.CopyrightText == copyrightText &&
			current.SiteDescription == siteDescription &&
			current.SiteTagline == siteTagline {
			return nil, nil
		}
		if cleared {
			if _, err := queries.DeleteTenantConfigTranslation(txCtx, dbmodels.DeleteTenantConfigTranslationParams{
				TenantID: tenant.ID,
				Locale:   code,
			}); err != nil {
				return nil, s.internalDBError(ctx, "failed to delete tenant site copy", err, "tenant_id", tenant.ID.String(), "locale", code)
			}
		} else {
			id, err := uuid.NewV7()
			if err != nil {
				return nil, s.internalError(ctx, "failed to generate a tenant site copy ID", err, "tenant_id", tenant.ID.String(), "locale", code)
			}
			if _, err := queries.UpsertTenantConfigTranslation(txCtx, dbmodels.UpsertTenantConfigTranslationParams{
				ID:              id,
				TenantID:        tenant.ID,
				Locale:          code,
				SiteTagline:     siteTagline,
				SiteDescription: siteDescription,
				CopyrightText:   copyrightText,
			}); err != nil {
				return nil, s.internalDBError(ctx, "failed to write tenant site copy", err, "tenant_id", tenant.ID.String(), "locale", code)
			}
		}
		if err := s.writeTenantSettingAuditOn(txCtx, tenant, session, "tenant_site_copy_updated", "tenant_site_copy", code); err != nil {
			return nil, err
		}
		return tenantSiteCopyRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.AdminAuthServiceUpdateTenantConfigResponse{
		CopyrightText:   copyrightText,
		SiteDescription: siteDescription,
		SiteTagline:     siteTagline,
		Locale:          code,
	}, nil
}

func (s *adminServer) RequestEmailChange(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceRequestEmailChangeRequest,
) (*publiraadminv1.AdminAuthServiceRequestEmailChangeResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", "", "", "invalid_session")
		return nil, err
	}

	newEmail := emailaddress.Normalize(req.NewEmail)
	currentEmail := strings.TrimSpace(req.CurrentEmail)
	currentPassword := req.CurrentPassword
	if currentEmail == "" || newEmail == "" || strings.TrimSpace(currentPassword) == "" {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current_email, new_email and current_password are required")
	}
	if _, err := mail.ParseAddress(currentEmail); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_current_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid current email address")
	}
	if _, err := mail.ParseAddress(newEmail); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if !strings.EqualFold(currentEmail, user.Email) {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}
	if strings.EqualFold(newEmail, user.Email) {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "same_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "new email must be different from current email")
	}
	// Charged here rather than at the top: every check above refuses on what the
	// caller typed instead of on the account's password, so none of them is a
	// guess and none of them should cost an allowance.
	if err := s.login.ChargeStepUp(ctx, tenant.ID.String(), user.ID.String()); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "password_rate_limited")
		return nil, err
	}
	if !auth.VerifyUserPassword(currentPassword, user.PasswordHash) {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_password")
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password")
	}
	s.login.ClearStepUp(ctx, tenant.ID.String(), user.ID.String())

	_, err = s.queriesFor(ctx).GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    newEmail,
	})
	if err == nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "email_already_exists")
		return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to check email uniqueness", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	// The session says who is asking, not that the address they named is
	// theirs, so the mail this queues for it is bounded like any other mail to
	// an address nobody has confirmed.
	//
	// Charged here rather than before the lookup above, which is the order the
	// forms that must not disclose an account use. This one discloses on
	// purpose and mails nothing when it does, so charging first would let any
	// signed-in caller spend the allowance of every address they can name by
	// naming ones that already have accounts.
	if err := s.mail.Allow(ctx, tenant.ID.String(), newEmail); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "rate_limited")
		return nil, err
	}

	rawToken := make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the current address token for an email change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	currentEmailToken := hex.EncodeToString(rawToken)
	rawToken = make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the new address token for an email change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	newEmailToken := hex.EncodeToString(rawToken)
	tokenID, err := uuid.NewV7()
	if err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "token_id_generation_failed")
		return nil, s.internalError(ctx, "failed to generate an email change token ID", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin email change transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The delete below locks only the rows it finds, so two requests arriving at
	// once each insert a token and leave two live links behind. Locking the
	// account row orders them: the second one's statements then run on a
	// snapshot that already holds the first one's token.
	locked, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// The account was closed while this request waited, so the session
			// it came with is over and there is no address left to move.
			auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "account_gone")
			return nil, invalidSessionError()
		}
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change request", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// The password and the address above were checked against the row this
	// request read before the transaction, and the lock is what makes those
	// checks current. A password set while this request waited ends the session
	// it came with, since every path that writes one bumps credentials_version.
	if locked.CredentialsVersion != user.CredentialsVersion {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "stale_session")
		return nil, invalidSessionError()
	}
	if !strings.EqualFold(currentEmail, locked.Email) {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}

	if err := txq.DeleteUserEmailChangeTokensByUserID(ctx, dbmodels.DeleteUserEmailChangeTokensByUserIDParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "token_delete_failed")
		return nil, s.internalDBError(ctx, "failed to delete email change tokens", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if _, err := txq.CreateUserEmailChangeToken(ctx, dbmodels.CreateUserEmailChangeTokenParams{
		ID:                    tokenID,
		TenantID:              tenant.ID,
		UserID:                user.ID,
		CurrentEmail:          locked.Email,
		NewEmail:              newEmail,
		CurrentEmailTokenHash: auth.HashToken(currentEmailToken),
		NewEmailTokenHash:     auth.HashToken(newEmailToken),
		ExpiresAt:             time.Now().Add(emailChangeTokenTTL),
	}); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "token_create_failed")
		return nil, s.internalDBError(ctx, "failed to create email change token", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := enqueueAdminEmailChangeConfirmationEmail(ctx, txq, tenant.ID, tokenID, "current_email", currentEmailToken); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue admin email change confirmation email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := enqueueAdminEmailChangeConfirmationEmail(ctx, txq, tenant.ID, tokenID, "new_email", newEmailToken); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "new_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue admin email change confirmation email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_request", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	auth.AuditEvent(ctx, "admin_email_change_request", "success", tenant.PublicID, user.PublicID, "confirmation_emails_enqueued")
	return &publiraadminv1.AdminAuthServiceRequestEmailChangeResponse{Requested: true}, nil
}

func (s *adminServer) ConfirmEmailChange(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest,
) (*publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	token := strings.TrimSpace(req.Token)
	if token == "" {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "invalid_token")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}

	changeToken, err := s.queriesFor(ctx).GetUserEmailChangeTokenByHashForTenant(ctx, dbmodels.GetUserEmailChangeTokenByHashForTenantParams{
		TenantID:              tenant.ID,
		CurrentEmailTokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "email change token not found")
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get email change token", err, "tenant_id", tenant.ID.String())
	}

	if changeToken.CompletedAt.Valid {
		return &publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if changeToken.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token expired")
	}

	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: changeToken.UserID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for email change confirm", err, "tenant_id", tenant.ID.String(), "user_id", changeToken.UserID.String())
	}
	if !strings.EqualFold(user.Email, changeToken.CurrentEmail) {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "stale_request")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change request is no longer valid")
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin email change confirm transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	matchedTarget := changeToken.MatchedTarget
	if matchedTarget == "current_email" {
		if err := txq.MarkUserEmailChangeCurrentEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeCurrentEmailConfirmedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "current_email_confirm_failed")
			return nil, s.internalDBError(ctx, "failed to confirm current email", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
		}
	} else {
		if err := txq.MarkUserEmailChangeNewEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeNewEmailConfirmedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "new_email_confirm_failed")
			return nil, s.internalDBError(ctx, "failed to confirm new email", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
		}
	}

	currentEmailConfirmed := changeToken.CurrentEmailConfirmedAt.Valid || matchedTarget == "current_email"
	newEmailConfirmed := changeToken.NewEmailConfirmedAt.Valid || matchedTarget == "new_email"
	if !currentEmailConfirmed || !newEmailConfirmed {
		pendingTarget := "current_email"
		if !newEmailConfirmed {
			pendingTarget = "new_email"
		}
		if err := tx.Commit(); err != nil {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
			return nil, s.internalDBError(ctx, "failed to commit email change confirm transaction", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "success", tenant.PublicID, user.PublicID, "waiting_for_"+pendingTarget)
		return &publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse{
			Confirmed:              true,
			Changed:                false,
			PendingConfirmationFor: pendingTarget,
		}, nil
	}

	// The request was checked before the transaction, and it can expire while
	// this one waits on the account, which is when the MFA challenge purge may
	// delete it. So the account and then the request are held and the request
	// checked again: deleted or expired, the change does not go through, and
	// held, the purge skips it until the notice written below keeps it.
	if _, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change confirmation", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	request, err := txq.LockUserEmailChangeToken(ctx, dbmodels.LockUserEmailChangeTokenParams{TenantID: tenant.ID, ID: changeToken.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "email change token not found")
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock email change token", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	if request.CompletedAt.Valid {
		return &publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if request.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token expired")
	}

	// Normalized again, since a request recorded by a release that stored
	// addresses as typed keeps the address that way, which the database
	// refuses.
	if _, err := txq.UpdateUserEmailByID(ctx, dbmodels.UpdateUserEmailByIDParams{
		TenantID: tenant.ID,
		ID:       user.ID,
		Email:    emailaddress.Normalize(changeToken.NewEmail),
	}); err != nil {
		if dberr.IsUniqueViolation(err) {
			auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_already_exists")
			return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
		}
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_update_failed")
		return nil, s.internalDBError(ctx, "failed to update user email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// A reset link already mailed went to the address being replaced, and
	// whoever can still read that mailbox is who the account is moving away from.
	if err := txq.DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "password_reset_revoke_failed")
		return nil, s.internalDBError(ctx, "failed to revoke password reset links", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := txq.MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "request_complete_failed")
		return nil, s.internalDBError(ctx, "failed to complete email change token", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	// The notice rides the same transaction as the address it announces, so the
	// old address is never told about a change that did not commit — and never
	// left untold about one that did.
	if err := enqueueAdminEmailChangedNoticeEmail(ctx, txq, tenant.ID, changeToken.ID); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "old_email_notice_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue admin email changed notice email", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "admin_email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change confirm transaction", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}

	auth.AuditEvent(ctx, "admin_email_change_confirm", "success", tenant.PublicID, user.PublicID, "email_changed")
	return &publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
}
