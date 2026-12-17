package publicapi

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/mail"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailrejection"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signupsettings"
	"github.com/publira/publira/server/internal/tenantconn"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tracing"
)

const (
	emailVerificationTokenTTL = 24 * time.Hour

	defaultAnnouncementPageSize = int32(20)
	maxAnnouncementPageSize     = int32(100)
)

// mintAccessToken signs a session for the user row as it stands. The row's
// credentials_version goes into the token, so a caller that has just bumped it
// has to mint from the updated row rather than the one it read first.
func (s *apiServer) mintAccessToken(
	ctx context.Context,
	tenant dbmodels.Tenant,
	user dbmodels.User,
	role string,
) (*publirattypesv1.AccessToken, error) {
	if s.tokens == nil {
		return nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}
	token, expiresAt, err := s.tokens.Issue(
		user.PublicID,
		auth.AudiencePublic,
		tenant.ID.String(),
		role,
		user.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		return nil, s.internalError(ctx, "failed to issue a reader session token", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return &publirattypesv1.AccessToken{
		Token:     token,
		ExpiresAt: auth.FormatExpiresAt(expiresAt),
	}, nil
}

func (s *apiServer) tenantRole(ctx context.Context, tenantID, userID uuid.UUID) (string, error) {
	roles, err := s.queriesFor(ctx).ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return "", s.internalDBError(ctx, "failed to list tenant user roles", err, "user_id", userID.String())
	}
	return auth.ResolveTenantRole(roles), nil
}

func (s *apiServer) authenticateAccessToken(
	ctx context.Context,
	tenantCtx *publirattypesv1.TenantContext,
	headers *connect.Header,
) (rpcmiddleware.SessionContext, error) {
	session, _, err := s.verifyAccessToken(ctx, tenantCtx, headers)
	return session, err
}

// verifyAccessToken is authenticateAccessToken with the claims of the token it
// accepted, which Logout needs to name the session it ends.
func (s *apiServer) verifyAccessToken(
	ctx context.Context,
	tenantCtx *publirattypesv1.TenantContext,
	headers *connect.Header,
) (rpcmiddleware.SessionContext, *auth.AccessTokenClaims, error) {
	tenant, err := s.tenantByContext(ctx, tenantCtx)
	if err != nil {
		return rpcmiddleware.SessionContext{}, nil, err
	}
	rawToken, ok := auth.BearerTokenFromHeader(headers)
	if !ok || s.tokens == nil {
		return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
	}
	claims, err := s.tokens.Verify(rawToken, auth.AudiencePublic)
	if err != nil {
		return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
	}
	if claims.TenantID != "" && claims.TenantID != tenant.ID.String() {
		return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
	}
	if sessionID, _, ok := claims.SessionID(); ok {
		signedOut, err := s.queriesFor(ctx).UserSessionSignedOut(ctx, dbmodels.UserSessionSignedOutParams{TenantID: tenant.ID, Jti: sessionID})
		if err != nil {
			return rpcmiddleware.SessionContext{}, nil, s.internalDBError(ctx, "failed to check whether the session signed out", err, "tenant_id", tenant.ID.String())
		}
		if signedOut {
			return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
		}
	}
	userRef, err := s.queriesFor(ctx).GetUserByPublicIDForTenant(ctx, dbmodels.GetUserByPublicIDForTenantParams{
		PublicID: claims.Subject,
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
		}
		return rpcmiddleware.SessionContext{}, nil, s.internalDBError(ctx, "failed to get user by public id", err, "tenant_id", tenant.ID.String(), "public_id", claims.Subject)
	}
	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: userRef.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
		}
		return rpcmiddleware.SessionContext{}, nil, s.internalDBError(ctx, "failed to get user", err, "tenant_id", tenant.ID.String(), "user_id", userRef.ID.String())
	}
	if user.Status != "active" || user.CredentialsVersion != claims.CredentialsVersion {
		return rpcmiddleware.SessionContext{}, nil, invalidSessionError()
	}
	role, err := s.tenantRole(ctx, tenant.ID, user.ID)
	if err != nil {
		return rpcmiddleware.SessionContext{}, nil, err
	}
	tracing.SetEndUser(ctx, user.PublicID)
	return rpcmiddleware.SessionContext{Tenant: tenant, User: user, Role: role}, claims, nil
}

func (s *apiServer) currentUserFromSession(
	ctx context.Context,
	tenantCtx *publirattypesv1.TenantContext,
	headers *connect.Header,
) (dbmodels.Tenant, dbmodels.User, string, error) {
	authCtx, err := s.authenticateAccessToken(ctx, tenantCtx, headers)
	if err != nil {
		return dbmodels.Tenant{}, dbmodels.User{}, "", err
	}
	if err := s.requireLegalPageAgreement(ctx, authCtx.Tenant, authCtx.User); err != nil {
		return dbmodels.Tenant{}, dbmodels.User{}, "", err
	}
	return authCtx.Tenant, authCtx.User, authCtx.Role, nil
}

// optionalReaderFromSession names the caller when the request carries a bearer
// token and answers a guest when it does not.
//
// Its callers answer a guest in full, and a session only adds to that: an
// announcement is the tenant's word to everyone who opens the site, so knowing
// the reader adds only the read state on it, and a contact message is how a
// reader who cannot sign in reaches the tenant, so knowing the reader adds only
// the account it is about. A session that is rejected — expired, signed out,
// or a suspended reader's — therefore makes the caller a guest too, rather than
// refusing what a first-time visitor would be given; an Internal failure is
// still one, because that is a fault rather than an answer.
func (s *apiServer) optionalReaderFromSession(
	ctx context.Context,
	tenantCtx *publirattypesv1.TenantContext,
	headers *connect.Header,
) (dbmodels.Tenant, uuid.NullUUID, error) {
	if _, hasBearer := auth.BearerTokenFromHeader(headers); !hasBearer {
		tenant, err := s.tenantByContext(ctx, tenantCtx)
		if err != nil {
			return dbmodels.Tenant{}, uuid.NullUUID{}, err
		}
		return tenant, uuid.NullUUID{}, nil
	}

	session, authErr := s.authenticateAccessToken(ctx, tenantCtx, headers)
	if authErr == nil {
		return session.Tenant, uuid.NullUUID{UUID: session.User.ID, Valid: true}, nil
	}
	if connect.CodeOf(authErr) == connect.CodeInternal {
		return dbmodels.Tenant{}, uuid.NullUUID{}, authErr
	}

	tenant, err := s.tenantByContext(ctx, tenantCtx)
	if err != nil {
		return dbmodels.Tenant{}, uuid.NullUUID{}, err
	}
	var procedure string
	if info, ok := connect.CallInfoForServerContext(ctx); ok {
		procedure = info.Spec.Procedure
	}
	slog.InfoContext(ctx, "bearer session rejected, continuing as a guest",
		"procedure", procedure,
		"tenant_id", tenant.ID.String(),
		"code", connect.CodeOf(authErr).String(),
	)
	return tenant, uuid.NullUUID{}, nil
}

// refuseUnsignableAccount answers why user, whose password or passkey has just
// verified, may not sign in, and false when it may. A suspended account is told
// so, with its own reason, rather than offered the verification mail that
// could never lift a suspension; every other account that is not active, or
// whose address is unconfirmed, is waiting for its address to be confirmed.
// Both come after the proof, so naming the suspension tells nothing to anyone
// who does not already hold the account.
func refuseUnsignableAccount(user dbmodels.User) (signInRefusal, bool) {
	switch {
	case user.Status == "suspended":
		return signInRefusal{
			reason: "account_suspended",
			err:    rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("the account is suspended"), rpcerrors.ReasonAccountSuspended),
		}, true
	case user.Status != "active" || !user.EmailVerifiedAt.Valid:
		return signInRefusal{
			reason: "email_not_verified",
			err:    rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("email is not verified"), rpcerrors.ReasonAccountUnconfirmed),
		}, true
	default:
		return signInRefusal{}, false
	}
}

func (s *apiServer) Login(
	ctx context.Context,
	req *publirav1.LoginRequest,
) (*publirav1.LoginResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "login", "failure", "", "", "tenant_not_found")
		return nil, err
	}
	// Looked up as typed: the lookup matches any letter case, and the guard
	// normalizes the address for its own key.
	email := strings.TrimSpace(req.Email)
	// Charged before the address is looked up, so the refusal is the same
	// whether or not it holds an account and costs no bcrypt. The tenant
	// console charges the same allowance for the same account.
	attempt, err := s.login.Begin(ctx, tenant.ID.String(), email, req.DeviceToken)
	if err != nil {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}
	user, err := s.queriesFor(ctx).GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true}, Email: email})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.RejectPassword(req.Password)
			auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, "", "invalid_credentials")
			return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
		}
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for login", err, "tenant_id", tenant.ID.String())
	}
	if !auth.VerifyUserPassword(req.Password, user.PasswordHash) {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, user.PublicID, "invalid_credentials")
		return nil, connect.NewError(connect.CodeUnauthenticated, "invalid credentials")
	}
	device := attempt.Verified(ctx)
	if refused, ok := refuseUnsignableAccount(user); ok {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, user.PublicID, refused.reason)
		return nil, refused.err
	}
	challenge, err := s.mfaChallengeAfterSignIn(ctx, s.queriesFor(ctx), tenant, user)
	if err != nil {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, user.PublicID, "mfa_challenge_failed")
		return nil, err
	}
	if challenge != nil {
		auth.AuditEvent(ctx, "login", "success", tenant.PublicID, user.PublicID, "mfa_challenge_issued")
		return &publirav1.LoginResponse{MfaChallenge: challenge, Device: device}, nil
	}
	role, err := s.tenantRole(ctx, tenant.ID, user.ID)
	if err != nil {
		return nil, err
	}
	accessToken, err := s.mintAccessToken(ctx, tenant, user, role)
	if err != nil {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, user.PublicID, "token_issue_failed")
		return nil, err
	}
	account, err := s.ownAccountWithIcon(ctx, s.queriesFor(ctx), tenant, user, role)
	if err != nil {
		auth.AuditEvent(ctx, "login", "failure", tenant.PublicID, user.PublicID, "icon_lookup_failed")
		return nil, err
	}
	auth.AuditEvent(ctx, "login", "success", tenant.PublicID, user.PublicID, "token_issued")
	return &publirav1.LoginResponse{User: account, AccessToken: accessToken, Device: device}, nil
}

