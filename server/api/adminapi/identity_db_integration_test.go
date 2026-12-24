package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	googleIdentity    = publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE
	microsoftIdentity = publiraadminv1.IdentityProvider_IDENTITY_PROVIDER_MICROSOFT

	testConsoleGoogleClientID    = "123-console.apps.googleusercontent.com"
	testConsoleMicrosoftClientID = "99999999-2222-3333-4444-555555555555"
	testConsoleDirectoryID       = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	testOtherDirectoryID         = "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee"
	testStaffObjectID            = "12345678-90ab-cdef-1234-567890abcdef"
	testStaffGoogleSubject       = "google-staff"
)

type identityEnv struct {
	*adminDBEnv
	tenant    adminDBTenant
	google    *signintest.Provider
	microsoft *signintest.Provider
}

// newIdentityEnv is a tenant whose readers sign in with Google and Microsoft,
// and whose console has no client of its own yet.
func newIdentityEnv(t *testing.T) *identityEnv {
	t.Helper()

	env := &identityEnv{
		google:    signintest.NewProvider(t),
		microsoft: signintest.NewProviderWithKeyIssuer(t, signin.MicrosoftIssuerTemplate),
	}
	env.adminDBEnv = newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.idTokens = signintest.Verifier(signintest.NewProvider(t), env.google, env.microsoft)
	})
	env.tenant = env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	if _, err := updateDBSignInSettings(env.adminDBEnv, env.tenant, &publiraadminv1.UpdateTenantSignInSettingsRequest{
		Google:    &publiraadminv1.GoogleSignInSettingsUpdate{Enabled: true, WebClientId: testSignInWebClientID, IosClientId: testSignInIOSClientID},
		Microsoft: &publiraadminv1.MicrosoftSignInSettingsUpdate{Enabled: true, ClientId: testSignInMicrosoftClientID},
	}); err != nil {
		t.Fatalf("UpdateTenantSignInSettings: %v", err)
	}
	return env
}

func (e *identityEnv) registerConsoleClients(t *testing.T) {
	t.Helper()
	if _, err := updateDBConsoleSignInSettings(e.adminDBEnv, e.tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google:    &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: testConsoleGoogleClientID},
		Microsoft: &publiraadminv1.TenantConsoleMicrosoftSignInClientUpdate{ClientId: testConsoleMicrosoftClientID, DirectoryId: testConsoleDirectoryID},
	}); err != nil {
		t.Fatalf("UpdateTenantConsoleSignInSettings: %v", err)
	}
}

func (e *identityEnv) googleToken(t *testing.T, clientID, subject, nonce string) *publiraadminv1.AdminAuthServiceIdToken {
	t.Helper()
	return &publiraadminv1.AdminAuthServiceIdToken{
		Provider: googleIdentity,
		IdToken: e.google.Sign(t, signintest.Token{
			Issuer:   "https://accounts.google.com",
			Subject:  subject,
			Audience: clientID,
			Email:    "staff@example.com",
			Name:     "Google Staff",
			Nonce:    signin.HashNonce(nonce),
		}),
		Nonce: nonce,
	}
}

func (e *identityEnv) microsoftToken(t *testing.T, clientID, directoryID, nonce string) *publiraadminv1.AdminAuthServiceIdToken {
	t.Helper()
	return &publiraadminv1.AdminAuthServiceIdToken{
		Provider: microsoftIdentity,
		IdToken:  e.microsoft.Sign(t, signintest.MicrosoftToken(clientID, directoryID, testStaffObjectID, "staff@example.com", true, nonce)),
		Nonce:    nonce,
	}
}

func (e *identityEnv) signIn(token *publiraadminv1.AdminAuthServiceIdToken) (*publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse, error) {
	return e.authClient().LoginWithIdToken(context.Background(), &publiraadminv1.AdminAuthServiceLoginWithIdTokenRequest{
		Tenant: e.tenant.tenantContext(), Identity: token,
	})
}

