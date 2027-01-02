package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/credentialflow"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/platformsignin"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/signin"
)

// The actions an operator's provider accounts write to platform_audit_logs,
// each with the provider as its reason.
const (
	auditActionIdentitySignedIn = "operator_identity_signed_in"
	auditActionIdentityLinked   = "operator_identity_linked"
	auditActionIdentityUnlinked = "operator_identity_unlinked"
)

var errPlatformNonceReplayed = errors.New("the nonce was used already")

func identityProviderToProto(provider string) publiratypesv1.IdentityProvider {
	switch provider {
	case signin.ProviderGoogle:
		return publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE
	case signin.ProviderMicrosoft:
		return publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT
	default:
		return publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_UNSPECIFIED
	}
}

func identityProviderFromProto(provider publiratypesv1.IdentityProvider, field string) (string, error) {
	switch provider {
	case publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE:
		return signin.ProviderGoogle, nil
	case publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT:
		return signin.ProviderMicrosoft, nil
	default:
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("provider must be google or microsoft"), field)
	}
}

// refusal is an answer to the caller, with the reason the audit trail records
// for it.
type refusal struct {
	reason string
	err    error
}

func (r *refusal) Error() string { return r.err.Error() }

func (r *refusal) Unwrap() error { return r.err }

func refused(reason string, err error) error {
	return &refusal{reason: reason, err: err}
}

func refusalReason(err error) string {
	var r *refusal
	if errors.As(err, &r) {
		return r.reason
	}
	return "internal_error"
}

// refusalAnswer is what the caller is told of err.
func refusalAnswer(err error) error {
	var r *refusal
	if errors.As(err, &r) {
		return r.err
	}
	return err
}

// providerAccount is the provider account a verified ID token proves.
type providerAccount struct {
	provider string
	claims   signin.Claims
	// field is the request field the token was read from, and empty for a
	// request that carries no session.
	field string
	// mfaAccepted says the console accepts the second factor the provider asked
	// for in place of its own.
	mfaAccepted bool
}

// verifyProviderAccount checks token against the platform's client for its
// provider, without writing anything. field is the request field it was read
// from. Where the request carries a session, a token that does not verify is a
// violation of that field rather than unauthenticated: the console drops a
// session it gets unauthenticated for.
func (s *platformServer) verifyProviderAccount(ctx context.Context, token *publiraplatformv1.PlatformAuthServiceIdToken, field string, hasSession bool) (providerAccount, error) {
	provider, err := identityProviderFromProto(token.GetProvider(), field+".provider")
	if err != nil {
		return providerAccount{}, refused("invalid_provider", err)
	}
	rawToken, nonce := strings.TrimSpace(token.GetIdToken()), token.GetNonce()
	if rawToken == "" || strings.TrimSpace(nonce) == "" {
		return providerAccount{}, refused("invalid_input", connect.NewError(connect.CodeInvalidArgument, field+".id_token and "+field+".nonce are required"))
	}
	config, err := platformsignin.Get(ctx, s.queriesFor(ctx))
	if err != nil {
		return providerAccount{}, s.internalDBError(ctx, "failed to read the platform sign-in settings", err)
	}
	claims, err := platformsignin.Verify(ctx, s.idTokens, config, provider, rawToken, nonce)
	switch {
	case errors.Is(err, signin.ErrNoClient):
		return providerAccount{}, refused("provider_not_registered", connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err))
	case errors.Is(err, signin.ErrKeysUnavailable):
		return providerAccount{}, refused("provider_keys_unavailable", connect.NewError(connect.CodeUnavailable, "the provider cannot be reached"))
	case err != nil && hasSession:
		return providerAccount{}, refused("invalid_token", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid ID token"), field+".id_token"))
	case err != nil:
		return providerAccount{}, refused("invalid_token", connect.NewError(connect.CodeUnauthenticated, "invalid ID token"))
	}
	account := providerAccount{provider: provider, claims: claims, mfaAccepted: config.ProviderMfaAccepted}
	if hasSession {
		account.field = field
	}
	return account, nil
}