// Every reader auth mail's outbox row names the tenant the account belongs to,
// in the column and in the payload alike, which is what the table's own check
// constraint and its tenant-isolation policy both require.

func enqueueReaderEmailChangeConfirmationEmail(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, tokenID uuid.UUID,
	recipientKind string,
	token string,
) error {
	payload, err := json.Marshal(outbox.ReaderEmailChangeConfirmationEmailPayload{
		TenantID: tenantID.String(),
		TokenID:  tokenID.String(),
		Token:    token,
	})
	if err != nil {
		return fmt.Errorf("marshal reader email change confirmation email event: %w", err)
	}
	// One row per side, so a failure to deliver to one address is retried on its
	// own rather than resending the other.
	return insertPublicOutboxEvent(ctx, queries, tenantID, outbox.EventTypeReaderEmailChangeConfirmationEmail, payload,
		"reader_email_change_confirmation_email:"+tokenID.String()+":"+recipientKind)
}

func enqueueReaderEmailChangedNoticeEmail(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, tokenID uuid.UUID,
) error {
	payload, err := json.Marshal(outbox.ReaderEmailChangedNoticeEmailPayload{
		TenantID: tenantID.String(),
		TokenID:  tokenID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal reader email changed notice email event: %w", err)
	}
	return insertPublicOutboxEvent(ctx, queries, tenantID, outbox.EventTypeReaderEmailChangedNoticeEmail, payload,
		outbox.ReaderEmailChangedNoticeEmailIdempotencyKey(tokenID))
}

func enqueueReaderPasswordChangedNoticeEmail(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, userID uuid.UUID,
	credentialsVersion int32,
) error {
	payload, err := json.Marshal(outbox.ReaderPasswordChangedNoticeEmailPayload{
		TenantID: tenantID.String(),
		UserID:   userID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal reader password changed notice email event: %w", err)
	}
	// A change writes no row of its own, and a reader who changes their password
	// twice has to hear about both. The version the change left behind is what
	// separates them: it moves once per change and never moves back, so a retry
	// of one change still collapses into a single send.
	return insertPublicOutboxEvent(ctx, queries, tenantID, outbox.EventTypeReaderPasswordChangedNoticeEmail, payload,
		fmt.Sprintf("reader_password_changed_notice_email:%s:%d", userID, credentialsVersion))
}

// queueReaderAuthRequest records a request from one of the forms that answer a
// registered address exactly as they answer a free one. It is the only write
// those handlers make, so the time they take does not depend on the address;
// the worker decides which case it is in.
func queueReaderAuthRequest(
	ctx context.Context,
	queries dbmodels.Querier,
	tenantID uuid.UUID,
	eventType string,
	payload any,
) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("marshal %s event: %w", eventType, err)
	}
	requestID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate outbox event id: %w", err)
	}
	_, err = queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             requestID,
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      eventType,
		Payload:        body,
		IdempotencyKey: eventType + ":" + requestID.String(),
		AvailableAt:    time.Now().UTC(),
	})
	return err
}

// insertPublicOutboxEvent queues one side effect of a public-API write, in the
// transaction that performs it.
func insertPublicOutboxEvent(
	ctx context.Context,
	queries dbmodels.Querier,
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

func (s *apiServer) CreateUser(
	ctx context.Context,
	req *publirav1.CreateUserRequest,
) (*publirav1.CreateUserResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "signup", "failure", "", "", "tenant_not_found")
		return nil, err
	}
	// Ahead of every other check, the mail guard's charge among them: a closed
	// sign-up refuses whatever was typed, and an allowance spent on a request
	// that mails nothing is one the address cannot spend on its own reset.
	if err := s.refuseClosedSignUp(ctx, tenant.ID); err != nil {
		reason := "sign_up_closed"
		if connect.CodeOf(err) == connect.CodeInternal {
			reason = "sign_up_settings_lookup_failed"
		}
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", reason)
		return nil, err
	}

	name := strings.TrimSpace(req.Name)
	email := strings.TrimSpace(req.Email)
	password := req.Password
	if name == "" || email == "" || strings.TrimSpace(password) == "" {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "name, email, and password are required")
	}
	if err := auth.CheckNewPassword(password); err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "password")
	}
	address, err := mail.ParseAddress(email)
	if err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	// mail.ParseAddress also accepts a display name around the address, as in
	// John <john@example.com>. What is stored, mailed, and compared with the
	// accounts already there is the address alone, or a sign-up could open an
	// account per display name for one inbox.
	email = emailaddress.Normalize(address.Address)
	if reason, err := s.refuseEmail(ctx, s.queriesFor(ctx), tenant.ID, email, "email"); err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", reason)
		return nil, err
	}

	// A form that did not ask sends nothing, and the account is created without
	// one: whether a birth date is asked for is the tenant's rule, and a form
	// that skipped it is not a sign-up to refuse.
	var birthDate sql.NullTime
	if raw := strings.TrimSpace(req.BirthDate); raw != "" {
		today, todayErr := s.tenantToday(ctx, tenant)
		if todayErr != nil {
			auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "tenant_today_failed")
			return nil, s.internalError(ctx, "failed to resolve the tenant calendar day", todayErr, "tenant_id", tenant.ID.String())
		}
		parsed, parseErr := ageverification.ParseBirthDate(raw, today)
		if parseErr != nil {
			auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "invalid_birth_date")
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, parseErr, "birth_date")
		}
		birthDate = sql.NullTime{Time: parsed, Valid: true}
	}

	agreedVersionIDs, err := s.signupConsents(ctx, tenant, req.AgreedPageVersionIds)
	if err != nil {
		reason := "consent_lookup_failed"
		if connect.CodeOf(err) == connect.CodeInvalidArgument {
			reason = "invalid_consent"
		}
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", reason)
		return nil, err
	}

	// Charged before the request is recorded, so a caller out of allowance
	// leaves nothing behind for the worker to mail.
	if err := s.mail.Allow(ctx, tenant.ID.String(), email); err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}

	// The hash is the one expensive step, and it runs for every sign-up: the
	// address is not looked up until the worker takes the request.
	passwordHash, err := auth.HashPassword(password)
	if err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the password for sign-up", err, "tenant_id", tenant.ID.String())
	}
	userID, err := uuid.NewV7()
	if err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "user_id_generation_failed")
		return nil, s.internalError(ctx, "failed to generate a user ID for sign-up", err, "tenant_id", tenant.ID.String())
	}
	signup := outbox.ReaderSignupRequestPayload{
		TenantID:     tenant.ID.String(),
		UserID:       userID.String(),
		Email:        email,
		Name:         name,
		PasswordHash: passwordHash,
	}
	if birthDate.Valid {
		signup.BirthDate = birthDate.Time.Format(time.DateOnly)
	}
	for _, versionID := range agreedVersionIDs {
		signup.AgreedPageVersionIDs = append(signup.AgreedPageVersionIDs, versionID.String())
	}
	if err := queueReaderAuthRequest(ctx, s.queriesFor(ctx), tenant.ID, outbox.EventTypeReaderSignupRequest, signup); err != nil {
		auth.AuditEvent(ctx, "signup", "failure", tenant.PublicID, "", "signup_request_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader signup request", err, "tenant_id", tenant.ID.String())
	}

	auth.AuditEvent(ctx, "signup", "success", tenant.PublicID, "", "requested")
	return &publirav1.CreateUserResponse{Accepted: true}, nil
}

// refuseClosedSignUp answers signupsettings.Refusal while the tenant does not
// accept new readers, and a nil error while it does.
func (s *apiServer) refuseClosedSignUp(ctx context.Context, tenantID uuid.UUID) error {
	settings, err := signupsettings.Get(ctx, s.queriesFor(ctx), tenantID)
	if err != nil {
		return s.internalDBError(ctx, "failed to read the tenant sign-up settings", err, "tenant_id", tenantID.String())
	}
	if !settings.Open {
		return signupsettings.Refusal()
	}
	return nil
}

