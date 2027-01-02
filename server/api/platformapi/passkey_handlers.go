package platformapi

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
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantwebauthn"
)

// The actions an operator's passkeys write to platform_audit_logs.
const (
	auditActionMfaPasskeyRegistered = "operator_mfa_passkey_registered"
	auditActionMfaPasskeyRenamed    = "operator_mfa_passkey_renamed"
	auditActionMfaPasskeyRemoved    = "operator_mfa_passkey_removed"
	// A sign-in with a passkey alone; one it is the second factor of is
	// operatorMfaAuditActions.Verified.
	auditActionPasskeySignedIn = "operator_passkey_signed_in"
	// A passkey that was a second factor only signs its operator in alone from
	// then on.
	auditActionPasskeySignInEnabled = "operator_passkey_sign_in_enabled"
)

// passkeyOpenCeremonies is how many ceremonies of one kind an operator may
// have open at once: enough for a few tabs or devices begun side by side, few
// enough that calling a begin over and over leaves next to nothing behind.
const passkeyOpenCeremonies = 5

// signInOpenCeremonies is how many sign-ins with a passkey alone one origin may
// have open at once. A begin names no operator, so the origin is what bounds
// it, and an office shares one. Beyond it the oldest is dropped.
const signInOpenCeremonies = 100

// passkeyNameMaxLength bounds what an owner may call a passkey, in
// characters, as platform_user_webauthn_credentials_name_check does.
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

func codeAndPasskeySentError() error {
	return connect.NewError(connect.CodeInvalidArgument, "send either code or passkey_credential_json, not both")
}

func normalizePasskeyName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > passkeyNameMaxLength {
		return "", connect.Errorf(connect.CodeInvalidArgument, "name must be at most %d characters", passkeyNameMaxLength)
	}
	return name, nil
}

func passkeyProto(row dbmodels.PlatformUserWebauthnCredential) *publiraplatformv1.Passkey {
	passkey := &publiraplatformv1.Passkey{
		Id:        row.PublicID,
		Name:      row.Name,
		CreatedAt: apitime.Format(row.CreatedAt),
		BackedUp:  row.BackedUp,
	}
	if row.LastUsedAt.Valid {
		passkey.LastUsedAt = apitime.Format(row.LastUsedAt.Time)
	}
	return passkey
}

// relyingParty is what the Platform Console's passkeys are registered with, or
// the refusal of a server that was started without one.
func (s *platformServer) relyingParty() (*tenantwebauthn.RelyingParty, error) {
	if s.passkeys == nil {
		return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the server was not told the address the Platform Console is opened at"), rpcerrors.ReasonPasskeysNotConfigured)
	}
	return s.passkeys, nil
}

// passkeyOperator is the operator a ceremony is for, with the credentials it
// holds for rp.
func (s *platformServer) passkeyOperator(ctx context.Context, rp *tenantwebauthn.RelyingParty, user dbmodels.PlatformUser) (tenantwebauthn.Operator, error) {
	credentials, err := s.queriesFor(ctx).ListPlatformUserWebauthnCredentialsForRPID(ctx, dbmodels.ListPlatformUserWebauthnCredentialsForRPIDParams{
		PlatformUserID: user.ID,
		RpID:           rp.ID,
	})
	if err != nil {
		return tenantwebauthn.Operator{}, s.internalDBError(ctx, "failed to list passkeys", err, "platform_user_id", user.ID.String())
	}
	displayName := strings.TrimSpace(user.Name)
	if displayName == "" {
		displayName = user.Email
	}
	return tenantwebauthn.Operator{
		Handle:      tenantwebauthn.UserHandle(user.PublicID),
		Name:        user.Email,
		DisplayName: displayName,
		Credentials: credentials,
	}, nil
}

// startCeremony keeps the server's half of a ceremony until its finish, in a
// transaction of its own that holds the operator's lock on ceremonies of that
// kind, so begins arriving together cannot each count the same open
// ceremonies and pass passkeyOpenCeremonies between them.
func (s *platformServer) startCeremony(ctx context.Context, actor operatorMfaActor, kind string, ceremony tenantwebauthn.Ceremony) error {
	userID := actor.User.ID.String()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin passkey ceremony transaction", err, "platform_user_id", userID)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := q.LockPlatformUserWebauthnCeremonies(ctx, dbmodels.LockPlatformUserWebauthnCeremoniesParams{PlatformUserID: actor.User.ID, Ceremony: kind}); err != nil {
		return s.internalDBError(ctx, "failed to lock passkey ceremonies", err, "platform_user_id", userID)
	}
	if err := q.StartPlatformUserWebauthnCeremony(ctx, dbmodels.StartPlatformUserWebauthnCeremonyParams{
		MaxOpen:        passkeyOpenCeremonies,
		Challenge:      ceremony.Challenge,
		PlatformUserID: actor.User.ID,
		Ceremony:       kind,
		RpID:           ceremony.RPID,
		ExpiresAt:      ceremony.ExpiresAt,
	}); err != nil {
		return s.internalDBError(ctx, "failed to store the passkey ceremony", err, "platform_user_id", userID)
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the passkey ceremony", err, "platform_user_id", userID)
	}
	return nil
}

