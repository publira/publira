package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/testutil"
)

// signInForChallenge signs in as a console that handles a challenge does.
func (e *identityEnv) signInForChallenge(t *testing.T, token *publiraadminv1.AdminAuthServiceIdToken) *publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse {
	t.Helper()
	resp, err := e.authClient().LoginWithIdToken(context.Background(), &publiraadminv1.AdminAuthServiceLoginWithIdTokenRequest{
		Tenant: e.tenant.tenantContext(), Identity: token, AcceptsMfaChallenge: true,
	})
	if err != nil {
		t.Fatalf("LoginWithIdToken: %v", err)
	}
	return resp
}

// saveConsoleSignIn saves req over the stored revision.
func (e *identityEnv) saveConsoleSignIn(t *testing.T, req *publiraadminv1.UpdateTenantConsoleSignInSettingsRequest) (*publiraadminv1.TenantConsoleSignInSettings, error) {
	t.Helper()
	config, err := consolesignin.Get(context.Background(), dbmodels.New(e.PG.DB), e.tenant.Tenant.ID)
	if err != nil {
		t.Fatalf("read the console sign-in settings: %v", err)
	}
	req.ExpectedRevision = config.Revision
	return updateDBConsoleSignInSettings(e.adminDBEnv, e.tenant, req)
}

func assertSession(t *testing.T, what string, resp *publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse) {
	t.Helper()
	if resp.AccessToken.GetToken() == "" || resp.User == nil || resp.MfaChallenge != nil {
		t.Fatalf("%s = %+v, want a session and no challenge", what, resp)
	}
}

func assertChallenge(t *testing.T, what string, resp *publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse, want publiratypesv1.MfaChallengeKind) {
	t.Helper()
	if resp.AccessToken != nil || resp.User != nil || resp.MfaChallenge.GetKind() != want || resp.MfaChallenge.GetToken() == "" {
		t.Fatalf("%s = %+v, want a challenge of kind %v and no session", what, resp, want)
	}
}

// A provider's sign-in of a member who holds a second factor is asked for it,
// and is a sign-in on the audit trail only once it is answered.
func TestDBProviderSignInAsksForTheFactorTheMemberHolds(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	secret, _ := enrollMfa(t, env.adminDBEnv, env.tenant)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	// A challenge a provider's sign-in earned is no password sign-in, so it
	// outlives the password sign-in being off.
	env.mustSetPasswordSignIn(t, true)

	resp := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "verify"))
	assertChallenge(t, "sign-in of a member with an authenticator", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
	if methods := resp.MfaChallenge.Methods; len(methods) != 1 || methods[0] != publiratypesv1.MfaMethod_MFA_METHOD_TOTP {
		t.Fatalf("methods = %v, want the authenticator", methods)
	}
	if got := env.auditRows(t, auditActionIdentitySignedIn, signin.ProviderGoogle); got != 0 {
		t.Fatalf("sign-in entries before the code = %d, want none", got)
	}

	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant: env.tenant.tenantContext(), ChallengeToken: resp.MfaChallenge.Token, Code: mfaNextCode(t, secret),
	})
	if err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	if _, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), verified.AccessToken.GetToken()), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: env.tenant.tenantContext()}); err != nil {
		t.Fatalf("GetMe on the issued session: %v", err)
	}
	if got := env.auditRows(t, auditActionIdentitySignedIn, signin.ProviderGoogle); got != 1 {
		t.Fatalf("sign-in entries after the code = %d, want 1", got)
	}
}

// An administrator who holds no factor signs in with the provider alone while
// the policy requires none.
func TestDBProviderSignInAsksForNoFactorThatIsNotRequired(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	assertSession(t, "sign-in the policy asks no factor of", env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "not required")))
}

