package adminapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/mfaflow"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantwebauthn"
)

// passkeyOpenCeremonies is how many ceremonies of one kind an account may
// have open at once: enough for a few tabs or devices begun side by side, few
// enough that calling a begin over and over leaves next to nothing behind.
const passkeyOpenCeremonies = 5

// signInOpenCeremonies is how many console sign-ins with a passkey alone one
// origin may have open on a tenant at once. A begin names no account, so the
// origin is what bounds it, and an office shares one. Beyond it the oldest is
// dropped.
const signInOpenCeremonies = 100

// passkeyNameMaxLength bounds what an owner may call a passkey, in
// characters, as user_webauthn_credentials_name_check does.
const passkeyNameMaxLength = 64

// A refused assertion answers `unauthenticated` as a refused code does, with
// a reason of its own so the console can say which of the two was refused.
func passkeyRefusedError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeUnauthenticated, errors.New("passkey refused"), rpcerrors.ReasonMfaPasskeyRefused)
}

// A registration the authenticator's response does not verify against is the
// request's fault rather than the caller's identity, so it is not
// `unauthenticated`.
func passkeyRegistrationRefusedError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("passkey refused"), rpcerrors.ReasonMfaPasskeyRefused)
}

func passkeyNotFoundError() error {
	return connect.NewError(connect.CodeNotFound, "passkey not found")
}

func passkeyNotRegisteredError() error {
	return connect.NewError(connect.CodeFailedPrecondition, "no passkey is registered")
}

// passkeySignInNotEnabledError answers only whoever holds the passkey, once it
// has verified.
func passkeySignInNotEnabledError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
		errors.New("the passkey signs in alone once it has answered a sign-in with the current password"), rpcerrors.ReasonPasskeySignInNotEnabled)
}

func passkeyCredentialRequiredError() error {
	return connect.NewError(connect.CodeInvalidArgument, "credential_json is required")
}

func normalizePasskeyName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > passkeyNameMaxLength {
		return "", connect.Errorf(connect.CodeInvalidArgument, "name must be at most %d characters", passkeyNameMaxLength)
	}
	return name, nil
}

func passkeyProto(row dbmodels.UserWebauthnCredential) *publiraadminv1.Passkey {
	return &publiraadminv1.Passkey{
		Id:         row.PublicID,
		Name:       row.Name,
		CreatedAt:  apitime.Format(row.CreatedAt),
		LastUsedAt: formatOptionalTime(row.LastUsedAt),
		BackedUp:   row.BackedUp,
	}
}

// adminRelyingParty is the console's relying party for the tenant an actor
// belongs to.
func (s *adminServer) adminRelyingParty(ctx context.Context, tenant dbmodels.Tenant) (*tenantwebauthn.RelyingParty, error) {
	rp, err := tenantwebauthn.AdminConsole(s.tenantURLScheme, tenant)
	if err != nil {
		return nil, s.internalError(ctx, "failed to build the console's relying party", err, "tenant_id", tenant.ID.String())
	}
	return rp, nil
}

// passkeyUser is the account a ceremony is for, with the credentials it holds
// for rp.
func (s *adminServer) passkeyUser(ctx context.Context, tenantID uuid.UUID, rp *tenantwebauthn.RelyingParty, user dbmodels.User) (tenantwebauthn.User, error) {
	credentials, err := s.queriesFor(ctx).ListUserWebauthnCredentialsForRPID(ctx, dbmodels.ListUserWebauthnCredentialsForRPIDParams{
		TenantID:     tenantID,
		UserID:       user.ID,
		RelyingParty: rp.Kind,
		RpID:         rp.ID,
	})
	if err != nil {
		return tenantwebauthn.User{}, s.internalDBError(ctx, "failed to list passkeys", err, "user_id", user.ID.String())
	}
	displayName := strings.TrimSpace(user.Name)
	if displayName == "" {
		displayName = user.Email
	}
	return tenantwebauthn.User{
		Handle:      tenantwebauthn.UserHandle(user.PublicID),
		Name:        user.Email,
		DisplayName: displayName,
		Credentials: credentials,
	}, nil
}

// startCeremony keeps the server's half of a ceremony until its finish, in a
// transaction of its own that holds the account's lock on ceremonies of that
// kind, so begins arriving together cannot each count the same open
// ceremonies and pass passkeyOpenCeremonies between them.
func (s *adminServer) startCeremony(ctx context.Context, actor mfaActor, kind string, ceremony tenantwebauthn.Ceremony) error {
	userID := actor.User.ID.String()
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin passkey ceremony transaction", err, "user_id", userID)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := q.LockUserWebauthnCeremonies(ctx, dbmodels.LockUserWebauthnCeremoniesParams{UserID: actor.User.ID, RelyingParty: tenantwebauthn.KindAdminConsole, Ceremony: kind}); err != nil {
		return s.internalDBError(ctx, "failed to lock passkey ceremonies", err, "user_id", userID)
	}
	if err := q.StartUserWebauthnCeremony(ctx, dbmodels.StartUserWebauthnCeremonyParams{
		MaxOpen:      passkeyOpenCeremonies,
		Challenge:    ceremony.Challenge,
		TenantID:     actor.Tenant.ID,
		UserID:       actor.User.ID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
		Ceremony:     kind,
		RpID:         ceremony.RPID,
		ExpiresAt:    ceremony.ExpiresAt,
	}); err != nil {
		return s.internalDBError(ctx, "failed to store the passkey ceremony", err, "user_id", userID)
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the passkey ceremony", err, "user_id", userID)
	}
	return nil
}