// spendCeremony claims the ceremony a response was made over. found is false
// for a challenge the server never issued to this operator, or one already
// spent.
func (s *platformServer) spendCeremony(ctx context.Context, actor operatorMfaActor, kind, challenge string) (ceremony tenantwebauthn.Ceremony, found bool, err error) {
	row, err := s.queriesFor(ctx).SpendPlatformUserWebauthnCeremony(ctx, dbmodels.SpendPlatformUserWebauthnCeremonyParams{
		Challenge:      challenge,
		PlatformUserID: actor.User.ID,
		Ceremony:       kind,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return tenantwebauthn.Ceremony{}, false, nil
		}
		return tenantwebauthn.Ceremony{}, false, s.internalDBError(ctx, "failed to spend the passkey ceremony", err, "platform_user_id", actor.User.ID.String())
	}
	return storedCeremony(row), true, nil
}

func storedCeremony(row dbmodels.PlatformUserWebauthnCeremony) tenantwebauthn.Ceremony {
	return tenantwebauthn.Ceremony{Challenge: row.Challenge, RPID: row.RpID, ExpiresAt: row.ExpiresAt}
}

func (s *platformServer) BeginPasskeyRegistration(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest,
) (*publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationResponse, error) {
	actor, err := s.operatorMfaActorFor(ctx, req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	rp, err := s.relyingParty()
	if err != nil {
		return nil, err
	}
	operator, err := s.passkeyOperator(ctx, rp, actor.User)
	if err != nil {
		return nil, err
	}
	// No row is a platform whose settings were never saved, and it has given
	// its console no name.
	config, err := s.queriesFor(ctx).GetPlatformConfig(ctx)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the platform settings", err)
	}
	if name := strings.TrimSpace(config.ConsoleName.String); name != "" {
		if rp, err = rp.Named(name); err != nil {
			return nil, s.internalError(ctx, "failed to name the relying party", err)
		}
	}
	options, ceremony, err := rp.BeginRegistration(operator)
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin passkey registration", err, "platform_user_id", actor.User.ID.String())
	}
	if err := s.startCeremony(ctx, actor, tenantwebauthn.CeremonyRegistration, ceremony); err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationResponse{CreationOptionsJson: string(options)}, nil
}

func (s *platformServer) FinishPasskeyRegistration(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationRequest,
) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse, error) {
	actor, err := s.operatorMfaActorFor(ctx, req.ChallengeToken)
	if err != nil {
		return nil, err
	}
	rp, err := s.relyingParty()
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
	acct := s.operatorMfaAccount(actor)
	refuse := func(reason string, err error) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse, error) {
		acct.Audit(ctx, auditActionMfaPasskeyRegistered, auditlog.OutcomeFailure, reason)
		return nil, err
	}
	// Settled before anything is stored, as ConfirmMfaEnrollment does: the
	// recovery codes this call may issue exist only in its response.
	if actor.FromChallenge && !acct.CanIssueSession() {
		return refuse("token_manager_unavailable", connect.NewError(connect.CodeInternal, "token manager is not configured"))
	}

	parsed, challenge, err := tenantwebauthn.ParseRegistration([]byte(req.CredentialJson))
	if err != nil {
		return refuse("credential_malformed", passkeyRegistrationRefusedError())
	}
	ceremony, found, err := s.spendCeremony(ctx, actor, tenantwebauthn.CeremonyRegistration, challenge)
	if err != nil {
		return nil, err
	}
	if !found {
		return refuse("ceremony_unknown", passkeyRegistrationRefusedError())
	}
	operator, err := s.passkeyOperator(ctx, rp, actor.User)
	if err != nil {
		return nil, err
	}
	credential, err := rp.FinishRegistration(operator, ceremony, parsed)
	if err != nil {
		if errors.Is(err, tenantwebauthn.ErrCeremonyMismatch) {
			return refuse("ceremony_expired", passkeyRegistrationRefusedError())
		}
		return refuse("credential_invalid", passkeyRegistrationRefusedError())
	}
	// Asked once the credential has verified, so a prompt that failed or was
	// closed spends none of the operator's recovery codes. An operator at an
	// enroll challenge holds no factor to prove.
	confirmed, factor := false, ""
	if !actor.FromChallenge {
		confirmed, factor, err = s.confirmFactorChange(ctx, actor, auditActionMfaPasskeyRegistered, req.Confirmation)
		if err != nil {
			return nil, err
		}
	}

	row, codes, err := s.storePasskey(ctx, actor, rp, credential, name, confirmed, factor)
	switch {
	case errors.Is(err, mfaflow.ErrChallengeSpent):
		return refuse("challenge_spent", invalidSessionError())
	case errors.Is(err, mfaflow.ErrEnrollChallengeStale):
		return refuse("challenge_stale", invalidSessionError())
	case errors.Is(err, errFactorChangeUnconfirmed):
		return refuse("code_missing", mfaflow.CodeRequiredError())
	case errors.Is(err, errPasskeyAlreadyRegistered):
		return refuse("already_registered", connect.NewError(connect.CodeAlreadyExists, "passkey is already registered"))
	case err != nil:
		return refuse("store_failed", err)
	}

	resp := &publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse{
		Passkey:       passkeyProto(row),
		RecoveryCodes: codes,
	}
	if actor.FromChallenge {
		user, accessToken, sessionErr := acct.IssueSession(ctx)
		if sessionErr == nil {
			resp.User = user
			resp.AccessToken = accessToken
		} else {
			// As in ConfirmMfaEnrollment: the passkey is stored and the codes
			// are the only copy there will be, so they are answered without a
			// session rather than thrown away with an error.
			acct.Audit(ctx, operatorMfaAuditActions.Verified, auditlog.OutcomeFailure, "session_issue_failed")
		}
	}
	return resp, nil
}

