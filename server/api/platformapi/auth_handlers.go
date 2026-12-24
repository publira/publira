package platformapi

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

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tracing"
)

const (
	rolePlatformOperator   = auth.RolePlatformOperator
	rolePlatformSuperAdmin = auth.RolePlatformSuperAdmin
)

func invalidSessionError() error {
	return connect.NewError(connect.CodeUnauthenticated, "invalid token")
}

func platformRoleRequiredError() error {
	return connect.NewError(connect.CodePermissionDenied, "platform operator role required")
}

func (s *platformServer) platformRoles(ctx context.Context, queries Querier, platformUserID uuid.UUID) ([]string, error) {
	roles, err := queries.ListPlatformUserRoles(ctx, platformUserID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list platform user roles", err, "platform_user_id", platformUserID.String())
	}
	return roles, nil
}

func (s *platformServer) authenticatePlatformSession(
	ctx context.Context,
	_ string,
	headers *connect.Header,
) (dbmodels.PlatformUser, dbmodels.PlatformUser, string, error) {
	// The operator fills both of the first two results, kept for the callers' arity.
	platformUser, resolvedRole, _, err := s.verifyPlatformSession(ctx, headers)
	if err != nil {
		return dbmodels.PlatformUser{}, dbmodels.PlatformUser{}, "", err
	}
	return platformUser, platformUser, resolvedRole, nil
}

// verifyPlatformSession is authenticatePlatformSession with the claims of the
// token it accepted, which Logout needs to name the session it ends.
func (s *platformServer) verifyPlatformSession(
	ctx context.Context,
	headers *connect.Header,
) (dbmodels.PlatformUser, string, *auth.AccessTokenClaims, error) {
	rawToken, ok := auth.BearerTokenFromHeader(headers)
	if !ok || s.tokens == nil {
		return dbmodels.PlatformUser{}, "", nil, invalidSessionError()
	}
	claims, err := s.tokens.Verify(rawToken, auth.AudiencePlatform)
	if err != nil {
		return dbmodels.PlatformUser{}, "", nil, invalidSessionError()
	}
	if sessionID, _, ok := claims.SessionID(); ok {
		signedOut, err := s.queriesFor(ctx).PlatformUserSessionSignedOut(ctx, sessionID)
		if err != nil {
			return dbmodels.PlatformUser{}, "", nil, s.internalDBError(ctx, "failed to check whether the session signed out", err)
		}
		if signedOut {
			return dbmodels.PlatformUser{}, "", nil, invalidSessionError()
		}
	}
	platformUser, err := s.queriesFor(ctx).GetPlatformUserByPublicID(ctx, claims.Subject)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.PlatformUser{}, "", nil, invalidSessionError()
		}
		return dbmodels.PlatformUser{}, "", nil, s.internalDBError(ctx, "failed to get platform user by public id", err)
	}
	if platformUser.Status != "active" || platformUser.CredentialsVersion != claims.CredentialsVersion {
		return dbmodels.PlatformUser{}, "", nil, invalidSessionError()
	}
	roles, err := s.platformRoles(ctx, s.queriesFor(ctx), platformUser.ID)
	if err != nil {
		return dbmodels.PlatformUser{}, "", nil, err
	}
	resolvedRole := auth.ResolvePlatformRole(roles)
	if !auth.IsPlatformRole(resolvedRole) {
		return dbmodels.PlatformUser{}, "", nil, platformRoleRequiredError()
	}
	tracing.SetEndUser(ctx, platformUser.PublicID)
	return platformUser, resolvedRole, claims, nil
}

// The platform console's auth mail travels as outbox_events rows, rendered and
// delivered by the resident worker: the password reset as a request the worker
// turns into its mail, the email change mails in the transaction that writes
// what they announce. The rows carry no tenant_id: a platform operator belongs
// to no tenant, and publira_platform reaches every tenant, so the insert is not
// held to the tenant-isolation policy.