// spendProviderNonce records the nonce of a verified token as used on q, and
// refuses one that was used already. It is recorded as the token carries it,
// since the client may send either that value or the one it is the hash of.
func (s *platformServer) spendProviderNonce(ctx context.Context, q dbmodels.Querier, account providerAccount) error {
	spent, err := q.SpendPlatformSignInNonce(ctx, dbmodels.SpendPlatformSignInNonceParams{
		NonceHash: signin.HashNonce(account.claims.Nonce),
		ExpiresAt: account.claims.AcceptedUntil,
	})
	switch {
	case err != nil:
		return s.internalDBError(ctx, "failed to spend the sign-in nonce", err)
	case spent == 1:
		return nil
	case account.field != "":
		return refused("nonce_replayed", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errPlatformNonceReplayed, account.field+".nonce"))
	default:
		return refused("nonce_replayed", connect.NewError(connect.CodeUnauthenticated, errPlatformNonceReplayed.Error()))
	}
}

// linkProviderAccount links account to operator on q, whose transaction holds
// the operator's row, and spends the token's nonce.
func (s *platformServer) linkProviderAccount(ctx context.Context, q dbmodels.Querier, operator dbmodels.PlatformUser, account providerAccount) (dbmodels.PlatformUserIdentity, error) {
	linked, err := q.ListPlatformUserIdentities(ctx, operator.ID)
	if err != nil {
		return dbmodels.PlatformUserIdentity{}, s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", operator.ID.String())
	}
	if identityOf(linked, account.provider) != nil {
		return dbmodels.PlatformUserIdentity{}, refused("provider_already_linked", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("an account of this provider is linked already"), rpcerrors.ReasonProviderAlreadyLinked))
	}
	_, err = q.GetPlatformUserIdentityByProviderSubject(ctx, dbmodels.GetPlatformUserIdentityByProviderSubjectParams{
		Provider: account.provider,
		Subject:  account.claims.Subject,
	})
	if err == nil {
		return dbmodels.PlatformUserIdentity{}, refused("linked_to_another_operator", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the provider account signs in to another operator"), rpcerrors.ReasonIdentityLinkedToAnotherAccount))
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformUserIdentity{}, s.internalDBError(ctx, "failed to read the provider account's link", err)
	}
	// Spent after the refusals above, so a refused token can be sent again.
	if err := s.spendProviderNonce(ctx, q, account); err != nil {
		return dbmodels.PlatformUserIdentity{}, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return dbmodels.PlatformUserIdentity{}, s.internalError(ctx, "failed to generate an identity id", err)
	}
	identity, err := q.CreatePlatformUserIdentity(ctx, dbmodels.CreatePlatformUserIdentityParams{
		ID:             id,
		PlatformUserID: operator.ID,
		Provider:       account.provider,
		Subject:        account.claims.Subject,
		EmailAtLink:    account.claims.Email,
	})
	if dberr.IsUniqueViolation(err) {
		return dbmodels.PlatformUserIdentity{}, refused("concurrent_link", connect.NewError(connect.CodeAborted, "another request is linking this provider account"))
	}
	if err != nil {
		return dbmodels.PlatformUserIdentity{}, s.internalDBError(ctx, "failed to link the identity", err, "platform_user_id", operator.ID.String())
	}
	return identity, nil
}

func identityOf(identities []dbmodels.PlatformUserIdentity, provider string) *dbmodels.PlatformUserIdentity {
	for i := range identities {
		if identities[i].Provider == provider {
			return &identities[i]
		}
	}
	return nil
}

func linkedIdentityToProto(identity dbmodels.PlatformUserIdentity) *publiraplatformv1.PlatformAuthServiceLinkedIdentity {
	return &publiraplatformv1.PlatformAuthServiceLinkedIdentity{
		Provider: identityProviderToProto(identity.Provider),
		Email:    identity.EmailAtLink,
		LinkedAt: apitime.Format(identity.CreatedAt),
	}
}

func hasPassword(operator dbmodels.PlatformUser) bool {
	return credentialflow.PlatformAccount(operator).PasswordHash.Valid
}