// errPasskeyAlreadyRegistered is a credential ID an operator already holds. An
// exclusion list keeps an authenticator from creating one twice, so this is a
// response replayed into a second ceremony.
var errPasskeyAlreadyRegistered = errors.New("passkey already registered")

// storePasskey keeps a verified credential and, for an operator who held no
// unused recovery code, issues the batch that stands in for their factors, in
// one transaction: a passkey without codes would leave an operator who loses
// it with no way back in. A registration that finishes a sign-in claims its
// challenge in the same transaction, as an enrollment does, so the token buys
// one session and is left unspent if the store rolls back.
//
// confirmed is whether the request proved a factor the operator already held,
// and factor which. One that did not was sent for an operator with none, and a
// factor that appeared since is seen here, under the lock, as it is for an
// enroll challenge.
func (s *platformServer) storePasskey(
	ctx context.Context,
	actor operatorMfaActor,
	rp *tenantwebauthn.RelyingParty,
	credential *webauthn.Credential,
	name string,
	confirmed bool,
	factor string,
) (dbmodels.PlatformUserWebauthnCredential, []string, error) {
	var none dbmodels.PlatformUserWebauthnCredential
	userID := actor.User.ID.String()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return none, nil, s.internalDBError(ctx, "failed to begin passkey registration transaction", err, "platform_user_id", userID)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	// The count of unused codes below decides whether this passkey brings a
	// batch of its own, so no removal of another factor may be half done
	// while it is read.
	if err := q.LockPlatformUserMfaFactors(ctx, actor.User.ID); err != nil {
		return none, nil, s.internalDBError(ctx, "failed to lock operator mfa factors", err, "platform_user_id", userID)
	}
	acct := s.operatorMfaAccount(actor)
	if actor.FromChallenge {
		claimed, err := mfaflow.SpendChallenge(ctx, acct, q)
		if err != nil {
			return none, nil, err
		}
		if !claimed {
			return none, nil, mfaflow.ErrChallengeSpent
		}
	}
	if actor.FromChallenge || !confirmed {
		// Checked before the lock, by operatorMfaActorFor or
		// confirmFactorChange; a factor added since, under another sign-in's
		// enroll challenge or another session's request, is seen here.
		factors, err := mfaflow.FactorsOf(ctx, acct, q)
		if err != nil {
			return none, nil, err
		}
		if factors.Any() {
			if actor.FromChallenge {
				return none, nil, mfaflow.ErrEnrollChallengeStale
			}
			return none, nil, errFactorChangeUnconfirmed
		}
	}
	id, err := uuid.NewV7()
	if err != nil {
		return none, nil, s.internalError(ctx, "failed to generate passkey id", err, "platform_user_id", userID)
	}
	row, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.PlatformUserWebauthnCredential, error) {
		return q.CreatePlatformUserWebauthnCredential(ctx, dbmodels.CreatePlatformUserWebauthnCredentialParams{
			ID:             id,
			PublicID:       publicID,
			PlatformUserID: actor.User.ID,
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
		if dberr.UniqueViolationConstraint(err) == "platform_user_webauthn_credentials_credential_id_key" {
			return none, nil, errPasskeyAlreadyRegistered
		}
		return none, nil, s.internalDBError(ctx, "failed to store passkey", err, "platform_user_id", userID)
	}
	// An authenticator set up but not yet confirmed may have been started
	// while the operator held nothing to prove, so it is not left to be
	// confirmed past this passkey without being asked for it.
	if err := q.DeleteUnconfirmedPlatformUserMfaTotp(ctx, actor.User.ID); err != nil {
		return none, nil, s.internalDBError(ctx, "failed to delete an unconfirmed mfa totp", err, "platform_user_id", userID)
	}
	unused, err := q.CountUnusedPlatformUserMfaRecoveryCodes(ctx, actor.User.ID)
	if err != nil {
		return none, nil, s.internalDBError(ctx, "failed to count mfa recovery codes", err, "platform_user_id", userID)
	}
	var codes []string
	if unused == 0 {
		codes, err = mfaflow.ReplaceRecoveryCodes(ctx, acct, q)
		if err != nil {
			return none, nil, err
		}
	}
	if err := acct.AuditChange(ctx, q, auditActionMfaPasskeyRegistered, factor); err != nil {
		return none, nil, s.internalDBError(ctx, "failed to write the passkey registration's audit entry", err, "platform_user_id", userID)
	}
	if actor.gavePassword() {
		if err := s.enablePasskeySignIn(ctx, q, acct, row.ID); err != nil {
			return none, nil, err
		}
	}
	// The first factor an enroll challenge adds finishes the owner's own
	// sign-in, so there is nobody to warn.
	if !actor.FromChallenge {
		if err := acct.NotifyChange(ctx, q, mfaflow.ChangePasskeyRegistered); err != nil {
			return none, nil, s.internalDBError(ctx, "failed to queue the mfa change notice", err, "platform_user_id", userID)
		}
	}
	if err := tx.Commit(); err != nil {
		return none, nil, s.internalDBError(ctx, "failed to commit passkey registration", err, "platform_user_id", userID)
	}
	return row, codes, nil
}

// beginPasskeyAssertion begins an assertion over the passkeys actor holds, and
// answers its request options. The second step of a sign-in and the
// confirmation of a signed-in operator's request are one kind of ceremony, so
// the finish of either is the same check over the same rows.
func (s *platformServer) beginPasskeyAssertion(ctx context.Context, actor operatorMfaActor) (string, error) {
	locked, err := mfaflow.Locked(ctx, s.operatorMfaAccount(actor))
	if err != nil {
		return "", err
	}
	if locked {
		return "", mfaflow.LockedError()
	}
	rp, err := s.relyingParty()
	if err != nil {
		return "", err
	}
	operator, err := s.passkeyOperator(ctx, rp, actor.User)
	if err != nil {
		return "", err
	}
	if len(operator.Credentials) == 0 {
		return "", passkeyNotRegisteredError()
	}
	options, ceremony, err := rp.BeginAuthentication(operator)
	if err != nil {
		return "", s.internalError(ctx, "failed to begin a passkey assertion", err, "platform_user_id", actor.User.ID.String())
	}
	if err := s.startCeremony(ctx, actor, tenantwebauthn.CeremonyAuthentication, ceremony); err != nil {
		return "", err
	}
	return string(options), nil
}

func (s *platformServer) BeginPasskeyVerification(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationRequest,
) (*publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationResponse, error) {
	actor, err := s.operatorFromChallenge(ctx, req.ChallengeToken, auth.AudiencePlatformMFAVerify)
	if err != nil {
		return nil, err
	}
	options, err := s.beginPasskeyAssertion(ctx, actor)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationResponse{RequestOptionsJson: options}, nil
}

func (s *platformServer) BeginPasskeyConfirmation(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceBeginPasskeyConfirmationRequest,
) (*publiraplatformv1.PlatformAuthServiceBeginPasskeyConfirmationResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	options, err := s.beginPasskeyAssertion(ctx, actor)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceBeginPasskeyConfirmationResponse{RequestOptionsJson: options}, nil
}

func (s *platformServer) FinishPasskeyVerification(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceFinishPasskeyVerificationRequest,
) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyVerificationResponse, error) {
	actor, err := s.operatorFromChallenge(ctx, req.ChallengeToken, auth.AudiencePlatformMFAVerify)
	if err != nil {
		auth.AuditEvent(ctx, "platform_mfa_verify", "failure", "", "", "invalid_challenge")
		return nil, err
	}
	acct := s.operatorMfaAccount(actor)
	used, err := s.checkPasskeyAssertion(ctx, actor, req.CredentialJson)
	if err != nil {
		if reason, ok := refusedFor(err); ok {
			acct.Audit(ctx, operatorMfaAuditActions.Verified, auditlog.OutcomeFailure, reason)
			acct.LogVerification(ctx, auditlog.OutcomeFailure, reason)
		}
		return nil, refusalAnswer(err)
	}

	var change func(q dbmodels.Querier) error
	if actor.gavePassword() && !passkeySignsInAlone(used, actor.User) {
		change = func(q dbmodels.Querier) error { return s.enablePasskeySignIn(ctx, q, acct, used.ID) }
	}
	verification, err := mfaflow.CompleteVerificationWith(ctx, acct, mfaflow.FactorPasskey, change)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceFinishPasskeyVerificationResponse{
		User:                   verification.User,
		AccessToken:            verification.AccessToken,
		RemainingRecoveryCodes: verification.RemainingRecoveryCodes,
	}, nil
}