// spendCeremony claims the ceremony a response was made over. found is false
// for a challenge the server never issued to this account, or one already
// spent.
func (s *adminServer) spendCeremony(ctx context.Context, actor mfaActor, kind, challenge string) (ceremony tenantwebauthn.Ceremony, found bool, err error) {
	row, err := s.queriesFor(ctx).SpendUserWebauthnCeremony(ctx, dbmodels.SpendUserWebauthnCeremonyParams{
		TenantID:     actor.Tenant.ID,
		Challenge:    challenge,
		UserID:       actor.User.ID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
		Ceremony:     kind,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return tenantwebauthn.Ceremony{}, false, nil
		}
		return tenantwebauthn.Ceremony{}, false, s.internalDBError(ctx, "failed to spend the passkey ceremony", err, "user_id", actor.User.ID.String())
	}
	return tenantwebauthn.Ceremony{Challenge: row.Challenge, RPID: row.RpID, ExpiresAt: row.ExpiresAt}, true, nil
}

func (s *adminServer) BeginPasskeyRegistration(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest,
) (*publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationResponse, error) {
	actor, err := s.mfaActorFor(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx), req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	rp, err := s.adminRelyingParty(ctx, actor.Tenant)
	if err != nil {
		return nil, err
	}
	user, err := s.passkeyUser(ctx, actor.Tenant.ID, rp, actor.User)
	if err != nil {
		return nil, err
	}
	options, ceremony, err := rp.BeginRegistration(user)
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin passkey registration", err, "user_id", actor.User.ID.String())
	}
	if err := s.startCeremony(ctx, actor, tenantwebauthn.CeremonyRegistration, ceremony); err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationResponse{CreationOptionsJson: string(options)}, nil
}

func (s *adminServer) FinishPasskeyRegistration(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest,
) (*publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse, error) {
	actor, err := s.mfaActorFor(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx), req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	name, err := normalizePasskeyName(req.Name)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.CredentialJson) == "" {
		return nil, passkeyCredentialRequiredError()
	}
	// Settled before anything is stored, as ConfirmMfaEnrollment does: the
	// recovery codes this call may issue exist only in its response.
	if actor.FromChallenge && s.tokens == nil {
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "token_manager_unavailable")
		return nil, connect.NewError(connect.CodeInternal, "token manager is not configured")
	}
	rp, err := s.adminRelyingParty(ctx, actor.Tenant)
	if err != nil {
		return nil, err
	}

	parsed, challenge, err := tenantwebauthn.ParseRegistration([]byte(req.CredentialJson))
	if err != nil {
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "credential_malformed")
		return nil, passkeyRegistrationRefusedError()
	}
	ceremony, found, err := s.spendCeremony(ctx, actor, tenantwebauthn.CeremonyRegistration, challenge)
	if err != nil {
		return nil, err
	}
	if !found {
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "ceremony_unknown")
		return nil, passkeyRegistrationRefusedError()
	}
	user, err := s.passkeyUser(ctx, actor.Tenant.ID, rp, actor.User)
	if err != nil {
		return nil, err
	}
	credential, err := rp.FinishRegistration(user, ceremony, parsed)
	if err != nil {
		reason := "credential_invalid"
		if errors.Is(err, tenantwebauthn.ErrCeremonyMismatch) {
			reason = "ceremony_expired"
		}
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, reason)
		return nil, passkeyRegistrationRefusedError()
	}
	// Asked once the credential has verified, so a prompt that failed or was
	// closed spends none of the account's recovery codes. An account at an
	// enroll challenge holds no factor to prove.
	confirmed, factor := false, ""
	if !actor.FromChallenge {
		confirmed, factor, err = s.confirmFactorChange(ctx, actor, auditActionMfaPasskeyRegistered, req.Confirmation)
		if err != nil {
			return nil, err
		}
	}

	row, codes, err := s.storePasskey(ctx, actor, rp, credential, name, confirmed)
	switch {
	case errors.Is(err, mfaflow.ErrChallengeSpent):
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "challenge_spent")
		return nil, invalidSessionError()
	case errors.Is(err, mfaflow.ErrEnrollChallengeStale):
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "challenge_stale")
		return nil, invalidSessionError()
	case errors.Is(err, errFactorChangeUnconfirmed):
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "code_missing")
		return nil, mfaflow.CodeRequiredError()
	case errors.Is(err, errPasskeyAlreadyRegistered):
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "already_registered")
		return nil, connect.NewError(connect.CodeAlreadyExists, "passkey is already registered")
	case err != nil:
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, "store_failed")
		return nil, err
	}

	resp := &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse{
		Passkey:       passkeyProto(row),
		RecoveryCodes: codes,
	}
	reason := factor
	if actor.FromChallenge {
		user, accessToken, sessionErr := s.mfaAccount(actor).IssueSession(ctx)
		if sessionErr == nil {
			resp.User = user
			resp.AccessToken = accessToken
		} else {
			// As in ConfirmMfaEnrollment: the passkey is stored and the codes
			// are the only copy there will be, so they are answered without a
			// session rather than thrown away with an error.
			reason = "session_issue_failed"
		}
	}
	s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRegistered, auditlog.OutcomeSuccess, reason)
	return resp, nil
}

