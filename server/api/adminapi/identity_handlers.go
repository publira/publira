package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/mfaflow"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/tenantmembers"
)

// The actions a member's provider accounts write to the tenant audit trail,
// each with the provider as its reason.
const (
	auditActionIdentitySignedIn = "admin_identity_signed_in"
	auditActionIdentityLinked   = "admin_identity_linked"
)

// maxProviderNameRunes is what a name taken from a provider is cut to, the
// longest one the site lets its owner give.
const maxProviderNameRunes = 100

var errConsoleNonceReplayed = errors.New("the nonce was used already")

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
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("provider must be google or microsoft"), field+".provider")
	}
}

// refusal is an answer to the caller, with the reason the audit trail records
// for it.
type refusal struct {
	reason string
	err    error
	// recorded says the audit trail has the refusal already.
	recorded bool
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

func refusalRecorded(err error) bool {
	var r *refusal
	return errors.As(err, &r) && r.recorded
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
	// field is the request's field the token came in.
	field string
	// hasSession says the token came on a request that carries a session.
	hasSession bool
	// mfaAccepted says the console accepts the second factor the provider asked
	// for in place of its own.
	mfaAccepted bool
}

// verifyProviderAccount checks the token of the request's field against the
// client the console signs staff in with, without writing anything. Where
// the request carries a session, a token that does not verify is a violation of
// the field rather than unauthenticated: the console drops a session it gets
// unauthenticated for.
func (s *adminServer) verifyProviderAccount(ctx context.Context, tenantID uuid.UUID, token *publiraadminv1.AdminAuthServiceIdToken, field string, hasSession bool) (providerAccount, error) {
	provider, err := identityProviderFromProto(token.GetProvider(), field)
	if err != nil {
		return providerAccount{}, refused("invalid_provider", err)
	}
	rawToken, nonce := strings.TrimSpace(token.GetIdToken()), token.GetNonce()
	if rawToken == "" || strings.TrimSpace(nonce) == "" {
		return providerAccount{}, refused("invalid_input", connect.NewError(connect.CodeInvalidArgument, field+".id_token and "+field+".nonce are required"))
	}
	claims, mfaAccepted, err := consolesignin.Verify(ctx, s.queriesFor(ctx), s.idTokens, tenantID, provider, rawToken, nonce)
	switch {
	case err == nil:
		return providerAccount{provider: provider, claims: claims, field: field, hasSession: hasSession, mfaAccepted: mfaAccepted}, nil
	case errors.Is(err, signin.ErrNoClient):
		return providerAccount{}, refused("provider_not_registered", connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err))
	case errors.Is(err, signin.ErrKeysUnavailable):
		return providerAccount{}, refused("provider_keys_unavailable", connect.NewError(connect.CodeUnavailable, "the provider cannot be reached"))
	case !errors.Is(err, signin.ErrInvalidToken):
		return providerAccount{}, s.internalDBError(ctx, "failed to read the clients the console signs in with", err, "tenant_id", tenantID.String())
	case hasSession:
		return providerAccount{}, refused("invalid_token", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid ID token"), field+".id_token"))
	default:
		return providerAccount{}, refused("invalid_token", connect.NewError(connect.CodeUnauthenticated, "invalid ID token"))
	}
}

// spendProviderNonce records the nonce of a verified token as used on q, and
// refuses one the console or the site took already.
func (s *adminServer) spendProviderNonce(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID, account providerAccount) error {
	for _, hash := range account.claims.SpentNonceHashes() {
		spent, err := q.SpendSignInNonce(ctx, dbmodels.SpendSignInNonceParams{
			TenantID:  tenantID,
			NonceHash: hash,
			ExpiresAt: account.claims.AcceptedUntil,
		})
		switch {
		case err != nil:
			return s.internalDBError(ctx, "failed to spend the sign-in nonce", err, "tenant_id", tenantID.String())
		case spent == 1:
			continue
		case account.hasSession:
			return refused("nonce_replayed", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errConsoleNonceReplayed, account.field+".nonce"))
		default:
			return refused("nonce_replayed", connect.NewError(connect.CodeUnauthenticated, errConsoleNonceReplayed.Error()))
		}
	}
	return nil
}

