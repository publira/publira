package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/testutil"
)

// setPasswordSignIn turns the console's password sign-in off, or on again, over
// the stored revision.
func (e *identityEnv) setPasswordSignIn(t *testing.T, disabled bool) error {
	t.Helper()
	config, err := consolesignin.Get(context.Background(), dbmodels.New(e.PG.DB), e.tenant.Tenant.ID)
	if err != nil {
		t.Fatalf("read the console sign-in settings: %v", err)
	}
	_, err = updateDBConsoleSignInSettings(e.adminDBEnv, e.tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		PasswordSignInDisabled: &disabled, ExpectedRevision: config.Revision,
	})
	return err
}

func (e *identityEnv) mustSetPasswordSignIn(t *testing.T, disabled bool) {
	t.Helper()
	if err := e.setPasswordSignIn(t, disabled); err != nil {
		t.Fatalf("turn the password sign-in off = %t: %v", disabled, err)
	}
}

// saveSiteClients writes the clients readers sign in with, each registered or
// not.
func (e *identityEnv) saveSiteClients(google, microsoft bool) error {
	req := &publiraadminv1.UpdateTenantSignInSettingsRequest{
		Google:    &publiraadminv1.GoogleSignInSettingsUpdate{IosClientId: testSignInIOSClientID, Enabled: true},
		Microsoft: &publiraadminv1.MicrosoftSignInSettingsUpdate{ClientId: testSignInMicrosoftClientID, Enabled: microsoft},
	}
	if google {
		req.Google.WebClientId = testSignInWebClientID
	}
	_, err := updateDBSignInSettings(e.adminDBEnv, e.tenant, req)
	return err
}

// The password sign-in is off only while the console has a client, the site's
// or its own, whichever save takes the last one away, and each turn of it has an
// entry of its own.
func TestDBConsolePasswordSignInSwitch(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	siteClients := func(google, microsoft bool) func() error {
		return func() error { return env.saveSiteClients(google, microsoft) }
	}
	password := func(disabled bool) func() error {
		return func() error { return env.setPasswordSignIn(t, disabled) }
	}
	consoleClient := func(clientID string) func() error {
		return func() error {
			config, err := consolesignin.Get(context.Background(), dbmodels.New(env.PG.DB), env.tenant.Tenant.ID)
			if err != nil {
				return err
			}
			_, err = updateDBConsoleSignInSettings(env.adminDBEnv, env.tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
				Google: &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: clientID}, ExpectedRevision: config.Revision,
			})
			return err
		}
	}
	for _, step := range []struct {
		name    string
		save    func() error
		refused bool
		wantOff bool
	}{
		{name: "turn it off with the site's clients", save: password(true), wantOff: true},
		{name: "remove one of the site's clients", save: siteClients(true, false), wantOff: true},
		{name: "keep only the iOS app's client", save: siteClients(false, false), refused: true, wantOff: true},
		{name: "register a console-only client", save: consoleClient(testConsoleGoogleClientID), wantOff: true},
		{name: "remove the site's last client beside it", save: siteClients(false, false), wantOff: true},
		{name: "remove the console-only client", save: consoleClient(""), refused: true, wantOff: true},
		{name: "turn it on", save: password(false)},
		{name: "remove the console-only client while it is on", save: consoleClient("")},
		{name: "turn it off with no client left", save: password(true), refused: true},
	} {
		err := step.save()
		if step.refused {
			assertReason(t, step.name, err, rpcerrors.ReasonSignInClientRequired)
		} else if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		resp, err := env.tenantSettingsClient().GetTenantConsoleSignInSettings(testutil.WithBearer(context.Background(), env.tenant.token()), &publiraadminv1.GetTenantConsoleSignInSettingsRequest{Tenant: env.tenant.tenantContext()})
		if err != nil {
			t.Fatalf("GetTenantConsoleSignInSettings after %s: %v", step.name, err)
		}
		if resp.Settings.PasswordSignInDisabled != step.wantOff {
			t.Fatalf("%s: password_sign_in_disabled = %t, want %t", step.name, resp.Settings.PasswordSignInDisabled, step.wantOff)
		}
	}

	for action, want := range map[string]int{
		consolesignin.ActionPasswordDisabled: 1,
		consolesignin.ActionPasswordEnabled:  1,
		consolesignin.ActionSettingsUpdated:  2,
	} {
		if got := tenantSettingAuditCount(t, env.adminDBEnv, env.tenant, action, "tenant_console_sign_in_settings"); got != want {
			t.Errorf("%s entries = %d, want %d", action, got, want)
		}
	}
}