// queuePlatformPasswordResetRequest records a password link asked for: a reset
// from the platform console's form, where it is the handler's only write, or the
// first password of an operator CreateOperator just added. The worker looks the
// address up and issues the link either way.
func queuePlatformPasswordResetRequest(ctx context.Context, queries dbmodels.Querier, request outbox.PlatformPasswordResetRequestPayload) error {
	payload, err := json.Marshal(request)
	if err != nil {
		return fmt.Errorf("marshal platform password reset request event: %w", err)
	}
	requestID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate outbox event id: %w", err)
	}
	_, err = queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             requestID,
		EventType:      outbox.EventTypePlatformPasswordResetRequest,
		Payload:        payload,
		IdempotencyKey: outbox.EventTypePlatformPasswordResetRequest + ":" + requestID.String(),
		AvailableAt:    time.Now().UTC(),
	})
	return err
}

func enqueuePlatformEmailChangeConfirmationEmail(
	ctx context.Context,
	queries dbmodels.Querier,
	tokenID uuid.UUID,
	recipientKind string,
	token string,
) error {
	payload, err := json.Marshal(outbox.PlatformEmailChangeConfirmationEmailPayload{
		TokenID: tokenID.String(),
		Token:   token,
	})
	if err != nil {
		return fmt.Errorf("marshal platform email change confirmation email event: %w", err)
	}
	// One row per side, so a failure to deliver to one address is retried on its
	// own rather than resending the other.
	return insertPlatformOutboxEvent(ctx, queries, outbox.EventTypePlatformEmailChangeConfirmationEmail, payload,
		"platform_email_change_confirmation_email:"+tokenID.String()+":"+recipientKind)
}

func enqueuePlatformEmailChangedNoticeEmail(ctx context.Context, queries dbmodels.Querier, tokenID uuid.UUID) error {
	payload, err := json.Marshal(outbox.PlatformEmailChangedNoticeEmailPayload{TokenID: tokenID.String()})
	if err != nil {
		return fmt.Errorf("marshal platform email changed notice email event: %w", err)
	}
	return insertPlatformOutboxEvent(ctx, queries, outbox.EventTypePlatformEmailChangedNoticeEmail, payload,
		outbox.PlatformEmailChangedNoticeEmailIdempotencyKey(tokenID))
}

func enqueuePlatformPasswordChangedNoticeEmail(ctx context.Context, queries dbmodels.Querier, platformUserID uuid.UUID, credentialsVersion int32) error {
	payload, err := json.Marshal(outbox.PlatformPasswordChangedNoticeEmailPayload{PlatformUserID: platformUserID.String()})
	if err != nil {
		return fmt.Errorf("marshal platform password changed notice email event: %w", err)
	}
	return insertPlatformOutboxEvent(ctx, queries, outbox.EventTypePlatformPasswordChangedNoticeEmail, payload,
		outbox.PlatformPasswordChangedNoticeEmailIdempotencyKey(platformUserID, credentialsVersion))
}

func enqueuePlatformOperatorRoleGrantedEmail(ctx context.Context, queries *dbmodels.Queries, platformUserID, roleID uuid.UUID) error {
	payload, err := json.Marshal(outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: platformUserID.String()})
	if err != nil {
		return fmt.Errorf("marshal platform operator role granted email event: %w", err)
	}
	return insertPlatformOutboxEvent(ctx, queries, outbox.EventTypePlatformOperatorRoleGrantedEmail, payload,
		outbox.EventTypePlatformOperatorRoleGrantedEmail+":"+roleID.String())
}