func (e *identityEnv) accept(token, password string, identity *publiraadminv1.AdminAuthServiceIdToken) (*publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationResponse, error) {
	return e.authClient().AcceptTenantAdminInvitation(context.Background(), &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
		Tenant: e.tenant.tenantContext(), Token: token, Password: password, Identity: identity,
	})
}

// seedIdentity links the provider account subject names to user, as the site
// does when its owner links it there.
func (e *identityEnv) seedIdentity(t *testing.T, user testutil.TenantUser, provider, subject string) {
	t.Helper()
	e.exec(t, `INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link) VALUES ($1, $2, $3, $4, $5, 'staff@example.com')`,
		uuid.Must(uuid.NewV7()), e.tenant.Tenant.ID, user.ID, provider, subject)
}

func (e *identityEnv) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

func (e *identityEnv) auditRows(t *testing.T, action, reason string) int {
	t.Helper()
	return e.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND outcome = 'success' AND reason = $3",
		e.tenant.Tenant.ID, action, reason)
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
	if got := errorInfoReason(t, err); got != want {
		t.Fatalf("%s reason = %q, want %q", what, got, want)
	}
}

// The console offers the readers' client of each provider until it has one of
// its own, and nothing for a provider with neither.
func TestDBConsoleSignInProvidersFallBackToTheSiteClients(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	assertProviders := func(what string, want ...[2]string) {
		t.Helper()
		resp, err := env.authClient().ListSignInProviders(context.Background(), &publiraadminv1.AdminAuthServiceListSignInProvidersRequest{Tenant: env.tenant.tenantContext()})
		if err != nil {
			t.Fatalf("ListSignInProviders %s: %v", what, err)
		}
		got := make([][2]string, 0, len(resp.Providers))
		for _, provider := range resp.Providers {
			got = append(got, [2]string{provider.ClientId, provider.DirectoryId})
		}
		if len(got) != len(want) {
			t.Fatalf("providers %s = %v, want %v", what, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("providers %s = %v, want %v", what, got, want)
			}
		}
	}
	assertProviders("without console-only clients", [2]string{testSignInWebClientID, ""}, [2]string{testSignInMicrosoftClientID, ""})

	env.exec(t, "UPDATE tenant_google_sign_in_config SET web_client_id = NULL")
	assertProviders("with a Google client for the iOS app alone", [2]string{testSignInMicrosoftClientID, ""})

	env.registerConsoleClients(t)
	assertProviders("with console-only clients", [2]string{testConsoleGoogleClientID, ""}, [2]string{testConsoleMicrosoftClientID, testConsoleDirectoryID})
}

// A member signs in through the client in use, with an identity linked through
// either client, and is not asked for the console's own second factor although
// the account holds one.
func TestDBMemberSignsInWithALinkedIdentity(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	enrollMfa(t, env.adminDBEnv, env.tenant)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	env.seedIdentity(t, env.tenant.User, signin.ProviderMicrosoft, testConsoleDirectoryID+":"+testStaffObjectID)

	signInWithBoth := func(what, googleClientID, microsoftClientID string) {
		t.Helper()
		for _, token := range []*publiraadminv1.AdminAuthServiceIdToken{
			env.googleToken(t, googleClientID, testStaffGoogleSubject, "google "+what),
			env.microsoftToken(t, microsoftClientID, testConsoleDirectoryID, "microsoft "+what),
		} {
			resp, err := env.signIn(token)
			if err != nil {
				t.Fatalf("LoginWithIdToken %s %s: %v", token.Provider, what, err)
			}
			if resp.User.GetPublicId() != env.tenant.User.PublicID || resp.User.GetRole() != auth.RoleTenantAdmin {
				t.Fatalf("signed in %s as %+v, want the linked member", what, resp.User)
			}
			if _, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), resp.AccessToken.GetToken()), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: env.tenant.tenantContext()}); err != nil {
				t.Fatalf("GetMe on the issued session: %v", err)
			}
		}
	}
	signInWithBoth("with the site's clients", testSignInWebClientID, testSignInMicrosoftClientID)
	env.registerConsoleClients(t)
	signInWithBoth("with the console-only clients", testConsoleGoogleClientID, testConsoleMicrosoftClientID)

	login, err := env.adminLogin(t, env.tenant, env.tenant.User.Email, testutil.SeededPassword)
	if err != nil || login.AccessToken != nil {
		t.Fatalf("password sign-in = %+v, %v, want it to stop at the second factor", login, err)
	}
	for _, provider := range []string{signin.ProviderGoogle, signin.ProviderMicrosoft} {
		if got := env.auditRows(t, auditActionIdentitySignedIn, provider); got != 2 {
			t.Errorf("sign-in entries for %s = %d, want 2", provider, got)
		}
	}
}

