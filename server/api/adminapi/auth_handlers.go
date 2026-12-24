package adminapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantstatus"
)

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
	queries dbmodels.Querier,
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
	queries dbmodels.Querier,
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

func enqueueAdminPasswordChangedNoticeEmail(
	ctx context.Context,
	queries dbmodels.Querier,
	tenantID, userID uuid.UUID,
	credentialsVersion int32,
) error {
	payload, err := json.Marshal(outbox.AdminPasswordChangedNoticeEmailPayload{
		TenantID: tenantID.String(),
		UserID:   userID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal admin password changed notice email event: %w", err)
	}
	return insertAdminOutboxEvent(ctx, queries, tenantID, outbox.EventTypeAdminPasswordChangedNoticeEmail, payload,
		outbox.AdminPasswordChangedNoticeEmailIdempotencyKey(userID, credentialsVersion))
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
	email, err = emailaddress.Parse(email)
	if err != nil {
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
	if err := credentialflow.ConfirmPasswordReset(ctx, s.staffCredentials(tenant), req.Token, req.NewPassword); err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
}

// ChangePassword sets a new password for the member of staff whose session
// carries the request.
func (s *adminServer) ChangePassword(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceChangePasswordRequest,
) (*publiraadminv1.AdminAuthServiceChangePasswordResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "admin_password_change", "failure", "", "", "invalid_session")
		return nil, err
	}
	session, err := credentialflow.ChangePassword(ctx, s.staffCredentials(tenant), credentialflow.TenantAccount(user), credentialflow.PasswordChange{
		CurrentPassword: req.CurrentPassword,
		NewPassword:     req.NewPassword,
		IssueSession: func(ctx context.Context, credentialsVersion int32) (*publirattypesv1.AccessToken, error) {
			token, expiresAt, err := s.tokens.Issue(user.PublicID, auth.AudienceAdmin, tenant.ID.String(), role, credentialsVersion, time.Now())
			if err != nil {
				return nil, s.internalError(ctx, "failed to issue an admin session token", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
			}
			return &publirattypesv1.AccessToken{Token: token, ExpiresAt: auth.FormatExpiresAt(expiresAt)}, nil
		},
		RecordChange: func(ctx context.Context, q dbmodels.Querier) error {
			return s.writeChangeAudit(ctx, q, auditlog.TenantEntry{
				TenantID:    tenant.ID,
				ActorUserID: user.ID,
				ActorRole:   role,
				Action:      "admin_password_changed",
				TargetType:  "user",
				TargetID:    user.PublicID,
				Outcome:     auditlog.OutcomeSuccess,
				ClientIP:    clientip.FromContext(ctx),
			})
		},
	})
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceChangePasswordResponse{AccessToken: session}, nil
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

	var proof credentialflow.Proof
	if strings.TrimSpace(req.CurrentPassword) != "" {
		proof = credentialflow.Password(req.CurrentPassword)
	}
	if err := credentialflow.RequestEmailChange(ctx, s.staffCredentials(tenant), credentialflow.TenantAccount(user), credentialflow.EmailChangeRequest{
		CurrentEmail: req.CurrentEmail,
		NewEmail:     req.NewEmail,
		Proof:        proof,
		ProofFields:  "current_password",
	}); err != nil {
		return nil, err
	}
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
	confirmation, err := credentialflow.ConfirmEmailChange(ctx, s.staffCredentials(tenant), req.Token)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse{
		Confirmed:              true,
		Changed:                confirmation.Changed,
		PendingConfirmationFor: string(confirmation.PendingConfirmationFor),
	}, nil
}
