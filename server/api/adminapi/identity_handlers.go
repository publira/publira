package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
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

func identityProviderToProto(provider string) publiraadminv1.IdentityProvider {
	switch provider {
	case signin.ProviderGoogle:
		return publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE
	case signin.ProviderMicrosoft:
		return publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT
	default:
		return publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_UNSPECIFIED
	}
}

func identityProviderFromProto(provider publiraadminv1.IdentityProvider) (string, error) {
	switch provider {
	case publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE:
		return signin.ProviderGoogle, nil
	case publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT:
		return signin.ProviderMicrosoft, nil
	default:
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("provider must be google or microsoft"), "identity.provider")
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
	// hasSession says the token came on a request that carries a session.
	hasSession bool
}

// verifyProviderAccount checks the token of a request's identity field against
// the client the console signs staff in with, without writing anything. Where
// the request carries a session, a token that does not verify is a violation of
// the field rather than unauthenticated: the console drops a session it gets
// unauthenticated for.
func (s *adminServer) verifyProviderAccount(ctx context.Context, tenantID uuid.UUID, token *publiraadminv1.AdminAuthServiceIdToken, hasSession bool) (providerAccount, error) {
	provider, err := identityProviderFromProto(token.GetProvider())
	if err != nil {
		return providerAccount{}, refused("invalid_provider", err)
	}
	rawToken, nonce := strings.TrimSpace(token.GetIdToken()), token.GetNonce()
	if rawToken == "" || strings.TrimSpace(nonce) == "" {
		return providerAccount{}, refused("invalid_input", connect.NewError(connect.CodeInvalidArgument, "identity.id_token and identity.nonce are required"))
	}
	claims, err := consolesignin.Verify(ctx, s.queriesFor(ctx), s.idTokens, tenantID, provider, rawToken, nonce)
	switch {
	case err == nil:
		return providerAccount{provider: provider, claims: claims, hasSession: hasSession}, nil
	case errors.Is(err, signin.ErrNoClient):
		return providerAccount{}, refused("provider_not_registered", connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err))
	case errors.Is(err, signin.ErrKeysUnavailable):
		return providerAccount{}, refused("provider_keys_unavailable", connect.NewError(connect.CodeUnavailable, "the provider cannot be reached"))
	case !errors.Is(err, signin.ErrInvalidToken):
		return providerAccount{}, s.internalDBError(ctx, "failed to read the clients the console signs in with", err, "tenant_id", tenantID.String())
	case hasSession:
		return providerAccount{}, refused("invalid_token", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid ID token"), "identity.id_token"))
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
			return refused("nonce_replayed", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errConsoleNonceReplayed, "identity.nonce"))
		default:
			return refused("nonce_replayed", connect.NewError(connect.CodeUnauthenticated, errConsoleNonceReplayed.Error()))
		}
	}
	return nil
}

func (s *adminServer) ListSignInProviders(
	ctx context.Context,
	req *publiraadminv1.AdminAuthServiceListSignInProvidersRequest,
) (*publiraadminv1.AdminAuthServiceListSignInProvidersResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	clients, err := consolesignin.Clients(ctx, s.queriesFor(ctx), tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the clients the console signs in with", err, "tenant_id", tenant.ID.String())
	}
	resp := &publiraadminv1.AdminAuthServiceListSignInProvidersResponse{}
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
	account, err := s.verifyProviderAccount(ctx, tenant.ID, req.GetIdentity(), false)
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

// linkInvitedAccount links account to the member an invitation was accepted
// for, on the transaction that accepts it, and spends the token's nonce. A
// provider account linked to that member already stays as it is.
func (s *adminServer) linkInvitedAccount(ctx context.Context, q dbmodels.Querier, member mfaActor, account providerAccount) error {
	tenantID, userID := member.Tenant.ID, member.User.ID
	existing, err := q.GetUserIdentityByProviderSubject(ctx, dbmodels.GetUserIdentityByProviderSubjectParams{
		TenantID: tenantID,
		Provider: account.provider,
		Subject:  account.claims.Subject,
	})
	switch {
	case err == nil && existing.UserID == userID:
		return s.spendProviderNonce(ctx, q, tenantID, account)
	case err == nil:
		return refused("linked_to_another_account", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the provider account signs in to another account"), rpcerrors.ReasonIdentityLinkedToAnotherAccount))
	case !errors.Is(err, sql.ErrNoRows):
		return s.internalDBError(ctx, "failed to read the provider account's link", err, "tenant_id", tenantID.String())
	}
	_, err = q.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{TenantID: tenantID, UserID: userID, Provider: account.provider})
	if err == nil {
		return refused("provider_already_linked", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("another account of this provider is linked already"), rpcerrors.ReasonProviderAlreadyLinked))
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return s.internalDBError(ctx, "failed to read the member's link", err, "user_id", userID.String())
	}
	if err := s.spendProviderNonce(ctx, q, tenantID, account); err != nil {
		return err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return s.internalError(ctx, "failed to generate an identity id", err)
	}
	_, err = q.CreateUserIdentity(ctx, dbmodels.CreateUserIdentityParams{
		ID:          id,
		TenantID:    tenantID,
		UserID:      userID,
		Provider:    account.provider,
		Subject:     account.claims.Subject,
		EmailAtLink: account.claims.Email,
	})
	if dberr.IsUniqueViolation(err) {
		return refused("concurrent_link", connect.NewError(connect.CodeAborted, "another request is linking this provider account"))
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to link the identity", err, "user_id", userID.String())
	}
	return s.writeChangeAudit(ctx, q, mfaAuditEntry(ctx, member, auditActionIdentityLinked, auditlog.OutcomeSuccess, account.provider))
}

// proveLinkedIdentity accepts a fresh sign-in to the account of its provider
// that is linked to userID, and answers the provider.
func (s *adminServer) proveLinkedIdentity(ctx context.Context, tenantID, userID uuid.UUID, token *publiraadminv1.AdminAuthServiceIdToken) (string, error) {
	account, err := s.verifyProviderAccount(ctx, tenantID, token, true)
	if err != nil {
		return "", err
	}
	q := s.queriesFor(ctx)
	linked, err := q.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{TenantID: tenantID, UserID: userID, Provider: account.provider})
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return "", refused("identity_not_linked", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("no account of this provider is linked"), "identity.provider"))
	case err != nil:
		return "", s.internalDBError(ctx, "failed to read the member's link", err, "user_id", userID.String())
	case linked.Subject != account.claims.Subject:
		return "", refused("identity_mismatch", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the ID token is not of the linked account"), "identity.id_token"))
	}
	if err := s.spendProviderNonce(ctx, q, tenantID, account); err != nil {
		return "", err
	}
	return account.provider, nil
}