// passkeySignsInAlone is whether the operator's current password has been given
// beside the passkey.
func passkeySignsInAlone(passkey dbmodels.PlatformUserWebauthnCredential, user dbmodels.PlatformUser) bool {
	return passkey.SignInCredentialsVersion.Valid && passkey.SignInCredentialsVersion.Int32 == user.CredentialsVersion
}

// enablePasskeySignIn lets the passkey sign its operator in alone, and records
// that it does, for an operator who gave the password. One who signed in with a
// provider did not, and the passkey would outlast the provider account the
// organization closes. q is the transaction that spends the challenge.
func (s *platformServer) enablePasskeySignIn(ctx context.Context, q dbmodels.Querier, acct operatorMfaAccount, id uuid.UUID) error {
	user := acct.actor.User
	enabled, err := q.EnablePlatformUserWebauthnCredentialSignIn(ctx, dbmodels.EnablePlatformUserWebauthnCredentialSignInParams{
		CredentialsVersion: user.CredentialsVersion,
		ID:                 id,
	})
	if err != nil {
		return s.internalDBError(ctx, "failed to enable the passkey's sign-in", err, "platform_user_id", user.ID.String())
	}
	if enabled == 0 {
		return nil
	}
	if err := acct.AuditChange(ctx, q, auditActionPasskeySignInEnabled, ""); err != nil {
		return s.internalDBError(ctx, "failed to write the audit entry of a passkey's sign-in", err, "platform_user_id", user.ID.String())
	}
	return nil
}