// errPasskeyAlreadyRegistered is a credential ID the tenant already holds. An
// exclusion list keeps an authenticator from creating one twice, so this is a
// response replayed into a second ceremony.
var errPasskeyAlreadyRegistered = errors.New("passkey already registered")

// storePasskey keeps a verified credential and, for an account that held no
// unused recovery code, issues the batch that stands in for its factors, in
// one transaction: a passkey without codes would leave an account that loses
// it with no way back in. A registration that finishes a login claims its
// challenge in the same transaction, as an enrollment does, so the token buys
// one session and is left unspent if the store rolls back.
//
// confirmed is whether the request proved a factor the account already held.
// One that did not was sent for an account with none, and a factor that
// appeared since is seen here, under the lock, as it is for an enroll
// challenge.
func (s *adminServer) storePasskey(
	ctx context.Context,
	actor mfaActor,
	rp *tenantwebauthn.RelyingParty,
	credential *webauthn.Credential,
	name string,
	confirmed bool,
) (dbmodels.UserWebauthnCredential, []string, error) {
	userID := actor.User.ID.String()
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to begin passkey registration transaction", err, "user_id", userID)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	// The count of unused codes below decides whether this passkey brings a
	// batch of its own, so no removal of another factor may be half done
	// while it is read.
	if err := s.lockMfaFactors(ctx, q, actor.User.ID); err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, err
	}
	acct := s.mfaAccount(actor)
	if actor.FromChallenge {
		claimed, err := mfaflow.SpendChallenge(ctx, acct, q)
		if err != nil {
			return dbmodels.UserWebauthnCredential{}, nil, err
		}
		if !claimed {
			return dbmodels.UserWebauthnCredential{}, nil, mfaflow.ErrChallengeSpent
		}
	}
	if actor.FromChallenge || !confirmed {
		// Checked before the lock, by mfaActorFor or confirmFactorChange; a
		// factor enrolled since, under another login's enroll challenge or
		// another session's request, is seen here.
		factors, err := mfaflow.FactorsOf(ctx, acct, q)
		if err != nil {
			return dbmodels.UserWebauthnCredential{}, nil, err
		}
		if factors.Any() {
			if actor.FromChallenge {
				return dbmodels.UserWebauthnCredential{}, nil, mfaflow.ErrEnrollChallengeStale
			}
			return dbmodels.UserWebauthnCredential{}, nil, errFactorChangeUnconfirmed
		}
	}
	id, err := uuid.NewV7()
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, s.internalError(ctx, "failed to generate passkey id", err, "user_id", userID)
	}
	row, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.UserWebauthnCredential, error) {
		return q.CreateUserWebauthnCredential(ctx, dbmodels.CreateUserWebauthnCredentialParams{
			ID:             id,
			PublicID:       publicID,
			TenantID:       actor.Tenant.ID,
			UserID:         actor.User.ID,
			RelyingParty:   rp.Kind,
			RpID:           rp.ID,
			CredentialID:   credential.ID,
			PublicKey:      credential.PublicKey,
			SignCount:      int64(credential.Authenticator.SignCount),
			Aaguid:         tenantwebauthn.AAGUID(credential),
			Transports:     tenantwebauthn.Transports(credential),
			BackupEligible: credential.Flags.BackupEligible,
			BackedUp:       credential.Flags.BackupState,
			Name:           name,
		})
	})
	if err != nil {
		if dberr.UniqueViolationConstraint(err) == "user_webauthn_credentials_tenant_credential_id_key" {
			return dbmodels.UserWebauthnCredential{}, nil, errPasskeyAlreadyRegistered
		}
		return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to store passkey", err, "user_id", userID)
	}
	// An authenticator set up but not yet confirmed may have been started
	// while the account held nothing to prove, so it is not left to be
	// confirmed past this passkey without being asked for it.
	if err := q.DeleteUnconfirmedUserMfaTotp(ctx, dbmodels.DeleteUnconfirmedUserMfaTotpParams{TenantID: actor.Tenant.ID, UserID: actor.User.ID}); err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to delete an unconfirmed mfa totp", err, "user_id", userID)
	}
	unused, err := q.CountUnusedUserMfaRecoveryCodes(ctx, dbmodels.CountUnusedUserMfaRecoveryCodesParams{TenantID: actor.Tenant.ID, UserID: actor.User.ID})
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to count mfa recovery codes", err, "user_id", userID)
	}
	var codes []string
	if unused == 0 {
		codes, err = mfaflow.ReplaceRecoveryCodes(ctx, acct, q)
		if err != nil {
			return dbmodels.UserWebauthnCredential{}, nil, err
		}
	}
	if actor.gavePassword() {
		if err := s.enablePasskeySignIn(ctx, q, actor, row.ID); err != nil {
			return dbmodels.UserWebauthnCredential{}, nil, err
		}
	}
	// The first factor an enroll challenge adds finishes the owner's own
	// sign-in, so there is nobody to warn.
	if !actor.FromChallenge {
		if err := acct.NotifyChange(ctx, q, mfaflow.ChangePasskeyRegistered); err != nil {
			return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to queue the mfa change notice", err, "user_id", userID)
		}
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.UserWebauthnCredential{}, nil, s.internalDBError(ctx, "failed to commit passkey registration", err, "user_id", userID)
	}
	return row, codes, nil
}