// refusePasswordSignIn refuses every sign-in to the tenant's console with a
// password while a Tenant admin has that way in turned off.
func (s *adminServer) refusePasswordSignIn(ctx context.Context, tenantID uuid.UUID) error {
	config, err := consolesignin.Get(ctx, s.queriesFor(ctx), tenantID)
	if err != nil {
		return s.internalDBError(ctx, "failed to read the console sign-in settings", err, "tenant_id", tenantID.String())
	}
	if config.PasswordSignInDisabled {
		return refused("password_sign_in_disabled", passwordSignInDisabledError())
	}
	return nil
}

func passwordSignInDisabledError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
		errors.New("the console's password sign-in is turned off"), rpcerrors.ReasonPasswordSignInDisabled)
}

func (s *adminServer) ListSignInProviders(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceListSignInProvidersRequest,
) (*publiraadminv1.AdminAuthServiceListSignInProvidersResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	config, err := consolesignin.Get(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the console sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	clients, err := consolesignin.Clients(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the clients the console signs in with", err, "tenant_id", tenant.ID.String())
	}
	resp := &publiraadminv1.AdminAuthServiceListSignInProvidersResponse{PasswordSignInDisabled: config.PasswordSignInDisabled}
	for _, client := range clients {
		resp.Providers = append(resp.Providers, &publiraadminv1.AdminAuthServiceSignInProvider{
			Provider:    identityProviderToProto(client.Provider),
			ClientId:    client.ClientID,
			DirectoryId: client.DirectoryID,
		})
	}
	return resp, nil
}

// LoginWithIdToken signs in the member of staff the token's provider account is
// linked to, and no one else.
func (s *adminServer) LoginWithIdToken(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceLoginWithIdTokenRequest,
) (*publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse, error) {
	const action = "admin_login_with_id_token"
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, action, "failure", "", "", "tenant_not_found")
		return nil, err
	}
	userPublicID := ""
	fail := func(err error) (*publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse, error) {
		auth.AuditEvent(ctx, action, "failure", tenant.PublicID, userPublicID, refusalReason(err))
		return nil, refusalAnswer(err)
	}
	account, err := s.verifyProviderAccount(ctx, tenant.ID, req.GetIdentity(), "identity", false)
	if err != nil {
		return fail(err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin id token sign-in transaction", err, "tenant_id", tenant.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The answer to every account that may not sign in, so that the console
	// tells a reader, or a suspended member, no more here than Login does.
	notLinked := func(reason string) error {
		return refused(reason, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("no member of staff signs in with this provider account"), rpcerrors.ReasonIdentityNotLinked))
	}
	link := dbmodels.GetUserIdentityByProviderSubjectParams{
		TenantID: tenant.ID,
		Provider: account.provider,
		Subject:  account.claims.Subject,
	}
	identity, err := txq.GetUserIdentityByProviderSubject(ctx, link)
	if errors.Is(err, sql.ErrNoRows) {
		return fail(notLinked("not_linked"))
	}
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to read the provider account's link", err, "tenant_id", tenant.ID.String()))
	}
	user, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: identity.UserID})
	if errors.Is(err, sql.ErrNoRows) {
		return fail(notLinked("not_linked"))
	}
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to lock the account for an id token sign-in", err, "user_id", identity.UserID.String()))
	}
	// Read again under the lock: an invitation accepted meanwhile takes the
	// links of the earlier holder off the account it hands over.
	current, err := txq.GetUserIdentityByProviderSubject(ctx, link)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && current.UserID != user.ID) {
		return fail(notLinked("not_linked"))
	}
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to read the provider account's link", err, "tenant_id", tenant.ID.String()))
	}
	// The site links an account on a session alone, which must not become a
	// way past the console's password and second factor.
	if !current.ConsoleLinkedAt.Valid {
		return fail(notLinked("not_linked_for_console"))
	}
	userPublicID = user.PublicID
	if user.Status != "active" {
		return fail(notLinked("user_inactive"))
	}
	if !tenantmembers.AddressConfirmed(user) {
		return fail(notLinked("email_not_verified"))
	}
	role, err := s.tenantRole(ctx, txq, tenant.ID, user.ID)
	if err != nil {
		return fail(err)
	}
	if role == "" {
		return fail(notLinked("no_tenant_role"))
	}
	if err := s.spendProviderNonce(ctx, txq, tenant.ID, account); err != nil {
		return fail(err)
	}
	actor := mfaActor{Tenant: tenant, User: user, Role: role}
	owed, methods := publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED, []publiratypesv1.MfaMethod(nil)
	if !account.mfaAccepted {
		if owed, methods, err = s.mfaChallengeKindFor(ctx, txq, tenant, user, role); err != nil {
			return fail(err)
		}
	}
	if owed != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_UNSPECIFIED {
		if req.GetAcceptsMfaChallenge() {
			challenge, err := s.mfaChallengeFor(ctx, tenant, user, owed, methods, current.ID.String())
			if err != nil {
				return fail(err)
			}
			if err := tx.Commit(); err != nil {
				return fail(s.internalDBError(ctx, "failed to commit id token sign-in", err, "user_id", user.ID.String()))
			}
			auth.AuditEvent(ctx, action, "success", tenant.PublicID, userPublicID, "mfa_challenge_issued")
			return &publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse{MfaChallenge: challenge}, nil
		}
		// The console of the release before reads an answer without a session as
		// a failure, so it is still let in.
		s.logger.WarnContext(ctx, "signed in to the tenant console without the second factor the account owes, because web-admin is of a release that cannot ask for it after a provider sign-in",
			"tenant_id", tenant.ID.String(), "user_id", user.ID.String(), "provider", account.provider)
	}
	if err := s.writeChangeAudit(ctx, txq, mfaAuditEntry(ctx, actor, auditActionIdentitySignedIn, auditlog.OutcomeSuccess, account.provider)); err != nil {
		return fail(err)
	}
	signedIn, accessToken, err := s.mfaAccount(actor).IssueSession(ctx)
	if err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit id token sign-in", err, "user_id", user.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", tenant.PublicID, userPublicID, "token_issued")
	return &publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse{User: signedIn, AccessToken: accessToken}, nil
}

