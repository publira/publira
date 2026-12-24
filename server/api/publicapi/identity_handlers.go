package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signupsettings"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

// maxAccountNameRunes is the longest name UpdateMe accepts, which a name taken
// from a provider is cut to.
const maxAccountNameRunes = 100

type idTokenVerifier interface {
	Verify(ctx context.Context, provider, rawToken string, audiences []string, nonce string) (signin.Claims, error)
}

func identityProviderFromProto(provider publirav1.IdentityProvider) (string, error) {
	switch provider {
	case publirav1.IdentityProvider_IDENTITY_PROVIDER_APPLE:
		return signin.ProviderApple, nil
	case publirav1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE:
		return signin.ProviderGoogle, nil
	case publirav1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT:
		return signin.ProviderMicrosoft, nil
	default:
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("provider must be apple, google, or microsoft"), "provider")
	}
}

func identityProviderToProto(provider string) publirav1.IdentityProvider {
	switch provider {
	case signin.ProviderApple:
		return publirav1.IdentityProvider_IDENTITY_PROVIDER_APPLE
	case signin.ProviderGoogle:
		return publirav1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE
	case signin.ProviderMicrosoft:
		return publirav1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT
	default:
		return publirav1.IdentityProvider_IDENTITY_PROVIDER_UNSPECIFIED
	}
}

// signInAudiences are the client IDs a provider's token has to be issued to.
// enabledOnly leaves out a provider the tenant has not enabled, which a
// sign-in refuses; a reader who signed up through it still confirms with it.
func signInAudiences(cfg signin.Config, provider string, enabledOnly bool) []string {
	switch provider {
	case signin.ProviderApple:
		if enabledOnly && !cfg.Apple.Ready {
			return nil
		}
		return cfg.Apple.Audiences()
	case signin.ProviderGoogle:
		if enabledOnly && !cfg.Google.Ready {
			return nil
		}
		return cfg.Google.Audiences()
	case signin.ProviderMicrosoft:
		if enabledOnly && !cfg.Microsoft.Ready {
			return nil
		}
		return cfg.Microsoft.Audiences()
	default:
		return nil
	}
}

// verifyIDToken checks a token against the tenant's clients for provider.
func (s *apiServer) verifyIDToken(ctx context.Context, tenantID uuid.UUID, provider, rawToken, nonce string, enabledOnly bool) (signin.Claims, error) {
	cfg, err := signin.NewSettings(s.queriesFor(ctx), s.encryptor).Get(ctx, tenantID)
	if err != nil {
		return signin.Claims{}, s.internalDBError(ctx, "failed to read the tenant sign-in settings", err, "tenant_id", tenantID.String())
	}
	audiences := signInAudiences(cfg, provider, enabledOnly)
	if len(audiences) == 0 {
		return signin.Claims{}, connect.NewError(connect.CodeFailedPrecondition, "the tenant does not sign readers in with this provider")
	}
	claims, err := s.idTokens.Verify(ctx, provider, rawToken, audiences, nonce)
	if errors.Is(err, signin.ErrKeysUnavailable) {
		return signin.Claims{}, connect.NewError(connect.CodeUnavailable, "the provider cannot be reached")
	}
	if err != nil {
		return signin.Claims{}, connect.NewError(connect.CodeUnauthenticated, "invalid ID token")
	}
	return claims, nil
}

// spendNonce records the sign-in's nonce as used, in the transaction that
// acts on its token, and refuses one that was used already.
func spendNonce(ctx context.Context, queries dbmodels.Querier, tenantID uuid.UUID, nonce string, claims signin.Claims) error {
	spent, err := queries.SpendSignInNonce(ctx, dbmodels.SpendSignInNonceParams{
		TenantID:  tenantID,
		NonceHash: signin.HashNonce(nonce),
		ExpiresAt: claims.AcceptedUntil,
	})
	if err != nil {
		return err
	}
	if spent == 0 {
		return errNonceReplayed
	}
	return nil
}

var errNonceReplayed = connect.NewError(connect.CodeUnauthenticated, "the nonce was used already")