func (s *adminServer) BeginPasskeyVerification(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceBeginPasskeyVerificationRequest,
) (*publiraadminv1.AdminAuthServiceBeginPasskeyVerificationResponse, error) {
	actor, err := s.actorFromChallenge(ctx, req.Tenant, req.ChallengeToken, auth.AudienceAdminMFAVerify)
	if err != nil {
		return nil, err
	}
	locked, err := mfaflow.Locked(ctx, s.mfaAccount(actor))
	if err != nil {
		return nil, err
	}
	if locked {
		return nil, mfaflow.LockedError()
	}
	rp, err := s.adminRelyingParty(ctx, actor.Tenant)
	if err != nil {
		return nil, err
	}
	user, err := s.passkeyUser(ctx, actor.Tenant.ID, rp, actor.User)
	if err != nil {
		return nil, err
	}
	if len(user.Credentials) == 0 {
		return nil, passkeyNotRegisteredError()
	}
	options, ceremony, err := rp.BeginAuthentication(user)
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin passkey verification", err, "user_id", actor.User.ID.String())
	}
	if err := s.startCeremony(ctx, actor, tenantwebauthn.CeremonyAuthentication, ceremony); err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceBeginPasskeyVerificationResponse{RequestOptionsJson: string(options)}, nil
}

// BeginPasskeyConfirmation begins the assertion a signed-in account confirms
// RegenerateMfaRecoveryCodes, or a change to its factors, with. Its ceremony
// is of the kind a login's is, so the finish is the same check over the same
// rows.
func (s *adminServer) BeginPasskeyConfirmation(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationRequest,
) (*publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationResponse, error) {
	tenant, sessionUser, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	actor := mfaActor{Tenant: tenant, User: sessionUser, Role: role}
	locked, err := mfaflow.Locked(ctx, s.mfaAccount(actor))
	if err != nil {
		return nil, err
	}
	if locked {
		return nil, mfaflow.LockedError()
	}
	rp, err := s.adminRelyingParty(ctx, actor.Tenant)
	if err != nil {
		return nil, err
	}
	user, err := s.passkeyUser(ctx, actor.Tenant.ID, rp, actor.User)
	if err != nil {
		return nil, err
	}
	if len(user.Credentials) == 0 {
		return nil, passkeyNotRegisteredError()
	}
	options, ceremony, err := rp.BeginAuthentication(user)
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin a passkey confirmation", err, "user_id", actor.User.ID.String())
	}
	if err := s.startCeremony(ctx, actor, tenantwebauthn.CeremonyAuthentication, ceremony); err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationResponse{RequestOptionsJson: string(options)}, nil
}

func (s *adminServer) FinishPasskeyVerification(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceFinishPasskeyVerificationRequest,
) (*publiraadminv1.AdminAuthServiceFinishPasskeyVerificationResponse, error) {
	actor, err := s.actorFromChallenge(ctx, req.Tenant, req.ChallengeToken, auth.AudienceAdminMFAVerify)
	if err != nil {
		auth.AuditEvent(ctx, "admin_mfa_verify", "failure", "", "", "invalid_challenge")
		return nil, err
	}
	acct := s.mfaAccount(actor)
	used, reason, err := s.checkPasskeyAssertion(ctx, actor, req.CredentialJson)
	if err != nil {
		if reason == "" {
			return nil, err
		}
		acct.Audit(ctx, mfaAuditActions.Verified, auditlog.OutcomeFailure, reason)
		acct.LogVerification(ctx, auditlog.OutcomeFailure, reason)
		return nil, err
	}

	var change func(q dbmodels.Querier) error
	if actor.gavePassword() && !passkeySignsInAlone(used, actor.User) {
		change = func(q dbmodels.Querier) error { return s.enablePasskeySignIn(ctx, q, actor, used.ID) }
	}
	verification, err := mfaflow.CompleteVerificationWith(ctx, acct, mfaflow.FactorPasskey, change)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceFinishPasskeyVerificationResponse{
		User:                   verification.User,
		AccessToken:            verification.AccessToken,
		RemainingRecoveryCodes: verification.RemainingRecoveryCodes,
	}, nil
}

