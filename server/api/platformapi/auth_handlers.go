package platformapi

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
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tracing"
)

const (
	rolePlatformOperator        = auth.RolePlatformOperator
	rolePlatformSuperAdmin      = auth.RolePlatformSuperAdmin
	platformEmailChangeTokenTTL = 24 * time.Hour
)

func invalidSessionError() error {
	return connect.NewError(connect.CodeUnauthenticated, "invalid token")
}

func platformRoleRequiredError() error {
	return connect.NewError(connect.CodePermissionDenied, "platform operator role required")
}

func (s *platformServer) platformRoles(ctx context.Context, platformUserID uuid.UUID) ([]string, error) {
	roles, err := s.queriesFor(ctx).ListPlatformUserRoles(ctx, platformUserID)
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
	roles, err := s.platformRoles(ctx, platformUser.ID)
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
	queries *dbmodels.Queries,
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

func enqueuePlatformEmailChangedNoticeEmail(ctx context.Context, queries *dbmodels.Queries, tokenID uuid.UUID) error {
	payload, err := json.Marshal(outbox.PlatformEmailChangedNoticeEmailPayload{TokenID: tokenID.String()})
	if err != nil {
		return fmt.Errorf("marshal platform email changed notice email event: %w", err)
	}
	return insertPlatformOutboxEvent(ctx, queries, outbox.EventTypePlatformEmailChangedNoticeEmail, payload,
		outbox.PlatformEmailChangedNoticeEmailIdempotencyKey(tokenID))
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
	roles, err := s.platformRoles(ctx, platformUser.ID)
	if err != nil {
		return nil, err
	}
	resolvedRole := auth.ResolvePlatformRole(roles)
	// The password is compared first, so that an account without a role is
	// refused after the same bcrypt computation as a wrong password.
	if !auth.VerifyPassword(password, platformUser.PasswordHash) || !auth.IsPlatformRole(resolvedRole) {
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
	if _, err := mail.ParseAddress(email); err != nil {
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

	valid := !resetToken.CompletedAt.Valid && resetToken.ExpiresAt.After(time.Now())
	return &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenResponse{Valid: valid}, nil
}

func (s *platformServer) ConfirmPasswordReset(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest,
) (*publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse, error) {
	token := strings.TrimSpace(req.Token)
	newPassword := req.NewPassword
	if token == "" || strings.TrimSpace(newPassword) == "" {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token and new_password are required")
	}
	if err := auth.CheckNewPassword(newPassword); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "new_password")
	}

	resetToken, err := s.queriesFor(ctx).GetPlatformUserPasswordResetTokenByHash(ctx, auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "invalid_token")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get password reset token", err)
	}

	if resetToken.CompletedAt.Valid {
		return &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if !resetToken.ExpiresAt.After(time.Now()) {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "expired_token")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token is invalid or expired")
	}

	platformUser, err := s.queriesFor(ctx).GetPlatformUserByID(ctx, resetToken.PlatformUserID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "user_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get platform user for password reset confirm", err, "platform_user_id", resetToken.PlatformUserID.String())
	}

	passwordHash, err := auth.HashPassword(newPassword)
	if err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the new password for platform password reset confirm", err, "platform_user_id", platformUser.ID.String())
	}

	// The link is spent in the same transaction as the password it sets, so of
	// two requests carrying the same link the second waits for the first and then
	// finds nothing left to claim, and a failure after the claim leaves both the
	// password and the link as they were.
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin password reset confirm transaction", err, "platform_user_id", platformUser.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The operator row is locked before the link, in the order a deletion takes
	// them when it cascades: claiming the link first would leave this
	// transaction holding it while it waits for the operator, and the deletion
	// waiting for the link.
	if _, err := txq.GetPlatformUserByIDForUpdate(ctx, platformUser.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the operator for a password reset", err, "platform_user_id", platformUser.ID.String())
	}
	claimed, err := txq.ClaimPlatformUserPasswordResetToken(ctx, resetToken.ID)
	if err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "token_complete_failed")
		return nil, s.internalDBError(ctx, "failed to claim password reset token", err, "platform_user_id", platformUser.ID.String(), "token_id", resetToken.ID.String())
	}
	if claimed == 0 {
		// The link was spent or withdrawn since it was read. Read again to tell
		// which: a spent link is answered as a replay is, confirmed with this
		// request's password never applied, and a withdrawn one as invalid.
		if _, err := txq.GetPlatformUserPasswordResetTokenByHash(ctx, auth.HashToken(token)); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "invalid_token")
				return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token is invalid or expired")
			}
			auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "token_lookup_failed")
			return nil, s.internalDBError(ctx, "failed to get password reset token", err)
		}
		return &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if _, err := txq.UpdatePlatformUserPasswordHashByID(ctx, dbmodels.UpdatePlatformUserPasswordHashByIDParams{
		ID:           platformUser.ID,
		PasswordHash: passwordHash,
	}); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "password_update_failed")
		return nil, s.internalDBError(ctx, "failed to update password", err, "platform_user_id", platformUser.ID.String())
	}
	if _, err := txq.BumpPlatformUserCredentialsVersion(ctx, platformUser.ID); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "session_terminate_failed")
		return nil, s.internalDBError(ctx, "failed to bump credentials version", err, "platform_user_id", platformUser.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "platform_password_reset_confirm", "failure", "", platformUser.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit password reset confirm transaction", err, "platform_user_id", platformUser.ID.String())
	}

	auth.AuditEvent(ctx, "platform_password_reset_confirm", "success", "", platformUser.PublicID, "confirmed")
	return &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetResponse{Confirmed: true}, nil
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

	newEmail := emailaddress.Normalize(req.NewEmail)
	currentEmail := strings.TrimSpace(req.CurrentEmail)
	currentPassword := req.CurrentPassword
	if currentEmail == "" || newEmail == "" || strings.TrimSpace(currentPassword) == "" {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current_email, new_email and current_password are required")
	}
	if _, err := mail.ParseAddress(currentEmail); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "invalid_current_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid current email address")
	}
	if _, err := mail.ParseAddress(newEmail); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if !strings.EqualFold(currentEmail, platformUser.Email) {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}
	if strings.EqualFold(newEmail, platformUser.Email) {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "same_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "new email must be different from current email")
	}
	// Charged here rather than at the top: every check above refuses on what the
	// caller typed instead of on the account's password, so none of them is a
	// guess and none of them should cost an allowance.
	if err := s.login.ChargeStepUp(ctx, loginguard.PlatformScope, platformUser.ID.String()); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "password_rate_limited")
		return nil, err
	}
	if !auth.VerifyPassword(currentPassword, platformUser.PasswordHash) {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "invalid_password")
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password")
	}
	s.login.ClearStepUp(ctx, loginguard.PlatformScope, platformUser.ID.String())

	_, err = s.queriesFor(ctx).GetPlatformUserByEmail(ctx, newEmail)
	if err == nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "email_already_exists")
		return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to check email uniqueness", err, "platform_user_id", platformUser.ID.String())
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
	if err := s.mail.Allow(ctx, mailguard.PlatformScope, newEmail); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "rate_limited")
		return nil, err
	}

	rawToken := make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the current address token for a platform email change", err, "platform_user_id", platformUser.ID.String())
	}
	currentEmailToken := hex.EncodeToString(rawToken)
	rawToken = make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the new address token for a platform email change", err, "platform_user_id", platformUser.ID.String())
	}
	newEmailToken := hex.EncodeToString(rawToken)
	tokenID, err := uuid.NewV7()
	if err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "token_id_generation_failed")
		return nil, s.internalError(ctx, "failed to generate a platform email change token ID", err, "platform_user_id", platformUser.ID.String())
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin email change transaction", err, "platform_user_id", platformUser.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The delete below locks only the rows it finds, so two requests arriving at
	// once each insert a token and leave two live links behind. Locking the
	// account row orders them: the second one's statements then run on a
	// snapshot that already holds the first one's token.
	locked, err := txq.GetPlatformUserByIDForUpdate(ctx, platformUser.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "account_gone")
			return nil, invalidSessionError()
		}
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change request", err, "platform_user_id", platformUser.ID.String())
	}
	// The password and the address above were checked against the row this
	// request read before the transaction, and the lock is what makes those
	// checks current. A password set while this request waited ends the session
	// it came with, since every path that writes one bumps credentials_version.
	if locked.CredentialsVersion != platformUser.CredentialsVersion {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "stale_session")
		return nil, invalidSessionError()
	}
	if !strings.EqualFold(currentEmail, locked.Email) {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}

	if err := txq.DeletePlatformUserEmailChangeTokensByUserID(ctx, platformUser.ID); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "token_delete_failed")
		return nil, s.internalDBError(ctx, "failed to delete email change tokens", err, "platform_user_id", platformUser.ID.String())
	}
	if _, err := txq.CreatePlatformUserEmailChangeToken(ctx, dbmodels.CreatePlatformUserEmailChangeTokenParams{
		ID:                    tokenID,
		PlatformUserID:        platformUser.ID,
		CurrentEmail:          locked.Email,
		NewEmail:              newEmail,
		CurrentEmailTokenHash: auth.HashToken(currentEmailToken),
		NewEmailTokenHash:     auth.HashToken(newEmailToken),
		ExpiresAt:             time.Now().Add(platformEmailChangeTokenTTL),
	}); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "token_create_failed")
		return nil, s.internalDBError(ctx, "failed to create email change token", err, "platform_user_id", platformUser.ID.String())
	}
	if err := enqueuePlatformEmailChangeConfirmationEmail(ctx, txq, tokenID, "current_email", currentEmailToken); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "current_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue platform email change confirmation email", err, "platform_user_id", platformUser.ID.String())
	}
	if err := enqueuePlatformEmailChangeConfirmationEmail(ctx, txq, tokenID, "new_email", newEmailToken); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "new_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue platform email change confirmation email", err, "platform_user_id", platformUser.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_request", "failure", "", platformUser.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change transaction", err, "platform_user_id", platformUser.ID.String())
	}

	auth.AuditEvent(ctx, "platform_email_change_request", "success", "", platformUser.PublicID, "confirmation_emails_queued")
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
	token := strings.TrimSpace(req.Token)
	if token == "" {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "invalid_token")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}

	changeToken, err := s.queriesFor(ctx).GetPlatformUserEmailChangeTokenByHash(ctx, auth.HashToken(token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "token_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get email change token", err)
	}

	if changeToken.CompletedAt.Valid {
		return &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if !changeToken.ExpiresAt.After(time.Now()) {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "expired_token")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
	}

	platformUser, err := s.queriesFor(ctx).GetPlatformUserByID(ctx, changeToken.PlatformUserID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "user_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get platform user for email change confirm", err, "platform_user_id", changeToken.PlatformUserID.String())
	}
	if !strings.EqualFold(platformUser.Email, changeToken.CurrentEmail) {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "stale_request")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change request is no longer valid")
	}

	matchedTarget := changeToken.MatchedTarget
	if matchedTarget == "current_email" {
		if err := s.queriesFor(ctx).MarkPlatformUserEmailChangeCurrentEmailConfirmed(ctx, changeToken.ID); err != nil {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "current_email_confirm_failed")
			return nil, s.internalDBError(ctx, "failed to confirm current email", err, "platform_user_id", platformUser.ID.String(), "token_id", changeToken.ID.String())
		}
	} else {
		if err := s.queriesFor(ctx).MarkPlatformUserEmailChangeNewEmailConfirmed(ctx, changeToken.ID); err != nil {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "new_email_confirm_failed")
			return nil, s.internalDBError(ctx, "failed to confirm new email", err, "platform_user_id", platformUser.ID.String(), "token_id", changeToken.ID.String())
		}
	}

	currentEmailConfirmed := changeToken.CurrentEmailConfirmedAt.Valid || matchedTarget == "current_email"
	newEmailConfirmed := changeToken.NewEmailConfirmedAt.Valid || matchedTarget == "new_email"
	if !currentEmailConfirmed || !newEmailConfirmed {
		pendingTarget := "current_email"
		if !newEmailConfirmed {
			pendingTarget = "new_email"
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "success", "", platformUser.PublicID, "waiting_for_"+pendingTarget)
		return &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse{
			Confirmed:              true,
			Changed:                false,
			PendingConfirmationFor: pendingTarget,
		}, nil
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin email change confirmation transaction", err, "platform_user_id", platformUser.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The checks above ran before the transaction, and the request can expire
	// while this one waits, which is when the MFA challenge purge may delete it.
	// The completion therefore holds the request and checks it again: deleted
	// or expired, the change does not go through, and held, the purge skips it
	// until the notice written below keeps it. The account is locked first, the
	// order RequestEmailChange takes the two in.
	if _, err := txq.GetPlatformUserByIDForUpdate(ctx, platformUser.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change confirmation", err, "platform_user_id", platformUser.ID.String())
	}
	held, err := txq.LockPlatformUserEmailChangeToken(ctx, changeToken.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "token_not_found")
			return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "token_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock email change token", err, "platform_user_id", platformUser.ID.String(), "token_id", changeToken.ID.String())
	}
	if held.CompletedAt.Valid {
		return &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if !held.ExpiresAt.After(time.Now()) {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "expired_token")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token is invalid or expired")
	}

	// Normalized again, since a request recorded by a release that stored
	// addresses as typed keeps the address that way, which the database
	// refuses.
	if _, err := txq.UpdatePlatformUserEmailByID(ctx, dbmodels.UpdatePlatformUserEmailByIDParams{
		ID:    platformUser.ID,
		Email: emailaddress.Normalize(changeToken.NewEmail),
	}); err != nil {
		if dberr.IsUniqueViolation(err) {
			auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "email_already_exists")
			return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
		}
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "email_update_failed")
		return nil, s.internalDBError(ctx, "failed to update platform user email", err, "platform_user_id", platformUser.ID.String())
	}
	// A reset link already mailed went to the address being replaced, and
	// whoever can still read that mailbox is who the operator is moving away from.
	if err := txq.DeletePlatformUserPasswordResetTokensByUserID(ctx, platformUser.ID); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "password_reset_revoke_failed")
		return nil, s.internalDBError(ctx, "failed to revoke password reset links", err, "platform_user_id", platformUser.ID.String())
	}
	if err := txq.MarkPlatformUserEmailChangeCompleted(ctx, changeToken.ID); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "request_complete_failed")
		return nil, s.internalDBError(ctx, "failed to complete email change token", err, "platform_user_id", platformUser.ID.String(), "token_id", changeToken.ID.String())
	}
	if err := enqueuePlatformEmailChangedNoticeEmail(ctx, txq, changeToken.ID); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "old_email_notice_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue platform email changed notice email", err, "platform_user_id", platformUser.ID.String(), "token_id", changeToken.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "platform_email_change_confirm", "failure", "", platformUser.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change confirmation transaction", err, "platform_user_id", platformUser.ID.String())
	}

	auth.AuditEvent(ctx, "platform_email_change_confirm", "success", "", platformUser.PublicID, "email_changed")
	return &publirasplatformv1.PlatformAuthServiceConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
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