func (s *apiServer) LoginWithIdToken(
	ctx context.Context,
	req *publirav1.LoginWithIdTokenRequest,
) (*publirav1.LoginWithIdTokenResponse, error) {
	const action = "login_with_id_token"
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		auth.AuditEvent(ctx, action, "failure", "", "", "tenant_not_found")
		return nil, err
	}
	fail := func(userPublicID, reason string, err error) (*publirav1.LoginWithIdTokenResponse, error) {
		auth.AuditEvent(ctx, action, "failure", tenant.PublicID, userPublicID, reason)
		return nil, err
	}

	provider, err := identityProviderFromProto(req.Provider)
	if err != nil {
		return fail("", "invalid_provider", err)
	}
	rawToken := strings.TrimSpace(req.IdToken)
	nonce := req.Nonce
	if rawToken == "" || strings.TrimSpace(nonce) == "" {
		return fail("", "invalid_input", connect.NewError(connect.CodeInvalidArgument, "id_token and nonce are required"))
	}
	code := strings.TrimSpace(req.AuthorizationCode)
	if code != "" && provider != signin.ProviderApple {
		return fail("", "invalid_input", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("only an Apple sign-in carries an authorization code"), "authorization_code"))
	}

	claims, err := s.verifyIDToken(ctx, tenant.ID, provider, rawToken, nonce, true)
	if err != nil {
		reason := "invalid_token"
		switch connect.CodeOf(err) {
		case connect.CodeFailedPrecondition:
			reason = "provider_disabled"
		case connect.CodeUnavailable:
			reason = "provider_keys_unavailable"
		case connect.CodeInternal:
			reason = "settings_lookup_failed"
		}
		return fail("", reason, err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fail("", "transaction_begin_failed", s.internalDBError(ctx, "failed to begin id token sign-in transaction", err, "tenant_id", tenant.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	signedIn, err := s.resolveSignIn(ctx, tx, txq, tenant, provider, claims, req)
	if err != nil {
		var refused signInRefusal
		if errors.As(err, &refused) {
			return fail(signedIn.user.PublicID, refused.reason, refused.err)
		}
		return fail(signedIn.user.PublicID, "account_resolution_failed", s.internalDBError(ctx, "failed to resolve the account of an id token sign-in", err, "tenant_id", tenant.ID.String()))
	}
	user := signedIn.user
	if user.Status != "active" {
		return fail(user.PublicID, "account_not_active", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("the account is suspended"), rpcerrors.ReasonAccountSuspended))
	}

	// Spent after every refusal above, so a reader asked for a consent they had
	// not given can send the same token again.
	if err := spendNonce(ctx, txq, tenant.ID, nonce, claims); err != nil {
		if errors.Is(err, errNonceReplayed) {
			return fail(user.PublicID, "nonce_replayed", err)
		}
		return fail(user.PublicID, "nonce_spend_failed", s.internalDBError(ctx, "failed to spend the sign-in nonce", err, "tenant_id", tenant.ID.String()))
	}
	if code != "" && !signedIn.identity.RefreshTokenEncrypted.Valid {
		if err := outbox.QueueAppleSignInCodeExchange(ctx, txq, s.encryptor, tenant.ID, signedIn.identity.ID,
			signin.HashNonce(nonce), claims.Audience, code, strings.TrimSpace(req.RedirectUri)); err != nil {
			return fail(user.PublicID, "code_exchange_enqueue_failed", s.internalError(ctx, "failed to queue the apple code exchange", err, "tenant_id", tenant.ID.String()))
		}
	}

	// Asked after the nonce is spent and a new link is made, both of which
	// commit with the challenge: the provider proved the account as a
	// password would, and the code is still owed on every sign-in after.
	challenge, err := s.mfaChallengeAfterSignIn(ctx, txq, tenant, user)
	if err != nil {
		return fail(user.PublicID, "mfa_challenge_failed", err)
	}
	if challenge != nil {
		if err := tx.Commit(); err != nil {
			return fail(user.PublicID, "transaction_commit_failed", s.internalDBError(ctx, "failed to commit id token sign-in", err, "tenant_id", tenant.ID.String()))
		}
		auth.AuditEvent(ctx, action, "success", tenant.PublicID, user.PublicID, "mfa_challenge_issued")
		return &publirav1.LoginWithIdTokenResponse{MfaChallenge: challenge}, nil
	}

	roles, err := txq.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenant.ID, UserID: user.ID})
	if err != nil {
		return fail(user.PublicID, "role_lookup_failed", s.internalDBError(ctx, "failed to list tenant user roles", err, "user_id", user.ID.String()))
	}
	role := auth.ResolveTenantRole(roles)
	accessToken, err := s.mintAccessToken(ctx, tenant, user, role)
	if err != nil {
		return fail(user.PublicID, "token_issue_failed", err)
	}
	account, err := s.ownAccountWithIcon(ctx, txq, tenant, user, role)
	if err != nil {
		return fail(user.PublicID, "icon_lookup_failed", err)
	}
	if err := tx.Commit(); err != nil {
		return fail(user.PublicID, "transaction_commit_failed", s.internalDBError(ctx, "failed to commit id token sign-in", err, "tenant_id", tenant.ID.String()))
	}

	auth.AuditEvent(ctx, action, "success", tenant.PublicID, user.PublicID, signedIn.outcome)
	return &publirav1.LoginWithIdTokenResponse{
		User:           account,
		AccessToken:    accessToken,
		AccountCreated: signedIn.outcome == "account_created",
	}, nil
}