func insertPlatformOutboxEvent(
	ctx context.Context,
	queries dbmodels.Querier,
	eventType string,
	payload []byte,
	idempotencyKey string,
) error {
	_, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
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

func (s *platformServer) Login(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceLoginRequest,
) (*publirasplatformv1.PlatformAuthServiceLoginResponse, error) {
	// Looked up as typed: the lookup matches any letter case, and the guard
	// normalizes the address for its own key.
	email := strings.TrimSpace(req.Email)
	password := req.Password
	if email == "" || strings.TrimSpace(password) == "" {
		auth.AuditEvent(ctx, "platform_login", "failure", "", "", "invalid_credentials")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	// Before the allowance is charged: the answer is the same for every
	// address, so it tells a guesser nothing.
	if err := s.refusePasswordSignIn(ctx); err != nil {
		auth.AuditEvent(ctx, "platform_login", "failure", "", "", refusalReason(err))
		return nil, refusalAnswer(err)
	}
	// Charged before the address is looked up, so the refusal is the same
	// whether or not it holds an account and costs no bcrypt.
	attempt, err := s.login.Begin(ctx, loginguard.PlatformScope, email, req.DeviceToken)
	if err != nil {
		auth.AuditEvent(ctx, "platform_login", "failure", "", "", "rate_limited")
		return nil, err
	}
	platformUser, err := s.queriesFor(ctx).GetPlatformUserByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.RejectPassword(password)
			auth.AuditEvent(ctx, "platform_login", "failure", "", "", "invalid_credentials")
			return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
		}
		auth.AuditEvent(ctx, "platform_login", "failure", "", "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get platform user for login", err)
	}
	roles, err := s.platformRoles(ctx, s.queriesFor(ctx), platformUser.ID)
	if err != nil {
		return nil, err
	}
	resolvedRole := auth.ResolvePlatformRole(roles)
	// The password is compared first, so that an account without a role is
	// refused after the same bcrypt computation as a wrong password.
	if !auth.VerifyUserPassword(password, credentialflow.PlatformAccount(platformUser).PasswordHash) || !auth.IsPlatformRole(resolvedRole) {
		auth.AuditEvent(ctx, "platform_login", "failure", "", platformUser.PublicID, "invalid_credentials")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	device := attempt.Verified(ctx)
	if platformUser.Status != "active" {
		auth.AuditEvent(ctx, "platform_login", "failure", "", platformUser.PublicID, "user_inactive")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	if s.tokens == nil {
		return nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}

	// The password is right, but it is only half of what this operator owes.
	// A challenge is handed out instead of a session, so nothing signed by
	// this request can act on the platform until the factor is settled.
	challengeKind, err := s.operatorMfaChallengeKindFor(ctx, platformUser)
	if err != nil {
		auth.AuditEvent(ctx, "platform_login", "failure", "", platformUser.PublicID, "mfa_state_lookup_failed")
		return nil, err
	}
	if challengeKind != publirasplatformv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED {
		challenge, err := s.operatorMfaChallengeFor(ctx, platformUser, challengeKind)
		if err != nil {
			auth.AuditEvent(ctx, "platform_login", "failure", "", platformUser.PublicID, "mfa_challenge_issue_failed")
			return nil, err
		}
		auth.AuditEvent(ctx, "platform_login", "success", "", platformUser.PublicID, "mfa_challenge_issued")
		return &publirasplatformv1.PlatformAuthServiceLoginResponse{MfaChallenge: challenge, Device: device}, nil
	}

	token, expiresAt, err := s.tokens.Issue(platformUser.PublicID, auth.AudiencePlatform, "", resolvedRole, platformUser.CredentialsVersion, time.Now())
	if err != nil {
		auth.AuditEvent(ctx, "platform_login", "failure", "", platformUser.PublicID, "token_issue_failed")
		return nil, s.internalError(ctx, "failed to issue a platform session token", err, "platform_user_id", platformUser.ID.String())
	}
	resp := &publirasplatformv1.PlatformAuthServiceLoginResponse{
		User:        &publirattypesv1.User{PublicId: platformUser.PublicID, Name: platformUser.Name, Role: resolvedRole},
		AccessToken: &publirattypesv1.AccessToken{Token: token, ExpiresAt: auth.FormatExpiresAt(expiresAt)},
		Device:      device,
	}
	auth.AuditEvent(ctx, "platform_login", "success", "", platformUser.PublicID, "token_issued")
	return resp, nil
}

func (s *platformServer) Logout(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceLogoutRequest,
) (*publirasplatformv1.PlatformAuthServiceLogoutResponse, error) {
	headers := rpcmiddleware.RequestHeader(ctx)
	if _, ok := auth.BearerTokenFromHeader(headers); !ok {
		auth.AuditEvent(ctx, "platform_logout", "success", "", "", "no_token")
		return &publirasplatformv1.PlatformAuthServiceLogoutResponse{}, nil
	}
	platformUser, _, claims, err := s.verifyPlatformSession(ctx, headers)
	if err != nil {
		switch connect.CodeOf(err) {
		case connect.CodeUnauthenticated, connect.CodePermissionDenied:
			// Expired, signed out already, never valid, or held by an account
			// that is no longer an operator: there is no session left to end,
			// and the caller drops its copy either way.
			auth.AuditEvent(ctx, "platform_logout", "success", "", "", "no_session")
			return &publirasplatformv1.PlatformAuthServiceLogoutResponse{}, nil
		}
		auth.AuditEvent(ctx, "platform_logout", "failure", "", "", "session_check_failed")
		return nil, err
	}
	sessionID, expiresAt, ok := claims.SessionID()
	if !ok {
		auth.AuditEvent(ctx, "platform_logout", "success", "", platformUser.PublicID, "session_without_id")
		return &publirasplatformv1.PlatformAuthServiceLogoutResponse{}, nil
	}
	if err := s.queriesFor(ctx).RecordPlatformUserSessionSignedOut(ctx, dbmodels.RecordPlatformUserSessionSignedOutParams{
		Jti:            sessionID,
		PlatformUserID: platformUser.ID,
		ExpiresAt:      expiresAt,
	}); err != nil {
		auth.AuditEvent(ctx, "platform_logout", "failure", "", platformUser.PublicID, "session_record_failed")
		return nil, s.internalDBError(ctx, "failed to record the signed-out session", err, "platform_user_id", platformUser.ID.String())
	}
	auth.AuditEvent(ctx, "platform_logout", "success", "", platformUser.PublicID, "session_ended")
	return &publirasplatformv1.PlatformAuthServiceLogoutResponse{}, nil
}

func (s *platformServer) RequestPasswordReset(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest,
) (*publirasplatformv1.PlatformAuthServiceRequestPasswordResetResponse, error) {
	email := strings.TrimSpace(req.Email)
	if email == "" {
		auth.AuditEvent(ctx, "platform_password_reset_request", "failure", "", "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "email is required")
	}
	email, err := emailaddress.Parse(email)
	if err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_request", "failure", "", "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if err := s.mail.Allow(ctx, mailguard.PlatformScope, email); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_request", "failure", "", "", "rate_limited")
		return nil, err
	}

	// Recorded for the worker whether or not the address has an account, so an
	// unknown address takes as long to answer as a registered one.
	if err := queuePlatformPasswordResetRequest(ctx, s.queriesFor(ctx), outbox.PlatformPasswordResetRequestPayload{Email: email}); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_request", "failure", "", "", "request_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue platform password reset request", err)
	}

	auth.AuditEvent(ctx, "platform_password_reset_request", "success", "", "", "requested")
	return &publirasplatformv1.PlatformAuthServiceRequestPasswordResetResponse{Requested: true}, nil
}

func (s *platformServer) VerifyPasswordResetToken(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest,
) (*publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse, error) {
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse{Valid: false}, nil
	}

	resetToken, err := s.queriesFor(ctx).GetPlatformUserPasswordResetTokenByHash(ctx, auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse{Valid: false}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get password reset token", err)
	}

	if resetToken.CompletedAt.Valid || !resetToken.ExpiresAt.After(time.Now()) {
		return &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse{Valid: false}, nil
	}
	operator, err := s.queriesFor(ctx).GetPlatformUserByID(ctx, resetToken.PlatformUserID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get the operator of a password reset token", err, "platform_user_id", resetToken.PlatformUserID.String())
	}
	awaits, err := s.awaitsSignInSetup(ctx, s.queriesFor(ctx), operator)
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse{Valid: true, AcceptsIdToken: awaits}, nil
}

