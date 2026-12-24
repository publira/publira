package platformapi

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformsignin"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	googleIdentity    = publirasplatformv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE
	microsoftIdentity = publirasplatformv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT

	consoleGoogleClientID    = "123456-console.apps.googleusercontent.com"
	consoleMicrosoftClientID = "11111111-2222-3333-4444-555555555555"
	consoleDirectoryID       = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	otherDirectoryID         = "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee"
	consoleObjectID          = "12345678-90ab-cdef-1234-567890abcdef"
)

type identityEnv struct {
	*operatorMfaEnv
	google    *signintest.Provider
	microsoft *signintest.Provider
	operators publirasplatformv1connect.PlatformOperatorServiceClient
}

// newIdentityEnv is a platform with a Google and a Microsoft client.
func newIdentityEnv(t *testing.T) *identityEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	env := &identityEnv{
		google:    signintest.NewProvider(t),
		microsoft: signintest.NewProviderWithKeyIssuer(t, signin.MicrosoftIssuerTemplate),
	}
	api := newAPI(db, dbmodels.New(db), slog.Default(), newTestEncryptor(t), nil, testutil.TokenManager(), nil, openMailGuard(), nil)
	api.server.idTokens = signintest.Verifier(signintest.NewProvider(t), env.google, env.microsoft)
	server := newPlatformTestServer(handlerFromServer(api.server))
	t.Cleanup(server.Close)
	transport := connecthttp.NewTransport(server.Client(), server.URL)
	env.operatorMfaEnv = &operatorMfaEnv{
		server:   server,
		pg:       pg,
		db:       db,
		operator: pg.SeedPlatformOperator(t, "PLATIDEN0001", "operator@example.com", "Operator"),
		auth:     publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(transport)),
	}
	env.operators = publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(transport))
	if _, err := platformsignin.Save(context.Background(), db, slog.Default(), newTestEncryptor(t), auditlog.SystemPlatformActor, platformsignin.SaveParams{
		Google:    &platformsignin.GoogleClient{ClientID: consoleGoogleClientID},
		Microsoft: &platformsignin.MicrosoftClient{ClientID: consoleMicrosoftClientID, DirectoryID: consoleDirectoryID},
	}); err != nil {
		t.Fatalf("save the platform's clients: %v", err)
	}
	return env
}

func (e *identityEnv) googleToken(t *testing.T, clientID, subject, nonce string) *publirasplatformv1.PlatformAuthServiceIdToken {
	t.Helper()
	return &publirasplatformv1.PlatformAuthServiceIdToken{
		Provider: googleIdentity,
		IdToken: e.google.Sign(t, signintest.Token{
			Issuer:   "https://accounts.google.com",
			Subject:  subject,
			Audience: clientID,
			Email:    "staff@example.com",
			Nonce:    signin.HashNonce(nonce),
		}),
		Nonce: nonce,
	}
}

func (e *identityEnv) microsoftToken(t *testing.T, clientID, directoryID, nonce string) *publirasplatformv1.PlatformAuthServiceIdToken {
	t.Helper()
	return &publirasplatformv1.PlatformAuthServiceIdToken{
		Provider: microsoftIdentity,
		IdToken:  e.microsoft.Sign(t, signintest.MicrosoftToken(clientID, directoryID, consoleObjectID, "staff@example.com", true, nonce)),
		Nonce:    nonce,
	}
}

// token is a sign-in to the provider account the tests link.
func (e *identityEnv) token(t *testing.T, provider publirasplatformv1.IdentityProvider, nonce string) *publirasplatformv1.PlatformAuthServiceIdToken {
	t.Helper()
	if provider == googleIdentity {
		return e.googleToken(t, consoleGoogleClientID, "google-staff", nonce)
	}
	return e.microsoftToken(t, consoleMicrosoftClientID, consoleDirectoryID, nonce)
}

func (e *identityEnv) signIn(token *publirasplatformv1.PlatformAuthServiceIdToken) (*publirasplatformv1.PlatformAuthServiceLoginWithIdTokenResponse, error) {
	return e.auth.LoginWithIdToken(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginWithIdTokenRequest{Identity: token})
}

func (e *identityEnv) link(t *testing.T, provider publirasplatformv1.IdentityProvider) {
	t.Helper()
	if _, err := e.auth.LinkIdentity(e.session(), &publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: e.token(t, provider, "link "+provider.String()),
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("LinkIdentity %s: %v", provider, err)
	}
}

func (e *identityEnv) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := e.pg.DB.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