// refuseEmail answers the invalid_argument that refuses address on field when
// the tenant does not accept it, with the audit reason to record, and a nil
// error when it does. The refusal depends on the address alone, never on
// whether it has an account, so a form that answers uniformly can still give
// it: it tells the caller nothing about who is registered. q reads the
// settings, so a caller holding a transaction checks inside it.
func (s *apiServer) refuseEmail(ctx context.Context, q emailrejection.Querier, tenantID uuid.UUID, address, field string) (string, error) {
	verdict, err := emailrejection.Check(ctx, q, s.disposable, tenantID, address)
	if err != nil {
		return "email_rejection_check_failed", s.internalDBError(ctx, "failed to check the address against the tenant's email rejection settings", err, "tenant_id", tenantID.String())
	}
	switch verdict {
	case emailrejection.Listed:
		return "email_refused", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument, errors.New("this email address is not accepted"), field, rpcerrors.FieldReasonEmailRefused)
	case emailrejection.Disposable:
		return "email_disposable_domain", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument, errors.New("addresses from disposable email services are not accepted"), field, rpcerrors.FieldReasonEmailDisposableDomain)
	}
	return "", nil
}

// signupConsents checks the page versions a sign-up agreed to against the
// pages the tenant names as its terms and privacy policy, and answers the
// versions to record. Every named page that is published needs exactly one
// published version of its own; a tenant that names none needs nothing. The
// version may belong to any translation, so the locale the pages are read in
// does not matter here.
func (s *apiServer) signupConsents(ctx context.Context, tenant dbmodels.Tenant, rawIDs []string) ([]uuid.UUID, error) {
	tenantID := tenant.ID
	required := map[uuid.UUID]bool{}
	legal, err := s.queriesFor(ctx).GetTenantLegalPages(ctx, dbmodels.GetTenantLegalPagesParams{
		TenantID: tenantID,
		Locale:   tenant.DefaultLocale,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the tenant legal pages", err, "tenant_id", tenantID.String())
	}
	if legal.TermsPublished {
		required[legal.TermsPageID.UUID] = false
	}
	if legal.PrivacyPublished {
		required[legal.PrivacyPageID.UUID] = false
	}

	invalid := func(message string) error {
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New(message), "agreed_page_version_ids")
	}
	// Refused before any parsing or query, so an unauthenticated caller cannot
	// make the server read an unbounded list.
	if len(rawIDs) != len(required) {
		return nil, invalid("agree to exactly one version of each page the tenant asks consent to")
	}
	versionIDs := make([]uuid.UUID, 0, len(rawIDs))
	for _, raw := range rawIDs {
		id, err := uuid.Parse(raw)
		if err != nil {
			return nil, invalid("agreed page version id is not a valid id")
		}
		versionIDs = append(versionIDs, id)
	}
	if len(versionIDs) > 0 {
		versions, err := s.queriesFor(ctx).ListPublishedPageVersionsByIDsForTenant(ctx, dbmodels.ListPublishedPageVersionsByIDsForTenantParams{
			TenantID: tenantID,
			Ids:      versionIDs,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to read agreed page versions", err, "tenant_id", tenantID.String())
		}
		pageOf := make(map[uuid.UUID]uuid.UUID, len(versions))
		for _, version := range versions {
			pageOf[version.ID] = version.PageID
		}
		for _, id := range versionIDs {
			pageID, ok := pageOf[id]
			if !ok {
				return nil, invalid("agreed page version is not a published version of this tenant")
			}
			agreed, named := required[pageID]
			if !named {
				return nil, invalid("agreed page version is not of a page the tenant asks consent to")
			}
			if agreed {
				return nil, invalid("more than one version agreed to for the same page")
			}
			required[pageID] = true
		}
	}
	for _, agreed := range required {
		if !agreed {
			return nil, invalid("consent to the tenant's terms and privacy policy is required")
		}
	}
	return versionIDs, nil
}

// VerifyUserEmail confirms the address a sign-up's link was mailed to and
// activates the account. It leaves the password unproven: following the link
// shows who reads the mailbox, while the password is whatever the person who
// filled in the sign-up form chose, so tenantmembers.CredentialsProven still
// refuses the account a console role without an invitation.
func (s *apiServer) VerifyUserEmail(
	ctx context.Context,
	req *publirav1.VerifyUserEmailRequest,
) (*publirav1.VerifyUserEmailResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}
	verificationToken, err := s.queriesFor(ctx).GetUserEmailVerificationTokenByHashForTenant(ctx, dbmodels.GetUserEmailVerificationTokenByHashForTenantParams{
		TenantID:  tenant.ID,
		TokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "verification token not found")
		}
		return nil, s.internalDBError(ctx, "failed to get email verification token", err, "tenant_id", tenant.ID.String())
	}
	if verificationToken.UsedAt.Valid {
		return &publirav1.VerifyUserEmailResponse{Verified: true}, nil
	}
	if verificationToken.ExpiresAt.Before(time.Now()) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "verification token expired")
	}
	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: verificationToken.UserID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		return nil, s.internalDBError(ctx, "failed to get user for email verification", err, "tenant_id", tenant.ID.String(), "user_id", verificationToken.UserID.String())
	}

	// The link is spent in the same transaction as the account it confirms, so
	// a spent link always means a confirmed account: a retry after a failure
	// finds the link unspent rather than answering verified for an account that
	// never was.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin email verification transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The account row is locked before the link, in the order the worker takes
	// them when it replaces a link and a deletion takes them when it cascades.
	if _, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		return nil, s.internalDBError(ctx, "failed to lock the account for email verification", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	claimed, err := txq.ClaimUserEmailVerificationToken(ctx, dbmodels.ClaimUserEmailVerificationTokenParams{TenantID: tenant.ID, ID: verificationToken.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to claim email verification token", err, "tenant_id", tenant.ID.String(), "token_id", verificationToken.ID.String())
	}
	if claimed == 0 {
		// The link was spent or withdrawn since it was read. Read again to tell
		// which: a spent link confirmed the account in the transaction that spent
		// it, and a withdrawn one is unknown.
		if _, err := txq.GetUserEmailVerificationTokenByHashForTenant(ctx, dbmodels.GetUserEmailVerificationTokenByHashForTenantParams{
			TenantID:  tenant.ID,
			TokenHash: auth.HashToken(token),
		}); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "verification token not found")
			}
			return nil, s.internalDBError(ctx, "failed to get email verification token", err, "tenant_id", tenant.ID.String())
		}
		return &publirav1.VerifyUserEmailResponse{Verified: true}, nil
	}
	if _, err := txq.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenant.ID,
		ID:              user.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to mark email verified", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := txq.ActivateInactiveUserByID(ctx, dbmodels.ActivateInactiveUserByIDParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		return nil, s.internalDBError(ctx, "failed to activate user", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit email verification transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return &publirav1.VerifyUserEmailResponse{Verified: true}, nil
}