type signInResult struct {
	user     dbmodels.User
	identity dbmodels.UserIdentity
	// outcome is what the audit entry records: token_issued for a link that
	// existed, identity_linked, or account_created.
	outcome string
}

// signInRefusal is an answer to the caller, with the reason the audit entry
// records for it.
type signInRefusal struct {
	reason string
	err    error
}

func (r signInRefusal) Error() string { return r.err.Error() }

func refuse(reason string, code connect.Code, message string) signInRefusal {
	return signInRefusal{reason: reason, err: connect.NewError(code, message)}
}

// resolveSignIn finds the account a verified token signs in to: the one
// already linked to the provider account, else the one holding the address
// the provider vouches for, else a new one. An account holding the same inbox
// under another sub-address tag refuses the sign-in rather than becoming
// either. The account row is locked.
func (s *apiServer) resolveSignIn(
	ctx context.Context,
	tx *sql.Tx,
	txq *dbmodels.Queries,
	tenant dbmodels.Tenant,
	provider string,
	claims signin.Claims,
	msg *publirav1.LoginWithIdTokenRequest,
) (signInResult, error) {
	identity, err := txq.GetUserIdentityByProviderSubject(ctx, dbmodels.GetUserIdentityByProviderSubjectParams{
		TenantID: tenant.ID,
		Provider: provider,
		Subject:  claims.Subject,
	})
	if err == nil {
		user, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: identity.UserID})
		if err != nil {
			return signInResult{}, err
		}
		return signInResult{user: user, identity: identity, outcome: "token_issued"}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return signInResult{}, err
	}

	// Refused before the address is looked up, so the answer says nothing
	// about which addresses hold accounts.
	if claims.Email == "" || !claims.EmailVerified {
		return signInResult{}, refuse("email_not_verified", connect.CodeFailedPrecondition, "the provider does not vouch for an email address")
	}

	// The lock orders this against a sign-up or an email change giving another
	// account the same inbox under a different sub-address tag.
	if err := txq.LockCanonicalEmailForTenant(ctx, dbmodels.LockCanonicalEmailForTenantParams{
		TenantID: tenant.ID,
		Email:    claims.Email,
	}); err != nil {
		return signInResult{}, err
	}
	result := signInResult{outcome: "identity_linked"}
	existing, err := txq.GetUserByCanonicalEmailForTenant(ctx, dbmodels.GetUserByCanonicalEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		Email:    claims.Email,
	})
	switch {
	case err == nil && !strings.EqualFold(existing.Email, claims.Email):
		// An account holds the inbox under another tag. A second account for it
		// is what the canonical comparison exists to refuse, and linking is not
		// safe either: the provider vouched for its address, not for the one the
		// account was opened with, and at a mail domain that does not deliver
		// tags to one inbox those are two people. The reader signs in with the
		// account's own address and links the provider from there.
		return signInResult{}, refuse("email_held_under_another_tag", connect.CodeFailedPrecondition, "an account holds this inbox under another address")
	case err == nil:
		result.user, err = s.linkExistingAccount(ctx, txq, tenant.ID, provider, claims, existing.ID)
		if err != nil {
			return signInResult{user: existing}, err
		}
	case errors.Is(err, sql.ErrNoRows):
		// Only here, where the sign-in would open an account: a closed sign-up
		// keeps every reader who has one signing in, through a link that
		// exists or one made to the account holding the address.
		signUp, err := signupsettings.Get(ctx, txq, tenant.ID)
		if err != nil {
			return signInResult{}, err
		}
		if !signUp.Open {
			return signInResult{}, signInRefusal{reason: "sign_up_closed", err: signupsettings.Refusal()}
		}
		// The address CreateUser would refuse opens no account here either.
		// Asked before the consents, so a refused reader is not asked to agree
		// to terms first.
		if reason, err := s.refuseEmail(ctx, txq, tenant.ID, claims.Email, "id_token"); err != nil {
			return signInResult{}, signInRefusal{reason: reason, err: err}
		}
		result.user, err = s.createAccountForIdentity(ctx, tx, txq, tenant, claims, msg)
		if err != nil {
			return signInResult{}, err
		}
		result.outcome = "account_created"
	default:
		return signInResult{}, err
	}

	identityID, err := uuid.NewV7()
	if err != nil {
		return signInResult{}, err
	}
	result.identity, err = txq.CreateUserIdentity(ctx, dbmodels.CreateUserIdentityParams{
		ID:          identityID,
		TenantID:    tenant.ID,
		UserID:      result.user.ID,
		Provider:    provider,
		Subject:     claims.Subject,
		EmailAtLink: claims.Email,
	})
	if dberr.IsUniqueViolation(err) {
		return signInResult{}, refuse("concurrent_sign_in", connect.CodeAborted, "another sign-in is linking this account")
	}
	if err != nil {
		return signInResult{}, err
	}
	return result, nil
}

