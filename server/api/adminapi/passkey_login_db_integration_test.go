package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mfa"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/tenantwebauthn/webauthntest"
	"github.com/publira/publira/server/internal/testutil"
)

func beginPasskeyLogin(t *testing.T, env *adminDBEnv, tenant adminDBTenant) string {
	t.Helper()

	begun, err := env.authClient().BeginPasskeyLogin(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyLoginRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("BeginPasskeyLogin: %v", err)
	}
	return begun.RequestOptionsJson
}

func finishPasskeyLogin(env *adminDBEnv, tenant adminDBTenant, credential string) (*publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse, error) {
	return env.authClient().FinishPasskeyLogin(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyLoginRequest{
		Tenant:         tenant.tenantContext(),
		CredentialJson: credential,
	})
}

// passkeyLogin is a whole sign-in with the passkey alone.
func passkeyLogin(t *testing.T, env *adminDBEnv, tenant adminDBTenant, authenticator *webauthntest.Authenticator) (*publiraadminv1.AdminAuthServiceFinishPasskeyLoginResponse, error) {
	t.Helper()
	return finishPasskeyLogin(env, tenant, authenticator.Assert(t, beginPasskeyLogin(t, env, tenant)))
}

// registerSignInPasskey registers the account's passkey and answers a sign-in
// with the password with it, after which it signs the account in alone.
func registerSignInPasskey(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *webauthntest.Authenticator {
	t.Helper()

	authenticator, _ := registerPasskey(t, env, tenant, "")
	answerWithPasskey(t, env, tenant, authenticator)
	return authenticator
}

func answerWithPasskey(t *testing.T, env *adminDBEnv, tenant adminDBTenant, authenticator *webauthntest.Authenticator) {
	t.Helper()

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options)); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}
}

func assertPasskeySignsIn(t *testing.T, env *adminDBEnv, tenant adminDBTenant, authenticator *webauthntest.Authenticator) {
	t.Helper()

	signedIn, err := passkeyLogin(t, env, tenant, authenticator)
	if err != nil {
		t.Fatalf("FinishPasskeyLogin: %v", err)
	}
	if signedIn.User.GetPublicId() != tenant.User.PublicID || signedIn.User.GetRole() != auth.RoleTenantAdmin {
		t.Fatalf("user = %+v, want %s as %s", signedIn.User, tenant.User.PublicID, auth.RoleTenantAdmin)
	}
	if _, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), signedIn.AccessToken.GetToken()), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()}); err != nil {
		t.Fatalf("GetMe with the token FinishPasskeyLogin issued: %v", err)
	}
}

// Under the requirement of a second factor, a passkey registered at the sign-in
// the requirement stopped signs its account in from then on with no password
// and no challenge.
func TestDBAdminPasskeyLoginSatisfiesTheRequiredSecondFactor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)
	login := mfaLogin(t, env, tenant)
	begun, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.GetToken(),
	})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration with an enroll challenge: %v", err)
	}
	authenticator := webauthntest.New(t, passkeyConsoleOrigin)
	if _, err := env.authClient().FinishPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.GetToken(),
		CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
	}); err != nil {
		t.Fatalf("FinishPasskeyRegistration with an enroll challenge: %v", err)
	}

	assertPasskeySignsIn(t, env, tenant, authenticator)
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_passkey_signed_in' AND outcome = 'success'",
		tenant.Tenant.ID, tenant.User.ID); got != 1 {
		t.Fatalf("passkey sign-ins in the audit trail = %d, want 1", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies"); got != 0 {
		t.Fatalf("ceremonies left behind = %d, want every one spent", got)
	}
}

// A passkey signs in alone only once the account's current password was given
// beside it: one added on a session is a second factor only until it has
// answered a sign-in, and a changed password makes it one again.
func TestDBAdminPasskeyLoginNeedsThePasswordGivenBesideThePasskeyOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	refused := func(what string, authenticator *webauthntest.Authenticator) {
		t.Helper()
		_, err := passkeyLogin(t, env, tenant, authenticator)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || errorInfoReason(t, err) != rpcerrors.ReasonPasskeySignInNotEnabled {
			t.Fatalf("%s = %v, want failed_precondition with %s", what, err, rpcerrors.ReasonPasskeySignInNotEnabled)
		}
	}

	authenticator, _ := registerPasskey(t, env, tenant, "")
	refused("FinishPasskeyLogin with a passkey added on a session", authenticator)
	// Confirming a change on the session proves no password either.
	if _, err := regenerateWithPasskey(env, tenant, authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant))); err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	refused("FinishPasskeyLogin with a passkey that confirmed a change", authenticator)

	answerWithPasskey(t, env, tenant, authenticator)
	assertPasskeySignsIn(t, env, tenant, authenticator)

	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE users SET credentials_version = credentials_version + 1 WHERE id = $1", tenant.User.ID); err != nil {
		t.Fatalf("move the credentials version on: %v", err)
	}
	refused("FinishPasskeyLogin after the password changed", authenticator)
	answerWithPasskey(t, env, tenant, authenticator)
	assertPasskeySignsIn(t, env, tenant, authenticator)
}