// awaitsSignInSetup reports whether operator has never been given a way to
// sign in, which is what lets a mailed link set up a provider account.
func (s *platformServer) awaitsSignInSetup(ctx context.Context, q dbmodels.Querier, operator dbmodels.PlatformUser) (bool, error) {
	if hasPassword(operator) {
		return false, nil
	}
	identities, err := q.ListPlatformUserIdentities(ctx, operator.ID)
	if err != nil {
		return false, s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", operator.ID.String())
	}
	return len(identities) == 0, nil
}

// passwordSignInDisabled reports whether a Super admin turned the password
// sign-in off.
func (s *platformServer) passwordSignInDisabled(ctx context.Context, q dbmodels.Querier) (bool, error) {
	config, err := platformsignin.Get(ctx, q)
	if err != nil {
		return false, s.internalDBError(ctx, "failed to read the platform sign-in settings", err)
	}
	return config.PasswordSignInDisabled, nil
}

// refusePasswordSignIn refuses every sign-in with a password while the
// password sign-in is off.
func (s *platformServer) refusePasswordSignIn(ctx context.Context) error {
	disabled, err := s.passwordSignInDisabled(ctx, s.queriesFor(ctx))
	if err != nil {
		return err
	}
	if disabled {
		return refused("password_sign_in_disabled", passwordSignInDisabledError())
	}
	return nil
}

func passwordSignInDisabledError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
		errors.New("the password sign-in is turned off"), rpcerrors.ReasonPasswordSignInDisabled)
}

func (s *platformServer) ListSignInProviders(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceListSignInProvidersRequest,
) (*publiraplatformv1.PlatformAuthServiceListSignInProvidersResponse, error) {
	config, err := platformsignin.Get(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the platform sign-in settings", err)
	}
	resp := &publiraplatformv1.PlatformAuthServiceListSignInProvidersResponse{PasswordSignInDisabled: config.PasswordSignInDisabled}
	if config.GoogleClientID.Valid {
		resp.Providers = append(resp.Providers, &publiraplatformv1.PlatformAuthServiceSignInProvider{
			Provider: publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE,
			ClientId: config.GoogleClientID.String,
		})
	}
	if config.MicrosoftClientID.Valid {
		resp.Providers = append(resp.Providers, &publiraplatformv1.PlatformAuthServiceSignInProvider{
			Provider:    publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT,
			ClientId:    config.MicrosoftClientID.String,
			DirectoryId: config.MicrosoftDirectoryID.String,
		})
	}
	return resp, nil
}