// setPasswordSignIn turns the password sign-in off, or on again.
func (e *identityEnv) setPasswordSignIn(t *testing.T, disabled bool) {
	t.Helper()
	ctx := context.Background()
	config, err := platformsignin.Get(ctx, dbmodels.New(e.db))
	if err != nil {
		t.Fatalf("read the sign-in settings: %v", err)
	}
	if _, err := platformsignin.Save(ctx, e.db, slog.Default(), nil, auditlog.SystemPlatformActor, platformsignin.SaveParams{
		PasswordDisabled: &disabled,
		ExpectedRevision: config.Revision,
	}); err != nil {
		t.Fatalf("turn the password sign-in off = %t: %v", disabled, err)
	}
}

func (e *identityEnv) auditRows(t *testing.T, action, outcome, reason string) int {
	t.Helper()
	return countRows(t, e.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1 AND outcome = $2 AND reason = $3", action, outcome, reason)
}

// addOperator adds an operator and answers the secret of the link mailed to
// them.
func (e *identityEnv) addOperator(t *testing.T, email string) string {
	t.Helper()
	superAdmin := e.pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Super Admin")
	if _, err := e.operators.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: email,
		Role:  auth.RolePlatformOperator,
	}); err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	processPasswordResetRequests(t, e.pg)
	return platformPasswordLinkMail(t, e.pg).Token
}

func assertCode(t *testing.T, what string, err error, want connect.Code) {
	t.Helper()
	if connect.CodeOf(err) != want {
		t.Fatalf("%s = %v, want %v", what, err, want)
	}
}

func assertReason(t *testing.T, what string, err error, want string) {
	t.Helper()
	assertCode(t, what, err, connect.CodeFailedPrecondition)
	if got := mfaErrorReason(t, err); got != want {
		t.Fatalf("%s reason = %q, want %q", what, got, want)
	}
}

func TestDBListSignInProvidersNamesTheRegisteredClients(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	resp, err := env.auth.ListSignInProviders(context.Background(), &publirasplatformv1.PlatformAuthServiceListSignInProvidersRequest{})
	if err != nil {
		t.Fatalf("ListSignInProviders: %v", err)
	}
	if len(resp.Providers) != 2 ||
		resp.Providers[0].Provider != googleIdentity || resp.Providers[0].ClientId != consoleGoogleClientID ||
		resp.Providers[1].Provider != microsoftIdentity || resp.Providers[1].ClientId != consoleMicrosoftClientID || resp.Providers[1].DirectoryId != consoleDirectoryID {
		t.Fatalf("providers = %+v, want the Google and Microsoft clients", resp.Providers)
	}
}

// An operator signs in through either provider they linked, and is not asked
// for the console's own second factor although the policy requires it.
func TestDBLinkedOperatorSignsInWithEitherProvider(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	requireOperatorMfa(t, env.pg)
	for _, provider := range []publirasplatformv1.IdentityProvider{googleIdentity, microsoftIdentity} {
		env.link(t, provider)

		resp, err := env.signIn(env.token(t, provider, "sign in "+provider.String()))
		if err != nil {
			t.Fatalf("LoginWithIdToken %s: %v", provider, err)
		}
		if resp.User.GetPublicId() != env.operator.PublicID {
			t.Fatalf("signed in as %q, want %q", resp.User.GetPublicId(), env.operator.PublicID)
		}
		me, err := env.auth.GetMe(testutil.WithBearer(context.Background(), resp.AccessToken.GetToken()), &publirasplatformv1.PlatformAuthServiceGetMeRequest{})
		if err != nil || me.User.GetPublicId() != env.operator.PublicID {
			t.Fatalf("GetMe on the issued session = %+v, %v", me, err)
		}
	}
	if got := env.login(t, env.operator); got.AccessToken != nil {
		t.Fatal("the password sign-in skipped the second factor the policy requires")
	}
	for _, reason := range []string{signin.ProviderGoogle, signin.ProviderMicrosoft} {
		for _, action := range []string{auditActionIdentityLinked, auditActionIdentitySignedIn} {
			if got := env.auditRows(t, action, auditlog.OutcomeSuccess, reason); got != 1 {
				t.Errorf("%s entries for %s = %d, want 1", action, reason, got)
			}
		}
	}
}