// linkExistingAccount locks the account holding the vouched-for address and
// makes it ready to take the link.
func (s *apiServer) linkExistingAccount(ctx context.Context, txq *dbmodels.Queries, tenantID uuid.UUID, provider string, claims signin.Claims, userID uuid.UUID) (dbmodels.User, error) {
	user, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenantID, ID: userID})
	if err != nil {
		return dbmodels.User{}, err
	}
	_, err = txq.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{
		TenantID: tenantID,
		UserID:   user.ID,
		Provider: provider,
	})
	if err == nil {
		return user, refuse("linked_to_another_account", connect.CodeFailedPrecondition, "the account is linked to another account of this provider")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return user, err
	}
	if user.EmailVerifiedAt.Valid {
		return user, nil
	}
	// Nobody confirmed the address, so whoever registered it may not own it,
	// and nothing they gave with it is the owner's: the owner agrees to the
	// tenant's pages again, as a reader who never had.
	if err := txq.DeleteUserPageConsentsForUser(ctx, dbmodels.DeleteUserPageConsentsForUserParams{TenantID: tenantID, UserID: user.ID}); err != nil {
		return user, err
	}
	return txq.TakeOverUnverifiedUserByID(ctx, dbmodels.TakeOverUnverifiedUserByIDParams{
		TenantID: tenantID,
		ID:       user.ID,
		Name:     nameFromClaims(claims),
	})
}

// nameFromClaims is the name the token carries, else the local part of the
// address it vouches for, cut to the length an account name may have.
func nameFromClaims(claims signin.Claims) string {
	name := claims.Name
	if name == "" {
		name, _, _ = strings.Cut(claims.Email, "@")
	}
	if runes := []rune(name); len(runes) > maxAccountNameRunes {
		name = string(runes[:maxAccountNameRunes])
	}
	return name
}