// Every account that may not sign in gets the same answer, and none is created.
func TestDBIdTokenSignInRefusesAnAccountThatMayNotSignIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	member := env.seedMember(t, env.tenant, "TAMEMBER", "staff@example.com", auth.RoleTenantEditor)
	users := env.countRows(t, "SELECT count(*) FROM users")
	signIn := func(nonce string) error {
		_, err := env.signIn(env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, nonce))
		return err
	}

	// The address of the token is the member's, which links nothing.
	assertReason(t, "sign-in without a linked identity", signIn("no identity"), rpcerrors.ReasonIdentityNotLinked)

	env.seedIdentity(t, member, signin.ProviderGoogle, testStaffGoogleSubject)
	env.exec(t, "UPDATE users SET status = 'suspended' WHERE id = $1", member.ID)
	assertReason(t, "sign-in of a suspended member", signIn("suspended"), rpcerrors.ReasonIdentityNotLinked)

	env.exec(t, "UPDATE users SET status = 'active', email_verified_at = NULL WHERE id = $1", member.ID)
	assertReason(t, "sign-in of a member with an unconfirmed address", signIn("unconfirmed"), rpcerrors.ReasonIdentityNotLinked)

	env.exec(t, "UPDATE users SET email_verified_at = NOW() WHERE id = $1", member.ID)
	env.exec(t, "DELETE FROM tenant_user_roles WHERE user_id = $1", member.ID)
	assertReason(t, "sign-in of a reader without a role", signIn("no role"), rpcerrors.ReasonIdentityNotLinked)

	if got := env.countRows(t, "SELECT count(*) FROM users"); got != users {
		t.Fatalf("users = %d, want %d", got, users)
	}
	if got := env.auditRows(t, auditActionIdentitySignedIn, signin.ProviderGoogle); got != 0 {
		t.Fatalf("sign-in entries = %d, want none", got)
	}
}

func TestDBIdTokenSignInRefusesATokenThatIsNotTheConsoles(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	env.seedIdentity(t, env.tenant.User, signin.ProviderMicrosoft, testOtherDirectoryID+":"+testStaffObjectID)
	refused := func(what string, token *publiraadminv1.AdminAuthServiceIdToken) {
		t.Helper()
		_, err := env.signIn(token)
		assertCode(t, "sign-in with "+what, err, connect.CodeUnauthenticated)
	}

	refused("a token of the iOS app's client", env.googleToken(t, testSignInIOSClientID, testStaffGoogleSubject, "ios"))
	refused("a token of a console-only client that is not registered", env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, "early"))
	if _, err := env.signIn(env.microsoftToken(t, testSignInMicrosoftClientID, testOtherDirectoryID, "any directory")); err != nil {
		t.Fatalf("sign-in with the site's Microsoft client from any directory: %v", err)
	}

	env.registerConsoleClients(t)
	refused("a token of the site's Google client", env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "site google"))
	refused("a token of the site's Microsoft client", env.microsoftToken(t, testSignInMicrosoftClientID, testConsoleDirectoryID, "site microsoft"))
	refused("a token of another Microsoft directory", env.microsoftToken(t, testConsoleMicrosoftClientID, testOtherDirectoryID, "directory"))
	otherNonce := env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, "issued for")
	otherNonce.Nonce = "sent with"
	refused("a token issued for another nonce", otherNonce)

	token := env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, "replayed")
	if _, err := env.signIn(token); err != nil {
		t.Fatalf("first use of the token: %v", err)
	}
	refused("a token used before", token)
	token.Nonce = signin.HashNonce(token.Nonce)
	refused("a token used before, with its nonce hashed", token)

	// The site records the hash of the nonce it was sent.
	spent := env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, "spent on the site")
	env.exec(t, "INSERT INTO sign_in_nonces (tenant_id, nonce_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')", env.tenant.Tenant.ID, signin.HashNonce(spent.Nonce))
	refused("a token the site took", spent)

	env.exec(t, "DELETE FROM tenant_console_sign_in_config")
	env.exec(t, "UPDATE tenant_google_sign_in_config SET enabled = FALSE")
	_, err := env.signIn(env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "no client"))
	assertCode(t, "sign-in with a provider the console has no client for", err, connect.CodeFailedPrecondition)
}