// Every account that may not sign in gets the same answer, and none of them is
// created or given a session.
func TestDBIdTokenSignInRefusesAnAccountThatMayNotSignIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	users := countRows(t, env.pg, "SELECT count(*) FROM platform_users")

	// The address of the token is the operator's, which links nothing.
	_, err := env.signIn(env.token(t, googleIdentity, "no identity"))
	assertReason(t, "sign-in without a linked identity", err, rpcerrors.ReasonIdentityNotLinked)

	env.link(t, googleIdentity)
	env.exec(t, "UPDATE platform_users SET status = 'suspended' WHERE id = $1", env.operator.ID)
	_, err = env.signIn(env.token(t, googleIdentity, "suspended"))
	assertReason(t, "sign-in of a suspended operator", err, rpcerrors.ReasonIdentityNotLinked)

	env.exec(t, "UPDATE platform_users SET status = 'active' WHERE id = $1", env.operator.ID)
	env.exec(t, "DELETE FROM platform_user_roles WHERE platform_user_id = $1", env.operator.ID)
	_, err = env.signIn(env.token(t, googleIdentity, "no role"))
	assertReason(t, "sign-in of an operator without a role", err, rpcerrors.ReasonIdentityNotLinked)

	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_users"); got != users {
		t.Fatalf("operators = %d, want %d", got, users)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1", auditActionIdentitySignedIn); got != 0 {
		t.Fatalf("sign-in entries = %d, want none", got)
	}
}

func TestDBIdTokenSignInRefusesATokenThatIsNotThePlatforms(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	env.link(t, microsoftIdentity)

	otherNonce := env.token(t, googleIdentity, "issued for")
	otherNonce.Nonce = "sent with"
	for name, token := range map[string]*publirasplatformv1.PlatformAuthServiceIdToken{
		"Google client":       env.googleToken(t, "999-other.apps.googleusercontent.com", "google-staff", "a"),
		"Microsoft client":    env.microsoftToken(t, "99999999-2222-3333-4444-555555555555", consoleDirectoryID, "b"),
		"Microsoft directory": env.microsoftToken(t, consoleMicrosoftClientID, otherDirectoryID, "c"),
		"nonce":               otherNonce,
	} {
		_, err := env.signIn(token)
		assertCode(t, "sign-in with a token of another "+name, err, connect.CodeUnauthenticated)
	}

	token := env.token(t, googleIdentity, "replayed")
	if _, err := env.signIn(token); err != nil {
		t.Fatalf("first use of the token: %v", err)
	}
	_, err := env.signIn(token)
	assertCode(t, "second use of the token", err, connect.CodeUnauthenticated)
	// The token carries the hash of the nonce, which is accepted as well.
	token.Nonce = signin.HashNonce(token.Nonce)
	_, err = env.signIn(token)
	assertCode(t, "second use of the token with its nonce hashed", err, connect.CodeUnauthenticated)

	env.exec(t, "UPDATE platform_sign_in_config SET google_client_id = NULL")
	_, err = env.signIn(env.token(t, googleIdentity, "no client"))
	assertCode(t, "sign-in with a provider that has no client", err, connect.CodeFailedPrecondition)
}

// The link mailed to an operator who was just added sets up either provider,
// once, and leaves the account without a password.
func TestDBNewOperatorSetsUpSignInWithAProvider(t *testing.T) {
	t.Parallel()

	for _, provider := range []publirasplatformv1.IdentityProvider{googleIdentity, microsoftIdentity} {
		t.Run(provider.String(), func(t *testing.T) {
			t.Parallel()

			env := newIdentityEnv(t)
			link := env.addOperator(t, "new-operator@example.com")
			verified, err := env.auth.VerifyPasswordResetToken(context.Background(), &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest{Token: link})
			if err != nil || !verified.Valid || !verified.AcceptsIdToken {
				t.Fatalf("VerifyPasswordResetToken = %+v, %v, want a link that takes an ID token", verified, err)
			}

			setUp := func(token string, nonce string) error {
				_, err := env.auth.SetUpSignInWithIdToken(context.Background(), &publirasplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenRequest{
					Token:    token,
					Identity: env.token(t, provider, nonce),
				})
				return err
			}
			assertCode(t, "setup with an unknown link", setUp("unknown", "unknown"), connect.CodeNotFound)
			if err := setUp(link, "set up"); err != nil {
				t.Fatalf("SetUpSignInWithIdToken: %v", err)
			}
			assertCode(t, "second setup with the link", setUp(link, "again"), connect.CodeFailedPrecondition)

			signedIn, err := env.signIn(env.token(t, provider, "sign in"))
			if err != nil {
				t.Fatalf("LoginWithIdToken: %v", err)
			}
			session := testutil.WithBearer(context.Background(), signedIn.AccessToken.GetToken())
			identities, err := env.auth.ListMyIdentities(session, &publirasplatformv1.PlatformAuthServiceListMyIdentitiesRequest{})
			if err != nil {
				t.Fatalf("ListMyIdentities: %v", err)
			}
			if identities.HasPassword || len(identities.Identities) != 1 || identities.Identities[0].Provider != provider || identities.Identities[0].Email != "staff@example.com" {
				t.Fatalf("identities = %+v, want the one linked and no password", identities)
			}
			_, err = env.auth.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{Email: "new-operator@example.com", Password: "a-guessed-password"})
			assertCode(t, "password sign-in of an account without a password", err, connect.CodeUnauthenticated)

			// The provider account is the only way in, so it re-authenticates the
			// operator and cannot be taken off.
			reauthenticated, err := env.auth.Reauthenticate(session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Identity: env.token(t, provider, "reauthenticate")})
			if err != nil || reauthenticated.StepUpToken.GetToken() == "" {
				t.Fatalf("Reauthenticate = %+v, %v, want a step-up token", reauthenticated, err)
			}
			_, err = env.auth.UnlinkIdentity(session, &publirasplatformv1.PlatformAuthServiceUnlinkIdentityRequest{
				Provider:     provider,
				Confirmation: env.token(t, provider, "unlink"),
			})
			assertCode(t, "unlinking the last way to sign in", err, connect.CodeFailedPrecondition)
		})
	}
}