// createAccountForIdentity creates the account a first sign-in stands for,
// with the address the provider vouched for already confirmed.
func (s *apiServer) createAccountForIdentity(
	ctx context.Context,
	tx *sql.Tx,
	txq *dbmodels.Queries,
	tenant dbmodels.Tenant,
	claims signin.Claims,
	msg *publirav1.LoginWithIdTokenRequest,
) (dbmodels.User, error) {
	name := strings.TrimSpace(msg.Name)
	if len([]rune(name)) > maxAccountNameRunes {
		return dbmodels.User{}, signInRefusal{reason: "name_too_long", err: rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("name must be 100 characters or fewer"), "name")}
	}
	if name == "" {
		name = nameFromClaims(claims)
	}

	var birthDate sql.NullTime
	if raw := strings.TrimSpace(msg.BirthDate); raw != "" {
		today, err := s.tenantToday(ctx, tenant)
		if err != nil {
			return dbmodels.User{}, signInRefusal{reason: "tenant_today_failed", err: s.internalError(ctx, "failed to resolve the tenant calendar day", err, "tenant_id", tenant.ID.String())}
		}
		parsed, err := ageverification.ParseBirthDate(raw, today)
		if err != nil {
			return dbmodels.User{}, signInRefusal{reason: "invalid_birth_date", err: rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "birth_date")}
		}
		birthDate = sql.NullTime{Time: parsed, Valid: true}
	}
	agreedVersionIDs, err := s.signupConsents(ctx, tenant, msg.AgreedPageVersionIds)
	if err != nil {
		reason := "consent_lookup_failed"
		if connect.CodeOf(err) == connect.CodeInvalidArgument {
			reason = "invalid_consent"
		}
		return dbmodels.User{}, signInRefusal{reason: reason, err: err}
	}

	userID, err := uuid.NewV7()
	if err != nil {
		return dbmodels.User{}, err
	}
	user, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.User, error) {
		return txq.CreateUser(ctx, dbmodels.CreateUserParams{
			ID:        userID,
			TenantID:  uuid.NullUUID{UUID: tenant.ID, Valid: true},
			PublicID:  publicID,
			Email:     emailaddress.Normalize(claims.Email),
			Name:      name,
			BirthDate: birthDate,
		})
	})
	if dberr.IsUniqueViolation(err) {
		return dbmodels.User{}, refuse("concurrent_sign_in", connect.CodeAborted, "another sign-in is creating this account")
	}
	if err != nil {
		return dbmodels.User{}, err
	}
	user, err = txq.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenant.ID,
		ID:              user.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	})
	if err != nil {
		return dbmodels.User{}, err
	}
	for _, versionID := range agreedVersionIDs {
		if err := txq.CreateUserPageConsent(ctx, dbmodels.CreateUserPageConsentParams{
			TenantID:      tenant.ID,
			UserID:        user.ID,
			PageVersionID: versionID,
		}); err != nil {
			return dbmodels.User{}, err
		}
	}
	if err := tenantwebhooks.QueueReaderSignedUp(ctx, txq, tenant.ID, user.ID); err != nil {
		return dbmodels.User{}, err
	}
	return user, nil
}