// A member who holds no factor enrolls one where the policy requires it of
// their role, and signs in with the provider alone otherwise.
func TestDBProviderSignInEnrollsTheFactorThePolicyRequires(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	editor := env.seedMember(t, env.tenant, "TAEDITOR", "editor@tenant-a.example.com", auth.RoleTenantEditor)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	env.seedIdentity(t, editor, signin.ProviderGoogle, "google-editor")

	requireTenantAdminMFA(t, env.adminDBEnv)
	assertSession(t, "sign-in of an editor", env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, "google-editor", "editor")))

	resp := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "enroll"))
	assertChallenge(t, "sign-in of an administrator without a factor", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL)
	env.mustSetPasswordSignIn(t, true)

	ctx, client, tenant := context.Background(), env.authClient(), env.tenant.tenantContext()
	started, err := client.StartMfaEnrollment(ctx, &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{Tenant: tenant, ChallengeToken: resp.MfaChallenge.Token})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	confirmed, err := client.ConfirmMfaEnrollment(ctx, &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
		Tenant: tenant, ChallengeToken: resp.MfaChallenge.Token, Code: mfaCode(t, started.Secret),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment: %v", err)
	}
	if confirmed.AccessToken.GetToken() == "" || len(confirmed.RecoveryCodes) == 0 {
		t.Fatalf("ConfirmMfaEnrollment = %+v, want a session and recovery codes", confirmed)
	}
	// The editor's, and the one the enrollment finished.
	if got := env.auditRows(t, auditActionIdentitySignedIn, signin.ProviderGoogle); got != 2 {
		t.Fatalf("sign-in entries = %d, want 2", got)
	}
}

// The console of the release before does not say that it handles a challenge,
// and is answered with a session whatever the account owes.
func TestDBProviderSignInFromAConsoleThatCannotAskIsLetIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	requireTenantAdminMFA(t, env.adminDBEnv)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	signIn := func(what string) {
		t.Helper()
		resp, err := env.signIn(env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, what))
		if err != nil {
			t.Fatalf("LoginWithIdToken %s: %v", what, err)
		}
		assertSession(t, "sign-in "+what, resp)
	}
	signIn("owing an enrollment")
	enrollMfa(t, env.adminDBEnv, env.tenant)
	signIn("owing a code")
}

// A pending challenge ends with the link that earned it.
func TestDBProviderSignInChallengeEndsWithTheLink(t *testing.T) {
	t.Parallel()

	for name, query := range map[string]string{
		"unlinked":                 "DELETE FROM user_identities",
		"linked on the site alone": "UPDATE user_identities SET console_linked_at = NULL",
		"credentials changed":      "UPDATE users SET credentials_version = credentials_version + 1",
		"linked to another member": "UPDATE user_identities SET user_id = (SELECT id FROM users WHERE public_id = 'TAOTHER1')",
		// A link is a row of its own, so another account linked in place of the
		// one that earned the challenge has another ID.
		"another account is linked": "UPDATE user_identities SET id = gen_random_uuid(), subject = 'google-other'",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			env := newIdentityEnv(t)
			env.seedMember(t, env.tenant, "TAOTHER1", "other@tenant-a.example.com", auth.RoleTenantEditor)
			secret, _ := enrollMfa(t, env.adminDBEnv, env.tenant)
			env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
			challenge := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, name)).MfaChallenge
			env.exec(t, query)

			_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
				Tenant: env.tenant.tenantContext(), ChallengeToken: challenge.GetToken(), Code: mfaNextCode(t, secret),
			})
			assertCode(t, "VerifyMfa", err, connect.CodeUnauthenticated)
		})
	}
}

// With the setting on, a sign-in through a console-only client is not asked for
// the console's factor, and one through the client readers sign in with is.
func TestDBProviderMfaAcceptedCoversTheConsoleOnlyClients(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	requireTenantAdminMFA(t, env.adminDBEnv)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	env.seedIdentity(t, env.tenant.User, signin.ProviderMicrosoft, testConsoleDirectoryID+":"+testStaffObjectID)
	accepted := true
	if _, err := env.saveConsoleSignIn(t, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google:              &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: testConsoleGoogleClientID},
		ProviderMfaAccepted: &accepted,
	}); err != nil {
		t.Fatalf("accept the provider's second factor: %v", err)
	}

	google := func(nonce string) *publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse {
		t.Helper()
		return env.signInForChallenge(t, env.googleToken(t, testConsoleGoogleClientID, testStaffGoogleSubject, nonce))
	}
	microsoft := func(nonce string) *publiraadminv1.AdminAuthServiceLoginWithIdTokenResponse {
		t.Helper()
		return env.signInForChallenge(t, env.microsoftToken(t, testSignInMicrosoftClientID, testConsoleDirectoryID, nonce))
	}
	assertSession(t, "sign-in through the console-only client without a factor", google("required"))
	assertChallenge(t, "sign-in through the site's client without a factor", microsoft("site required"), publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL)

	enrollMfa(t, env.adminDBEnv, env.tenant)
	assertSession(t, "sign-in through the console-only client with a factor", google("held"))
	assertChallenge(t, "sign-in through the site's client with a factor", microsoft("site held"), publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)

	accepted = false
	if _, err := env.saveConsoleSignIn(t, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{ProviderMfaAccepted: &accepted}); err != nil {
		t.Fatalf("ask for the console's second factor again: %v", err)
	}
	assertChallenge(t, "sign-in with the setting off again", google("off"), publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
}