// An invitation accepted with a provider account makes a member without a
// password, who signs in and re-authenticates with that account alone.
func TestDBAcceptingAnInvitationWithAProviderAccount(t *testing.T) {
	t.Parallel()

	for _, provider := range []string{signin.ProviderGoogle, signin.ProviderMicrosoft} {
		t.Run(provider, func(t *testing.T) {
			t.Parallel()

			env := newIdentityEnv(t)
			env.registerConsoleClients(t)
			token := func(nonce string) *publiraadminv1.AdminAuthServiceIdToken {
				if provider == signin.ProviderGoogle {
					return env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, nonce)
				}
				return env.microsoftToken(t, testConsoleMicrosoftClientID, testConsoleDirectoryID, nonce)
			}
			// The name each stand-in's token carries.
			name := map[string]string{signin.ProviderGoogle: "Google Staff", signin.ProviderMicrosoft: "Microsoft Reader"}[provider]
			const email = "invitee@tenant-a.example.com"
			env.seedAdminInvitation(t, env.tenant, email, "invitation")
			env.exec(t, "UPDATE tenant_admin_invitations SET role = $1", auth.RoleTenantEditor)

			_, err := env.accept("invitation", testutil.SeededPassword, token("both"))
			assertCode(t, "accept with a password and an identity", err, connect.CodeInvalidArgument)
			accepted, err := env.accept("invitation", "", token("accept"))
			if err != nil || !accepted.Accepted || !accepted.AccountCreated {
				t.Fatalf("AcceptTenantAdminInvitation = %+v, %v, want a new account", accepted, err)
			}
			if got := env.countRows(t, "SELECT count(*) FROM users WHERE email = $1 AND password_hash IS NULL AND password_proven_at IS NULL AND email_verified_at IS NOT NULL", email); got != 1 {
				t.Fatalf("confirmed accounts without a password = %d, want 1", got)
			}
			for action, reason := range map[string]string{auditActionIdentityLinked: provider, "tenant_admin_invite_accepted": "role=" + auth.RoleTenantEditor} {
				if got := env.auditRows(t, action, reason); got != 1 {
					t.Errorf("%s entries = %d, want 1", action, got)
				}
			}

			signedIn, err := env.signIn(token("sign in"))
			if err != nil {
				t.Fatalf("LoginWithIdToken: %v", err)
			}
			if signedIn.User.GetName() != name || signedIn.User.GetRole() != auth.RoleTenantEditor {
				t.Fatalf("signed in as %+v, want the invitee as an Editor", signedIn.User)
			}
			if _, err := reauthenticate(t, env.adminDBEnv, env.tenant, signedIn.AccessToken.GetToken(), &publiraadminv1.AdminAuthServiceReauthenticateRequest{Identity: token("reauthenticate")}); err != nil {
				t.Fatalf("Reauthenticate: %v", err)
			}
			if got := env.auditRows(t, auditActionReauthenticated, provider); got != 1 {
				t.Errorf("re-authentication entries = %d, want 1", got)
			}
		})
	}
}

