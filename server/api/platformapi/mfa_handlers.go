package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfa"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// The actions an operator's second factor writes to platform_audit_logs.
var operatorMfaAuditActions = mfaflow.Actions{
	Enrolled:                 "operator_mfa_enrolled",
	Verified:                 "operator_mfa_verified",
	RecoveryCodeUsed:         "operator_mfa_recovery_code_used",
	Disabled:                 "operator_mfa_disabled",
	RecoveryCodesRegenerated: "operator_mfa_recovery_codes_regenerated",
}

// operatorOTPAuthIssuer is what an authenticator app lists an operator's entry
// under. It names the console rather than the install, which has no name of
// its own, so the entry stays apart from the tenant consoles' ones.
const operatorOTPAuthIssuer = "Publira Platform Console"

// operatorMfaActor is the operator an MFA RPC acts for, together with how it
// proved who it is. FromChallenge marks the token a password or a provider's
// sign-in alone earned, which is the only case where finishing an enrollment
// also finishes the sign-in. ChallengeID and ChallengeExpiresAt name that token,
// so an exchange can record it as spent, and SignInProvider is the provider
// whose sign-in earned it, empty for a password's; all three are zero for an
// actor identified by a session.
type operatorMfaActor struct {
	User               dbmodels.PlatformUser
	Role               string
	FromChallenge      bool
	ChallengeID        uuid.UUID
	ChallengeExpiresAt time.Time
	SignInProvider     string
}

// gavePassword is whether the operator's password was given for the request: its
// challenge is one a password earned, and not a provider's sign-in.
func (a operatorMfaActor) gavePassword() bool {
	return a.FromChallenge && a.SignInProvider == ""
}

// operatorMfaAccount is an operator's second factor, as mfaflow reaches it:
// over platform_users and their platform_user_mfa_* and platform_user_webauthn_*
// rows, with failures counted in platform_user_mfa_lockouts, where a refused
// passkey counts toward the same lock as a refused code, and audit entries in
// platform_audit_logs.
type operatorMfaAccount struct {
	s     *platformServer
	actor operatorMfaActor
}

func (s *platformServer) operatorMfaAccount(actor operatorMfaActor) operatorMfaAccount {
	return operatorMfaAccount{s: s, actor: actor}
}

var _ mfaflow.Account = operatorMfaAccount{}

func (a operatorMfaAccount) Queries(ctx context.Context) dbmodels.Querier {
	return a.s.queriesFor(ctx)
}