// A sign-in with a provider gives no password, so the passkey that is its
// second step, or is registered at it, stays a second factor only.
func TestDBAdminPasskeySignInIsNotEnabledByAProvidersSignIn(t *testing.T) {
	t.Parallel()

	const origin = "https://admin-tenant-a.example.com"
	refused := func(t *testing.T, env *identityEnv, authenticator *webauthntest.Authenticator) {
		t.Helper()
		_, err := passkeyLogin(t, env.adminDBEnv, env.tenant, authenticator)
		assertReason(t, "FinishPasskeyLogin after a sign-in with Google", err, rpcerrors.ReasonPasskeySignInNotEnabled)
	}

	t.Run("as the second step", func(t *testing.T) {
		t.Parallel()

		env := newIdentityEnv(t)
		env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
		authenticator, _ := registerPasskeyOn(t, env.adminDBEnv, env.tenant, origin, "", nil)
		challenge := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "verify")).MfaChallenge.GetToken()
		options := beginPasskeyVerification(t, env.adminDBEnv, env.tenant, challenge)
		if _, err := finishPasskeyVerification(env.adminDBEnv, env.tenant, challenge, authenticator.Assert(t, options)); err != nil {
			t.Fatalf("FinishPasskeyVerification: %v", err)
		}
		refused(t, env, authenticator)

		answerWithPasskey(t, env.adminDBEnv, env.tenant, authenticator)
		assertPasskeySignsIn(t, env.adminDBEnv, env.tenant, authenticator)
	})

	t.Run("registered at it", func(t *testing.T) {
		t.Parallel()

		env := newIdentityEnv(t)
		requireTenantAdminMFA(t, env.adminDBEnv)
		env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
		challenge := env.signInForChallenge(t, env.googleToken(t, testSignInWebClientID, testStaffGoogleSubject, "enroll")).MfaChallenge.GetToken()
		begun, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
			Tenant: env.tenant.tenantContext(), ChallengeToken: challenge,
		})
		if err != nil {
			t.Fatalf("BeginPasskeyRegistration: %v", err)
		}
		authenticator := webauthntest.New(t, origin)
		if _, err := env.authClient().FinishPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
			Tenant: env.tenant.tenantContext(), ChallengeToken: challenge, CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
		}); err != nil {
			t.Fatalf("FinishPasskeyRegistration: %v", err)
		}
		refused(t, env, authenticator)
	})
}

// Letting a passkey sign in alone commits with the entry that says so, and
// takes a challenge that has not bought a session yet.
func TestDBAdminPasskeySignInIsEnabledWithItsAuditEntry(t *testing.T) {
	t.Parallel()

	signsInAlone := "SELECT count(*) FROM user_webauthn_credentials WHERE sign_in_credentials_version IS NOT NULL"

	t.Run("recorded once", func(t *testing.T) {
		t.Parallel()

		env := newChangeAuditDBEnv(t)
		tenant := seedMfaTenant(t, env)
		authenticator := registerSignInPasskey(t, env, tenant)
		answerWithPasskey(t, env, tenant, authenticator)
		env.wantChangeAuditEntry(t, tenant, auditActionPasskeySignInEnabled, tenant.User.PublicID)
	})

	t.Run("rolled back without its entry", func(t *testing.T) {
		t.Parallel()

		env := newChangeAuditDBEnv(t)
		tenant := seedMfaTenant(t, env)
		authenticator, _ := registerPasskey(t, env, tenant, "")
		challenge := verifyChallenge(t, env, tenant)
		options := beginPasskeyVerification(t, env, tenant, challenge.Token)
		env.refuseAuditEntries(t)
		_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
		assertCode(t, "FinishPasskeyVerification without its audit entry", err, connect.CodeInternal)
		if got := env.countRows(t, signsInAlone); got != 0 {
			t.Fatalf("passkeys that sign in alone = %d, want none", got)
		}
	})

	t.Run("not for a spent challenge", func(t *testing.T) {
		t.Parallel()

		env := newChangeAuditDBEnv(t)
		tenant := seedMfaTenant(t, env)
		first, _ := registerPasskey(t, env, tenant, "")
		second, _ := addPasskey(t, env, tenant, "", passkeyConfirmation(t, env, tenant, first))
		challenge := verifyChallenge(t, env, tenant)
		if _, err := finishPasskeyVerification(env, tenant, challenge.Token, first.Assert(t, beginPasskeyVerification(t, env, tenant, challenge.Token))); err != nil {
			t.Fatalf("FinishPasskeyVerification: %v", err)
		}
		_, err := finishPasskeyVerification(env, tenant, challenge.Token, second.Assert(t, beginPasskeyVerification(t, env, tenant, challenge.Token)))
		assertCode(t, "FinishPasskeyVerification with a spent challenge", err, connect.CodeUnauthenticated)
		if got := env.countRows(t, signsInAlone); got != 1 {
			t.Fatalf("passkeys that sign in alone = %d, want the one the challenge was answered with", got)
		}
	})
}