// RequestEmailVerification mails a fresh activation link to an address whose
// account has never been confirmed, which is the only way back for a reader
// whose first link expired or never arrived: Login refuses an unverified
// account, and a password reset sets a password that account still cannot sign
// in with.
//
// Every address is answered the same way — an unverified account, a confirmed
// one, and one that does not exist all end in requested: true — so the form
// reports nothing about who is registered, and takes as long for one as for
// another: the handler records the request, and the worker decides which case
// the address is in. What separates them is the mailbox: only the first
// receives anything.
func (s *apiServer) RequestEmailVerification(
	ctx context.Context,
	req *publirav1.RequestEmailVerificationRequest,
) (*publirav1.RequestEmailVerificationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "email_verification_request", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	email := strings.TrimSpace(req.Email)
	if email == "" {
		auth.AuditEvent(ctx, "email_verification_request", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "email is required")
	}
	if _, err := mail.ParseAddress(email); err != nil {
		auth.AuditEvent(ctx, "email_verification_request", "failure", tenant.PublicID, "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if err := s.mail.Allow(ctx, tenant.ID.String(), email); err != nil {
		auth.AuditEvent(ctx, "email_verification_request", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}

	if err := queueReaderAuthRequest(ctx, s.queriesFor(ctx), tenant.ID, outbox.EventTypeReaderEmailVerificationRequest,
		outbox.ReaderEmailVerificationRequestPayload{TenantID: tenant.ID.String(), Email: email},
	); err != nil {
		auth.AuditEvent(ctx, "email_verification_request", "failure", tenant.PublicID, "", "request_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader email verification request", err, "tenant_id", tenant.ID.String())
	}

	auth.AuditEvent(ctx, "email_verification_request", "success", tenant.PublicID, "", "requested")
	return &publirav1.RequestEmailVerificationResponse{Requested: true}, nil
}

func (s *apiServer) RequestEmailChange(
	ctx context.Context,
	req *publirav1.RequestEmailChangeRequest,
) (*publirav1.RequestEmailChangeResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", "", "", "invalid_session")
		return nil, err
	}

	newEmail := strings.TrimSpace(req.NewEmail)
	currentEmail := strings.TrimSpace(req.CurrentEmail)
	currentPassword := req.CurrentPassword
	withPassword := strings.TrimSpace(currentPassword) != ""
	withIdentity := strings.TrimSpace(req.IdToken) != ""
	withPasskey := strings.TrimSpace(req.PasskeyCredentialJson) != ""
	if currentEmail == "" || newEmail == "" || confirmationsGiven(withPassword, withIdentity, withPasskey) != 1 {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current_email, new_email and one of current_password, id_token or passkey_credential_json are required")
	}
	if _, err := mail.ParseAddress(currentEmail); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_current_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid current email address")
	}
	newAddress, err := mail.ParseAddress(newEmail)
	if err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	// The address alone, without the display name mail.ParseAddress also
	// accepts, for the reason CreateUser stores it that way.
	newEmail = emailaddress.Normalize(newAddress.Address)
	if !strings.EqualFold(currentEmail, user.Email) {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}
	if strings.EqualFold(newEmail, user.Email) {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "same_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "new email must be different from current email")
	}
	if reason, err := s.refuseEmail(ctx, s.queriesFor(ctx), tenant.ID, newEmail, "new_email"); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, reason)
		return nil, err
	}
	var (
		identityClaims   signin.Claims
		confirmedPasskey passkeyConfirmation
	)
	switch {
	case withPassword:
		// Charged here rather than at the top: every check above refuses on what the
		// caller typed instead of on the account's password, so none of them is a
		// guess and none of them should cost an allowance.
		if err := s.chargeStepUp(ctx, tenant.ID, user.ID); err != nil {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "rate_limited")
			return nil, err
		}
		if !auth.VerifyUserPassword(currentPassword, user.PasswordHash) {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_password")
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password")
		}
		s.clearStepUp(ctx, tenant.ID, user.ID)
	case withIdentity:
		// Verified before the mail guard is charged and spent inside the
		// transaction below, since spending the nonce is a write.
		identityClaims, err = s.verifyIdentityConfirmation(ctx, s.queriesFor(ctx), tenant.ID, user.ID, req.Provider, req.IdToken, req.Nonce)
		if err != nil {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_identity_confirmation")
			return nil, err
		}
	default:
		// Verified and spent the way an identity confirmation is, for the same
		// reason: spending the ceremony is a write.
		confirmedPasskey, err = s.verifyPasskeyConfirmation(ctx, s.queriesFor(ctx), tenant, user, req.PasskeyCredentialJson)
		if err != nil {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_passkey_confirmation")
			return nil, err
		}
	}

	// Another account holding the same inbox under a different sub-address tag
	// holds this address too. The caller's own account is left out, so a reader
	// may move between tags of the inbox they already have.
	held, err := s.queriesFor(ctx).CanonicalEmailHeldByAnotherUserForTenant(ctx, dbmodels.CanonicalEmailHeldByAnotherUserForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    newEmail,
		UserID:   user.ID,
	})
	if err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to check email uniqueness", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if held {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "email_already_exists")
		return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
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
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "rate_limited")
		return nil, err
	}

	rawToken := make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the current address token for an email change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	currentEmailToken := hex.EncodeToString(rawToken)
	rawToken = make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "token_generation_failed")
		return nil, s.internalError(ctx, "failed to generate the new address token for an email change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	newEmailToken := hex.EncodeToString(rawToken)
	tokenID, err := uuid.NewV7()
	if err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "token_id_generation_failed")
		return nil, s.internalError(ctx, "failed to generate an email change token ID", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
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
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "account_gone")
			return nil, invalidSessionError()
		}
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change request", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// The password and the address above were checked against the row this
	// request read before the transaction, and the lock is what makes those
	// checks current. A password set while this request waited ends the session
	// it came with, since every path that writes one bumps credentials_version.
	if locked.CredentialsVersion != user.CredentialsVersion {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "stale_session")
		return nil, invalidSessionError()
	}
	if !strings.EqualFold(currentEmail, locked.Email) {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_mismatch")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current email does not match")
	}
	if withIdentity {
		if err := s.spendConfirmationNonce(ctx, txq, tenant.ID, req.Nonce, identityClaims); err != nil {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_identity_confirmation")
			return nil, err
		}
	}
	if withPasskey {
		if err := s.spendPasskeyConfirmation(ctx, txq, tenant.ID, user.ID, confirmedPasskey); err != nil {
			auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "invalid_passkey_confirmation")
			return nil, err
		}
	}

	if err := txq.DeleteUserEmailChangeTokensByUserID(ctx, dbmodels.DeleteUserEmailChangeTokensByUserIDParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "token_delete_failed")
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
		ExpiresAt:             time.Now().Add(emailVerificationTokenTTL),
	}); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "token_create_failed")
		return nil, s.internalDBError(ctx, "failed to create email change token", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := enqueueReaderEmailChangeConfirmationEmail(ctx, txq, tenant.ID, tokenID, "current_email", currentEmailToken); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "current_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader email change confirmation email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := enqueueReaderEmailChangeConfirmationEmail(ctx, txq, tenant.ID, tokenID, "new_email", newEmailToken); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "new_email_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader email change confirmation email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "email_change_request", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	auth.AuditEvent(ctx, "email_change_request", "success", tenant.PublicID, user.PublicID, "confirmation_emails_enqueued")
	return &publirav1.RequestEmailChangeResponse{Requested: true}, nil
}

func (s *apiServer) ConfirmEmailChange(
	ctx context.Context,
	req *publirav1.ConfirmEmailChangeRequest,
) (*publirav1.ConfirmEmailChangeResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	token := strings.TrimSpace(req.Token)
	if token == "" {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "invalid_token")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is required")
	}

	changeToken, err := s.queriesFor(ctx).GetUserEmailChangeTokenByHashForTenant(ctx, dbmodels.GetUserEmailChangeTokenByHashForTenantParams{
		TenantID:              tenant.ID,
		CurrentEmailTokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "email change token not found")
		}
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get email change token", err, "tenant_id", tenant.ID.String())
	}

	if changeToken.CompletedAt.Valid {
		return &publirav1.ConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if changeToken.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token expired")
	}

	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: changeToken.UserID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for email change confirm", err, "tenant_id", tenant.ID.String(), "user_id", changeToken.UserID.String())
	}
	if !strings.EqualFold(user.Email, changeToken.CurrentEmail) {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "stale_request")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change request is no longer valid")
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin email change confirm transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	matchedTarget := changeToken.MatchedTarget
	if matchedTarget == "current_email" {
		if err := txq.MarkUserEmailChangeCurrentEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeCurrentEmailConfirmedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "current_email_confirm_failed")
			return nil, s.internalDBError(ctx, "failed to confirm current email", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
		}
	} else {
		if err := txq.MarkUserEmailChangeNewEmailConfirmed(ctx, dbmodels.MarkUserEmailChangeNewEmailConfirmedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "new_email_confirm_failed")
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
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
			return nil, s.internalDBError(ctx, "failed to commit email change confirm transaction", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
		}
		auth.AuditEvent(ctx, "email_change_confirm", "success", tenant.PublicID, user.PublicID, "waiting_for_"+pendingTarget)
		return &publirav1.ConfirmEmailChangeResponse{
			Confirmed:              true,
			Changed:                false,
			PendingConfirmationFor: pendingTarget,
		}, nil
	}

	// The request checked the inbox when it was made, and another account may
	// have taken it since; the lock orders this against a sign-up for any tag
	// of the same inbox, so the check below is the one that holds.
	if err := txq.LockCanonicalEmailForTenant(ctx, dbmodels.LockCanonicalEmailForTenantParams{
		TenantID: tenant.ID,
		Email:    changeToken.NewEmail,
	}); err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the inbox of an email change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// The request was checked before the transaction, and it can expire while
	// this one waits on the inbox or the account, which is when the MFA challenge
	// purge may delete it. So the account and then the request are held and the
	// request checked again: deleted or expired, the change does not go through,
	// and held, the purge skips it until the notice written below keeps it. The
	// inbox comes before the account, the order a provider sign-in that links
	// the account takes them in.
	if _, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for an email change confirmation", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	request, err := txq.LockUserEmailChangeToken(ctx, dbmodels.LockUserEmailChangeTokenParams{TenantID: tenant.ID, ID: changeToken.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "email change token not found")
		}
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock email change token", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	if request.CompletedAt.Valid {
		return &publirav1.ConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
	}
	if request.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "email change token expired")
	}
	held, err := txq.CanonicalEmailHeldByAnotherUserForTenant(ctx, dbmodels.CanonicalEmailHeldByAnotherUserForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    changeToken.NewEmail,
		UserID:   user.ID,
	})
	if err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to check email uniqueness", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if held {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_already_exists")
		return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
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
			auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_already_exists")
			return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
		}
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "email_update_failed")
		return nil, s.internalDBError(ctx, "failed to update user email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// A reset link already mailed went to the address being replaced, and
	// whoever can still read that mailbox is who the reader is moving away from.
	if err := txq.DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "password_reset_revoke_failed")
		return nil, s.internalDBError(ctx, "failed to revoke password reset links", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := txq.MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: changeToken.ID}); err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "request_complete_failed")
		return nil, s.internalDBError(ctx, "failed to complete email change token", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	// The notice rides the same transaction as the address it announces, so the
	// old address is never told about a change that did not commit — and never
	// left untold about one that did.
	if err := enqueueReaderEmailChangedNoticeEmail(ctx, txq, tenant.ID, changeToken.ID); err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "old_email_notice_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader email changed notice email", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "email_change_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit email change confirm transaction", err, "tenant_id", tenant.ID.String(), "token_id", changeToken.ID.String())
	}

	auth.AuditEvent(ctx, "email_change_confirm", "success", tenant.PublicID, user.PublicID, "email_changed")
	return &publirav1.ConfirmEmailChangeResponse{Confirmed: true, Changed: true}, nil
}