// checkPasskeyAssertion decides whether an assertion made over a ceremony the
// account began proves one of its passkeys for the console, as
// mfaflow.CheckCode decides for a code, and answers the passkey that made it. It spends the
// ceremony, moves the passkey's counter on, and owns the failure counter and
// the lock: a refusal here has already been counted, and the error it returns
// is the one to hand the client. The reason names a refusal for the audit
// trail, and is empty for an error that refuses nothing.
func (s *adminServer) checkPasskeyAssertion(ctx context.Context, actor mfaActor, credentialJSON string) (dbmodels.UserWebauthnCredential, string, error) {
	acct := s.mfaAccount(actor)
	locked, err := mfaflow.Locked(ctx, acct)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}
	if locked {
		return dbmodels.UserWebauthnCredential{}, "locked", mfaflow.LockedError()
	}
	if strings.TrimSpace(credentialJSON) == "" {
		return dbmodels.UserWebauthnCredential{}, "", passkeyCredentialRequiredError()
	}
	rp, err := s.adminRelyingParty(ctx, actor.Tenant)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}

	parsed, challenge, err := tenantwebauthn.ParseAssertion([]byte(credentialJSON))
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "credential_malformed", passkeyRefusedError()
	}
	ceremony, found, err := s.spendCeremony(ctx, actor, tenantwebauthn.CeremonyAuthentication, challenge)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}
	if !found {
		return dbmodels.UserWebauthnCredential{}, "ceremony_unknown", passkeyRefusedError()
	}
	return s.verifyPasskeyAssertion(ctx, actor, rp, ceremony, parsed)
}

// verifyPasskeyAssertion verifies an assertion against the ceremony it spent
// and the passkeys actor holds, and answers what checkPasskeyAssertion does.
func (s *adminServer) verifyPasskeyAssertion(
	ctx context.Context,
	actor mfaActor,
	rp *tenantwebauthn.RelyingParty,
	ceremony tenantwebauthn.Ceremony,
	parsed *protocol.ParsedCredentialAssertionData,
) (dbmodels.UserWebauthnCredential, string, error) {
	user, err := s.passkeyUser(ctx, actor.Tenant.ID, rp, actor.User)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}
	credential, err := rp.FinishAuthentication(user, ceremony, parsed)
	if err != nil {
		switch {
		case errors.Is(err, tenantwebauthn.ErrSignCountRegressed):
			return s.refusePasskeyAssertion(ctx, actor, "sign_count_regressed")
		case errors.Is(err, tenantwebauthn.ErrCeremonyMismatch):
			return s.refusePasskeyAssertion(ctx, actor, "ceremony_expired")
		default:
			return s.refusePasskeyAssertion(ctx, actor, "assertion_invalid")
		}
	}

	var used dbmodels.UserWebauthnCredential
	for _, row := range user.Credentials {
		if bytes.Equal(row.CredentialID, credential.ID) {
			used = row
			break
		}
	}
	claimed, err := s.queriesFor(ctx).MarkUserWebauthnCredentialUsed(ctx, dbmodels.MarkUserWebauthnCredentialUsedParams{
		TenantID:  actor.Tenant.ID,
		ID:        used.ID,
		SignCount: int64(credential.Authenticator.SignCount),
		BackedUp:  credential.Flags.BackupState,
	})
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", s.internalDBError(ctx, "failed to mark passkey used", err, "user_id", actor.User.ID.String())
	}
	// The counter moved on between the read above and this write, so another
	// assertion with the same counter was accepted first.
	if claimed == 0 {
		return s.refusePasskeyAssertion(ctx, actor, "sign_count_regressed")
	}
	if err := mfaflow.ResetFailures(ctx, s.mfaAccount(actor)); err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}
	return used, "", nil
}

// refusePasskeyAssertion counts a refused assertion toward the lock a wrong
// code counts toward, and answers the reason and the error the client gets:
// the lock, when this was the attempt that started it.
//
// Only an assertion checked against a ceremony the account had open is
// counted. One that does not parse, or names a challenge with no open
// ceremony, could never have proved anything, so it guesses nothing; it is
// also what a ceremony spent or dropped in another tab looks like, and
// counting it would lock out an owner whose every assertion was genuine.
func (s *adminServer) refusePasskeyAssertion(ctx context.Context, actor mfaActor, reason string) (dbmodels.UserWebauthnCredential, string, error) {
	reason, err := mfaflow.Refuse(ctx, s.mfaAccount(actor), reason, passkeyRefusedError())
	return dbmodels.UserWebauthnCredential{}, reason, err
}

// passkeySignsInAlone is whether the account's current password has been given
// beside the passkey.
func passkeySignsInAlone(passkey dbmodels.UserWebauthnCredential, user dbmodels.User) bool {
	return passkey.SignInCredentialsVersion.Valid && passkey.SignInCredentialsVersion.Int32 == user.CredentialsVersion
}

// enablePasskeySignIn lets the passkey sign its account in alone, and records
// that it does, for an actor who gave the password. One who signed in with a
// provider did not, and the passkey would outlast the provider account the
// organization closes. q is the transaction that spends the challenge.
func (s *adminServer) enablePasskeySignIn(ctx context.Context, q dbmodels.Querier, actor mfaActor, id uuid.UUID) error {
	enabled, err := q.EnableUserWebauthnCredentialSignIn(ctx, dbmodels.EnableUserWebauthnCredentialSignInParams{
		TenantID:           actor.Tenant.ID,
		CredentialsVersion: actor.User.CredentialsVersion,
		ID:                 id,
	})
	if err != nil {
		return s.internalDBError(ctx, "failed to enable the passkey's sign-in", err, "user_id", actor.User.ID.String())
	}
	if enabled == 0 {
		return nil
	}
	return s.writeChangeAudit(ctx, q, mfaAuditEntry(ctx, actor, auditActionPasskeySignInEnabled, auditlog.OutcomeSuccess, ""))
}