func (a operatorMfaAccount) InTx(ctx context.Context, fn func(q dbmodels.Querier) error) error {
	userID := a.actor.User.ID
	tx, err := a.s.db.BeginTx(ctx, nil)
	if err != nil {
		return a.s.internalDBError(ctx, "failed to begin operator mfa transaction", err, "platform_user_id", userID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := q.LockPlatformUserMfaFactors(ctx, userID); err != nil {
		return a.s.internalDBError(ctx, "failed to lock operator mfa factors", err, "platform_user_id", userID.String())
	}
	if err := fn(q); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return a.s.internalDBError(ctx, "failed to commit operator mfa transaction", err, "platform_user_id", userID.String())
	}
	return nil
}

func (a operatorMfaAccount) Totp(ctx context.Context, q dbmodels.Querier) (mfaflow.Totp, bool, error) {
	row, err := q.GetPlatformUserMfaTotp(ctx, a.actor.User.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return mfaflow.Totp{}, false, nil
	}
	if err != nil {
		return mfaflow.Totp{}, false, err
	}
	return mfaflow.Totp{SecretEncrypted: row.SecretEncrypted, EnabledAt: row.EnabledAt}, true, nil
}

// Passkeys counts only the passkeys registered for the host the Platform
// Console is served on now: one registered for another can settle no challenge.
// A server that was not told that host counts every one. It can verify none of
// them, but answering that the operator holds no factor would let the password
// alone through for as long as the setting is missing; a recovery code still
// settles the challenge.
func (a operatorMfaAccount) Passkeys(ctx context.Context, q dbmodels.Querier) (int64, error) {
	if a.s.passkeys == nil {
		return q.CountPlatformUserWebauthnCredentials(ctx, a.actor.User.ID)
	}
	return q.CountPlatformUserWebauthnCredentialsForRPID(ctx, dbmodels.CountPlatformUserWebauthnCredentialsForRPIDParams{
		PlatformUserID: a.actor.User.ID,
		RpID:           a.s.passkeys.ID,
	})
}

func (a operatorMfaAccount) StoreTotpSecret(ctx context.Context, q dbmodels.Querier, encrypted string) error {
	return q.UpsertPlatformUserMfaTotpSecret(ctx, dbmodels.UpsertPlatformUserMfaTotpSecretParams{
		PlatformUserID:  a.actor.User.ID,
		SecretEncrypted: encrypted,
	})
}

func (a operatorMfaAccount) ClaimTotpStep(ctx context.Context, q dbmodels.Querier, step int64) (bool, error) {
	claimed, err := q.MarkPlatformUserMfaTotpVerified(ctx, dbmodels.MarkPlatformUserMfaTotpVerifiedParams{
		PlatformUserID:   a.actor.User.ID,
		LastVerifiedStep: sql.NullInt64{Int64: step, Valid: true},
	})
	return claimed > 0, err
}

func (a operatorMfaAccount) EnableTotp(ctx context.Context, q dbmodels.Querier) (bool, error) {
	enabled, err := q.EnablePlatformUserMfaTotp(ctx, a.actor.User.ID)
	return enabled > 0, err
}

func (a operatorMfaAccount) DeleteTotp(ctx context.Context, q dbmodels.Querier) error {
	return q.DeletePlatformUserMfaTotp(ctx, a.actor.User.ID)
}

func (a operatorMfaAccount) Locked(ctx context.Context, q dbmodels.Querier) (bool, error) {
	row, err := q.GetPlatformUserMfaLockout(ctx, a.actor.User.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return row.LockedUntil.Valid && row.LockedUntil.Time.After(time.Now()), nil
}

func (a operatorMfaAccount) ReserveAttempt(ctx context.Context, q dbmodels.Querier) (bool, bool, error) {
	now := time.Now()
	reserved, err := q.ReservePlatformUserMfaAttempt(ctx, dbmodels.ReservePlatformUserMfaAttemptParams{
		PlatformUserID:    a.actor.User.ID,
		MaxFailedAttempts: mfa.MaxFailedAttempts,
		LockedUntil:       now.Add(mfa.LockDuration),
		Now:               now,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return false, false, nil
	}
	if err != nil {
		return false, false, err
	}
	return true, reserved.LockedUntil.Valid && reserved.LockedUntil.Time.After(now), nil
}

func (a operatorMfaAccount) CountFailure(ctx context.Context, q dbmodels.Querier) (bool, error) {
	updated, err := q.RecordPlatformUserMfaFailure(ctx, dbmodels.RecordPlatformUserMfaFailureParams{
		PlatformUserID:    a.actor.User.ID,
		MaxFailedAttempts: mfa.MaxFailedAttempts,
		LockedUntil:       time.Now().Add(mfa.LockDuration),
	})
	if err != nil {
		return false, err
	}
	return updated.LockedUntil.Valid && updated.LockedUntil.Time.After(time.Now()), nil
}

func (a operatorMfaAccount) ResetFailures(ctx context.Context, q dbmodels.Querier) error {
	return q.ResetPlatformUserMfaFailures(ctx, a.actor.User.ID)
}

func (a operatorMfaAccount) UnusedRecoveryCodes(ctx context.Context, q dbmodels.Querier) ([]mfaflow.RecoveryCode, error) {
	rows, err := q.ListUnusedPlatformUserMfaRecoveryCodes(ctx, a.actor.User.ID)
	if err != nil {
		return nil, err
	}
	codes := make([]mfaflow.RecoveryCode, 0, len(rows))
	for _, row := range rows {
		codes = append(codes, mfaflow.RecoveryCode{ID: row.ID, CodeHash: row.CodeHash})
	}
	return codes, nil
}

func (a operatorMfaAccount) MarkRecoveryCodeUsed(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (bool, error) {
	spent, err := q.MarkPlatformUserMfaRecoveryCodeUsed(ctx, dbmodels.MarkPlatformUserMfaRecoveryCodeUsedParams{PlatformUserID: a.actor.User.ID, ID: id})
	return spent == 1, err
}

func (a operatorMfaAccount) CountUnusedRecoveryCodes(ctx context.Context, q dbmodels.Querier) (int64, error) {
	return q.CountUnusedPlatformUserMfaRecoveryCodes(ctx, a.actor.User.ID)
}

func (a operatorMfaAccount) DeleteRecoveryCodes(ctx context.Context, q dbmodels.Querier) error {
	return q.DeletePlatformUserMfaRecoveryCodes(ctx, a.actor.User.ID)
}

func (a operatorMfaAccount) CreateRecoveryCode(ctx context.Context, q dbmodels.Querier, id uuid.UUID, hash string) error {
	return q.CreatePlatformUserMfaRecoveryCode(ctx, dbmodels.CreatePlatformUserMfaRecoveryCodeParams{
		ID:             id,
		PlatformUserID: a.actor.User.ID,
		CodeHash:       hash,
	})
}

// ReleaseRecoveryCodes keeps the codes while the operator holds a passkey of
// any host, the ones the console was served on before included: moving it back
// would make such a passkey a factor again.
func (a operatorMfaAccount) ReleaseRecoveryCodes(ctx context.Context, q dbmodels.Querier) error {
	passkeys, err := q.CountPlatformUserWebauthnCredentials(ctx, a.actor.User.ID)
	if err != nil || passkeys > 0 {
		return err
	}
	return a.DeleteRecoveryCodes(ctx, q)
}

func (a operatorMfaAccount) FromChallenge() bool {
	return a.actor.FromChallenge
}

func (a operatorMfaAccount) ClaimChallenge(ctx context.Context, q dbmodels.Querier) (bool, error) {
	claimed, err := q.MarkPlatformUserMfaChallengeUsed(ctx, dbmodels.MarkPlatformUserMfaChallengeUsedParams{
		Jti:            a.actor.ChallengeID,
		PlatformUserID: a.actor.User.ID,
		ExpiresAt:      a.actor.ChallengeExpiresAt,
	})
	return claimed == 1, err
}

func (a operatorMfaAccount) ChallengeSpent(ctx context.Context, q dbmodels.Querier) (bool, error) {
	return q.PlatformUserMfaChallengeUsed(ctx, dbmodels.PlatformUserMfaChallengeUsedParams{
		Jti:            a.actor.ChallengeID,
		PlatformUserID: a.actor.User.ID,
	})
}

func (a operatorMfaAccount) CanIssueSession() bool {
	return a.s.tokens != nil
}

func (a operatorMfaAccount) IssueSession(ctx context.Context) (*publiratypesv1.User, *publiratypesv1.AccessToken, error) {
	if a.s.tokens == nil {
		return nil, nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}
	actor := a.actor
	token, expiresAt, err := a.s.tokens.Issue(actor.User.PublicID, auth.AudiencePlatform, "", actor.Role, actor.User.CredentialsVersion, time.Now())
	if err != nil {
		return nil, nil, a.s.internalError(ctx, "failed to issue platform access token", err, "platform_user_id", actor.User.ID.String())
	}
	// A provider's sign-in that stopped at a challenge finishes here.
	if actor.SignInProvider != "" {
		a.Audit(ctx, auditActionIdentitySignedIn, auditlog.OutcomeSuccess, actor.SignInProvider)
	}
	return &publiratypesv1.User{PublicId: actor.User.PublicID, Name: actor.User.Name, Role: actor.Role},
		&publiratypesv1.AccessToken{Token: token, ExpiresAt: auth.FormatExpiresAt(expiresAt)},
		nil
}

func (a operatorMfaAccount) Encryptor() secretcrypto.SecretManager {
	if a.s.encryptor == nil {
		return nil
	}
	return a.s.encryptor
}

func (a operatorMfaAccount) SecretBinding() secretcrypto.Binding {
	return secretcrypto.ForPlatform(secretcrypto.PurposePlatformOperatorTOTP)
}

func (a operatorMfaAccount) OTPAuthLabel() (string, string) {
	return operatorOTPAuthIssuer, a.actor.User.Email
}

func (a operatorMfaAccount) Actions() mfaflow.Actions {
	return operatorMfaAuditActions
}

func (a operatorMfaAccount) Audit(ctx context.Context, action, outcome, reason string) {
	a.s.recorder.RecordPlatform(ctx, a.entry(ctx, action, outcome, reason))
}

func (a operatorMfaAccount) AuditChange(ctx context.Context, q dbmodels.Querier, action, reason string) error {
	return auditlog.WritePlatform(ctx, q, a.s.logger, a.entry(ctx, action, auditlog.OutcomeSuccess, reason))
}

// entry is one entry on the operator's own record, filed under the operator.
func (a operatorMfaAccount) entry(ctx context.Context, action, outcome, reason string) auditlog.PlatformEntry {
	return auditlog.PlatformEntry{
		ActorPlatformUserID: a.actor.User.ID,
		ActorRole:           a.actor.Role,
		Action:              action,
		TargetType:          "operator",
		TargetID:            a.actor.User.ID.String(),
		Outcome:             outcome,
		Reason:              reason,
		ClientIP:            clientip.FromContext(ctx),
	}
}

func (a operatorMfaAccount) LogVerification(ctx context.Context, outcome, reason string) {
	auth.AuditEvent(ctx, "platform_mfa_verify", outcome, "", a.actor.User.PublicID, reason)
}

func (a operatorMfaAccount) NotifyChange(ctx context.Context, q dbmodels.Querier, change mfaflow.Change) error {
	_, err := outboxevent.Queue(ctx, q, outboxevent.Event{
		Type:    outbox.EventTypePlatformMfaChangedNoticeEmail,
		Payload: outbox.NewPlatformMfaChangedNoticeEmailPayload(a.actor.User.ID, change, time.Now()),
	})
	return err
}

func (a operatorMfaAccount) InternalError(ctx context.Context, msg string, err error) error {
	return a.s.internalError(ctx, msg, err, "platform_user_id", a.actor.User.ID.String())
}

// operatorMfaRequired reports, reading on q, whether the platform policy makes
// the second factor a condition of signing in to the platform console. It
// covers every operator role alike: an auditor reads every tenant's data too.
//
// The policy is read rather than resolved through a cached resolver, so an
// operator who has just switched the requirement on is held to it at the very
// next sign-in.
func (s *platformServer) operatorMfaRequired(ctx context.Context, q dbmodels.Querier) (bool, error) {
	policy, _, err := platformpolicy.Read(ctx, q)
	if err != nil {
		return false, s.internalDBError(ctx, "failed to read the platform policy", err)
	}
	return policy.MFARequiredForPlatformOperator, nil
}

// operatorMfaMethods lists the factors an operator can answer with, in the
// order the console offers them.
func (s *platformServer) operatorMfaMethods(f mfaflow.Factors) []publiratypesv1.MfaMethod {
	var methods []publiratypesv1.MfaMethod
	if f.TotpEnabled() {
		methods = append(methods, publiratypesv1.MfaMethod_MFA_METHOD_TOTP)
	}
	if f.Passkeys > 0 && s.passkeys != nil {
		methods = append(methods, publiratypesv1.MfaMethod_MFA_METHOD_PASSKEY)
	}
	return methods
}

// operatorMfaChallengeKindFor decides, reading on q, what a correct password or
// a provider's sign-in still leaves owed, and the factors a verification is
// answered with. An enrollment is owed only while the platform policy requires
// the factor.
func (s *platformServer) operatorMfaChallengeKindFor(
	ctx context.Context,
	q dbmodels.Querier,
	user dbmodels.PlatformUser,
) (publiratypesv1.MfaChallengeKind, []publiratypesv1.MfaMethod, error) {
	owed, factors, err := mfaflow.OwedAfterPassword(ctx, s.operatorMfaAccount(operatorMfaActor{User: user}), q, func(ctx context.Context) (bool, error) {
		return s.operatorMfaRequired(ctx, q)
	})
	if err != nil {
		return publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED, nil, err
	}
	switch owed {
	case mfaflow.OwedVerification:
		return publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY, s.operatorMfaMethods(factors), nil
	case mfaflow.OwedEnrollment:
		return publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL, nil, nil
	default:
		return publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED, nil, nil
	}
}

// operatorMfaChallengeFor mints the half-finished session a correct password
// earns, or the sign-in with the provider account linkedIdentityID links where
// that is given.
func (s *platformServer) operatorMfaChallengeFor(
	ctx context.Context,
	user dbmodels.PlatformUser,
	kind publiratypesv1.MfaChallengeKind,
	methods []publiratypesv1.MfaMethod,
	linkedIdentityID string,
) (*publiraplatformv1.PlatformAuthServiceMfaChallenge, error) {
	audience := auth.AudiencePlatformMFAVerify
	if kind == publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		audience = auth.AudiencePlatformMFAEnroll
	}
	if s.tokens == nil {
		return nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}
	token, expiresAt, err := s.tokens.IssueMFAChallengeToken(user.PublicID, audience, "", linkedIdentityID, user.CredentialsVersion, time.Now())
	if err != nil {
		return nil, s.internalError(ctx, "failed to issue an operator MFA challenge token", err, "platform_user_id", user.ID.String())
	}
	return &publiraplatformv1.PlatformAuthServiceMfaChallenge{
		Token:     token,
		ExpiresAt: auth.FormatExpiresAt(expiresAt),
		Kind:      kind,
		Methods:   methods,
	}, nil
}

// operatorFromChallenge resolves the operator a challenge token names. It
// repeats every check a session does apart from the audience: the operator
// still has to be active, hold a platform role, and hold the credentials
// version the token was signed with, so a suspension, a lost role, or a
// password change ends a pending challenge. A challenge is a sign-in that has
// not finished, so turning the password sign-in off ends one a password earned,
// and unlinking the provider account ends one a provider's sign-in did.
func (s *platformServer) operatorFromChallenge(
	ctx context.Context,
	challengeToken string,
	audience string,
) (operatorMfaActor, error) {
	challenge, ok := mfaflow.ParseChallenge(s.tokens, challengeToken, audience)
	if !ok {
		return operatorMfaActor{}, invalidSessionError()
	}
	if challenge.LinkedIdentityID == "" {
		if err := s.refusePasswordSignIn(ctx); err != nil {
			return operatorMfaActor{}, refusalAnswer(err)
		}
	}
	user, err := s.queriesFor(ctx).GetPlatformUserByPublicID(ctx, challenge.Subject)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return operatorMfaActor{}, invalidSessionError()
		}
		return operatorMfaActor{}, s.internalDBError(ctx, "failed to get mfa challenge operator", err)
	}
	if user.Status != "active" || user.CredentialsVersion != challenge.CredentialsVersion {
		return operatorMfaActor{}, invalidSessionError()
	}
	signInProvider := ""
	if challenge.LinkedIdentityID != "" {
		identities, err := s.queriesFor(ctx).ListPlatformUserIdentities(ctx, user.ID)
		if err != nil {
			return operatorMfaActor{}, s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", user.ID.String())
		}
		i := slices.IndexFunc(identities, func(identity dbmodels.PlatformUserIdentity) bool {
			return identity.ID.String() == challenge.LinkedIdentityID
		})
		if i < 0 {
			return operatorMfaActor{}, invalidSessionError()
		}
		signInProvider = identities[i].Provider
	}
	roles, err := s.platformRoles(ctx, s.queriesFor(ctx), user.ID)
	if err != nil {
		return operatorMfaActor{}, err
	}
	role := auth.ResolvePlatformRole(roles)
	if !auth.IsPlatformRole(role) {
		return operatorMfaActor{}, invalidSessionError()
	}
	return operatorMfaActor{
		User:               user,
		Role:               role,
		FromChallenge:      true,
		ChallengeID:        challenge.ID,
		ChallengeExpiresAt: challenge.ExpiresAt,
		SignInProvider:     signInProvider,
	}, nil
}

// operatorFromSession identifies a signed-in operator acting on its own
// account.
func (s *platformServer) operatorFromSession(ctx context.Context) (operatorMfaActor, error) {
	user, role, err := s.authenticatePlatformSession(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return operatorMfaActor{}, err
	}
	return operatorMfaActor{User: user, Role: role}, nil
}

// operatorMfaActorFor identifies the operator an enrollment RPC is for. A
// signed-in operator enrolling voluntarily is identified by its session; one
// that sign-in stopped at an enroll challenge has no session yet and sends
// the challenge token instead.
func (s *platformServer) operatorMfaActorFor(ctx context.Context, challengeToken string) (operatorMfaActor, error) {
	if strings.TrimSpace(challengeToken) != "" {
		actor, err := s.operatorFromChallenge(ctx, challengeToken, auth.AudiencePlatformMFAEnroll)
		if err != nil {
			return operatorMfaActor{}, err
		}
		// An enroll challenge was minted for an operator with no second factor.
		// Once they have one, through this challenge or another sign-in's,
		// honouring it would let whoever holds it enroll a factor of their own
		// and sign in past the one the owner set up.
		acct := s.operatorMfaAccount(actor)
		factors, err := mfaflow.FactorsOf(ctx, acct, acct.Queries(ctx))
		if err != nil {
			return operatorMfaActor{}, err
		}
		if factors.Any() {
			return operatorMfaActor{}, invalidSessionError()
		}
		return actor, nil
	}
	return s.operatorFromSession(ctx)
}

func (s *platformServer) GetMfaStatus(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceGetMfaStatusRequest,
) (*publiraplatformv1.PlatformAuthServiceGetMfaStatusResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	status, err := mfaflow.GetStatus(ctx, s.operatorMfaAccount(actor))
	if err != nil {
		return nil, err
	}
	required, err := s.operatorMfaRequired(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, err
	}
	resp := &publiraplatformv1.PlatformAuthServiceGetMfaStatusResponse{
		Required:               required,
		Methods:                s.operatorMfaMethods(status.Factors),
		RemainingRecoveryCodes: status.RemainingRecoveryCodes,
	}
	if status.Factors.TotpEnabled() {
		resp.Enabled = true
		resp.EnabledAt = apitime.Format(status.Factors.Totp.EnabledAt.Time)
	}
	return resp, nil
}

func (s *platformServer) StartMfaEnrollment(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest,
) (*publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentResponse, error) {
	actor, err := s.operatorMfaActorFor(ctx, req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	acct := s.operatorMfaAccount(actor)
	confirmed := false
	if !actor.FromChallenge {
		factors, err := mfaflow.FactorsOf(ctx, acct, acct.Queries(ctx))
		if err != nil {
			return nil, err
		}
		// A confirmed authenticator is refused by StartEnrollment whatever
		// the request proves, so no code is spent on it.
		if !factors.TotpEnabled() {
			if confirmed, _, err = s.confirmFactorChange(ctx, actor, operatorMfaAuditActions.Enrolled, req.Confirmation); err != nil {
				return nil, err
			}
		}
	}
	// A start that proved nothing was sent for an operator with no factor, and
	// a passkey registered since is seen here, where the secret is stored.
	// One registered after that drops the unconfirmed secret itself.
	enrollment, err := mfaflow.StartEnrollmentIf(ctx, acct, func(q dbmodels.Querier) error {
		if actor.FromChallenge || confirmed {
			return nil
		}
		factors, err := mfaflow.FactorsOf(ctx, acct, q)
		if err != nil {
			return err
		}
		if factors.Passkeys > 0 {
			return errFactorChangeUnconfirmed
		}
		return nil
	})
	if errors.Is(err, errFactorChangeUnconfirmed) {
		acct.Audit(ctx, operatorMfaAuditActions.Enrolled, auditlog.OutcomeFailure, "code_missing")
		return nil, mfaflow.CodeRequiredError()
	}
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentResponse{
		Secret:     enrollment.Secret,
		OtpauthUri: enrollment.OTPAuthURI,
	}, nil
}

func (s *platformServer) ConfirmMfaEnrollment(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest,
) (*publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse, error) {
	actor, err := s.operatorMfaActorFor(ctx, req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	confirmation, err := mfaflow.ConfirmEnrollment(ctx, s.operatorMfaAccount(actor), req.Code)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse{
		RecoveryCodes: confirmation.RecoveryCodes,
		User:          confirmation.User,
		AccessToken:   confirmation.AccessToken,
	}, nil
}

func (s *platformServer) VerifyMfa(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceVerifyMfaRequest,
) (*publiraplatformv1.PlatformAuthServiceVerifyMfaResponse, error) {
	actor, err := s.operatorFromChallenge(ctx, req.ChallengeToken, auth.AudiencePlatformMFAVerify)
	if err != nil {
		auth.AuditEvent(ctx, "platform_mfa_verify", "failure", "", "", "invalid_challenge")
		return nil, err
	}
	// An operator who holds passkeys and no authenticator answers here with a
	// recovery code alone; their passkeys answer FinishPasskeyVerification.
	verification, err := mfaflow.Verify(ctx, s.operatorMfaAccount(actor), req.Code)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceVerifyMfaResponse{
		User:                   verification.User,
		AccessToken:            verification.AccessToken,
		RecoveryCodeUsed:       verification.RecoveryCodeUsed,
		RemainingRecoveryCodes: verification.RemainingRecoveryCodes,
	}, nil
}

func (s *platformServer) DisableMfa(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceDisableMfaRequest,
) (*publiraplatformv1.PlatformAuthServiceDisableMfaResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	required := func(ctx context.Context) (bool, error) {
		return s.operatorMfaRequired(ctx, s.queriesFor(ctx))
	}
	if err := mfaflow.Disable(ctx, s.operatorMfaAccount(actor), req.Code, required); err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceDisableMfaResponse{Disabled: true}, nil
}

func (s *platformServer) RegenerateMfaRecoveryCodes(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest,
) (*publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	acct := s.operatorMfaAccount(actor)
	assertion := strings.TrimSpace(req.PasskeyCredentialJson)
	if assertion == "" {
		codes, err := mfaflow.RegenerateRecoveryCodes(ctx, acct, req.Code)
		if err != nil {
			return nil, err
		}
		return &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesResponse{RecoveryCodes: codes}, nil
	}
	if strings.TrimSpace(req.Code) != "" {
		return nil, codeAndPasskeySentError()
	}

	factors, err := mfaflow.FactorsOf(ctx, acct, acct.Queries(ctx))
	if err != nil {
		return nil, err
	}
	if factors.Passkeys == 0 {
		return nil, passkeyNotRegisteredError()
	}
	used, err := s.checkPasskeyAssertion(ctx, actor, assertion)
	if err != nil {
		if reason, ok := refusedFor(err); ok {
			acct.Audit(ctx, operatorMfaAuditActions.RecoveryCodesRegenerated, auditlog.OutcomeFailure, reason)
		}
		return nil, refusalAnswer(err)
	}
	codes, err := mfaflow.RegenerateRecoveryCodesFor(ctx, acct, mfaflow.FactorPasskey, func(q dbmodels.Querier) error {
		_, err := q.GetPlatformUserWebauthnCredentialByPublicID(ctx, dbmodels.GetPlatformUserWebauthnCredentialByPublicIDParams{
			PlatformUserID: actor.User.ID,
			RpID:           used.RpID,
			PublicID:       used.PublicID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			return passkeyNotRegisteredError()
		}
		if err != nil {
			return s.internalDBError(ctx, "failed to get passkey", err, "platform_user_id", actor.User.ID.String())
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesResponse{RecoveryCodes: codes}, nil
}