func (s *apiServer) RequestPasswordReset(
	ctx context.Context,
	req *publirav1.RequestPasswordResetRequest,
) (*publirav1.RequestPasswordResetResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "password_reset_request", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	email := strings.TrimSpace(req.Email)
	if email == "" {
		auth.AuditEvent(ctx, "password_reset_request", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "email is required")
	}
	if _, err := mail.ParseAddress(email); err != nil {
		auth.AuditEvent(ctx, "password_reset_request", "failure", tenant.PublicID, "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	if err := s.mail.Allow(ctx, tenant.ID.String(), email); err != nil {
		auth.AuditEvent(ctx, "password_reset_request", "failure", tenant.PublicID, "", "rate_limited")
		return nil, err
	}

	// Recorded for the worker whether or not the address has an account, so an
	// unknown address takes as long to answer as a registered one.
	if err := queueReaderAuthRequest(ctx, s.queriesFor(ctx), tenant.ID, outbox.EventTypeReaderPasswordResetRequest,
		outbox.ReaderPasswordResetRequestPayload{TenantID: tenant.ID.String(), Email: email},
	); err != nil {
		auth.AuditEvent(ctx, "password_reset_request", "failure", tenant.PublicID, "", "request_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader password reset request", err, "tenant_id", tenant.ID.String())
	}

	auth.AuditEvent(ctx, "password_reset_request", "success", tenant.PublicID, "", "requested")
	return &publirav1.RequestPasswordResetResponse{Requested: true}, nil
}

func (s *apiServer) ConfirmPasswordReset(
	ctx context.Context,
	req *publirav1.ConfirmPasswordResetRequest,
) (*publirav1.ConfirmPasswordResetResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", "", "", "tenant_not_found")
		return nil, err
	}

	token := strings.TrimSpace(req.Token)
	newPassword := req.NewPassword
	if token == "" || strings.TrimSpace(newPassword) == "" {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "token and new_password are required")
	}
	if err := auth.CheckNewPassword(newPassword); err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "new_password")
	}

	resetToken, err := s.queriesFor(ctx).GetUserPasswordResetTokenByHashForTenant(ctx, dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
		TenantID:  tenant.ID,
		TokenHash: auth.HashToken(token),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "token_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "password reset token not found")
		}
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "token_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get password reset token", err, "tenant_id", tenant.ID.String())
	}

	if resetToken.CompletedAt.Valid {
		return &publirav1.ConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if resetToken.ExpiresAt.Before(time.Now()) {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "token_expired")
		return nil, connect.NewError(connect.CodeFailedPrecondition, "password reset token expired")
	}

	user, err := s.queriesFor(ctx).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: resetToken.UserID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, "", "user_lookup_failed")
		return nil, s.internalDBError(ctx, "failed to get user for password reset confirm", err, "tenant_id", tenant.ID.String(), "user_id", resetToken.UserID.String())
	}

	passwordHash, err := auth.HashPassword(newPassword)
	if err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the new password for password reset confirm", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	// The link is spent in the same transaction as the password it sets, so of
	// two requests carrying the same link the second waits for the first and then
	// finds nothing left to claim, and a failure after the claim leaves both the
	// password and the link as they were.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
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
			auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "user_not_found")
			return nil, connect.NewError(connect.CodeNotFound, "user not found")
		}
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for a password reset", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	claimed, err := txq.ClaimUserPasswordResetToken(ctx, dbmodels.ClaimUserPasswordResetTokenParams{TenantID: tenant.ID, ID: resetToken.ID})
	if err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_complete_failed")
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
				auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_not_found")
				return nil, connect.NewError(connect.CodeNotFound, "password reset token not found")
			}
			auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "token_lookup_failed")
			return nil, s.internalDBError(ctx, "failed to get password reset token", err, "tenant_id", tenant.ID.String())
		}
		return &publirav1.ConfirmPasswordResetResponse{Confirmed: true}, nil
	}
	if _, err := txq.ResetUserPasswordHashByID(ctx, dbmodels.ResetUserPasswordHashByIDParams{
		TenantID:     tenant.ID,
		ID:           user.ID,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
	}); err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "password_update_failed")
		return nil, s.internalDBError(ctx, "failed to update password", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if _, err := txq.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "credentials_version_bump_failed")
		return nil, s.internalDBError(ctx, "failed to bump credentials version", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "password_reset_confirm", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit password reset confirm transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	auth.AuditEvent(ctx, "password_reset_confirm", "success", tenant.PublicID, user.PublicID, "confirmed")
	return &publirav1.ConfirmPasswordResetResponse{Confirmed: true}, nil
}

// ChangePassword sets a new password for the reader whose session carries the
// request. The reset flow exists for a reader who cannot sign in; this one is
// for a reader who can, so the current password stands in for the mailed link
// and the account is never touched without it.
//
// The new hash, the credentials_version that ends the sessions minted against
// the old one, and the mail that reports the change are one write: a change
// that took effect without telling the account's owner is the state this
// transaction exists to rule out.
//
// The current password is checked against the locked row rather than the one
// the session read, which is what puts two changes in order. Without the lock
// both would verify the same old password, both would commit, and the second
// would leave the account on a password the first caller was told it had moved
// off — while that first caller holds a token the second bump has already
// killed. The loser of the race sees the same "current password is wrong" it
// would have seen had it arrived a moment later, because by then it is.
func (s *apiServer) ChangePassword(
	ctx context.Context,
	req *publirav1.ChangePasswordRequest,
) (*publirav1.ChangePasswordResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", "", "", "invalid_session")
		return nil, err
	}

	currentPassword := req.CurrentPassword
	newPassword := req.NewPassword
	if strings.TrimSpace(currentPassword) == "" || strings.TrimSpace(newPassword) == "" {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "current_password and new_password are required")
	}
	if newPassword == currentPassword {
		// Refused rather than accepted as a no-op: the change would end every
		// other session the reader holds and leave them with the password an
		// attacker already knows, which is the opposite of what the form is for.
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "same_password")
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("new password must be different from current password"), "new_password")
	}
	if err := auth.CheckNewPassword(newPassword); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "new_password")
	}

	// Charged before the transaction, so a caller who is out of allowances is
	// turned away without a bcrypt verification and without taking a row lock on
	// the account they are guessing at.
	if err := s.chargeStepUp(ctx, tenant.ID, user.ID); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "rate_limited")
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin password change transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	locked, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// The account was closed while this request waited. There is nothing
			// left to change, and the session it came with is over.
			auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "account_gone")
			return nil, invalidSessionError()
		}
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "user_lock_failed")
		return nil, s.internalDBError(ctx, "failed to lock the account for a password change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if !auth.VerifyUserPassword(currentPassword, locked.PasswordHash) {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "invalid_password")
		// Not Unauthenticated: the session is fine, the confirmation field is
		// wrong. Clients treat Unauthenticated as "re-authenticate", which would
		// log the reader out for a typo. The message names the field and nothing
		// else — the account, its state, and the stored hash stay out of it.
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid current password"), "current_password")
	}
	s.clearStepUp(ctx, tenant.ID, user.ID)

	passwordHash, err := auth.HashPassword(newPassword)
	if err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the new password for password change", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	if _, err := txq.UpdateUserPasswordHashByID(ctx, dbmodels.UpdateUserPasswordHashByIDParams{
		TenantID:     tenant.ID,
		ID:           user.ID,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
	}); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "password_update_failed")
		return nil, s.internalDBError(ctx, "failed to update password", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// A reset link mailed before the change would otherwise replace the
	// password the reader has just chosen.
	if err := txq.DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: tenant.ID, UserID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "password_reset_revoke_failed")
		return nil, s.internalDBError(ctx, "failed to revoke password reset links", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	bumped, err := txq.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: tenant.ID, ID: user.ID})
	if err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "credentials_version_bump_failed")
		return nil, s.internalDBError(ctx, "failed to bump credentials version", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := enqueueReaderPasswordChangedNoticeEmail(ctx, txq, tenant.ID, user.ID, bumped.CredentialsVersion); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "password_changed_notice_enqueue_failed")
		return nil, s.internalDBError(ctx, "failed to enqueue reader password changed notice email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	// The replacement is minted before the commit so a caller is never left with
	// a change that took effect and no session to see it through.
	accessToken, err := s.mintAccessToken(ctx, tenant, bumped, role)
	if err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "token_issue_failed")
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "password_change", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit password change transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	auth.AuditEvent(ctx, "password_change", "success", tenant.PublicID, user.PublicID, "password_changed")
	return &publirav1.ChangePasswordResponse{AccessToken: accessToken}, nil
}