// BeginPasskeyLogin begins a sign-in that names no account. It charges nothing,
// as the storefront's does not: nothing is verified until the finish, and a
// sign-in page begins one for the browser's autofill before anyone has chosen a
// passkey.
func (s *adminServer) BeginPasskeyLogin(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceBeginPasskeyLoginRequest,
) (*publiraadminv1.AdminAuthServiceBeginPasskeyLoginResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if err := s.refusePasswordSignIn(ctx, tenant.ID); err != nil {
		return nil, refusalAnswer(err)
	}
	rp, err := s.adminRelyingParty(ctx, tenant)
	if err != nil {
		return nil, err
	}
	options, ceremony, err := rp.BeginDiscoverableAuthentication()
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin a passkey sign-in", err, "tenant_id", tenant.ID.String())
	}
	if err := s.startSignInCeremony(ctx, tenant.ID, ceremony); err != nil {
		return nil, err
	}
	return &publiraadminv1.AdminAuthServiceBeginPasskeyLoginResponse{RequestOptionsJson: string(options)}, nil
}

// startSignInCeremony keeps the server's half of a sign-in until its finish,
// under the origin's lock, as startCeremony does under an account's.
func (s *adminServer) startSignInCeremony(ctx context.Context, tenantID uuid.UUID, ceremony tenantwebauthn.Ceremony) error {
	source := sha256.Sum256([]byte(clientip.RateKeyFromContext(ctx)))
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin passkey sign-in ceremony transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := q.LockSignInCeremonies(ctx, dbmodels.LockSignInCeremoniesParams{
		RelyingParty: tenantwebauthn.KindAdminConsole,
		TenantID:     tenantID,
		SourceDigest: source[:],
	}); err != nil {
		return s.internalDBError(ctx, "failed to lock passkey sign-in ceremonies", err, "tenant_id", tenantID.String())
	}
	if err := q.StartSignInCeremony(ctx, dbmodels.StartSignInCeremonyParams{
		RelyingParty: tenantwebauthn.KindAdminConsole,
		MaxOpen:      signInOpenCeremonies,
		Challenge:    ceremony.Challenge,
		TenantID:     tenantID,
		RpID:         ceremony.RPID,
		ExpiresAt:    ceremony.ExpiresAt,
		SourceDigest: source[:],
	}); err != nil {
		return s.internalDBError(ctx, "failed to store the passkey sign-in ceremony", err, "tenant_id", tenantID.String())
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the passkey sign-in ceremony", err, "tenant_id", tenantID.String())
	}
	return nil
}

// FinishPasskeyLogin signs in the member of staff whose passkey made the
// assertion. The ceremony is spent before the assertion is verified, so a
// refused one cannot be presented again.
func (s *adminServer) FinishPasskeyLogin(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceFinishPasskeyLoginRequest,
) (*publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse, error) {
	const action = "admin_passkey_login"
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, action, "failure", "", "", "tenant_not_found")
		return nil, err
	}
	fail := func(userPublicID, reason string, err error) (*publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse, error) {
		auth.AuditEvent(ctx, action, "failure", tenant.PublicID, userPublicID, reason)
		return nil, err
	}
	if err := s.refusePasswordSignIn(ctx, tenant.ID); err != nil {
		return fail("", refusalReason(err), refusalAnswer(err))
	}
	if strings.TrimSpace(req.CredentialJson) == "" {
		return fail("", "invalid_input", passkeyCredentialRequiredError())
	}
	attempt, err := s.login.BeginFromSource(ctx)
	if err != nil {
		return fail("", "rate_limited", err)
	}
	rp, err := s.adminRelyingParty(ctx, tenant)
	if err != nil {
		return fail("", "relying_party_failed", err)
	}
	parsed, challenge, err := tenantwebauthn.ParseAssertion([]byte(req.CredentialJson))
	if err != nil {
		return fail("", "credential_malformed", passkeyRefusedError())
	}
	q := s.queriesFor(ctx)
	row, err := q.SpendSignInCeremony(ctx, dbmodels.SpendSignInCeremonyParams{
		TenantID:     tenant.ID,
		Challenge:    challenge,
		RelyingParty: tenantwebauthn.KindAdminConsole,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return fail("", "ceremony_unknown", passkeyRefusedError())
	}
	if err != nil {
		return fail("", "ceremony_spend_failed", s.internalDBError(ctx, "failed to spend the passkey sign-in ceremony", err, "tenant_id", tenant.ID.String()))
	}
	ceremony := tenantwebauthn.Ceremony{Challenge: row.Challenge, RPID: row.RpID, ExpiresAt: row.ExpiresAt}

	actor, err := s.passkeySignInActor(ctx, tenant, rp, parsed)
	if err != nil {
		return fail(actor.User.PublicID, refusalReason(err), refusalAnswer(err))
	}
	refuse := func(reason string, err error) (*publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse, error) {
		s.recordMfaAudit(ctx, actor, auditActionPasskeySignedIn, auditlog.OutcomeFailure, reason)
		return fail(actor.User.PublicID, reason, err)
	}
	locked, err := mfaflow.Locked(ctx, s.mfaAccount(actor))
	if err != nil {
		return fail(actor.User.PublicID, "lock_lookup_failed", err)
	}
	if locked {
		return refuse("locked", mfaflow.LockedError())
	}
	used, reason, err := s.verifyPasskeyAssertion(ctx, actor, rp, ceremony, parsed)
	if err != nil {
		if reason == "" {
			return fail(actor.User.PublicID, "internal_error", err)
		}
		return refuse(reason, err)
	}
	attempt.Verified(ctx)
	if !passkeySignsInAlone(used, actor.User) {
		return refuse("sign_in_not_enabled", passkeySignInNotEnabledError())
	}
	if err := s.writeChangeAudit(ctx, q, mfaAuditEntry(ctx, actor, auditActionPasskeySignedIn, auditlog.OutcomeSuccess, "")); err != nil {
		return fail(actor.User.PublicID, "audit_write_failed", err)
	}
	user, accessToken, err := s.mfaAccount(actor).IssueSession(ctx)
	if err != nil {
		return fail(actor.User.PublicID, "token_issue_failed", err)
	}
	auth.AuditEvent(ctx, action, "success", tenant.PublicID, actor.User.PublicID, "token_issued")
	return &publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse{User: user, AccessToken: accessToken}, nil
}