// refusedFor is the reason err refuses for, and false for an error that refuses
// nothing, such as a database that could not answer.
func refusedFor(err error) (reason string, ok bool) {
	var r *refusal
	if errors.As(err, &r) {
		return r.reason, true
	}
	return "", false
}

// checkPasskeyAssertion decides whether an assertion made over a ceremony the
// operator began proves one of their passkeys, as mfaflow.CheckCode decides for
// a code, and answers the passkey that made it. It spends the ceremony, moves
// the passkey's counter on, and owns the failure counter and the lock: a
// refusal here has already been counted. A refusal carries its reason for the
// audit trail, as refused gives it.
func (s *platformServer) checkPasskeyAssertion(ctx context.Context, actor operatorMfaActor, credentialJSON string) (dbmodels.PlatformUserWebauthnCredential, error) {
	var none dbmodels.PlatformUserWebauthnCredential
	locked, err := mfaflow.Locked(ctx, s.operatorMfaAccount(actor))
	if err != nil {
		return none, err
	}
	if locked {
		return none, refused("locked", mfaflow.LockedError())
	}
	if strings.TrimSpace(credentialJSON) == "" {
		return none, passkeyCredentialRequiredError()
	}
	rp, err := s.relyingParty()
	if err != nil {
		return none, err
	}
	parsed, challenge, err := tenantwebauthn.ParseAssertion([]byte(credentialJSON))
	if err != nil {
		return none, refused("credential_malformed", passkeyRefusedError())
	}
	ceremony, found, err := s.spendCeremony(ctx, actor, tenantwebauthn.CeremonyAuthentication, challenge)
	if err != nil {
		return none, err
	}
	if !found {
		return none, refused("ceremony_unknown", passkeyRefusedError())
	}
	return s.verifyPasskeyAssertion(ctx, actor, rp, ceremony, parsed)
}

// verifyPasskeyAssertion verifies an assertion against the ceremony it spent
// and the passkeys actor holds, and answers what checkPasskeyAssertion does.
func (s *platformServer) verifyPasskeyAssertion(
	ctx context.Context,
	actor operatorMfaActor,
	rp *tenantwebauthn.RelyingParty,
	ceremony tenantwebauthn.Ceremony,
	parsed *protocol.ParsedCredentialAssertionData,
) (dbmodels.PlatformUserWebauthnCredential, error) {
	var none dbmodels.PlatformUserWebauthnCredential
	operator, err := s.passkeyOperator(ctx, rp, actor.User)
	if err != nil {
		return none, err
	}
	credential, err := rp.FinishAuthentication(operator, ceremony, parsed)
	switch {
	case errors.Is(err, tenantwebauthn.ErrSignCountRegressed):
		return none, s.refusePasskeyAssertion(ctx, actor, "sign_count_regressed")
	case errors.Is(err, tenantwebauthn.ErrCeremonyMismatch):
		return none, s.refusePasskeyAssertion(ctx, actor, "ceremony_expired")
	case err != nil:
		return none, s.refusePasskeyAssertion(ctx, actor, "assertion_invalid")
	}

	var used dbmodels.PlatformUserWebauthnCredential
	for _, row := range operator.Credentials {
		if bytes.Equal(row.CredentialID, credential.ID) {
			used = row
			break
		}
	}
	claimed, err := s.queriesFor(ctx).MarkPlatformUserWebauthnCredentialUsed(ctx, dbmodels.MarkPlatformUserWebauthnCredentialUsedParams{
		ID:        used.ID,
		SignCount: int64(credential.Authenticator.SignCount),
		BackedUp:  credential.Flags.BackupState,
	})
	if err != nil {
		return none, s.internalDBError(ctx, "failed to mark passkey used", err, "platform_user_id", actor.User.ID.String())
	}
	// The counter moved on between the read above and this write, so another
	// assertion with the same counter was accepted first.
	if claimed == 0 {
		return none, s.refusePasskeyAssertion(ctx, actor, "sign_count_regressed")
	}
	if err := mfaflow.ResetFailures(ctx, s.operatorMfaAccount(actor)); err != nil {
		return none, err
	}
	return used, nil
}