func (s *apiServer) Logout(
	ctx context.Context,
	req *publirav1.LogoutRequest,
) (*publirav1.LogoutResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, "logout", "failure", "", "", "tenant_not_found")
		return nil, err
	}
	headers := rpcmiddleware.RequestHeader(ctx)
	if _, ok := auth.BearerTokenFromHeader(headers); !ok {
		auth.AuditEvent(ctx, "logout", "success", tenant.PublicID, "", "no_token")
		return &publirav1.LogoutResponse{}, nil
	}
	session, claims, err := s.verifyAccessToken(ctx, req.Tenant, headers)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeUnauthenticated {
			// Expired, signed out already, or never valid: there is no session
			// left to end, and the caller drops its copy either way.
			auth.AuditEvent(ctx, "logout", "success", tenant.PublicID, "", "no_session")
			return &publirav1.LogoutResponse{}, nil
		}
		auth.AuditEvent(ctx, "logout", "failure", tenant.PublicID, "", "session_check_failed")
		return nil, err
	}
	sessionID, expiresAt, ok := claims.SessionID()
	if !ok {
		auth.AuditEvent(ctx, "logout", "success", tenant.PublicID, session.User.PublicID, "session_without_id")
		return &publirav1.LogoutResponse{}, nil
	}
	if err := s.queriesFor(ctx).RecordUserSessionSignedOut(ctx, dbmodels.RecordUserSessionSignedOutParams{
		Jti:       sessionID,
		TenantID:  tenant.ID,
		UserID:    session.User.ID,
		ExpiresAt: expiresAt,
	}); err != nil {
		auth.AuditEvent(ctx, "logout", "failure", tenant.PublicID, session.User.PublicID, "session_record_failed")
		return nil, s.internalDBError(ctx, "failed to record the signed-out session", err, "tenant_id", tenant.ID.String(), "user_id", session.User.ID.String())
	}
	auth.AuditEvent(ctx, "logout", "success", tenant.PublicID, session.User.PublicID, "session_ended")
	return &publirav1.LogoutResponse{}, nil
}

func (s *apiServer) GetMe(
	ctx context.Context,
	req *publirav1.GetMeRequest,
) (*publirav1.GetMeResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	account, err := s.ownAccountWithIcon(ctx, s.queriesFor(ctx), tenant, user, role)
	if err != nil {
		return nil, err
	}
	return &publirav1.GetMeResponse{User: account}, nil
}

// ownAccount is the account the request authenticated as, in the shape the
// RPCs that answer with it speak. The birth date, the email address and the
// icon are on it because these are the only places a User stands for the
// reader's own account rather than for someone they are looking at.
func ownAccount(user dbmodels.User, role string, icon protomapper.UserIcon) *publirattypesv1.User {
	account := &publirattypesv1.User{
		PublicId:           user.PublicID,
		Name:               user.Name,
		Role:               role,
		Email:              user.Email,
		IconImageUpdatedAt: icon.UpdatedAt,
		IconImageVariants:  icon.Variants,
		IconPresetId:       icon.PresetID,
	}
	if user.BirthDate.Valid {
		account.BirthDate = ageverification.FormatBirthDate(user.BirthDate.Time)
	}
	return account
}

func (s *apiServer) UpdateMe(
	ctx context.Context,
	req *publirav1.UpdateMeRequest,
) (*publirav1.UpdateMeResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "update_me", "failure", "", "", "invalid_session")
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionUpdateProfile, tenant.ID, user.ID); err != nil {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "rate_limited")
		return nil, err
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "invalid_name")
		return nil, connect.NewError(connect.CodeInvalidArgument, "name is required")
	}
	if len([]rune(name)) > 100 {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "name_too_long")
		return nil, connect.NewError(connect.CodeInvalidArgument, "name must be 100 characters or fewer")
	}

	// An empty field leaves the stored date alone, so the form that is only
	// renaming the account sends nothing here and the one collecting a birth
	// date for the first time sends it alongside the name it already had.
	var birthDate sql.NullTime
	if raw := strings.TrimSpace(req.BirthDate); raw != "" {
		if user.BirthDate.Valid {
			auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "birth_date_already_set")
			// Not InvalidArgument: the date is well formed and the session is
			// fine. What refuses it is the state of the account, which is what
			// the reader has to be told to take to support.
			return nil, rpcerrors.NewFieldViolationError(connect.CodeFailedPrecondition, errors.New("birth date is already set"), "birth_date")
		}
		today, todayErr := s.tenantToday(ctx, tenant)
		if todayErr != nil {
			auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "tenant_today_failed")
			return nil, s.internalError(ctx, "failed to resolve the tenant calendar day", todayErr, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
		}
		parsed, parseErr := ageverification.ParseBirthDate(raw, today)
		if parseErr != nil {
			auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "invalid_birth_date")
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, parseErr, "birth_date")
		}
		birthDate = sql.NullTime{Time: parsed, Valid: true}
	}

	// One transaction because the birth date is written once: a name that saved
	// while the date beside it failed would be recoverable, and the reverse
	// would leave the account carrying a date nobody can rewrite.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin profile update transaction", err, "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	updated, err := txq.UpdateUserNameByID(ctx, dbmodels.UpdateUserNameByIDParams{
		TenantID: tenant.ID,
		ID:       user.ID,
		Name:     name,
	})
	if err != nil {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "update_failed")
		return nil, s.internalDBError(ctx, "failed to update user name", err, "user_id", user.ID.String())
	}
	if birthDate.Valid {
		stored, birthDateErr := txq.SetUserBirthDateByID(ctx, dbmodels.SetUserBirthDateByIDParams{
			TenantID:  tenant.ID,
			ID:        user.ID,
			BirthDate: birthDate,
		})
		if birthDateErr != nil {
			if errors.Is(birthDateErr, sql.ErrNoRows) {
				// The query matches no row when the account already has a date,
				// which is the same refusal as above reached by a second
				// request that raced this one past the read.
				auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "birth_date_already_set")
				return nil, rpcerrors.NewFieldViolationError(connect.CodeFailedPrecondition, errors.New("birth date is already set"), "birth_date")
			}
			auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "birth_date_update_failed")
			return nil, s.internalDBError(ctx, "failed to set user birth date", birthDateErr, "user_id", user.ID.String())
		}
		updated = stored
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "update_me", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit profile update", err, "user_id", user.ID.String())
	}

	outcome := "name_updated"
	if birthDate.Valid {
		outcome = "name_and_birth_date_updated"
	}
	auth.AuditEvent(ctx, "update_me", "success", tenant.PublicID, user.PublicID, outcome)
	account, err := s.ownAccountWithIcon(ctx, s.queriesFor(ctx), tenant, updated, role)
	if err != nil {
		return nil, err
	}
	return &publirav1.UpdateMeResponse{User: account}, nil
}

// confirmationsGiven counts the ways a request confirmed itself with, of
// which DeleteMe, RequestEmailChange and the steps confirmAccount confirms take
// exactly one.
func confirmationsGiven(given ...bool) int {
	count := 0
	for _, g := range given {
		if g {
			count++
		}
	}
	return count
}