// The setting is on only beside a client of the console's own, whichever save
// takes the last one away, and each turn of it has an entry of its own.
func TestDBProviderMfaAcceptedSwitch(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	on, off := new(bool), new(bool)
	*on = true
	google := func(clientID string) *publiraadminv1.TenantConsoleGoogleSignInClientUpdate {
		return &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: clientID}
	}
	for _, step := range []struct {
		name    string
		req     *publiraadminv1.UpdateTenantConsoleSignInSettingsRequest
		refused bool
		wantOn  bool
	}{
		{name: "turn it on with the site's clients alone", req: &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{ProviderMfaAccepted: on}, refused: true},
		{name: "register a client and turn it on at once", req: &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{Google: google(testConsoleGoogleClientID), ProviderMfaAccepted: on}, wantOn: true},
		{name: "remove the last client", req: &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{Google: google("")}, refused: true, wantOn: true},
		{name: "turn the password sign-in off", req: &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{PasswordSignInDisabled: on}, wantOn: true},
		{name: "remove the last client and turn it off at once", req: &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{Google: google(""), ProviderMfaAccepted: off}},
	} {
		_, err := env.saveConsoleSignIn(t, step.req)
		if step.refused {
			assertReason(t, step.name, err, rpcerrors.ReasonProviderMfaClientRequired)
		} else if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		resp, err := env.tenantSettingsClient().GetTenantConsoleSignInSettings(testutil.WithBearer(context.Background(), env.tenant.token()), &publiraadminv1.GetTenantConsoleSignInSettingsRequest{Tenant: env.tenant.tenantContext()})
		if err != nil {
			t.Fatalf("GetTenantConsoleSignInSettings after %s: %v", step.name, err)
		}
		if resp.Settings.ProviderMfaAccepted != step.wantOn {
			t.Fatalf("%s: provider_mfa_accepted = %t, want %t", step.name, resp.Settings.ProviderMfaAccepted, step.wantOn)
		}
	}

	for _, action := range []string{consolesignin.ActionProviderMfaAccepted, consolesignin.ActionProviderMfaNotAccepted} {
		if got := tenantSettingAuditCount(t, env.adminDBEnv, env.tenant, action, "tenant_console_sign_in_settings"); got != 1 {
			t.Errorf("%s entries = %d, want 1", action, got)
		}
	}
}

// The release before removes the last client without looking at the setting,
// which then neither lets anyone past nor keeps publiractl from turning the
// password sign-in on.
func TestDBProviderMfaAcceptedLeftWithoutAClient(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	enrollMfa(t, env.adminDBEnv, env.tenant)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	on := true
	if _, err := env.saveConsoleSignIn(t, &publiraadminv1.UpdateTenantConsoleSignInSettingsRequest{
		Google:                 &publiraadminv1.TenantConsoleGoogleSignInClientUpdate{ClientId: testConsoleGoogleClientID},
		ProviderMfaAccepted:    &on,
		PasswordSignInDisabled: &on,
	}); err != nil {
		t.Fatalf("save the settings: %v", err)
	}
	env.exec(t, "UPDATE tenant_console_sign_in_config SET google_client_id = NULL")

	resp := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "site's client"))
	assertChallenge(t, "sign-in through the site's client", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
	env.mustSetPasswordSignIn(t, false)
	if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE action = $1 AND outcome = $2", consolesignin.ActionPasswordEnabled, auditlog.OutcomeSuccess); got != 1 {
		t.Fatalf("%s entries = %d, want 1", consolesignin.ActionPasswordEnabled, got)
	}
}