// refusePasskeyAssertion counts a refused assertion toward the lock a wrong
// code counts toward, and answers the refusal: the lock, when this was the
// attempt that started it.
//
// Only an assertion checked against a ceremony that was open is counted. One
// that does not parse, or names a challenge with no open ceremony, could never
// have proved anything, so it guesses nothing; it is also what a ceremony spent
// or dropped in another tab looks like, and counting it would lock out an owner
// whose every assertion was genuine.
func (s *platformServer) refusePasskeyAssertion(ctx context.Context, actor operatorMfaActor, reason string) error {
	reason, err := mfaflow.Refuse(ctx, s.operatorMfaAccount(actor), reason, passkeyRefusedError())
	if reason == "" {
		return err
	}
	return refused(reason, err)
}

// BeginPasskeyLogin begins a sign-in that names no operator. It charges
// nothing: nothing is verified until the finish, and a sign-in page begins one
// for the browser's autofill before anyone has chosen a passkey.
func (s *platformServer) BeginPasskeyLogin(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginRequest,
) (*publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginResponse, error) {
	rp, err := s.relyingParty()
	if err != nil {
		return nil, err
	}
	if err := s.refusePasswordSignIn(ctx); err != nil {
		return nil, refusalAnswer(err)
	}
	options, ceremony, err := rp.BeginDiscoverableAuthentication()
	if err != nil {
		return nil, s.internalError(ctx, "failed to begin a passkey sign-in", err)
	}
	if err := s.startSignInCeremony(ctx, ceremony); err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginResponse{RequestOptionsJson: string(options)}, nil
}

// startSignInCeremony keeps the server's half of a sign-in until its finish,
// under the origin's lock, as startCeremony does under an operator's.
func (s *platformServer) startSignInCeremony(ctx context.Context, ceremony tenantwebauthn.Ceremony) error {
	source := sha256.Sum256([]byte(clientip.RateKeyFromContext(ctx)))
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin passkey sign-in ceremony transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	if err := q.LockPlatformSignInCeremonies(ctx, source[:]); err != nil {
		return s.internalDBError(ctx, "failed to lock passkey sign-in ceremonies", err)
	}
	if err := q.StartPlatformSignInCeremony(ctx, dbmodels.StartPlatformSignInCeremonyParams{
		MaxOpen:      signInOpenCeremonies,
		Challenge:    ceremony.Challenge,
		RpID:         ceremony.RPID,
		ExpiresAt:    ceremony.ExpiresAt,
		SourceDigest: source[:],
	}); err != nil {
		return s.internalDBError(ctx, "failed to store the passkey sign-in ceremony", err)
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit the passkey sign-in ceremony", err)
	}
	return nil
}

// FinishPasskeyLogin signs in the operator whose passkey made the assertion.
// The ceremony is spent before the assertion is verified, so a refused one
// cannot be presented again.
func (s *platformServer) FinishPasskeyLogin(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginRequest,
) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginResponse, error) {
	var actor operatorMfaActor
	// fail logs every refusal, and files the ones past the point where the
	// operator is held to account for them in that operator's own record.
	filed := false
	fail := func(err error) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginResponse, error) {
		auth.AuditEvent(ctx, "platform_passkey_login", "failure", "", actor.User.PublicID, refusalReason(err))
		if reason, ok := refusedFor(err); ok && filed {
			s.operatorMfaAccount(actor).Audit(ctx, auditActionPasskeySignedIn, auditlog.OutcomeFailure, reason)
		}
		return nil, refusalAnswer(err)
	}
	rp, err := s.relyingParty()
	if err != nil {
		return fail(refused("passkeys_not_configured", err))
	}
	if err := s.refusePasswordSignIn(ctx); err != nil {
		return fail(err)
	}
	if strings.TrimSpace(req.CredentialJson) == "" {
		return fail(refused("invalid_input", passkeyCredentialRequiredError()))
	}
	attempt, err := s.login.BeginFromSource(ctx)
	if err != nil {
		return fail(refused("rate_limited", err))
	}
	parsed, challenge, err := tenantwebauthn.ParseAssertion([]byte(req.CredentialJson))
	if err != nil {
		return fail(refused("credential_malformed", passkeyRefusedError()))
	}
	row, err := s.queriesFor(ctx).SpendPlatformSignInCeremony(ctx, challenge)
	if errors.Is(err, sql.ErrNoRows) {
		return fail(refused("ceremony_unknown", passkeyRefusedError()))
	}
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to spend the passkey sign-in ceremony", err))
	}

	if actor, err = s.passkeySignInActor(ctx, rp, parsed); err != nil {
		return fail(err)
	}
	filed = true
	acct := s.operatorMfaAccount(actor)
	locked, err := mfaflow.Locked(ctx, acct)
	if err != nil {
		return fail(err)
	}
	if locked {
		return fail(refused("locked", mfaflow.LockedError()))
	}
	used, err := s.verifyPasskeyAssertion(ctx, actor, rp, storedCeremony(row), parsed)
	if err != nil {
		return fail(err)
	}
	attempt.Verified(ctx)
	if !passkeySignsInAlone(used, actor.User) {
		return fail(refused("sign_in_not_enabled", passkeySignInNotEnabledError()))
	}
	if err := acct.AuditChange(ctx, s.queriesFor(ctx), auditActionPasskeySignedIn, ""); err != nil {
		return fail(s.internalDBError(ctx, "failed to write the passkey sign-in's audit entry", err, "platform_user_id", actor.User.ID.String()))
	}
	user, accessToken, err := acct.IssueSession(ctx)
	if err != nil {
		return fail(err)
	}
	auth.AuditEvent(ctx, "platform_passkey_login", "success", "", actor.User.PublicID, "token_issued")
	return &publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginResponse{User: user, AccessToken: accessToken}, nil
}