func (s *apiServer) DeleteMe(
	ctx context.Context,
	req *publirav1.DeleteMeRequest,
) (*publirav1.DeleteMeResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", "", "", "invalid_session")
		return nil, err
	}
	password := req.Password
	withPassword := strings.TrimSpace(password) != ""
	withIdentity := strings.TrimSpace(req.IdToken) != ""
	withPasskey := strings.TrimSpace(req.PasskeyCredentialJson) != ""
	if confirmationsGiven(withPassword, withIdentity, withPasskey) != 1 {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "one of password, id_token or passkey_credential_json is required")
	}
	if withPassword {
		if err := s.chargeStepUp(ctx, tenant.ID, user.ID); err != nil {
			auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "rate_limited")
			return nil, err
		}
		if !auth.VerifyUserPassword(password, user.PasswordHash) {
			auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "invalid_password")
			// Not Unauthenticated: the session is fine, the confirmation field is
			// wrong. Clients treat Unauthenticated as "re-authenticate", which would
			// log the reader out for a typo.
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid password"), "password")
		}
		s.clearStepUp(ctx, tenant.ID, user.ID)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "transaction_begin_failed")
		return nil, s.internalDBError(ctx, "failed to begin account deletion transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	if withIdentity {
		if err := s.confirmWithIdentity(ctx, txq, tenant.ID, user.ID, req.Provider, req.IdToken, req.Nonce); err != nil {
			auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "invalid_identity_confirmation")
			return nil, err
		}
	}
	if withPasskey {
		if err := s.confirmWithPasskey(ctx, txq, tenant, user, req.PasskeyCredentialJson); err != nil {
			auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "invalid_passkey_confirmation")
			return nil, err
		}
	}
	// A staff account closes itself here too, and the tenant's last active
	// tenant_admin taking itself away would leave nobody to sign in to the
	// console, so it is refused as DeleteReader refuses it.
	if err := tenantmembers.KeepAnAdminBeside(ctx, tx, tenant.ID, user.ID); err != nil {
		if errors.Is(err, tenantmembers.ErrLastAdmin) {
			auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "last_tenant_admin")
			return nil, rpcerrors.NewErrorInfoError(
				connect.CodeFailedPrecondition,
				errors.New("the tenant's last active tenant_admin cannot be deleted"),
				rpcerrors.ReasonLastTenantAdmin,
			)
		}
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "last_admin_check_failed")
		return nil, s.internalDBError(ctx, "failed to check the tenant's remaining administrators", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if _, err := txq.BumpUserCredentialsVersion(ctx, dbmodels.BumpUserCredentialsVersionParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "credentials_version_bump_failed")
		return nil, s.internalDBError(ctx, "failed to bump credentials version", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// Queued before the delete takes the links, and the tokens they hold, with
	// the account, and leaves the subscriptions naming no one.
	if err := outbox.QueueAppleSignInTokenRevocationsForUser(ctx, txq, tenant.ID, user.ID); err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "revocation_enqueue_failed")
		return nil, s.internalError(ctx, "failed to queue the apple token revocations", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := outbox.QueueSubscriptionCancellationsForUser(ctx, txq, tenant.ID, user.ID); err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "subscription_cancel_enqueue_failed")
		return nil, s.internalError(ctx, "failed to queue the subscription cancellations", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := txq.DeleteUserByID(ctx, dbmodels.DeleteUserByIDParams{TenantID: tenant.ID, ID: user.ID}); err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "delete_failed")
		return nil, s.internalDBError(ctx, "failed to delete user", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "delete_me", "failure", tenant.PublicID, user.PublicID, "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit account deletion", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	auth.AuditEvent(ctx, "delete_me", "success", tenant.PublicID, user.PublicID, "user_deleted")
	return &publirav1.DeleteMeResponse{}, nil
}

// scopeReaderStateUser applies the member half of the policies that guard what
// a reader keeps for themselves — announcement_reads, notifications,
// notification_reads, and user_notification_settings — to the request
// connection. A handler called directly, outside the interceptor that borrows
// it, has no request connection to scope.
func (s *apiServer) scopeReaderStateUser(ctx context.Context, userID uuid.UUID) error {
	conn, ok := rpcmiddleware.TenantConnFromContext(ctx)
	if !ok {
		return nil
	}
	if err := tenantconn.SetUser(ctx, conn, userID); err != nil {
		return s.internalDBError(ctx, "failed to set reader state member context", err, "user_id", userID.String())
	}
	return nil
}

// defaultNotificationPreferences is what a reader who has saved nothing reads
// back. Every cell is on, except the announcement push cells, which start off.
//
// The same values are what the insert branch of
// UpsertUserNotificationSettings writes for a cell the request omitted, and
// what the columns default to. TestDBNotificationPreferenceDefaultsAgreeAcrossPaths
// is what fails when the three stop agreeing.
func defaultNotificationPreferences() *publirav1.NotificationPreferences {
	return &publirav1.NotificationPreferences{
		FollowedEpisodesInboxEnabled:      true,
		FollowedEpisodesWebPushEnabled:    true,
		FollowedEpisodesMobilePushEnabled: true,
		FollowedEpisodesEmailEnabled:      true,
		FollowedCreatorsInboxEnabled:      true,
		FollowedCreatorsWebPushEnabled:    true,
		FollowedCreatorsMobilePushEnabled: true,
		FollowedCreatorsEmailEnabled:      true,
		CommentsInboxEnabled:              true,
		CommentsEmailEnabled:              true,
		AnnouncementsInboxEnabled:         true,
		AnnouncementsWebPushEnabled:       false,
		AnnouncementsMobilePushEnabled:    false,
		AnnouncementsEmailEnabled:         true,
	}
}

func notificationPreferencesFromRow(row dbmodels.UserNotificationSetting) *publirav1.NotificationPreferences {
	return &publirav1.NotificationPreferences{
		FollowedEpisodesInboxEnabled:      row.FollowedEpisodesInboxEnabled,
		FollowedEpisodesWebPushEnabled:    row.FollowedEpisodesWebPushEnabled,
		FollowedEpisodesMobilePushEnabled: row.FollowedEpisodesMobilePushEnabled,
		FollowedEpisodesEmailEnabled:      row.FollowedEpisodesEmailEnabled,
		FollowedCreatorsInboxEnabled:      row.FollowedCreatorsInboxEnabled,
		FollowedCreatorsWebPushEnabled:    row.FollowedCreatorsWebPushEnabled,
		FollowedCreatorsMobilePushEnabled: row.FollowedCreatorsMobilePushEnabled,
		FollowedCreatorsEmailEnabled:      row.FollowedCreatorsEmailEnabled,
		CommentsInboxEnabled:              row.CommentsInboxEnabled,
		CommentsEmailEnabled:              row.CommentsEmailEnabled,
		AnnouncementsInboxEnabled:         row.AnnouncementsInboxEnabled,
		AnnouncementsWebPushEnabled:       row.AnnouncementsWebPushEnabled,
		AnnouncementsMobilePushEnabled:    row.AnnouncementsMobilePushEnabled,
		AnnouncementsEmailEnabled:         row.AnnouncementsEmailEnabled,
	}
}

// emailNotificationsEnabled is the one email switch a client that shows no
// email cell reads: on while any email cell is.
func emailNotificationsEnabled(preferences *publirav1.NotificationPreferences) bool {
	return preferences.GetFollowedEpisodesEmailEnabled() ||
		preferences.GetFollowedCreatorsEmailEnabled() ||
		preferences.GetCommentsEmailEnabled() ||
		preferences.GetAnnouncementsEmailEnabled()
}

// notificationEmailCells is the email column of an update.
type notificationEmailCells struct {
	followedEpisodes sql.NullBool
	followedCreators sql.NullBool
	comments         sql.NullBool
	announcements    sql.NullBool
}

// updateNotificationEmailCells answers the email cells an update writes. A
// request that names any of them is taken as it is. One that names none comes
// from a client that shows a single email switch, and the switch stands for
// the whole column: off turns every cell off, and on turns every cell on only
// when all of them are off, since the switch already reads on while any one
// is and saving with it on must not undo a choice made on another device.
func (s *apiServer) updateNotificationEmailCells(
	ctx context.Context,
	tenantID uuid.UUID,
	userID uuid.UUID,
	req *publirav1.UpdateNotificationSettingsRequest,
) (notificationEmailCells, error) {
	cells := notificationEmailCells{
		followedEpisodes: notificationPreferenceCell(req.FollowedEpisodesEmailEnabled),
		followedCreators: notificationPreferenceCell(req.FollowedCreatorsEmailEnabled),
		comments:         notificationPreferenceCell(req.CommentsEmailEnabled),
		announcements:    notificationPreferenceCell(req.AnnouncementsEmailEnabled),
	}
	if cells.followedEpisodes.Valid || cells.followedCreators.Valid || cells.comments.Valid || cells.announcements.Valid {
		return cells, nil
	}
	whole := func(on bool) notificationEmailCells {
		cell := sql.NullBool{Bool: on, Valid: true}
		return notificationEmailCells{followedEpisodes: cell, followedCreators: cell, comments: cell, announcements: cell}
	}
	if !req.EmailNotificationsEnabled {
		return whole(false), nil
	}
	stored, err := s.queriesFor(ctx).GetUserNotificationSettings(ctx, dbmodels.GetUserNotificationSettingsParams{
		TenantID: tenantID,
		UserID:   userID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Nothing saved yet holds every cell on, which the insert keeps.
		return cells, nil
	}
	if err != nil {
		return cells, s.internalDBError(ctx, "failed to get notification settings", err, "user_id", userID.String())
	}
	if emailNotificationsEnabled(notificationPreferencesFromRow(stored)) {
		return cells, nil
	}
	return whole(true), nil
}

// notificationPreferenceCell is one cell of an update: the value it names, or
// a NULL that keeps the stored one when the request omitted it.
func notificationPreferenceCell(value *bool) sql.NullBool {
	if value == nil {
		return sql.NullBool{}
	}
	return sql.NullBool{Bool: *value, Valid: true}
}

// GetNotificationSettings answers which notifications reach the authenticated
// reader on each channel. A reader who has saved nothing gets the defaults
// rather than an error or an empty message.
func (s *apiServer) GetNotificationSettings(
	ctx context.Context,
	req *publirav1.GetNotificationSettingsRequest,
) (*publirav1.GetNotificationSettingsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderStateUser(ctx, user.ID); err != nil {
		return nil, err
	}
	settings, err := s.queriesFor(ctx).GetUserNotificationSettings(ctx, dbmodels.GetUserNotificationSettingsParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirav1.GetNotificationSettingsResponse{
				EmailNotificationsEnabled: true,
				Preferences:               defaultNotificationPreferences(),
			}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get notification settings", err, "user_id", user.ID.String())
	}
	preferences := notificationPreferencesFromRow(settings)
	return &publirav1.GetNotificationSettingsResponse{
		EmailNotificationsEnabled: emailNotificationsEnabled(preferences),
		Preferences:               preferences,
	}, nil
}

// UpdateNotificationSettings stores the cells the request carries and leaves
// the ones it omits as they are, so a client that shows only some of them
// cannot reset the rest.
func (s *apiServer) UpdateNotificationSettings(
	ctx context.Context,
	req *publirav1.UpdateNotificationSettingsRequest,
) (*publirav1.UpdateNotificationSettingsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargeReaderAction(ctx, actionUpdateNotificationSettings, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.scopeReaderStateUser(ctx, user.ID); err != nil {
		return nil, err
	}
	email, err := s.updateNotificationEmailCells(ctx, tenant.ID, user.ID, req)
	if err != nil {
		return nil, err
	}
	updated, err := s.queriesFor(ctx).UpsertUserNotificationSettings(ctx, dbmodels.UpsertUserNotificationSettingsParams{
		TenantID:                          tenant.ID,
		UserID:                            user.ID,
		FollowedEpisodesInboxEnabled:      notificationPreferenceCell(req.FollowedEpisodesInboxEnabled),
		FollowedEpisodesWebPushEnabled:    notificationPreferenceCell(req.FollowedEpisodesWebPushEnabled),
		FollowedEpisodesMobilePushEnabled: notificationPreferenceCell(req.FollowedEpisodesMobilePushEnabled),
		FollowedEpisodesEmailEnabled:      email.followedEpisodes,
		FollowedCreatorsInboxEnabled:      notificationPreferenceCell(req.FollowedCreatorsInboxEnabled),
		FollowedCreatorsWebPushEnabled:    notificationPreferenceCell(req.FollowedCreatorsWebPushEnabled),
		FollowedCreatorsMobilePushEnabled: notificationPreferenceCell(req.FollowedCreatorsMobilePushEnabled),
		FollowedCreatorsEmailEnabled:      email.followedCreators,
		CommentsInboxEnabled:              notificationPreferenceCell(req.CommentsInboxEnabled),
		CommentsEmailEnabled:              email.comments,
		AnnouncementsInboxEnabled:         notificationPreferenceCell(req.AnnouncementsInboxEnabled),
		AnnouncementsWebPushEnabled:       notificationPreferenceCell(req.AnnouncementsWebPushEnabled),
		AnnouncementsMobilePushEnabled:    notificationPreferenceCell(req.AnnouncementsMobilePushEnabled),
		AnnouncementsEmailEnabled:         email.announcements,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update notification settings", err, "user_id", user.ID.String())
	}
	preferences := notificationPreferencesFromRow(updated)
	return &publirav1.UpdateNotificationSettingsResponse{
		EmailNotificationsEnabled: emailNotificationsEnabled(preferences),
		Preferences:               preferences,
	}, nil
}

type announcementPageRow struct {
	id               uuid.UUID
	announcementType string
	locale           string
	title            string
	body             string
	linkURL          sql.NullString
	isRead           bool
	readAt           sql.NullTime
	// deliveredAt is when the announcement went out to readers: the list's
	// sort key and the instant it is answered as created at. Every row read
	// here has been delivered.
	deliveredAt time.Time
	pinned      bool
	pinnedUntil sql.NullTime
}

// is_read comes back as an untyped SQL boolean expression, so it lands in an
// interface{} column that has to be asserted before it can be sent.
func announcementIsRead(value any) bool {
	read, ok := value.(bool)
	return ok && read
}

func mapAnnouncementDescRows(rows []dbmodels.ListAnnouncementsForUserDescRow) []announcementPageRow {
	mapped := make([]announcementPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			isRead:           announcementIsRead(row.IsRead),
			readAt:           row.ReadAt,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		})
	}
	return mapped
}

func mapAnnouncementAscRows(rows []dbmodels.ListAnnouncementsForUserAscRow) []announcementPageRow {
	mapped := make([]announcementPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			isRead:           announcementIsRead(row.IsRead),
			readAt:           row.ReadAt,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		})
	}
	return mapped
}