// Turning the password sign-in off waits for a save that is taking the site's
// clients away, and then finds none.
func TestDBConsolePasswordSignInWaitsForTheSitesClients(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	ctx := context.Background()
	tx, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if err := consolesignin.Lock(ctx, dbmodels.New(tx), env.tenant.Tenant.ID); err != nil {
		t.Fatalf("Lock: %v", err)
	}
	for _, query := range []string{"UPDATE tenant_google_sign_in_config SET enabled = false", "UPDATE tenant_microsoft_sign_in_config SET enabled = false"} {
		if _, err := tx.ExecContext(ctx, query); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}

	var saveErr error
	done := make(chan struct{})
	disabled := true
	go func() {
		defer close(done)
		_, saveErr = updateDBConsoleSignInSettings(env.adminDBEnv, env.tenant, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{PasswordSignInDisabled: &disabled})
	}()
	testutil.WaitForBlockedCall(t, env.PG.DB, done)
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	<-done
	assertReason(t, "turn it off as the last client goes", saveErr, rpcerrors.ReasonSignInClientRequired)
}

// While the password sign-in is off, a password is refused before anything about
// the address or the password is looked at, a linked provider still signs in,
// and a password still confirms a change on a session.
func TestDBConsolePasswordSignInTurnedOff(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	login := func(email, password string) error {
		_, err := env.adminLogin(t, env.tenant, email, password)
		return err
	}
	env.mustSetPasswordSignIn(t, true)

	// More attempts than the sign-in limit admits, none of which it counts.
	for range 30 {
		assertReason(t, "Login with the right password", login(env.tenant.User.Email, testutil.SeededPassword), rpcerrors.ReasonPasswordSignInDisabled)
	}
	assertReason(t, "Login with a wrong password", login(env.tenant.User.Email, "not the password"), rpcerrors.ReasonPasswordSignInDisabled)
	assertReason(t, "Login with an address no member has", login("nobody@example.com", testutil.SeededPassword), rpcerrors.ReasonPasswordSignInDisabled)

	providers, err := env.authClient().ListSignInProviders(context.Background(), &publiraadminv1.AdminAuthServiceListSignInProvidersRequest{Tenant: env.tenant.tenantContext()})
	if err != nil || !providers.PasswordSignInDisabled || len(providers.Providers) != 2 {
		t.Fatalf("ListSignInProviders = %+v, %v, want both providers and the password sign-in off", providers, err)
	}
	signedIn, err := env.signIn(env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "while off"))
	if err != nil {
		t.Fatalf("LoginWithIdToken while the password sign-in is off: %v", err)
	}
	if _, err := reauthenticate(t, env.adminDBEnv, env.tenant, signedIn.AccessToken.GetToken(), &publiraadminv1.AdminAuthServiceReauthenticateRequest{Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("Reauthenticate with a password: %v", err)
	}

	env.mustSetPasswordSignIn(t, false)
	if err := login(env.tenant.User.Email, testutil.SeededPassword); err != nil {
		t.Fatalf("Login once the password sign-in is on again: %v", err)
	}
}

// A password sign-in that was waiting for its second factor does not finish once
// the password sign-in is off.
func TestDBConsolePasswordSignInTurnedOffEndsPendingChallenges(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	requireTenantAdminMFA(t, env.adminDBEnv)
	enroll := mfaLogin(t, env.adminDBEnv, env.tenant).MfaChallenge
	secret, _ := enrollMfa(t, env.adminDBEnv, env.tenant)
	verify := mfaLogin(t, env.adminDBEnv, env.tenant).MfaChallenge
	if enroll.GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL || verify.GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("challenges = %v, %v, want one to enroll and one to verify", enroll.GetKind(), verify.GetKind())
	}
	env.mustSetPasswordSignIn(t, true)

	ctx, client, tenant := context.Background(), env.authClient(), env.tenant.tenantContext()
	_, err := client.VerifyMfa(ctx, &publiraadminv1.AdminAuthServiceVerifyMfaRequest{Tenant: tenant, ChallengeToken: verify.Token, Code: mfaNextCode(t, secret)})
	assertReason(t, "VerifyMfa", err, rpcerrors.ReasonPasswordSignInDisabled)
	_, err = client.BeginPasskeyVerification(ctx, &publiraadminv1.AdminAuthServiceBeginPasskeyVerificationRequest{Tenant: tenant, ChallengeToken: verify.Token})
	assertReason(t, "BeginPasskeyVerification", err, rpcerrors.ReasonPasswordSignInDisabled)
	_, err = client.StartMfaEnrollment(ctx, &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{Tenant: tenant, ChallengeToken: enroll.Token})
	assertReason(t, "StartMfaEnrollment", err, rpcerrors.ReasonPasswordSignInDisabled)
	_, err = client.ConfirmMfaEnrollment(ctx, &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{Tenant: tenant, ChallengeToken: enroll.Token, Code: mfaNextCode(t, secret)})
	assertReason(t, "ConfirmMfaEnrollment", err, rpcerrors.ReasonPasswordSignInDisabled)
}