// A confirmed reader keeps the password they have, and a provider account that
// is somebody else's, or a second one of its provider, is refused with nothing
// changed.
func TestDBAcceptingAnInvitationLinksAnExistingAccount(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	reader := env.PG.SeedProvenEndUser(t, env.tenant.Tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	env.seedAdminInvitation(t, env.tenant, reader.Email, "invitation")
	accept := func(subject, nonce string) error {
		_, err := env.accept("invitation", "", env.googleToken(t, testSignInWebClientID, subject, nonce))
		return err
	}

	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, "google-admin")
	assertReason(t, "accept with another member's account", accept("google-admin", "a"), rpcerrors.ReasonIdentityLinkedToAnotherAccount)
	env.seedIdentity(t, reader, signin.ProviderGoogle, "google-reader")
	assertReason(t, "accept with a second Google account", accept(testStaffGoogleSubject, "b"), rpcerrors.ReasonProviderAlreadyLinked)
	if role := env.roleOf(t, reader); role != "" {
		t.Fatalf("roles after refused acceptances = %q, want none", role)
	}
	if state := env.invitationStatus(t, env.tenant, "invitation"); state.Status != "pending" {
		t.Fatalf("invitation status = %q, want pending", state.Status)
	}

	if err := accept("google-reader", "c"); err != nil {
		t.Fatalf("accept with the account linked already: %v", err)
	}
	if role := env.roleOf(t, reader); role != auth.RoleTenantAdmin {
		t.Fatalf("roles = %q, want %q", role, auth.RoleTenantAdmin)
	}
	if _, err := env.adminLogin(t, env.tenant, reader.Email, testutil.SeededPassword); err != nil {
		t.Fatalf("Login with the password the reader had: %v", err)
	}
}

// An account somebody else signed up with the invited address is handed over
// with none of the ways in they had: neither their password, nor the provider
// accounts and site passkeys on it.
func TestDBAcceptingAnInvitationDropsTheWaysInOfAnUnprovenAccount(t *testing.T) {
	t.Parallel()

	for name, withIdentity := range map[string]bool{"with a provider account": true, "with a password": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			env := newIdentityEnv(t)
			squatter := env.PG.SeedEndUser(t, env.tenant.Tenant.ID, "TASQUATTER", "invitee@tenant-a.example.com", "Squatter")
			env.seedIdentity(t, squatter, signin.ProviderGoogle, "google-squatter")
			env.seedIdentity(t, squatter, signin.ProviderApple, "apple-squatter")
			env.exec(t, "UPDATE user_identities SET refresh_token_encrypted = 'enc:v1:test', refresh_token_client_id = 'com.example.reader' WHERE provider = 'apple'")
			env.exec(t, `INSERT INTO user_webauthn_credentials (id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, aaguid, backup_eligible, backed_up)
				VALUES ($1, 'TAPASSKEY001', $2, $3, 'site', 'tenant-a.example.com', '\x01', '\x00', '00000000-0000-0000-0000-000000000000', false, false)`,
				uuid.Must(uuid.NewV7()), env.tenant.Tenant.ID, squatter.ID)
			env.seedAdminInvitation(t, env.tenant, squatter.Email, "invitation")

			links := 0
			if withIdentity {
				links = 1
				if _, err := env.accept("invitation", "", env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "accept")); err != nil {
					t.Fatalf("AcceptTenantAdminInvitation: %v", err)
				}
			} else if _, err := env.acceptInvitation(env.tenant, "invitation", "Invitee", "the invitee's own password"); err != nil {
				t.Fatalf("AcceptTenantAdminInvitation: %v", err)
			}

			_, err := env.signIn(env.googleToken(t, testSignInWebClientID, "google-squatter", "squatter"))
			assertReason(t, "sign-in with the earlier holder's Google account", err, rpcerrors.ReasonIdentityNotLinked)
			_, err = env.adminLogin(t, env.tenant, squatter.Email, testutil.SeededPassword)
			assertCode(t, "sign-in with the earlier holder's password", err, connect.CodeUnauthenticated)
			if got := env.countRows(t, "SELECT count(*) FROM user_identities WHERE user_id = $1", squatter.ID); got != links {
				t.Errorf("linked provider accounts = %d, want %d", got, links)
			}
			if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", squatter.ID); got != 0 {
				t.Errorf("passkeys = %d, want none", got)
			}
			if got := env.countRows(t, "SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypeAppleSignInTokenRevoke); got != 1 {
				t.Errorf("queued Apple token revocations = %d, want 1", got)
			}
		})
	}
}