func (s *platformServer) ConfirmPasswordReset(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest,
) (*publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse, error) {
	if err := credentialflow.ConfirmPasswordReset(ctx, s.operatorCredentials(), req.Token, req.NewPassword); err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
}

// ChangePassword sets a new password for the operator whose session carries
// the request.
func (s *platformServer) ChangePassword(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceChangePasswordRequest,
) (*publirasplatformv1.PlatformAuthServiceChangePasswordResponse, error) {
	_, platformUser, role, err := s.authenticatePlatformSession(ctx, "", rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "platform_password_change", "failure", "", "", "invalid_session")
		return nil, err
	}
	session, err := credentialflow.ChangePassword(ctx, s.operatorCredentials(), credentialflow.PlatformAccount(platformUser), credentialflow.PasswordChange{
		CurrentPassword: req.CurrentPassword,
		NewPassword:     req.NewPassword,
		IssueSession: func(ctx context.Context, credentialsVersion int32) (*publirattypesv1.AccessToken, error) {
			token, expiresAt, err := s.tokens.Issue(platformUser.PublicID, auth.AudiencePlatform, "", role, credentialsVersion, time.Now())
			if err != nil {
				return nil, s.internalError(ctx, "failed to issue a platform session token", err, "platform_user_id", platformUser.ID.String())
			}
			return &publirattypesv1.AccessToken{Token: token, ExpiresAt: auth.FormatExpiresAt(expiresAt)}, nil
		},
	})
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceChangePasswordResponse{AccessToken: session}, nil
}