// While the password sign-in is off, an invitation is not spent on an account
// that could not sign in to the console, whether the acceptance creates it or
// finds it, and is still accepted with a provider account.
func TestDBConsolePasswordSignInTurnedOffKeepsAnInvitationForAProvider(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.mustSetPasswordSignIn(t, true)
	reader := env.PG.SeedProvenEndUser(t, env.tenant.Tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	env.seedSiteIdentity(t, reader, signin.ProviderGoogle, "google-reader")

	for _, invitee := range []struct{ email, token, password, subject string }{
		{"new@tenant-a.example.com", "new", testutil.SeededPassword, "google-new"},
		{reader.Email, "existing", "", "google-reader"},
	} {
		env.seedAdminInvitation(t, env.tenant, invitee.email, invitee.token)
		_, err := env.authClient().AcceptTenantAdminInvitation(context.Background(), &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
			Tenant: env.tenant.tenantContext(), Token: invitee.token, Name: "Invitee", Password: invitee.password,
		})
		assertReason(t, "accept "+invitee.token+" without an identity", err, rpcerrors.ReasonPasswordSignInDisabled)
		if state := env.invitationStatus(t, env.tenant, invitee.token); state.Status != "pending" {
			t.Fatalf("invitation %s status = %q, want pending", invitee.token, state.Status)
		}
		if _, err := env.accept(invitee.token, "", env.googleToken(t, testSignInWebClientID, invitee.subject, "accept "+invitee.token)); err != nil {
			t.Fatalf("accept %s with an identity: %v", invitee.token, err)
		}
		if _, err := env.signIn(env.googleToken(t, testSignInWebClientID, invitee.subject, "sign in "+invitee.token)); err != nil {
			t.Fatalf("LoginWithIdToken of %s: %v", invitee.token, err)
		}
	}
}

// While the password sign-in is off, inviting an account that could not sign in
// to the console mails it a link to accept with a provider account, and one that
// can is given the role at once.
func TestDBConsolePasswordSignInTurnedOffInvitesAnAccountWithNoWayIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	reader := env.PG.SeedProvenEndUser(t, env.tenant.Tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	editor := env.seedMember(t, env.tenant, "TAEDITOR", "editor@tenant-a.example.com", auth.RoleTenantEditor)
	linked := env.PG.SeedProvenEndUser(t, env.tenant.Tenant.ID, "TALINKED", "linked@tenant-a.example.com", "Linked")
	env.seedSiteIdentity(t, reader, signin.ProviderGoogle, "google-reader")
	env.seedIdentity(t, linked, signin.ProviderMicrosoft, "microsoft-linked")
	env.mustSetPasswordSignIn(t, true)

	invite := func(email string) (*publiraadminv1.CreateTenantAdminInvitationResponse, error) {
		return env.tenantMemberClient().CreateTenantAdminInvitation(testutil.WithBearer(context.Background(), env.tenant.token()), &publiraadminv1.CreateTenantAdminInvitationRequest{
			Tenant: env.tenant.tenantContext(), Email: email, Role: auth.RoleTenantAuditor,
		})
	}
	for _, user := range []testutil.TenantUser{reader, editor} {
		role := env.roleOf(t, user)
		invited, err := invite(user.Email)
		if err != nil || invited.RoleGrantedImmediately || invited.Invitation.GetStatus() != "pending" {
			t.Fatalf("invite %s = %+v, %v, want an invitation", user.Email, invited, err)
		}
		if got := env.roleOf(t, user); got != role {
			t.Fatalf("roles of %s = %q, want %q", user.Email, got, role)
		}
	}
	if invited, err := invite(linked.Email); err != nil || !invited.RoleGrantedImmediately {
		t.Fatalf("invite an account linked for the console = %+v, %v, want the role at once", invited, err)
	}

	env.mustSetPasswordSignIn(t, false)
	_, err := invite(editor.Email)
	assertCode(t, "invite a member once the password sign-in is on", err, connect.CodeAlreadyExists)
}