// A sign-in that read the earlier holder's link just before an invitation took
// it off the account waits for the invitation, and then finds no link.
func TestDBIdTokenSignInWaitsForAnInvitationTakingTheAccountOver(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	ctx := context.Background()
	squatter := env.PG.SeedEndUser(t, env.tenant.Tenant.ID, "TASQUATTER", "invitee@tenant-a.example.com", "Squatter")
	env.seedIdentity(t, squatter, signin.ProviderGoogle, testStaffGoogleSubject)

	acceptance, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the acceptance: %v", err)
	}
	defer acceptance.Rollback() //nolint:errcheck
	if _, err := tenantmembers.ClaimInvited(ctx, acceptance, tenantmembers.ClaimParams{
		TenantID: env.tenant.Tenant.ID, UserID: squatter.ID, Name: "Invitee", Password: "the invitee's own password",
	}); err != nil {
		t.Fatalf("ClaimInvited: %v", err)
	}
	if _, err := acceptance.ExecContext(ctx, `INSERT INTO tenant_user_roles (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)`,
		uuid.Must(uuid.NewV7()), env.tenant.Tenant.ID, squatter.ID, auth.RoleTenantAdmin); err != nil {
		t.Fatalf("grant the invitation's role: %v", err)
	}

	token := env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "overlapping")
	var signInErr error
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, signInErr = env.signIn(token)
	}()
	testutil.WaitForBlockedCall(t, env.PG.DB, done)
	if err := acceptance.Commit(); err != nil {
		t.Fatalf("commit the acceptance: %v", err)
	}
	<-done
	assertReason(t, "sign-in with the link the invitation took off", signInErr, rpcerrors.ReasonIdentityNotLinked)
}

// Every refusal of a re-authentication names a field, so the console does not
// take it for the end of its session.
func TestDBReauthenticateRefusesAnIdentityThatIsNotTheMembers(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	session := env.tenant.token()
	prove := func(token *publiraadminv1.AdminAuthServiceIdToken) error {
		_, err := reauthenticate(t, env.adminDBEnv, env.tenant, session, &publiraadminv1.AdminAuthServiceReauthenticateRequest{Identity: token})
		return err
	}

	testutil.AssertFieldViolation(t, prove(env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "a")), connect.CodeInvalidArgument, "identity.provider", "")
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	testutil.AssertFieldViolation(t, prove(env.googleToken(t, testSignInWebClientID, "google-other", "b")), connect.CodeInvalidArgument, "identity.id_token", "")
	testutil.AssertFieldViolation(t, prove(env.googleToken(t, testSignInIOSClientID, testStaffGoogleSubject, "c")), connect.CodeInvalidArgument, "identity.id_token", "")

	token := env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "d")
	if err := prove(token); err != nil {
		t.Fatalf("Reauthenticate: %v", err)
	}
	testutil.AssertFieldViolation(t, prove(token), connect.CodeInvalidArgument, "identity.nonce", "")

	_, err := reauthenticate(t, env.adminDBEnv, env.tenant, session, &publiraadminv1.AdminAuthServiceReauthenticateRequest{
		Password: testutil.SeededPassword,
		Identity: env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "e"),
	})
	assertCode(t, "Reauthenticate with a password and an identity", err, connect.CodeInvalidArgument)
}