func TestDBAdminPasskeyLoginRefusesWhatDoesNotVerify(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator := registerSignInPasskey(t, env, tenant)

	assertion := authenticator.Assert(t, beginPasskeyLogin(t, env, tenant))
	if _, err := finishPasskeyLogin(env, tenant, assertion); err != nil {
		t.Fatalf("FinishPasskeyLogin: %v", err)
	}
	_, err := finishPasskeyLogin(env, tenant, assertion)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with an assertion already spent")

	// The ceremony of a second step is its account's, and signs no one in.
	challenge := verifyChallenge(t, env, tenant)
	_, err = finishPasskeyLogin(env, tenant, authenticator.Assert(t, beginPasskeyVerification(t, env, tenant, challenge.Token)))
	assertPasskeyRefused(t, err, "FinishPasskeyLogin over the challenge of a second step")

	authenticator.UserVerified = false
	_, err = passkeyLogin(t, env, tenant, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin without user verification")
	authenticator.UserVerified = true

	authenticator.Origin = passkeyStorefrontOrigin
	_, err = passkeyLogin(t, env, tenant, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin from the storefront's origin")
	authenticator.Origin = passkeyConsoleOrigin

	handle := authenticator.UserHandle
	authenticator.UserHandle = []byte("TENANTUSER99")
	_, err = passkeyLogin(t, env, tenant, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with another account's user handle")
	authenticator.UserHandle = handle

	authenticator.SignCount = 0
	_, err = passkeyLogin(t, env, tenant, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with a counter that went backwards")
}

// A passkey registered on the site, or on another tenant's console, is not
// found, whatever host its assertion names.
func TestDBAdminPasskeyLoginRefusesAPasskeyOfAnotherRelyingParty(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	other := env.seedTenantWithAdmin(t, "TENANT002", "other.example.com", "Other", "TENANTUSER02", "admin@other.example.com")
	authenticator := registerSignInPasskey(t, env, tenant)

	_, err := finishPasskeyLogin(env, other, authenticator.Assert(t, beginPasskeyLogin(t, env, other)))
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with another tenant's passkey")
	assertPasskeySignsIn(t, env, tenant, authenticator)

	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE user_webauthn_credentials SET relying_party = 'site' WHERE user_id = $1", tenant.User.ID); err != nil {
		t.Fatalf("make the passkey the site's: %v", err)
	}
	_, err = passkeyLogin(t, env, tenant, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with a passkey of the site")
}

func TestDBAdminPasskeyLoginRefusesAnAccountThatMayNotSignIn(t *testing.T) {
	t.Parallel()

	for name, statement := range map[string]string{
		"suspended":           "UPDATE users SET status = 'suspended' WHERE id = $1",
		"without a role":      "DELETE FROM tenant_user_roles WHERE user_id = $1",
		"unconfirmed address": "UPDATE users SET email_verified_at = NULL WHERE id = $1",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			env := newAdminDBEnv(t)
			tenant := seedMfaTenant(t, env)
			authenticator := registerSignInPasskey(t, env, tenant)
			if _, err := env.PG.DB.ExecContext(context.Background(), statement, tenant.User.ID); err != nil {
				t.Fatalf("%s: %v", statement, err)
			}
			_, err := passkeyLogin(t, env, tenant, authenticator)
			assertPasskeyRefused(t, err, "FinishPasskeyLogin")
		})
	}
}

// A refused assertion counts toward the lock of the account's second factors,
// which then refuses the right one too.
func TestDBAdminPasskeyLoginIsHeldByTheLock(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator := registerSignInPasskey(t, env, tenant)

	authenticator.UserVerified = false
	for range mfa.MaxFailedAttempts - 1 {
		_, err := passkeyLogin(t, env, tenant, authenticator)
		assertPasskeyRefused(t, err, "FinishPasskeyLogin without user verification")
	}
	locked := func(what string) {
		t.Helper()
		_, err := passkeyLogin(t, env, tenant, authenticator)
		if connect.CodeOf(err) != connect.CodeResourceExhausted || errorInfoReason(t, err) != rpcerrors.ReasonMfaLocked {
			t.Fatalf("%s = %v, want %s", what, err, rpcerrors.ReasonMfaLocked)
		}
	}
	locked("the attempt that reached the limit")
	authenticator.UserVerified = true
	locked("a passkey that verifies, while locked")
}

func TestDBAdminPasskeyLoginSpendsTheOriginsSignInAllowance(t *testing.T) {
	t.Parallel()

	const allowance = 3
	policy := platformpolicy.Defaults()
	policy.LoginAttemptsPerSource = platformpolicy.HourDay{PerHour: allowance, PerDay: 100}
	env := newAdminDBEnvWithLoginGuard(t, loginguard.New(testutil.Limiter(), platformpolicy.Fixed(policy), testutil.TokenManager(), nil))
	tenant := seedMfaTenant(t, env)
	authenticator := registerSignInPasskey(t, env, tenant)

	for range allowance + 1 {
		assertPasskeySignsIn(t, env, tenant, authenticator)
	}
	stranger := webauthntest.New(t, passkeyConsoleOrigin)
	stranger.RPID = passkeyConsoleRPID
	stranger.UserHandle = []byte(tenant.User.PublicID)
	for range allowance {
		_, err := passkeyLogin(t, env, tenant, stranger)
		assertPasskeyRefused(t, err, "FinishPasskeyLogin with an unknown passkey")
	}
	_, err := passkeyLogin(t, env, tenant, stranger)
	assertCode(t, "FinishPasskeyLogin past the origin's allowance", err, connect.CodeResourceExhausted)
}

// One origin keeps no more than signInOpenCeremonies open, and a storefront's
// open sign-ins are counted apart.
func TestDBAdminPasskeyLoginBoundsTheOpenCeremonies(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator := registerSignInPasskey(t, env, tenant)

	first := authenticator.Assert(t, beginPasskeyLogin(t, env, tenant))
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO user_webauthn_ceremonies (challenge, tenant_id, relying_party, ceremony, rp_id, expires_at, source_digest)
		SELECT 'site', tenant_id, 'site', ceremony, rp_id, expires_at, source_digest FROM user_webauthn_ceremonies`); err != nil {
		t.Fatalf("open a sign-in on the site: %v", err)
	}
	for range signInOpenCeremonies {
		beginPasskeyLogin(t, env, tenant)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies WHERE relying_party = 'admin_console'"); got != signInOpenCeremonies {
		t.Fatalf("open console sign-ins = %d, want %d", got, signInOpenCeremonies)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies WHERE relying_party = 'site'"); got != 1 {
		t.Fatalf("open site sign-ins = %d, want the one begun there", got)
	}
	_, err := finishPasskeyLogin(env, tenant, first)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin over a ceremony that was dropped")
}

// Turning the console's password sign-in off leaves the providers as the only
// ways in, so a passkey is none.
func TestDBAdminPasskeyLoginIsOffWithThePasswordSignIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.seedIdentity(t, env.tenant.User, signin.ProviderGoogle, testStaffGoogleSubject)
	options := beginPasskeyLogin(t, env.adminDBEnv, env.tenant)
	env.mustSetPasswordSignIn(t, true)

	_, err := env.authClient().BeginPasskeyLogin(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyLoginRequest{Tenant: env.tenant.tenantContext()})
	assertReason(t, "BeginPasskeyLogin", err, rpcerrors.ReasonPasswordSignInDisabled)
	stranger := webauthntest.New(t, passkeyConsoleOrigin)
	_, err = finishPasskeyLogin(env.adminDBEnv, env.tenant, stranger.Assert(t, options))
	assertReason(t, "FinishPasskeyLogin of a sign-in begun before", err, rpcerrors.ReasonPasswordSignInDisabled)
}