// A link that an account with a way to sign in asked for resets its password
// and nothing else.
func TestDBSetUpSignInRefusesALinkOfAnAccountAlreadySetUp(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	if _, err := env.auth.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{Email: env.operator.Email}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, env.pg)
	link := platformPasswordLinkMail(t, env.pg).Token
	verified, err := env.auth.VerifyPasswordResetToken(context.Background(), &publirasplatformv1.PlatformAuthServiceVerifyPasswordResetTokenRequest{Token: link})
	if err != nil || !verified.Valid || verified.AcceptsIdToken {
		t.Fatalf("VerifyPasswordResetToken = %+v, %v, want a link that takes a password alone", verified, err)
	}
	_, err = env.auth.SetUpSignInWithIdToken(context.Background(), &publirasplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenRequest{
		Token:    link,
		Identity: env.token(t, googleIdentity, "reset link"),
	})
	assertCode(t, "setup with a reset link", err, connect.CodeFailedPrecondition)
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_identities"); got != 0 {
		t.Fatalf("identities = %d, want none", got)
	}
	// The refusal spent neither the link nor the operator's reset.
	if _, err := env.auth.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{Token: link, NewPassword: "another-password-of-mine"}); err != nil {
		t.Fatalf("ConfirmPasswordReset with the refused link: %v", err)
	}
}

func TestDBSetUpSignInRefusesAnExpiredLink(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	link := env.addOperator(t, "new-operator@example.com")
	env.exec(t, "UPDATE platform_user_password_reset_tokens SET expires_at = $1", time.Now().Add(-time.Minute))
	_, err := env.auth.SetUpSignInWithIdToken(context.Background(), &publirasplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenRequest{
		Token:    link,
		Identity: env.token(t, googleIdentity, "expired"),
	})
	assertCode(t, "setup with an expired link", err, connect.CodeFailedPrecondition)
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_identities"); got != 0 {
		t.Fatalf("identities = %d, want none", got)
	}
}

func TestDBLinkIdentityAsksForProofOfTheOperator(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	link := func(req *publirasplatformv1.PlatformAuthServiceLinkIdentityRequest) error {
		_, err := env.auth.LinkIdentity(env.session(), req)
		return err
	}
	assertCode(t, "link without a proof", link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, googleIdentity, "1"),
	}), connect.CodeInvalidArgument)
	assertCode(t, "link with a wrong password", link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, googleIdentity, "2"), Password: "not-the-password",
	}), connect.CodeInvalidArgument)
	assertCode(t, "link confirmed by the account being linked", link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, googleIdentity, "3"), Confirmation: env.token(t, googleIdentity, "4"),
	}), connect.CodeInvalidArgument)
	// Behind a session, a refused token never reads as the session ending.
	assertCode(t, "link of a token of another directory", link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.microsoftToken(t, consoleMicrosoftClientID, otherDirectoryID, "5"), Password: testutil.SeededPassword,
	}), connect.CodeInvalidArgument)
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_identities"); got != 0 {
		t.Fatalf("identities = %d, want none", got)
	}

	secret, _ := env.enroll(t)
	if err := link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, googleIdentity, "6"), Code: operatorMfaCode(t, secret, 1),
	}); err != nil {
		t.Fatalf("link with a code: %v", err)
	}
	if err := link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, microsoftIdentity, "7"), Confirmation: env.token(t, googleIdentity, "8"),
	}); err != nil {
		t.Fatalf("link with a sign-in to the linked account: %v", err)
	}
	assertReason(t, "link of a second account of a provider", link(&publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.googleToken(t, consoleGoogleClientID, "google-other", "9"), Password: testutil.SeededPassword,
	}), rpcerrors.ReasonProviderAlreadyLinked)
}