// passkeySignInActor is the member of staff the passkey of an assertion belongs
// to, before the assertion is verified. Every account that may not sign in is
// refused as a passkey nobody registered is, and none of those refusals counts
// toward a lock: they are decided by what the assertion names, not by what it
// proves. The actor a refusal comes with names the account where one was found.
func (s *adminServer) passkeySignInActor(
	ctx context.Context,
	tenant dbmodels.Tenant,
	rp *tenantwebauthn.RelyingParty,
	parsed *protocol.ParsedCredentialAssertionData,
) (mfaActor, error) {
	q := s.queriesFor(ctx)
	stored, err := q.GetUserWebauthnCredentialForSignIn(ctx, dbmodels.GetUserWebauthnCredentialForSignInParams{
		TenantID:     tenant.ID,
		CredentialID: parsed.RawID,
		RelyingParty: rp.Kind,
		RpID:         rp.ID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return mfaActor{}, refused("credential_unknown", passkeyRefusedError())
	}
	if err != nil {
		return mfaActor{}, s.internalDBError(ctx, "failed to get the passkey of a sign-in", err, "tenant_id", tenant.ID.String())
	}
	user, err := q.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: stored.UserID})
	if err != nil {
		return mfaActor{}, s.internalDBError(ctx, "failed to get the account of a passkey", err, "user_id", stored.UserID.String())
	}
	actor := mfaActor{Tenant: tenant, User: user}
	// Only the handle says which account the authenticator holds the passkey
	// for, and the verification takes an assertion that leaves it out.
	if !bytes.Equal(parsed.Response.UserHandle, tenantwebauthn.UserHandle(user.PublicID)) {
		return actor, refused("user_handle_mismatch", passkeyRefusedError())
	}
	if user.Status != "active" {
		return actor, refused("user_inactive", passkeyRefusedError())
	}
	if !tenantmembers.AddressConfirmed(user) {
		return actor, refused("email_not_verified", passkeyRefusedError())
	}
	actor.Role, err = s.tenantRole(ctx, q, tenant.ID, user.ID)
	if err != nil {
		return actor, err
	}
	if actor.Role == "" {
		return actor, refused("no_tenant_role", passkeyRefusedError())
	}
	return actor, nil
}

func (s *adminServer) ListPasskeys(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceListPasskeysRequest,
) (*publiraadminv1.AdminAuthServiceListPasskeysResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	rpID, err := s.adminRPID(ctx, tenant)
	if err != nil {
		return nil, err
	}
	rows, err := s.queriesFor(ctx).ListUserWebauthnCredentialsForRPID(ctx, dbmodels.ListUserWebauthnCredentialsForRPIDParams{
		TenantID:     tenant.ID,
		UserID:       user.ID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
		RpID:         rpID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list passkeys", err, "user_id", user.ID.String())
	}
	passkeys := make([]*publiraadminv1.Passkey, 0, len(rows))
	for _, row := range rows {
		passkeys = append(passkeys, passkeyProto(row))
	}
	return &publiraadminv1.AdminAuthServiceListPasskeysResponse{Passkeys: passkeys}, nil
}

// ownPasskey reads the passkey publicID names among the ones the account holds
// for the console. Another account's passkey, or one registered for another
// relying party ID, is not found.
func (s *adminServer) ownPasskey(ctx context.Context, tenant dbmodels.Tenant, userID uuid.UUID, publicID string) (dbmodels.UserWebauthnCredential, string, error) {
	publicID = strings.TrimSpace(publicID)
	if !publicid.Valid(publicID) {
		return dbmodels.UserWebauthnCredential{}, "", passkeyNotFoundError()
	}
	rpID, err := s.adminRPID(ctx, tenant)
	if err != nil {
		return dbmodels.UserWebauthnCredential{}, "", err
	}
	row, err := s.queriesFor(ctx).GetUserWebauthnCredentialByPublicID(ctx, dbmodels.GetUserWebauthnCredentialByPublicIDParams{
		TenantID:     tenant.ID,
		UserID:       userID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
		RpID:         rpID,
		PublicID:     publicID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.UserWebauthnCredential{}, "", passkeyNotFoundError()
		}
		return dbmodels.UserWebauthnCredential{}, "", s.internalDBError(ctx, "failed to get passkey", err, "user_id", userID.String())
	}
	return row, rpID, nil
}

func (s *adminServer) RenamePasskey(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceRenamePasskeyRequest,
) (*publiraadminv1.AdminAuthServiceRenamePasskeyResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	actor := mfaActor{Tenant: tenant, User: user, Role: role}
	name, err := normalizePasskeyName(req.Name)
	if err != nil {
		return nil, err
	}
	row, _, err := s.ownPasskey(ctx, tenant, user.ID, req.Id)
	if err != nil {
		return nil, err
	}
	renamed, err := s.queriesFor(ctx).RenameUserWebauthnCredential(ctx, dbmodels.RenameUserWebauthnCredentialParams{
		TenantID: tenant.ID,
		ID:       row.ID,
		Name:     name,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, passkeyNotFoundError()
		}
		return nil, s.internalDBError(ctx, "failed to rename passkey", err, "user_id", user.ID.String())
	}
	s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRenamed, auditlog.OutcomeSuccess, "")
	return &publiraadminv1.AdminAuthServiceRenamePasskeyResponse{Passkey: passkeyProto(renamed)}, nil
}