// passkeySignInActor is the operator the passkey of an assertion belongs to,
// before the assertion is verified. Every operator who may not sign in is
// refused as a passkey nobody registered is, and none of those refusals counts
// toward a lock: they are decided by what the assertion names, not by what it
// proves. The actor a refusal comes with names the operator where one was
// found.
func (s *platformServer) passkeySignInActor(
	ctx context.Context,
	rp *tenantwebauthn.RelyingParty,
	parsed *protocol.ParsedCredentialAssertionData,
) (operatorMfaActor, error) {
	q := s.queriesFor(ctx)
	stored, err := q.GetPlatformUserWebauthnCredentialForSignIn(ctx, dbmodels.GetPlatformUserWebauthnCredentialForSignInParams{
		CredentialID: parsed.RawID,
		RpID:         rp.ID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return operatorMfaActor{}, refused("credential_unknown", passkeyRefusedError())
	}
	if err != nil {
		return operatorMfaActor{}, s.internalDBError(ctx, "failed to get the passkey of a sign-in", err)
	}
	user, err := q.GetPlatformUserByID(ctx, stored.PlatformUserID)
	if err != nil {
		return operatorMfaActor{}, s.internalDBError(ctx, "failed to get the operator of a passkey", err, "platform_user_id", stored.PlatformUserID.String())
	}
	actor := operatorMfaActor{User: user}
	// Only the handle says which account the authenticator holds the passkey
	// for, and the verification takes an assertion that leaves it out.
	if !bytes.Equal(parsed.Response.UserHandle, tenantwebauthn.UserHandle(user.PublicID)) {
		return actor, refused("user_handle_mismatch", passkeyRefusedError())
	}
	if user.Status != "active" {
		return actor, refused("user_inactive", passkeyRefusedError())
	}
	roles, err := s.platformRoles(ctx, q, user.ID)
	if err != nil {
		return actor, err
	}
	actor.Role = auth.ResolvePlatformRole(roles)
	if !auth.IsPlatformRole(actor.Role) {
		return actor, refused("no_platform_role", passkeyRefusedError())
	}
	return actor, nil
}

func (s *platformServer) ListPasskeys(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceListPasskeysRequest,
) (*publiraplatformv1.PlatformAuthServiceListPasskeysResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	rp, err := s.relyingParty()
	if err != nil {
		return nil, err
	}
	operator, err := s.passkeyOperator(ctx, rp, actor.User)
	if err != nil {
		return nil, err
	}
	passkeys := make([]*publiraplatformv1.Passkey, 0, len(operator.Credentials))
	for _, row := range operator.Credentials {
		passkeys = append(passkeys, passkeyProto(row))
	}
	return &publiraplatformv1.PlatformAuthServiceListPasskeysResponse{Passkeys: passkeys}, nil
}

// ownPasskey reads the passkey publicID names among the ones the operator holds
// for rp. Another operator's passkey, or one registered for another relying
// party ID, is not found.
func (s *platformServer) ownPasskey(ctx context.Context, q dbmodels.Querier, rp *tenantwebauthn.RelyingParty, userID uuid.UUID, publicID string) (dbmodels.PlatformUserWebauthnCredential, error) {
	publicID = strings.TrimSpace(publicID)
	if !publicid.Valid(publicID) {
		return dbmodels.PlatformUserWebauthnCredential{}, passkeyNotFoundError()
	}
	row, err := q.GetPlatformUserWebauthnCredentialByPublicID(ctx, dbmodels.GetPlatformUserWebauthnCredentialByPublicIDParams{
		PlatformUserID: userID,
		RpID:           rp.ID,
		PublicID:       publicID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformUserWebauthnCredential{}, passkeyNotFoundError()
	}
	if err != nil {
		return dbmodels.PlatformUserWebauthnCredential{}, s.internalDBError(ctx, "failed to get passkey", err, "platform_user_id", userID.String())
	}
	return row, nil
}

func (s *platformServer) RenamePasskey(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceRenamePasskeyRequest,
) (*publiraplatformv1.PlatformAuthServiceRenamePasskeyResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	rp, err := s.relyingParty()
	if err != nil {
		return nil, err
	}
	name, err := normalizePasskeyName(req.Name)
	if err != nil {
		return nil, err
	}
	acct := s.operatorMfaAccount(actor)
	var renamed dbmodels.PlatformUserWebauthnCredential
	err = acct.InTx(ctx, func(q dbmodels.Querier) error {
		row, err := s.ownPasskey(ctx, q, rp, actor.User.ID, req.Id)
		if err != nil {
			return err
		}
		if row.Name == name {
			renamed = row
			return nil
		}
		renamed, err = q.RenamePlatformUserWebauthnCredential(ctx, dbmodels.RenamePlatformUserWebauthnCredentialParams{ID: row.ID, Name: name})
		if errors.Is(err, sql.ErrNoRows) {
			return passkeyNotFoundError()
		}
		if err != nil {
			return s.internalDBError(ctx, "failed to rename passkey", err, "platform_user_id", actor.User.ID.String())
		}
		if err := acct.AuditChange(ctx, q, auditActionMfaPasskeyRenamed, ""); err != nil {
			return s.internalDBError(ctx, "failed to write the passkey rename's audit entry", err, "platform_user_id", actor.User.ID.String())
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceRenamePasskeyResponse{Passkey: passkeyProto(renamed)}, nil
}

func (s *platformServer) DeletePasskey(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceDeletePasskeyRequest,
) (*publiraplatformv1.PlatformAuthServiceDeletePasskeyResponse, error) {
	actor, err := s.operatorFromSession(ctx)
	if err != nil {
		return nil, err
	}
	rp, err := s.relyingParty()
	if err != nil {
		return nil, err
	}
	row, err := s.ownPasskey(ctx, s.queriesFor(ctx), rp, actor.User.ID, req.Id)
	if err != nil {
		return nil, err
	}
	required, err := s.operatorMfaRequired(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, err
	}
	// The passkey is one of the operator's factors, so there is always one to
	// prove; the passkey itself is proof enough.
	_, factor, err := s.confirmFactorChange(ctx, actor, auditActionMfaPasskeyRemoved, req.Confirmation)
	if err != nil {
		return nil, err
	}

	acct := s.operatorMfaAccount(actor)
	err = acct.InTx(ctx, func(q dbmodels.Querier) error {
		return s.deletePasskey(ctx, acct, q, row.ID, required, factor)
	})
	if errors.Is(err, mfaflow.ErrLastRequiredFactor) {
		acct.Audit(ctx, auditActionMfaPasskeyRemoved, auditlog.OutcomeFailure, mfaflow.ReasonLastRequiredFactor)
		return nil, mfaflow.LastRequiredFactorError()
	}
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformAuthServiceDeletePasskeyResponse{}, nil
}

// deletePasskey removes one passkey on q, and with the operator's last second
// factor the recovery codes that stood in for it, unless required keeps the
// operator from going without one. q's transaction holds the operator's
// factors, so two removals racing over the last two cannot both find the other
// still there, and a factor added meanwhile is seen before the codes go.
func (s *platformServer) deletePasskey(ctx context.Context, acct operatorMfaAccount, q dbmodels.Querier, id uuid.UUID, required bool, factor string) error {
	userID := acct.actor.User.ID.String()
	deleted, err := q.DeletePlatformUserWebauthnCredential(ctx, id)
	if err != nil {
		return s.internalDBError(ctx, "failed to delete passkey", err, "platform_user_id", userID)
	}
	if deleted == 0 {
		return passkeyNotFoundError()
	}
	factors, err := mfaflow.FactorsOf(ctx, acct, q)
	if err != nil {
		return err
	}
	if !factors.Any() {
		if required {
			return mfaflow.ErrLastRequiredFactor
		}
		if err := acct.ReleaseRecoveryCodes(ctx, q); err != nil {
			return s.internalDBError(ctx, "failed to delete mfa recovery codes", err, "platform_user_id", userID)
		}
	}
	if err := acct.AuditChange(ctx, q, auditActionMfaPasskeyRemoved, factor); err != nil {
		return s.internalDBError(ctx, "failed to write the passkey removal's audit entry", err, "platform_user_id", userID)
	}
	if err := acct.NotifyChange(ctx, q, mfaflow.ChangePasskeyRemoved); err != nil {
		return s.internalDBError(ctx, "failed to queue the mfa change notice", err, "platform_user_id", userID)
	}
	return nil
}