func TestDBLinkIdentityRefusesAnAccountOfAnotherOperator(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	other := env.pg.SeedPlatformOperator(t, "PLATIDEN0002", "other@example.com", "Other Operator")
	_, err := env.auth.LinkIdentity(testutil.WithBearer(context.Background(), issueDBIntegrationToken(other)), &publirasplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.token(t, googleIdentity, "other operator"),
		Password: testutil.SeededPassword,
	})
	assertReason(t, "link of another operator's account", err, rpcerrors.ReasonIdentityLinkedToAnotherAccount)
}

func TestDBUnlinkIdentity(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	unlink := func(provider publirasplatformv1.IdentityProvider, password string) error {
		_, err := env.auth.UnlinkIdentity(env.session(), &publirasplatformv1.PlatformAuthServiceUnlinkIdentityRequest{Provider: provider, Password: password})
		return err
	}
	env.link(t, googleIdentity)
	assertCode(t, "unlink of a provider that is not linked", unlink(microsoftIdentity, testutil.SeededPassword), connect.CodeNotFound)
	assertCode(t, "unlink with a wrong password", unlink(googleIdentity, "not-the-password"), connect.CodeInvalidArgument)
	if err := unlink(googleIdentity, testutil.SeededPassword); err != nil {
		t.Fatalf("UnlinkIdentity: %v", err)
	}
	_, err := env.signIn(env.token(t, googleIdentity, "after unlinking"))
	assertReason(t, "sign-in with an unlinked account", err, rpcerrors.ReasonIdentityNotLinked)
	if got := env.auditRows(t, auditActionIdentityUnlinked, auditlog.OutcomeSuccess, signin.ProviderGoogle); got != 1 {
		t.Fatalf("unlink entries = %d, want 1", got)
	}
}

func TestDBReauthenticateTakesTheLinkedAccountAlone(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	session := issueDBIntegrationToken(env.operator)
	by := func(token *publirasplatformv1.PlatformAuthServiceIdToken) error {
		_, err := reauthenticate(t, env.operatorMfaEnv, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Identity: token})
		return err
	}
	assertCode(t, "re-authentication by an account that is not linked", by(env.token(t, googleIdentity, "1")), connect.CodeInvalidArgument)
	env.link(t, googleIdentity)
	assertCode(t, "re-authentication by another Google account", by(env.googleToken(t, consoleGoogleClientID, "google-other", "2")), connect.CodeInvalidArgument)

	token := env.token(t, googleIdentity, "3")
	if err := by(token); err != nil {
		t.Fatalf("re-authentication by the linked account: %v", err)
	}
	assertCode(t, "re-authentication by a token already used", by(token), connect.CodeInvalidArgument)
	token.Nonce = signin.HashNonce(token.Nonce)
	assertCode(t, "re-authentication by a token already used, its nonce hashed", by(token), connect.CodeInvalidArgument)
	if got := env.auditRows(t, auditActionReauthenticated, auditlog.OutcomeSuccess, signin.ProviderGoogle); got != 1 {
		t.Fatalf("re-authentication entries = %d, want 1", got)
	}
	_, err := reauthenticate(t, env.operatorMfaEnv, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{
		Identity: env.token(t, googleIdentity, "4"), Password: testutil.SeededPassword,
	})
	assertCode(t, "re-authentication with two proofs", err, connect.CodeInvalidArgument)
}