func (s *platformServer) RequestEmailChange(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceRequestEmailChangeRequest,
) (*publirasplatformv1.PlatformAuthServiceRequestEmailChangeResponse, error) {
	_, platformUser, _, err := s.authenticatePlatformSession(ctx, "", rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", "", "invalid_session")
		return nil, err
	}

	var proof credentialflow.Proof
	if strings.TrimSpace(req.CurrentPassword) != "" {
		proof = credentialflow.Password(req.CurrentPassword)
	}
	if err := credentialflow.RequestEmailChange(ctx, s.operatorCredentials(), credentialflow.PlatformAccount(platformUser), credentialflow.EmailChangeRequest{
		CurrentEmail: req.CurrentEmail,
		NewEmail:     req.NewEmail,
		Proof:        proof,
		ProofFields:  "current_password",
	}); err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceRequestEmailChangeResponse{Requested: true}, nil
}

func (s *platformServer) VerifyEmailChangeToken(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceVerifyEmailChangeTokenRequest,
) (*publirasplatformv1.PlatformAuthServiceVerifyEmailChangeTokenResponse, error) {
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return &publirasplatformv1.PlatformAuthServiceVerifyEmailChangeTokenResponse{Valid: false}, nil
	}

	changeToken, err := s.queriesFor(ctx).GetPlatformUserEmailChangeTokenByHash(ctx, auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirasplatformv1.PlatformAuthServiceVerifyEmailChangeTokenResponse{Valid: false}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get email change token", err)
	}

	valid := !changeToken.CompletedAt.Valid && changeToken.ExpiresAt.After(time.Now())
	return &publirasplatformv1.PlatformAuthServiceVerifyEmailChangeTokenResponse{Valid: valid}, nil
}

func (s *platformServer) ConfirmEmailChange(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceConfirmEmailChangeRequest,
) (*publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse, error) {
	confirmation, err := credentialflow.ConfirmEmailChange(ctx, s.operatorCredentials(), req.Token)
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse{
		Confirmed:              true,
		Changed:                confirmation.Changed,
		PendingConfirmationFor: string(confirmation.PendingConfirmationFor),
	}, nil
}

func (s *platformServer) GetMe(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceGetMeRequest,
) (*publirasplatformv1.PlatformAuthServiceGetMeResponse, error) {
	_, platformUser, role, err := s.authenticatePlatformSession(ctx, "", rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	return &publirasplatformv1.PlatformAuthServiceGetMeResponse{
		User: &publirattypesv1.User{PublicId: platformUser.PublicID, Name: platformUser.Name, Role: role},
	}, nil
}