// linkForConsole links account to actor within q, so that it signs them in to
// the console from then on, and answers the link. One made on the site already
// is let into the console as well. The caller holds actor's row and has had
// them prove more than a session. mayLink, where given, is asked before a link
// changes.
func (s *adminServer) linkForConsole(ctx context.Context, q dbmodels.Querier, actor mfaActor, account providerAccount, mayLink func() error) (dbmodels.UserIdentity, error) {
	tenantID, userID := actor.Tenant.ID, actor.User.ID
	link, err := q.GetUserIdentityByProviderSubject(ctx, dbmodels.GetUserIdentityByProviderSubjectParams{
		TenantID: tenantID,
		Provider: account.provider,
		Subject:  account.claims.Subject,
	})
	linked := err == nil
	switch {
	case linked && link.UserID != userID:
		return dbmodels.UserIdentity{}, refused("linked_to_another_account", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the provider account signs in to another account"), rpcerrors.ReasonIdentityLinkedToAnotherAccount))
	case linked && link.ConsoleLinkedAt.Valid:
		return link, s.spendProviderNonce(ctx, q, tenantID, account)
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		return dbmodels.UserIdentity{}, s.internalDBError(ctx, "failed to read the provider account's link", err, "tenant_id", tenantID.String())
	}
	if !linked {
		_, err = q.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{TenantID: tenantID, UserID: userID, Provider: account.provider})
		if err == nil {
			return dbmodels.UserIdentity{}, refused("provider_already_linked", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
				errors.New("another account of this provider is linked already"), rpcerrors.ReasonProviderAlreadyLinked))
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return dbmodels.UserIdentity{}, s.internalDBError(ctx, "failed to read the member's link", err, "user_id", userID.String())
		}
	}
	if mayLink != nil {
		if err := mayLink(); err != nil {
			return dbmodels.UserIdentity{}, err
		}
	}
	if err := s.spendProviderNonce(ctx, q, tenantID, account); err != nil {
		return dbmodels.UserIdentity{}, err
	}
	if !linked {
		id, err := uuid.NewV7()
		if err != nil {
			return dbmodels.UserIdentity{}, s.internalError(ctx, "failed to generate an identity id", err)
		}
		link, err = q.CreateUserIdentity(ctx, dbmodels.CreateUserIdentityParams{
			ID:          id,
			TenantID:    tenantID,
			UserID:      userID,
			Provider:    account.provider,
			Subject:     account.claims.Subject,
			EmailAtLink: account.claims.Email,
		})
		if dberr.IsUniqueViolation(err) {
			return dbmodels.UserIdentity{}, refused("concurrent_link", connect.NewError(connect.CodeAborted, "another request is linking this provider account"))
		}
		if err != nil {
			return dbmodels.UserIdentity{}, s.internalDBError(ctx, "failed to link the identity", err, "user_id", userID.String())
		}
	}
	link, err = q.LinkUserIdentityToConsole(ctx, dbmodels.LinkUserIdentityToConsoleParams{TenantID: tenantID, ID: link.ID})
	if errors.Is(err, sql.ErrNoRows) {
		// Unlinked on the site meanwhile, which does not wait for the row.
		return dbmodels.UserIdentity{}, refused("concurrent_link", connect.NewError(connect.CodeAborted, "another request is unlinking this provider account"))
	}
	if err != nil {
		return dbmodels.UserIdentity{}, s.internalDBError(ctx, "failed to link the identity to the console", err, "user_id", userID.String())
	}
	return link, s.writeChangeAudit(ctx, q, mfaAuditEntry(ctx, actor, auditActionIdentityLinked, auditlog.OutcomeSuccess, account.provider))
}