// LoginWithIdToken signs in the operator the token's provider account is linked
// to, and no one else.
func (s *platformServer) LoginWithIdToken(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceLoginWithIdTokenRequest,
) (*publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse, error) {
	const action = "platform_login_with_id_token"
	operatorID := ""
	fail := func(err error) (*publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse, error) {
		auth.AuditEvent(ctx, action, "failure", "", operatorID, refusalReason(err))
		return nil, refusalAnswer(err)
	}
	account, err := s.verifyProviderAccount(ctx, req.GetIdentity(), "identity", false)
	if err != nil {
		return fail(err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin id token sign-in transaction", err))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The answer to every account that may not sign in, so that a suspended
	// operator is told no more here than Login tells them.
	notLinked := func(reason string) error {
		return refused(reason, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("no operator signs in with this provider account"), rpcerrors.ReasonIdentityNotLinked))
	}
	identity, err := txq.GetPlatformUserIdentityByProviderSubject(ctx, dbmodels.GetPlatformUserIdentityByProviderSubjectParams{
		Provider: account.provider,
		Subject:  account.claims.Subject,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return fail(notLinked("not_linked"))
	}
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to read the provider account's link", err))
	}
	operator, err := txq.GetPlatformUserByIDForUpdate(ctx, identity.PlatformUserID)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to lock the operator for an id token sign-in", err, "platform_user_id", identity.PlatformUserID.String()))
	}
	operatorID = operator.PublicID
	if operator.Status != "active" {
		return fail(notLinked("user_inactive"))
	}
	roles, err := s.platformRoles(ctx, txq, operator.ID)
	if err != nil {
		return fail(err)
	}
	role := auth.ResolvePlatformRole(roles)
	if !auth.IsPlatformRole(role) {
		return fail(notLinked("no_role"))
	}
	if err := s.spendProviderNonce(ctx, txq, account); err != nil {
		return fail(err)
	}
	owed := publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED
	var methods []publiratypesv1.MfaMethod
	if !account.mfaAccepted {
		if owed, methods, err = s.operatorMfaChallengeKindFor(ctx, txq, operator); err != nil {
			return fail(err)
		}
	}
	if owed != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED {
		if req.GetAcceptsMfaChallenge() {
			challenge, err := s.operatorMfaChallengeFor(ctx, operator, owed, methods, identity.ID.String())
			if err != nil {
				return fail(err)
			}
			if err := tx.Commit(); err != nil {
				return fail(s.internalDBError(ctx, "failed to commit id token sign-in", err, "platform_user_id", operator.ID.String()))
			}
			auth.AuditEvent(ctx, action, "success", "", operatorID, "mfa_challenge_issued")
			return &publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse{MfaChallenge: challenge}, nil
		}
		// The console of the release before reads an answer without a session as
		// a failure, so it is still let in.
		s.logger.WarnContext(ctx, "signed in to the Platform Console without the second factor the operator owes, because web-platform is of a release that cannot ask for it after a provider sign-in",
			"platform_user_id", operator.ID.String(), "provider", account.provider)
	}
	acct := s.operatorMfaAccount(operatorMfaActor{User: operator, Role: role})
	if err := acct.AuditChange(ctx, txq, auditActionIdentitySignedIn, account.provider); err != nil {
		return fail(s.internalDBError(ctx, "failed to write the operator audit entry", err, "platform_user_id", operator.ID.String()))
	}
	user, accessToken, err := acct.IssueSession(ctx)
	if err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit id token sign-in", err, "platform_user_id", operator.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", "", operatorID, "token_issued")
	return &publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse{User: user, AccessToken: accessToken}, nil
}

// SetUpSignInWithIdToken spends the link mailed to an operator who was just
// added on linking a provider account, in place of setting a password.
func (s *platformServer) SetUpSignInWithIdToken(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenRequest,
) (*publiraplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenResponse, error) {
	const action = "platform_sign_in_setup"
	operatorID := ""
	fail := func(err error) (*publiraplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenResponse, error) {
		auth.AuditEvent(ctx, action, "failure", "", operatorID, refusalReason(err))
		return nil, refusalAnswer(err)
	}
	token := strings.TrimSpace(req.GetToken())
	if token == "" {
		return fail(refused("invalid_input", connect.NewError(connect.CodeInvalidArgument, "token is required")))
	}
	linkUsed := func() error {
		return refused("token_used", connect.NewError(connect.CodeFailedPrecondition, "the link was used already"))
	}
	readLink := func(q dbmodels.Querier) (dbmodels.PlatformUserPasswordResetToken, error) {
		link, err := q.GetPlatformUserPasswordResetTokenByHash(ctx, auth.HashToken(token))
		switch {
		case errors.Is(err, sql.ErrNoRows):
			return link, refused("token_not_found", credentialflow.PasswordResetNotFoundError())
		case err != nil:
			return link, s.internalDBError(ctx, "failed to get password reset token", err)
		case link.CompletedAt.Valid:
			return link, linkUsed()
		case !link.ExpiresAt.After(time.Now()):
			return link, refused("token_expired", connect.NewError(connect.CodeFailedPrecondition, "the link has expired"))
		}
		return link, nil
	}
	link, err := readLink(s.queriesFor(ctx))
	if err != nil {
		return fail(err)
	}
	account, err := s.verifyProviderAccount(ctx, req.GetIdentity(), "identity", false)
	if err != nil {
		return fail(err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin sign-in setup transaction", err))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The account before the link, the order ConfirmPasswordReset takes them
	// in.
	operator, err := txq.GetPlatformUserByIDForUpdate(ctx, link.PlatformUserID)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to lock the operator for a sign-in setup", err, "platform_user_id", link.PlatformUserID.String()))
	}
	operatorID = operator.PublicID
	claimed, err := txq.ClaimPlatformUserPasswordResetToken(ctx, link.ID)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to claim password reset token", err, "token_id", link.ID.String()))
	}
	if claimed == 0 {
		// Spent or withdrawn since it was read; reading it again tells which.
		if _, err := readLink(txq); err != nil {
			return fail(err)
		}
		return fail(linkUsed())
	}
	awaits, err := s.awaitsSignInSetup(ctx, txq, operator)
	if err != nil {
		return fail(err)
	}
	if !awaits {
		return fail(refused("already_set_up", connect.NewError(connect.CodeFailedPrecondition, "the operator already has a way to sign in")))
	}
	if _, err := s.linkProviderAccount(ctx, txq, operator, account); err != nil {
		return fail(err)
	}
	roles, err := s.platformRoles(ctx, txq, operator.ID)
	if err != nil {
		return fail(err)
	}
	if err := s.writeOperatorEntry(ctx, txq, platformActor{UserID: operator.ID, Role: auth.ResolvePlatformRole(roles)}, auditActionIdentityLinked, operator.ID, account.provider); err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit sign-in setup", err, "platform_user_id", operator.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", "", operatorID, account.provider)
	return &publiraplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenResponse{}, nil
}