func (s *apiServer) ListMyIdentities(
	ctx context.Context,
	req *publirav1.ListMyIdentitiesRequest,
) (*publirav1.ListMyIdentitiesResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	rows, err := s.queriesFor(ctx).ListUserIdentitiesForUser(ctx, dbmodels.ListUserIdentitiesForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list linked identities", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	identities := make([]*publirav1.LinkedIdentity, 0, len(rows))
	for _, row := range rows {
		identities = append(identities, &publirav1.LinkedIdentity{
			Provider: identityProviderToProto(row.Provider),
			Email:    row.EmailAtLink,
			LinkedAt: row.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	passkeys, err := s.countSignInPasskeys(ctx, s.queriesFor(ctx), tenant, user.ID)
	if err != nil {
		return nil, err
	}
	return &publirav1.ListMyIdentitiesResponse{
		Identities:  identities,
		HasPassword: user.PasswordHash.Valid,
		HasPasskey:  passkeys > 0,
	}, nil
}

// UnlinkIdentity removes the link to one provider account, once the request
// has confirmed the account, unless it is the last way an account without a
// password or a passkey signs in.
func (s *apiServer) UnlinkIdentity(
	ctx context.Context,
	req *publirav1.UnlinkIdentityRequest,
) (*publirav1.UnlinkIdentityResponse, error) {
	const action = "identity_unlink"
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, action, "failure", "", "", "invalid_session")
		return nil, err
	}
	fail := func(reason string, err error) (*publirav1.UnlinkIdentityResponse, error) {
		auth.AuditEvent(ctx, action, "failure", tenant.PublicID, user.PublicID, reason)
		return nil, err
	}
	provider, err := identityProviderFromProto(req.Provider)
	if err != nil {
		return fail("invalid_provider", err)
	}
	confirmation := accountConfirmation{
		password:    req.Password,
		provider:    req.ConfirmationProvider,
		idToken:     req.IdToken,
		nonce:       req.Nonce,
		passkeyJSON: req.PasskeyCredentialJson,
	}
	if !confirmation.single() {
		return fail("invalid_input", accountConfirmationRequiredError())
	}
	if err := s.chargeReaderAction(ctx, actionLinkIdentity, tenant.ID, user.ID); err != nil {
		return fail("rate_limited", err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fail("transaction_begin_failed", s.internalDBError(ctx, "failed to begin unlink transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// Locked so two unlinks at once cannot each see the other's link and
	// leave the account with no way in.
	locked, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fail("account_gone", invalidSessionError())
		}
		return fail("user_lock_failed", s.internalDBError(ctx, "failed to lock the account for an unlink", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	identities, err := txq.ListUserIdentitiesForUser(ctx, dbmodels.ListUserIdentitiesForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		return fail("identity_lookup_failed", s.internalDBError(ctx, "failed to list linked identities", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	var target *dbmodels.UserIdentity
	for i := range identities {
		if identities[i].Provider == provider {
			target = &identities[i]
		}
	}
	if target == nil {
		return fail("not_linked", connect.NewError(connect.CodeNotFound, "no account of this provider is linked"))
	}
	if !locked.PasswordHash.Valid && len(identities) == 1 {
		// The account row's lock orders this against DeletePasskey, which
		// takes it before counting the same ways in.
		passkeys, err := s.countSignInPasskeys(ctx, txq, tenant, user.ID)
		if err != nil {
			return fail("passkey_count_failed", err)
		}
		if passkeys == 0 {
			return fail("last_sign_in_method", connect.NewError(connect.CodeFailedPrecondition, "the account has no password or passkey, so it keeps its last linked provider"))
		}
	}
	// Checked against the locked row and spent on the transaction, after every
	// refusal above, so an unlink that does not happen spends nothing. A
	// sign-in to the provider being unlinked confirms it as well as any other:
	// the link is still there to check it against.
	if reason, err := s.confirmAccount(ctx, txq, tenant, locked, confirmation); err != nil {
		return fail(reason, err)
	}
	if err := outbox.QueueAppleSignInTokenRevocation(ctx, txq, *target); err != nil {
		return fail("revocation_enqueue_failed", s.internalError(ctx, "failed to queue the apple token revocation", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	if _, err := txq.DeleteUserIdentityForUser(ctx, dbmodels.DeleteUserIdentityForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		Provider: provider,
	}); err != nil {
		return fail("unlink_failed", s.internalDBError(ctx, "failed to unlink the identity", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	if err := enqueueReaderSignInMethodChangedNoticeEmail(ctx, txq, tenant.ID, user.ID, outbox.SignInMethodIdentityUnlinked, provider, target.ID); err != nil {
		return fail("notice_enqueue_failed", s.internalDBError(ctx, "failed to enqueue the provider unlinked notice email", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	if err := tx.Commit(); err != nil {
		return fail("transaction_commit_failed", s.internalDBError(ctx, "failed to commit unlink", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", tenant.PublicID, user.PublicID, provider)
	return &publirav1.UnlinkIdentityResponse{}, nil
}

// LinkIdentity links the provider account a fresh sign-in proves to the
// caller's account. The session names the account, so unlike a sign-in it
// does not ask the provider to vouch for the account's address: a reader who
// hides their address from Apple, or uses another one with Google, links that
// provider account here rather than opening a second account by signing in.
func (s *apiServer) LinkIdentity(
	ctx context.Context,
	req *publirav1.LinkIdentityRequest,
) (*publirav1.LinkIdentityResponse, error) {
	const action = "identity_link"
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, action, "failure", "", "", "invalid_session")
		return nil, err
	}
	fail := func(reason string, err error) (*publirav1.LinkIdentityResponse, error) {
		auth.AuditEvent(ctx, action, "failure", tenant.PublicID, user.PublicID, reason)
		return nil, err
	}
	provider, err := identityProviderFromProto(req.Provider)
	if err != nil {
		return fail("invalid_provider", err)
	}
	rawToken := strings.TrimSpace(req.IdToken)
	nonce := req.Nonce
	if rawToken == "" || strings.TrimSpace(nonce) == "" {
		return fail("invalid_input", connect.NewError(connect.CodeInvalidArgument, "id_token and nonce are required"))
	}
	code := strings.TrimSpace(req.AuthorizationCode)
	if code != "" && provider != signin.ProviderApple {
		return fail("invalid_input", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("only an Apple sign-in carries an authorization code"), "authorization_code"))
	}
	// Charged before the token is verified, which is the work a refused link
	// sent again past the limit would otherwise still cost.
	if err := s.chargeReaderAction(ctx, actionLinkIdentity, tenant.ID, user.ID); err != nil {
		return fail("rate_limited", err)
	}

	claims, err := s.verifyIDToken(ctx, tenant.ID, provider, rawToken, nonce, true)
	if err != nil {
		switch connect.CodeOf(err) {
		case connect.CodeUnauthenticated:
			// Not Unauthenticated: the session is fine, and a client drops a
			// session it gets Unauthenticated for.
			return fail("invalid_token", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid ID token"), "id_token"))
		case connect.CodeFailedPrecondition:
			return fail("provider_disabled", err)
		case connect.CodeUnavailable:
			return fail("provider_keys_unavailable", err)
		default:
			return fail("settings_lookup_failed", err)
		}
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return fail("transaction_begin_failed", s.internalDBError(ctx, "failed to begin link transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// Locked so a suspension committed since the session was checked is seen,
	// and so the refusals below hold until the link is written.
	locked, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fail("account_gone", invalidSessionError())
		}
		return fail("user_lock_failed", s.internalDBError(ctx, "failed to lock the account for a link", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	if locked.Status != "active" {
		return fail("account_not_active", invalidSessionError())
	}
	existing, err := txq.GetUserIdentityByProviderSubject(ctx, dbmodels.GetUserIdentityByProviderSubjectParams{
		TenantID: tenant.ID,
		Provider: provider,
		Subject:  claims.Subject,
	})
	switch {
	case err == nil && existing.UserID != user.ID:
		return fail("linked_to_another_reader", rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
			errors.New("the provider account signs in to another account"), rpcerrors.ReasonIdentityLinkedToAnotherAccount))
	case err == nil:
		return fail("provider_already_linked", providerAlreadyLinkedError())
	case !errors.Is(err, sql.ErrNoRows):
		return fail("identity_lookup_failed", s.internalDBError(ctx, "failed to read the provider account's link", err, "tenant_id", tenant.ID.String()))
	}
	_, err = txq.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		Provider: provider,
	})
	if err == nil {
		return fail("provider_already_linked", providerAlreadyLinkedError())
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fail("identity_lookup_failed", s.internalDBError(ctx, "failed to read the account's link", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}

	// Spent after every refusal above, as a sign-in spends it.
	if err := spendNonce(ctx, txq, tenant.ID, nonce, claims); err != nil {
		if errors.Is(err, errNonceReplayed) {
			return fail("nonce_replayed", confirmationNonceReplayedError())
		}
		return fail("nonce_spend_failed", s.internalDBError(ctx, "failed to spend the sign-in nonce", err, "tenant_id", tenant.ID.String()))
	}
	identityID, err := uuid.NewV7()
	if err != nil {
		return fail("identity_id_failed", s.internalError(ctx, "failed to generate an identity id", err))
	}
	identity, err := txq.CreateUserIdentity(ctx, dbmodels.CreateUserIdentityParams{
		ID:          identityID,
		TenantID:    tenant.ID,
		UserID:      user.ID,
		Provider:    provider,
		Subject:     claims.Subject,
		EmailAtLink: claims.Email,
	})
	if dberr.IsUniqueViolation(err) {
		return fail("concurrent_link", connect.NewError(connect.CodeAborted, "another sign-in is linking this account"))
	}
	if err != nil {
		return fail("link_failed", s.internalDBError(ctx, "failed to link the identity", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	if code != "" {
		if err := outbox.QueueAppleSignInCodeExchange(ctx, txq, s.encryptor, tenant.ID, identity.ID,
			signin.HashNonce(nonce), claims.Audience, code, strings.TrimSpace(req.RedirectUri)); err != nil {
			return fail("code_exchange_enqueue_failed", s.internalError(ctx, "failed to queue the apple code exchange", err, "tenant_id", tenant.ID.String()))
		}
	}
	if err := tx.Commit(); err != nil {
		return fail("transaction_commit_failed", s.internalDBError(ctx, "failed to commit link", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String()))
	}
	auth.AuditEvent(ctx, action, "success", tenant.PublicID, user.PublicID, provider)
	return &publirav1.LinkIdentityResponse{
		Identity: &publirav1.LinkedIdentity{
			Provider: identityProviderToProto(identity.Provider),
			Email:    identity.EmailAtLink,
			LinkedAt: identity.CreatedAt.UTC().Format(time.RFC3339),
		},
	}, nil
}

func providerAlreadyLinkedError() error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition,
		errors.New("an account of this provider is linked already"), rpcerrors.ReasonProviderAlreadyLinked)
}

// confirmWithIdentity checks the fresh sign-in an account without a password
// confirms a step with, and spends its nonce on queries.
func (s *apiServer) confirmWithIdentity(
	ctx context.Context,
	queries dbmodels.Querier,
	tenantID, userID uuid.UUID,
	providerValue publirav1.IdentityProvider,
	rawToken, nonce string,
) error {
	claims, err := s.verifyIdentityConfirmation(ctx, queries, tenantID, userID, providerValue, rawToken, nonce)
	if err != nil {
		return err
	}
	return s.spendConfirmationNonce(ctx, queries, tenantID, nonce, claims)
}

// verifyIdentityConfirmation checks that a fresh sign-in is of a provider
// linked to the account, without writing anything.
func (s *apiServer) verifyIdentityConfirmation(
	ctx context.Context,
	queries dbmodels.Querier,
	tenantID, userID uuid.UUID,
	providerValue publirav1.IdentityProvider,
	rawToken, nonce string,
) (signin.Claims, error) {
	provider, err := identityProviderFromProto(providerValue)
	if err != nil {
		return signin.Claims{}, err
	}
	if strings.TrimSpace(rawToken) == "" || strings.TrimSpace(nonce) == "" {
		return signin.Claims{}, connect.NewError(connect.CodeInvalidArgument, "id_token and nonce are required")
	}
	identity, err := queries.GetUserIdentityForUser(ctx, dbmodels.GetUserIdentityForUserParams{
		TenantID: tenantID,
		UserID:   userID,
		Provider: provider,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return signin.Claims{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("no account of this provider is linked"), "provider")
	}
	if err != nil {
		return signin.Claims{}, s.internalDBError(ctx, "failed to read the linked identity", err, "tenant_id", tenantID.String(), "user_id", userID.String())
	}
	// The refusals below are not Unauthenticated: the session is fine, the
	// confirmation is not the account's, as a wrong password is not, and a
	// client drops a session it gets Unauthenticated for.
	claims, err := s.verifyIDToken(ctx, tenantID, provider, rawToken, nonce, false)
	if connect.CodeOf(err) == connect.CodeUnauthenticated {
		return signin.Claims{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid ID token"), "id_token")
	}
	if err != nil {
		return signin.Claims{}, err
	}
	if claims.Subject != identity.Subject {
		return signin.Claims{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the ID token is not of the linked account"), "id_token")
	}
	// spendConfirmationNonce stays the check that closes the race; this one
	// refuses a replay before the caller charges anything for it.
	spent, err := queries.SignInNonceIsSpent(ctx, dbmodels.SignInNonceIsSpentParams{
		TenantID:  tenantID,
		NonceHash: signin.HashNonce(nonce),
	})
	if err != nil {
		return signin.Claims{}, s.internalDBError(ctx, "failed to read the sign-in nonce", err, "tenant_id", tenantID.String())
	}
	if spent {
		return signin.Claims{}, confirmationNonceReplayedError()
	}
	return claims, nil
}

func confirmationNonceReplayedError() error {
	return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the nonce was used already"), "nonce")
}

// spendConfirmationNonce spends the nonce of a sign-in
// verifyIdentityConfirmation accepted, so the same sign-in confirms one step.
func (s *apiServer) spendConfirmationNonce(ctx context.Context, queries dbmodels.Querier, tenantID uuid.UUID, nonce string, claims signin.Claims) error {
	if err := spendNonce(ctx, queries, tenantID, nonce, claims); err != nil {
		if errors.Is(err, errNonceReplayed) {
			return confirmationNonceReplayedError()
		}
		return s.internalDBError(ctx, "failed to spend the sign-in nonce", err, "tenant_id", tenantID.String())
	}
	return nil
}