func (s *adminServer) DeletePasskey(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceDeletePasskeyRequest,
) (*publiraadminv1.AdminAuthServiceDeletePasskeyResponse, error) {
	tenant, user, role, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	actor := mfaActor{Tenant: tenant, User: user, Role: role}
	row, rpID, err := s.ownPasskey(ctx, tenant, user.ID, req.Id)
	if err != nil {
		return nil, err
	}
	required, err := s.mfaRequiredForRole(ctx, role)
	if err != nil {
		return nil, err
	}
	// The passkey is one of the account's factors, so there is always one to
	// prove; the passkey itself is proof enough.
	_, factor, err := s.confirmFactorChange(ctx, actor, auditActionMfaPasskeyRemoved, req.Confirmation)
	if err != nil {
		return nil, err
	}

	err = s.deletePasskey(ctx, tenant.ID, user.ID, rpID, row.ID, required)
	switch {
	case errors.Is(err, mfaflow.ErrLastRequiredFactor):
		s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRemoved, auditlog.OutcomeFailure, mfaflow.ReasonLastRequiredFactor)
		return nil, mfaflow.LastRequiredFactorError()
	case errors.Is(err, sql.ErrNoRows):
		return nil, passkeyNotFoundError()
	case err != nil:
		return nil, err
	}
	s.recordMfaAudit(ctx, actor, auditActionMfaPasskeyRemoved, auditlog.OutcomeSuccess, factor)
	return &publiraadminv1.AdminAuthServiceDeletePasskeyResponse{}, nil
}

// deletePasskey removes one passkey, and with the account's last second
// factor the recovery codes that stood in for it, unless required keeps the
// account from going without one. The codes stay while the account still
// holds a passkey of another RP ID, which a later move of the console would
// make a factor again. The account's factors are locked first, so
// two removals racing over its last two cannot both find the other still
// there, and a factor added meanwhile is seen before the codes go.
func (s *adminServer) deletePasskey(ctx context.Context, tenantID, userID uuid.UUID, rpID string, id uuid.UUID, required bool) error {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin passkey removal transaction", err, "user_id", userID.String())
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := s.lockMfaFactors(ctx, q, userID); err != nil {
		return err
	}
	deleted, err := q.DeleteUserWebauthnCredential(ctx, dbmodels.DeleteUserWebauthnCredentialParams{TenantID: tenantID, ID: id})
	if err != nil {
		return s.internalDBError(ctx, "failed to delete passkey", err, "user_id", userID.String())
	}
	if deleted == 0 {
		return sql.ErrNoRows
	}
	remaining, err := q.CountUserWebauthnCredentialsForRPID(ctx, dbmodels.CountUserWebauthnCredentialsForRPIDParams{TenantID: tenantID, UserID: userID, RelyingParty: tenantwebauthn.KindAdminConsole, RpID: rpID})
	if err != nil {
		return s.internalDBError(ctx, "failed to count passkeys", err, "user_id", userID.String())
	}
	if remaining == 0 {
		totp, err := q.GetUserMfaTotpByUserID(ctx, dbmodels.GetUserMfaTotpByUserIDParams{TenantID: tenantID, UserID: userID})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return s.internalDBError(ctx, "failed to get user mfa totp", err, "user_id", userID.String())
		}
		if err != nil || !totp.EnabledAt.Valid {
			if required {
				return mfaflow.ErrLastRequiredFactor
			}
			if err := tenantmembers.DeleteRecoveryCodesWithTheLastFactor(ctx, q, tenantID, userID); err != nil {
				return s.internalDBError(ctx, "failed to delete mfa recovery codes", err, "user_id", userID.String())
			}
		}
	}
	if err := enqueueAdminMfaChangedNoticeEmail(ctx, q, tenantID, userID, mfaflow.ChangePasskeyRemoved); err != nil {
		return s.internalDBError(ctx, "failed to queue the mfa change notice", err, "user_id", userID.String())
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit passkey removal", err, "user_id", userID.String())
	}
	return nil
}