// refuseHeldSecondFactor refuses to link a provider account by an invitation to
// an account that holds a second factor. The invitation proves who reads the
// mailbox, and the link would sign in without the factor from then on where the
// console accepts the provider's own.
func (s *adminServer) refuseHeldSecondFactor(ctx context.Context, q dbmodels.Querier, member mfaActor) error {
	factors, err := mfaflow.FactorsOf(ctx, s.mfaAccount(member), q)
	if err != nil {
		return err
	}
	if factors.Any() {
		return refused("second_factor_held", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the account holds a second factor: accept without a provider account and link it after signing in"), rpcerrors.ReasonLinkIdentityAfterSignIn))
	}
	return nil
}

func linkedIdentityToProto(identity dbmodels.UserIdentity) *publiraadminv1.AdminAuthServiceLinkedIdentity {
	linked := &publiraadminv1.AdminAuthServiceLinkedIdentity{
		Provider: identityProviderToProto(identity.Provider),
		Email:    identity.EmailAtLink,
	}
	if identity.ConsoleLinkedAt.Valid {
		linked.ConsoleLinkedAt = apitime.Format(identity.ConsoleLinkedAt.Time)
	}
	return linked
}

func (s *adminServer) ListMyIdentities(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceListMyIdentitiesRequest,
) (*publiraadminv1.AdminAuthServiceListMyIdentitiesResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	identities, err := s.queriesFor(ctx).ListUserIdentitiesForUser(ctx, dbmodels.ListUserIdentitiesForUserParams{TenantID: tenant.ID, UserID: user.ID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list linked identities", err, "user_id", user.ID.String())
	}
	resp := &publiraadminv1.AdminAuthServiceListMyIdentitiesResponse{HasPassword: user.PasswordHash.Valid}
	for _, identity := range identities {
		// The console has no sign-in with the others the site links.
		if identityProviderToProto(identity.Provider) == publiratypesv1.IdentityProvider_IDENTITY_PROVIDER_UNSPECIFIED {
			continue
		}
		resp.Identities = append(resp.Identities, linkedIdentityToProto(identity))
	}
	return resp, nil
}

// LinkIdentity links a provider account to the signed-in member for what
// signing in again would take, since the account signs in without the password
// from then on, and without the second factor where the console accepts the
// provider's own.
func (s *adminServer) LinkIdentity(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceLinkIdentityRequest,
) (*publiraadminv1.AdminAuthServiceLinkIdentityResponse, error) {
	actor, err := s.mfaActorFromSession(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	fail := func(err error) (*publiraadminv1.AdminAuthServiceLinkIdentityResponse, error) {
		if !refusalRecorded(err) {
			s.recordMfaAudit(ctx, actor, auditActionIdentityLinked, auditlog.OutcomeFailure, refusalReason(err))
		}
		return nil, refusalAnswer(err)
	}
	account, err := s.verifyProviderAccount(ctx, actor.Tenant.ID, req.GetIdentity(), "identity", true)
	if err != nil {
		return fail(err)
	}
	if err := s.proveSignIn(ctx, actor, req); err != nil {
		return fail(err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fail(s.internalDBError(ctx, "failed to begin link transaction", err, "user_id", actor.User.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The proof is of the account as the session was read, so one whose
	// credentials changed since is asked for it again.
	locked, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: actor.Tenant.ID, ID: actor.User.ID})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fail(s.internalDBError(ctx, "failed to lock the account for a link", err, "user_id", actor.User.ID.String()))
	}
	if err != nil || locked.Status != "active" || locked.CredentialsVersion != actor.User.CredentialsVersion {
		return fail(refused("session_ended", invalidSessionError()))
	}
	link, err := s.linkForConsole(ctx, txq, actor, account, nil)
	if err != nil {
		return fail(err)
	}
	if err := tx.Commit(); err != nil {
		return fail(s.internalDBError(ctx, "failed to commit link", err, "user_id", actor.User.ID.String()))
	}
	return &publiraadminv1.AdminAuthServiceLinkIdentityResponse{Identity: linkedIdentityToProto(link)}, nil
}

// proveSignIn verifies what req carries of a sign-in to the console: the
// password, with the second factor the account holds, or a provider account
// that signs in to it. The factor alone is not enough, since a session enrolls
// the first one by itself.
func (s *adminServer) proveSignIn(ctx context.Context, actor mfaActor, req *publiraadminv1.AdminAuthServiceLinkIdentityRequest) error {
	password := req.GetPassword()
	if (strings.TrimSpace(password) != "") == (req.GetLinkedIdentity() != nil) {
		return refused("invalid_input", connect.NewError(connect.CodeInvalidArgument, "exactly one of password and linked_identity is required"))
	}
	if req.GetLinkedIdentity() != nil {
		_, err := s.proveLinkedIdentity(ctx, actor.Tenant.ID, actor.User.ID, req.GetLinkedIdentity(), "linked_identity")
		return err
	}
	if err := s.provePassword(ctx, actor, password); err != nil {
		return err
	}
	if _, _, err := s.confirmFactorChange(ctx, actor, auditActionIdentityLinked, req.GetConfirmation()); err != nil {
		return &refusal{reason: "second_factor", err: err, recorded: true}
	}
	return nil
}

// proveLinkedIdentity accepts a fresh sign-in to the account of its provider
// that signs userID in to the console, and answers the provider.
func (s *adminServer) proveLinkedIdentity(ctx context.Context, tenantID, userID uuid.UUID, token *publiraadminv1.AdminAuthServiceIdToken, field string) (string, error) {
	account, err := s.verifyProviderAccount(ctx, tenantID, token, field, true)
	if err != nil {
		return "", err
	}
	q := s.queriesFor(ctx)
	linked, err := q.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{TenantID: tenantID, UserID: userID, Provider: account.provider})
	switch {
	case errors.Is(err, sql.ErrNoRows), err == nil && !linked.ConsoleLinkedAt.Valid:
		return "", refused("identity_not_linked", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("no account of this provider is linked for the console"), field+".provider"))
	case err != nil:
		return "", s.internalDBError(ctx, "failed to read the member's link", err, "user_id", userID.String())
	case linked.Subject != account.claims.Subject:
		return "", refused("identity_mismatch", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the ID token is not of the linked account"), field+".id_token"))
	}
	if err := s.spendProviderNonce(ctx, q, tenantID, account); err != nil {
		return "", err
	}
	return account.provider, nil
}