func (s *platformServer) ListMyIdentities(
	ctx context.Context,
	_ *publiraplatformv1.PlatformAuthServiceListMyIdentitiesRequest,
) (*publiraplatformv1.PlatformAuthServiceListMyIdentitiesResponse, error) {
	operator, _, _, err := s.verifyPlatformSession(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	identities, err := s.queriesFor(ctx).ListPlatformUserIdentities(ctx, operator.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", operator.ID.String())
	}
	resp := &publiraplatformv1.PlatformAuthServiceListMyIdentitiesResponse{HasPassword: hasPassword(operator)}
	for _, identity := range identities {
		resp.Identities = append(resp.Identities, linkedIdentityToProto(identity))
	}
	return resp, nil
}

// lockSessionOperator locks the row of the operator a session was verified for,
// and refuses one whose session has ended since.
func (s *platformServer) lockSessionOperator(ctx context.Context, q dbmodels.Querier, session dbmodels.PlatformUser) (dbmodels.PlatformUser, error) {
	locked, err := q.GetPlatformUserByIDForUpdate(ctx, session.ID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformUser{}, s.internalDBError(ctx, "failed to lock the operator", err, "platform_user_id", session.ID.String())
	}
	if err != nil || locked.Status != "active" || locked.CredentialsVersion != session.CredentialsVersion {
		return dbmodels.PlatformUser{}, refused("session_ended", invalidSessionError())
	}
	return locked, nil
}

// LinkIdentity links the provider account a fresh sign-in proves to the
// signed-in operator. It asks for proof of the operator as well: a session
// alone, stolen, would otherwise buy a way in that outlasts it.
func (s *platformServer) LinkIdentity(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceLinkIdentityRequest,
) (*publiraplatformv1.PlatformAuthServiceLinkIdentityResponse, error) {
	const action = "platform_identity_link"
	operatorID := ""
	fail := func(err error) (*publiraplatformv1.PlatformAuthServiceLinkIdentityResponse, error) {
		auth.AuditEvent(ctx, action, "failure", "", operatorID, refusalReason(err))
		return nil, refusalAnswer(err)
	}
	session, role, _, err := s.verifyPlatformSession(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return fail(refused("invalid_session", err))
	}
	operatorID = session.PublicID
	proof := operatorProof{password: req.GetPassword(), code: req.GetCode(), passkey: req.GetPasskeyCredentialJson(), identity: req.GetConfirmation(), identityField: "confirmation"}
	if err := proof.check(); err != nil {
		return fail(err)
	}
	account, err := s.verifyProviderAccount(ctx, req.GetIdentity(), "identity", true)
	if err != nil {
		return fail(err)
	}
	if _, err := s.proveOperator(ctx, s.operatorMfaAccount(operatorMfaActor{User: session, Role: role}), proof); err != nil {
		return fail(err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin link transaction", err, "platform_user_id", session.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	operator, err := s.lockSessionOperator(ctx, txq, session)
	if err != nil {
		return fail(err)
	}
	identity, err := s.linkProviderAccount(ctx, txq, operator, account)
	if err != nil {
		return fail(err)
	}
	if err := s.writeOperatorEntry(ctx, txq, platformActor{UserID: operator.ID, Role: role}, auditActionIdentityLinked, operator.ID, account.provider); err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit link", err, "platform_user_id", operator.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", "", operatorID, account.provider)
	return &publiraplatformv1.PlatformAuthServiceLinkIdentityResponse{Identity: linkedIdentityToProto(identity)}, nil
}

// UnlinkIdentity removes the signed-in operator's link to one provider account,
// unless it is the last way they sign in.
func (s *platformServer) UnlinkIdentity(
	ctx context.Context,
	req *publiraplatformv1.PlatformAuthServiceUnlinkIdentityRequest,
) (*publiraplatformv1.PlatformAuthServiceUnlinkIdentityResponse, error) {
	const action = "platform_identity_unlink"
	operatorID := ""
	fail := func(err error) (*publiraplatformv1.PlatformAuthServiceUnlinkIdentityResponse, error) {
		auth.AuditEvent(ctx, action, "failure", "", operatorID, refusalReason(err))
		return nil, refusalAnswer(err)
	}
	session, role, _, err := s.verifyPlatformSession(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return fail(refused("invalid_session", err))
	}
	operatorID = session.PublicID
	provider, err := identityProviderFromProto(req.GetProvider(), "provider")
	if err != nil {
		return fail(refused("invalid_provider", err))
	}
	proof := operatorProof{password: req.GetPassword(), code: req.GetCode(), passkey: req.GetPasskeyCredentialJson(), identity: req.GetConfirmation(), identityField: "confirmation"}
	if err := proof.check(); err != nil {
		return fail(err)
	}
	checkUnlink := func(q dbmodels.Querier, operator dbmodels.PlatformUser) error {
		identities, err := q.ListPlatformUserIdentities(ctx, operator.ID)
		if err != nil {
			return s.internalDBError(ctx, "failed to list linked identities", err, "platform_user_id", operator.ID.String())
		}
		if identityOf(identities, provider) == nil {
			return refused("not_linked", connect.NewError(connect.CodeNotFound, "no account of this provider is linked"))
		}
		if len(identities) > 1 {
			return nil
		}
		if !hasPassword(operator) {
			return refused("last_sign_in_method", connect.NewError(connect.CodeFailedPrecondition, "the operator has no password, so they keep their last linked provider"))
		}
		disabled, err := s.passwordSignInDisabled(ctx, q)
		if err != nil {
			return err
		}
		if disabled {
			return refused("last_sign_in_method", connect.NewError(connect.CodeFailedPrecondition, "the password sign-in is turned off, so the operator keeps their last linked provider"))
		}
		return nil
	}
	// Asked before the proof, so an unlink that cannot happen spends none, and
	// again below on the locked row, where two unlinks at once are in order.
	if err := checkUnlink(s.queriesFor(ctx), session); err != nil {
		return fail(err)
	}
	if _, err := s.proveOperator(ctx, s.operatorMfaAccount(operatorMfaActor{User: session, Role: role}), proof); err != nil {
		return fail(err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin unlink transaction", err, "platform_user_id", session.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	operator, err := s.lockSessionOperator(ctx, txq, session)
	if err != nil {
		return fail(err)
	}
	if err := checkUnlink(txq, operator); err != nil {
		return fail(err)
	}
	if _, err := txq.DeletePlatformUserIdentity(ctx, dbmodels.DeletePlatformUserIdentityParams{PlatformUserID: operator.ID, Provider: provider}); err != nil {
		return fail(s.internalDBError(ctx, "failed to unlink the identity", err, "platform_user_id", operator.ID.String()))
	}
	if err := s.writeOperatorEntry(ctx, txq, platformActor{UserID: operator.ID, Role: role}, auditActionIdentityUnlinked, operator.ID, provider); err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit unlink", err, "platform_user_id", operator.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", "", operatorID, provider)
	return &publiraplatformv1.PlatformAuthServiceUnlinkIdentityResponse{}, nil
}