func toAnnouncementItem(row announcementPageRow) *publirav1.AnnouncementItem {
	readAt := ""
	if row.readAt.Valid {
		readAt = row.readAt.Time.UTC().Format(time.RFC3339)
	}
	pinnedUntil := ""
	if row.pinnedUntil.Valid {
		pinnedUntil = row.pinnedUntil.Time.UTC().Format(time.RFC3339)
	}
	return &publirav1.AnnouncementItem{
		Id:               row.id.String(),
		AnnouncementType: row.announcementType,
		Title:            row.title,
		Body:             row.body,
		LinkUrl:          row.linkURL.String,
		IsRead:           row.isRead,
		ReadAt:           readAt,
		CreatedAt:        row.deliveredAt.UTC().Format(time.RFC3339),
		Pinned:           row.pinned,
		PinnedUntil:      pinnedUntil,
		Locale:           row.locale,
	}
}

func (s *apiServer) announcementPage(
	ctx context.Context,
	tenantID uuid.UUID,
	userID uuid.NullUUID,
	locale string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]announcementPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListAnnouncementsForUserAsc(ctx, dbmodels.ListAnnouncementsForUserAscParams{
			TenantID:          tenantID,
			UserID:            userID,
			Locale:            locale,
			CursorID:          uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorDeliveredAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			CursorInclusive:   keys.Inclusive,
			Limit:             limit,
		})
		if err != nil {
			return nil, err
		}
		return mapAnnouncementAscRows(rows), nil
	}

	rows, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID:          tenantID,
		UserID:            userID,
		Locale:            locale,
		CursorID:          uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorDeliveredAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		Limit:             limit,
	})
	if err != nil {
		return nil, err
	}
	return mapAnnouncementDescRows(rows), nil
}

func (s *apiServer) ListAnnouncements(
	ctx context.Context,
	req *publirav1.ListAnnouncementsRequest,
) (*publirav1.ListAnnouncementsResponse, error) {
	tenant, reader, err := s.optionalReaderFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultAnnouncementPageSize, maxAnnouncementPageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	if reader.Valid {
		if err := s.scopeReaderStateUser(ctx, reader.UUID); err != nil {
			return nil, err
		}
	}

	rows, err := s.announcementPage(ctx, tenant.ID, reader, locale, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list announcements", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	items := make([]*publirav1.AnnouncementItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toAnnouncementItem(row))
	}

	res := &publirav1.ListAnnouncementsResponse{Announcements: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].deliveredAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.deliveredAt, last.id)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}

func (s *apiServer) GetAnnouncement(
	ctx context.Context,
	req *publirav1.GetAnnouncementRequest,
) (*publirav1.GetAnnouncementResponse, error) {
	tenant, reader, err := s.optionalReaderFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	announcementID, parseErr := uuid.Parse(strings.TrimSpace(req.AnnouncementId))
	if parseErr != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "announcement_id is invalid")
	}
	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	if reader.Valid {
		if err := s.scopeReaderStateUser(ctx, reader.UUID); err != nil {
			return nil, err
		}
	}

	row, err := s.queriesFor(ctx).GetAnnouncementForUser(ctx, dbmodels.GetAnnouncementForUserParams{
		ID:       announcementID,
		TenantID: tenant.ID,
		UserID:   reader,
		Locale:   locale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "announcement not found")
		}
		return nil, s.internalDBError(ctx,
			"failed to get announcement",
			err,
			"tenant_id", tenant.ID.String(),
			"announcement_id", announcementID.String(),
		)
	}
	locales, err := s.queriesFor(ctx).ListAnnouncementTranslationLocales(ctx, dbmodels.ListAnnouncementTranslationLocalesParams{
		TenantID:       tenant.ID,
		AnnouncementID: announcementID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx,
			"failed to list announcement locales",
			err,
			"tenant_id", tenant.ID.String(),
			"announcement_id", announcementID.String(),
		)
	}

	return &publirav1.GetAnnouncementResponse{
		Locales: locales,
		Announcement: toAnnouncementItem(announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			isRead:           announcementIsRead(row.IsRead),
			readAt:           row.ReadAt,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		}),
	}, nil
}

// GetPinnedAnnouncement answers the banner the site draws above every page.
//
// It takes no session on purpose: the answer is the same for every reader of a
// tenant, which is what lets a site cache it once instead of per reader.
func (s *apiServer) GetPinnedAnnouncement(
	ctx context.Context,
	req *publirav1.GetPinnedAnnouncementRequest,
) (*publirav1.GetPinnedAnnouncementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	locale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	row, err := s.queriesFor(ctx).GetPinnedAnnouncementForTenant(ctx, dbmodels.GetPinnedAnnouncementForTenantParams{
		TenantID: tenant.ID,
		Locale:   locale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirav1.GetPinnedAnnouncementResponse{}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get pinned announcement", err, "tenant_id", tenant.ID.String())
	}

	return &publirav1.GetPinnedAnnouncementResponse{
		Announcement: toAnnouncementItem(announcementPageRow{
			id:               row.ID,
			announcementType: row.AnnouncementType,
			locale:           row.Locale,
			title:            row.Title,
			body:             row.Body,
			linkURL:          row.LinkUrl,
			deliveredAt:      row.DeliveredAt.Time,
			pinned:           row.Pinned,
			pinnedUntil:      row.PinnedUntil,
		}),
	}, nil
}

func (s *apiServer) MarkAnnouncementAsRead(
	ctx context.Context,
	req *publirav1.MarkAnnouncementAsReadRequest,
) (*publirav1.MarkAnnouncementAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	announcementID, parseErr := uuid.Parse(strings.TrimSpace(req.AnnouncementId))
	if parseErr != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "announcement_id is invalid")
	}

	if err := s.scopeReaderStateUser(ctx, user.ID); err != nil {
		return nil, err
	}

	_, err = s.queriesFor(ctx).MarkAnnouncementAsRead(ctx, dbmodels.MarkAnnouncementAsReadParams{
		ID:       announcementID,
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "announcement not found")
		}
		return nil, s.internalDBError(ctx, "failed to mark announcement as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String(), "announcement_id", announcementID.String())
	}

	return &publirav1.MarkAnnouncementAsReadResponse{Marked: true}, nil
}

func (s *apiServer) MarkAllAnnouncementsAsRead(
	ctx context.Context,
	req *publirav1.MarkAllAnnouncementsAsReadRequest,
) (*publirav1.MarkAllAnnouncementsAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	if err := s.scopeReaderStateUser(ctx, user.ID); err != nil {
		return nil, err
	}

	marked, err := s.queriesFor(ctx).MarkAllAnnouncementsAsRead(ctx, dbmodels.MarkAllAnnouncementsAsReadParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to mark all announcements as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return &publirav1.MarkAllAnnouncementsAsReadResponse{MarkedCount: int32(marked)}, nil
}