// While the password sign-in is off, a password is refused before anything
// about the address or the password is looked at, and a linked provider still
// signs in.
func TestDBPasswordSignInTurnedOff(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	login := func(email, password string) error {
		_, err := env.auth.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{Email: email, Password: password})
		return err
	}
	env.setPasswordSignIn(t, true)

	// More attempts than the sign-in limit admits, none of which it counts.
	for range 30 {
		assertReason(t, "Login with the right password", login("operator@example.com", testutil.SeededPassword), rpcerrors.ReasonPasswordSignInDisabled)
	}
	assertReason(t, "Login with a wrong password", login("operator@example.com", "not the password"), rpcerrors.ReasonPasswordSignInDisabled)
	assertReason(t, "Login with an address no operator has", login("nobody@example.com", testutil.SeededPassword), rpcerrors.ReasonPasswordSignInDisabled)

	providers, err := env.auth.ListSignInProviders(context.Background(), &publirasplatformv1.PlatformAuthServiceListSignInProvidersRequest{})
	if err != nil || !providers.PasswordSignInDisabled || len(providers.Providers) != 2 {
		t.Fatalf("ListSignInProviders = %+v, %v, want both providers and the password sign-in off", providers, err)
	}
	if _, err := env.signIn(env.token(t, googleIdentity, "while off")); err != nil {
		t.Fatalf("LoginWithIdToken while the password sign-in is off: %v", err)
	}

	env.setPasswordSignIn(t, false)
	if err := login("operator@example.com", testutil.SeededPassword); err != nil {
		t.Fatalf("Login once the password sign-in is on again: %v", err)
	}
}

// A password sign-in that was waiting for its second factor does not finish
// once the password sign-in is off.
func TestDBPasswordSignInTurnedOffEndsPendingChallenges(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	requireOperatorMfa(t, env.pg)
	enroll := env.login(t, env.operator).MfaChallenge
	secret, _ := env.enroll(t)
	verify := env.login(t, env.operator).MfaChallenge
	if enroll.GetKind() != publirasplatformv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL || verify.GetKind() != publirasplatformv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("challenges = %v, %v, want one to enroll and one to verify", enroll.GetKind(), verify.GetKind())
	}
	env.setPasswordSignIn(t, true)

	ctx := context.Background()
	_, err := env.auth.VerifyMfa(ctx, &publirasplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: verify.Token, Code: operatorMfaCode(t, secret, 1)})
	assertReason(t, "VerifyMfa", err, rpcerrors.ReasonPasswordSignInDisabled)
	_, err = env.auth.StartMfaEnrollment(ctx, &publirasplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: enroll.Token})
	assertReason(t, "StartMfaEnrollment", err, rpcerrors.ReasonPasswordSignInDisabled)
	_, err = env.auth.ConfirmMfaEnrollment(ctx, &publirasplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{ChallengeToken: enroll.Token, Code: operatorMfaCode(t, secret, 1)})
	assertReason(t, "ConfirmMfaEnrollment", err, rpcerrors.ReasonPasswordSignInDisabled)
}

// The link mailed to a new operator is not spent on a password that would sign
// them in to nothing, and still links a provider.
func TestDBPasswordSignInTurnedOffKeepsANewOperatorsLinkForAProvider(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	link := env.addOperator(t, "new-operator@example.com")
	env.setPasswordSignIn(t, true)

	_, err := env.auth.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{Token: link, NewPassword: "new-password-1"})
	assertReason(t, "ConfirmPasswordReset", err, rpcerrors.ReasonPasswordSignInDisabled)
	if _, err := env.auth.SetUpSignInWithIdToken(context.Background(), &publirasplatformv1.PlatformAuthServiceSetUpSignInWithIdTokenRequest{
		Token:    link,
		Identity: env.token(t, googleIdentity, "set up"),
	}); err != nil {
		t.Fatalf("SetUpSignInWithIdToken: %v", err)
	}
	if _, err := env.signIn(env.token(t, googleIdentity, "sign in")); err != nil {
		t.Fatalf("LoginWithIdToken: %v", err)
	}
}

func TestDBPasswordSignInTurnedOffKeepsTheLastLink(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	env.link(t, microsoftIdentity)
	env.setPasswordSignIn(t, true)
	unlink := func(provider publirasplatformv1.IdentityProvider) error {
		_, err := env.auth.UnlinkIdentity(env.session(), &publirasplatformv1.PlatformAuthServiceUnlinkIdentityRequest{Provider: provider, Password: testutil.SeededPassword})
		return err
	}

	if err := unlink(googleIdentity); err != nil {
		t.Fatalf("UnlinkIdentity with another provider linked: %v", err)
	}
	assertCode(t, "UnlinkIdentity of the last one", unlink(microsoftIdentity), connect.CodeFailedPrecondition)
	env.setPasswordSignIn(t, false)
	if err := unlink(microsoftIdentity); err != nil {
		t.Fatalf("UnlinkIdentity of the last one once the password sign-in is on: %v", err)
	}
}
