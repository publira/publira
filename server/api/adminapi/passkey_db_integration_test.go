package adminapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfa"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenantwebauthn"
	"github.com/publira/publira/server/internal/tenantwebauthn/webauthntest"
	"github.com/publira/publira/server/internal/testutil"
)

// The passkey RPCs run against a real PostgreSQL with a software
// authenticator, so a ceremony is the whole round trip a browser would make:
// the options the server hands out, a credential signed over them, and the
// rows that are left behind.

// The two origins of the tenant seedMfaTenant creates. Its console is served
// on admin-tenant.example.com, and that host is the RP ID its passkeys are
// bound to.
const (
	passkeyConsoleOrigin    = "https://admin-tenant.example.com"
	passkeyStorefrontOrigin = "https://tenant.example.com"
	passkeyConsoleRPID      = "admin-tenant.example.com"
)

// registerPasskey takes a signed-in account that holds no second factor yet
// through a whole registration on the console's origin and returns the
// authenticator now holding the credential, together with what the finish
// answered.
func registerPasskey(t *testing.T, env *adminDBEnv, tenant adminDBTenant, name string) (*webauthntest.Authenticator, *publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()
	return registerPasskeyOn(t, env, tenant, passkeyConsoleOrigin, name, nil)
}

// addPasskey is registerPasskey for an account that already holds a factor,
// proved by confirmation.
func addPasskey(t *testing.T, env *adminDBEnv, tenant adminDBTenant, name string, confirmation *publiraadminv1.MfaConfirmation) (*webauthntest.Authenticator, *publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()
	return registerPasskeyOn(t, env, tenant, passkeyConsoleOrigin, name, confirmation)
}

// registerPasskeyOn is registerPasskey for a console served on origin.
func registerPasskeyOn(t *testing.T, env *adminDBEnv, tenant adminDBTenant, origin, name string, confirmation *publiraadminv1.MfaConfirmation) (*webauthntest.Authenticator, *publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), tenant.token())
	begun, err := env.authClient().BeginPasskeyRegistration(ctx, &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration: %v", err)
	}
	authenticator := webauthntest.New(t, origin)
	finished, err := env.authClient().FinishPasskeyRegistration(ctx, &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
		Name:           name,
		Confirmation:   confirmation,
	})
	if err != nil {
		t.Fatalf("FinishPasskeyRegistration: %v", err)
	}
	if finished.AccessToken != nil {
		t.Fatal("FinishPasskeyRegistration issued an access token to an account that was already signed in")
	}
	return authenticator, finished
}

func beginPasskeyVerification(t *testing.T, env *adminDBEnv, tenant adminDBTenant, challengeToken string) string {
	t.Helper()

	begun, err := env.authClient().BeginPasskeyVerification(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyVerificationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challengeToken,
	})
	if err != nil {
		t.Fatalf("BeginPasskeyVerification: %v", err)
	}
	return begun.RequestOptionsJson
}

func finishPasskeyVerification(env *adminDBEnv, tenant adminDBTenant, challengeToken, credential string) (*publiraadminv1.AdminAuthServiceFinishPasskeyVerificationResponse, error) {
	return env.authClient().FinishPasskeyVerification(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyVerificationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challengeToken,
		CredentialJson: credential,
	})
}

// verifyChallenge signs in with the password and returns the verify challenge
// it stops at.
func verifyChallenge(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *publiraadminv1.AdminAuthServiceMfaChallenge {
	t.Helper()

	login := mfaLogin(t, env, tenant)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token before the second factor was settled")
	}
	if login.MfaChallenge == nil || login.MfaChallenge.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("mfa challenge = %v, want a VERIFY challenge", login.MfaChallenge)
	}
	return login.MfaChallenge
}

func assertPasskeyRefused(t *testing.T, err error, what string) {
	t.Helper()

	if connect.CodeOf(err) != connect.CodeUnauthenticated || errorInfoReason(t, err) != rpcerrors.ReasonMfaPasskeyRefused {
		t.Fatalf("%s = %v, want unauthenticated with %s", what, err, rpcerrors.ReasonMfaPasskeyRefused)
	}
}

// An account whose only second factor is a passkey gets no session for its
// password alone, and gets one for an assertion made on the console.
func TestDBAdminPasskeySettlesTheSecondFactorOfALogin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "Laptop")
	if len(registered.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d for the account's first factor", len(registered.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	if registered.Passkey.GetName() != "Laptop" || registered.Passkey.GetId() == "" || registered.Passkey.GetLastUsedAt() != "" {
		t.Fatalf("passkey = %+v, want a named, unused passkey with an id", registered.Passkey)
	}

	challenge := verifyChallenge(t, env, tenant)
	if len(challenge.Methods) != 1 || challenge.Methods[0] != publiratypesv1.MfaMethod_MFA_METHOD_PASSKEY {
		t.Fatalf("challenge methods = %v, want the passkey alone", challenge.Methods)
	}

	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	verified, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
	if err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}
	if verified.AccessToken == nil || verified.AccessToken.Token == "" {
		t.Fatal("FinishPasskeyVerification issued no access token")
	}
	if verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount {
		t.Fatalf("remaining recovery codes = %d, want %d", verified.RemainingRecoveryCodes, mfa.RecoveryCodeCount)
	}
	if _, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), verified.AccessToken.Token), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()}); err != nil {
		t.Fatalf("GetMe with the token FinishPasskeyVerification issued: %v", err)
	}

	if got := env.countRows(t,
		"SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1 AND sign_count = $2 AND last_used_at IS NOT NULL",
		tenant.User.ID, int64(authenticator.SignCount)); got != 1 {
		t.Fatalf("passkeys with the asserted counter and a last use = %d, want 1", got)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_mfa_verified' AND outcome = 'success' AND reason = 'passkey'",
		tenant.Tenant.ID, tenant.User.ID); got != 1 {
		t.Fatalf("passkey verifications in the audit trail = %d, want 1", got)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_mfa_passkey_registered' AND outcome = 'success'",
		tenant.Tenant.ID, tenant.User.ID); got != 1 {
		t.Fatalf("passkey registrations in the audit trail = %d, want 1", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("ceremonies left behind = %d, want every one spent", got)
	}
}

func TestDBAdminPasskeyVerificationRefusesAnAssertionFromTheStorefront(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	authenticator.Origin = passkeyStorefrontOrigin
	_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
	assertPasskeyRefused(t, err, "FinishPasskeyVerification from the storefront's origin")
}

// A console served under the storefront's domain could name the storefront's
// host as its RP ID, but it keeps its own, so a passkey registered on the
// storefront is no factor of the console's: it is not counted or listed, and
// an assertion made with it is refused, whether a browser makes it on the
// storefront or on the console naming the storefront's host.
func TestDBAdminPasskeyVerificationRefusesAStorefrontPasskeyUnderTheStorefrontDomain(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	const consoleOrigin = "https://admin.tenant.example.com"
	if _, err := env.PG.DB.ExecContext(context.Background(),
		"UPDATE tenants SET admin_domain = 'admin.tenant.example.com' WHERE id = $1", tenant.Tenant.ID); err != nil {
		t.Fatalf("move the console under the storefront's domain: %v", err)
	}
	_, registered := registerPasskeyOn(t, env, tenant, consoleOrigin, "Console", nil)
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1 AND rp_id = 'admin.tenant.example.com'", tenant.User.ID); got != 1 {
		t.Fatalf("passkeys bound to the console's host = %d, want 1", got)
	}

	site, err := tenantwebauthn.Site(tenantorigin.HTTPS, dbmodels.Tenant{Domain: tenant.Tenant.Domain, Name: tenant.Tenant.Name}, nil)
	if err != nil {
		t.Fatalf("Site: %v", err)
	}
	user := tenantwebauthn.User{Handle: tenantwebauthn.UserHandle(tenant.User.PublicID), Name: tenant.User.Email, DisplayName: tenant.User.Email}
	options, ceremony, err := site.BeginRegistration(user)
	if err != nil {
		t.Fatalf("BeginRegistration on the storefront: %v", err)
	}
	storefront := webauthntest.New(t, passkeyStorefrontOrigin)
	parsed, _, err := tenantwebauthn.ParseRegistration([]byte(storefront.Register(t, string(options))))
	if err != nil {
		t.Fatalf("ParseRegistration: %v", err)
	}
	credential, err := site.FinishRegistration(user, ceremony, parsed)
	if err != nil {
		t.Fatalf("FinishRegistration on the storefront: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO user_webauthn_credentials (
			id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, sign_count, aaguid, backup_eligible, backed_up
		) VALUES (gen_random_uuid(), 'STOREFRONT01', $1, $2, 'site', $3, $4, $5, $6, $7, false, false)
	`, tenant.Tenant.ID, tenant.User.ID, site.ID, credential.ID, credential.PublicKey,
		int64(credential.Authenticator.SignCount), tenantwebauthn.AAGUID(credential)); err != nil {
		t.Fatalf("store the storefront passkey: %v", err)
	}

	listed, err := env.authClient().ListPasskeys(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceListPasskeysRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("ListPasskeys: %v", err)
	}
	if len(listed.Passkeys) != 1 || listed.Passkeys[0].Id != registered.Passkey.Id {
		t.Fatalf("passkeys = %+v, want the console's alone", listed.Passkeys)
	}

	challenge := verifyChallenge(t, env, tenant)
	for _, origin := range []string{passkeyStorefrontOrigin, consoleOrigin} {
		storefront.Origin = origin
		options := beginPasskeyVerification(t, env, tenant, challenge.Token)
		_, err := finishPasskeyVerification(env, tenant, challenge.Token, storefront.Assert(t, options))
		assertPasskeyRefused(t, err, "FinishPasskeyVerification with a storefront passkey asserted on "+origin)
	}
}

func TestDBAdminPasskeyVerificationRefusesAnUnknownCredential(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	stranger := webauthntest.New(t, passkeyConsoleOrigin)
	stranger.RPID = passkeyConsoleRPID
	stranger.UserHandle = []byte(tenant.User.PublicID)
	_, err := finishPasskeyVerification(env, tenant, challenge.Token, stranger.Assert(t, options))
	assertPasskeyRefused(t, err, "FinishPasskeyVerification with a credential the account never registered")
}

// A ceremony is spent by its finish, so the same assertion presented again
// finds nothing to verify against, and so does an assertion over a challenge
// the server never issued.
func TestDBAdminPasskeyVerificationRefusesAReusedChallenge(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	assertion := authenticator.Assert(t, options)
	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, assertion); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}

	again := verifyChallenge(t, env, tenant)
	_, err := finishPasskeyVerification(env, tenant, again.Token, assertion)
	assertPasskeyRefused(t, err, "FinishPasskeyVerification with an assertion already spent")

	_, err = finishPasskeyVerification(env, tenant, again.Token, authenticator.AssertChallenge(t, "bm90LWEtY2hhbGxlbmdlLXRoZS1zZXJ2ZXItaXNzdWVk"))
	assertPasskeyRefused(t, err, "FinishPasskeyVerification over a challenge the server never issued")
}

// The login challenge an assertion is exchanged under buys one session, as it
// does for a code: a second ceremony begun under the same token verifies and
// is still refused the session.
func TestDBAdminPasskeyVerificationRefusesAReusedLoginChallenge(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options)); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}

	options = beginPasskeyVerification(t, env, tenant, challenge.Token)
	_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
	if connect.CodeOf(err) != connect.CodeUnauthenticated || errorInfoReason(t, err) != "" {
		t.Fatalf("FinishPasskeyVerification with a spent login challenge = %v, want an invalid session", err)
	}
}

func TestDBAdminPasskeyVerificationRefusesACounterThatWentBackwards(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options)); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}

	// A clone of the authenticator taken before that sign-in reports the
	// counter the original had then.
	authenticator.SignCount -= 2
	challenge = verifyChallenge(t, env, tenant)
	options = beginPasskeyVerification(t, env, tenant, challenge.Token)
	_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
	assertPasskeyRefused(t, err, "FinishPasskeyVerification with a counter that went backwards")
}

// A refused assertion and a refused code count toward the one lock, so a
// guesser gains nothing by alternating between the two factors.
func TestDBAdminPasskeyFailuresCountTowardTheLockCodesDo(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)
	authenticator, _ := addPasskey(t, env, tenant, "", codeConfirmation(mfaNextCode(t, secret)))

	challenge := verifyChallenge(t, env, tenant)
	if len(challenge.Methods) != 2 {
		t.Fatalf("challenge methods = %v, want the authenticator and the passkey", challenge.Methods)
	}
	authenticator.Origin = passkeyStorefrontOrigin
	for range 2 {
		options := beginPasskeyVerification(t, env, tenant, challenge.Token)
		_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
		assertPasskeyRefused(t, err, "FinishPasskeyVerification from the storefront's origin")
	}
	for range mfa.MaxFailedAttempts - 3 {
		if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
			Tenant:         tenant.tenantContext(),
			ChallengeToken: challenge.Token,
			Code:           "000000",
		}); errorInfoReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
			t.Fatalf("VerifyMfa with a wrong code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
		}
	}
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	_, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options))
	if connect.CodeOf(err) != connect.CodeResourceExhausted || errorInfoReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("the attempt that reached the limit = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}

	// Locked, the right answer from either factor is refused as well.
	authenticator.Origin = passkeyConsoleOrigin
	if _, err := env.authClient().BeginPasskeyVerification(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyVerificationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challenge.Token,
	}); errorInfoReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("BeginPasskeyVerification while locked = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}
}

// Where the platform requires the factor, a passkey answers the enrollment a
// login stopped at, and finishing it finishes the login with the recovery
// codes beside the session.
func TestDBAdminPasskeyRegistrationFinishesALoginStoppedAtEnrollment(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)

	login := mfaLogin(t, env, tenant)
	if login.MfaChallenge == nil || login.MfaChallenge.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("mfa challenge = %v, want an ENROLL challenge", login.MfaChallenge)
	}
	begun, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration with an enroll challenge: %v", err)
	}
	authenticator := webauthntest.New(t, passkeyConsoleOrigin)
	finished, err := env.authClient().FinishPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
	})
	if err != nil {
		t.Fatalf("FinishPasskeyRegistration with an enroll challenge: %v", err)
	}
	if finished.AccessToken == nil || finished.AccessToken.Token == "" {
		t.Fatal("FinishPasskeyRegistration did not finish the login it was reached from")
	}
	if len(finished.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(finished.RecoveryCodes), mfa.RecoveryCodeCount)
	}

	// The enroll challenge bought that session and no other: the account now
	// holds a factor, so the challenge does not even begin another ceremony.
	if _, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("BeginPasskeyRegistration with a spent enroll challenge = %v, want unauthenticated", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", tenant.User.ID); got != 1 {
		t.Fatalf("passkeys = %d, want only the one the challenge bought", got)
	}

	// From then on the login asks for the passkey.
	challenge := verifyChallenge(t, env, tenant)
	options := beginPasskeyVerification(t, env, tenant, challenge.Token)
	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, authenticator.Assert(t, options)); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}
}

func TestDBAdminPasskeyRegistrationRefusesAnotherOrigin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)

	ctx := testutil.WithBearer(context.Background(), tenant.token())
	begun, err := env.authClient().BeginPasskeyRegistration(ctx, &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration: %v", err)
	}
	_, err = env.authClient().FinishPasskeyRegistration(ctx, &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		CredentialJson: webauthntest.New(t, passkeyStorefrontOrigin).Register(t, begun.CreationOptionsJson),
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument || errorInfoReason(t, err) != rpcerrors.ReasonMfaPasskeyRefused {
		t.Fatalf("FinishPasskeyRegistration from the storefront's origin = %v, want invalid_argument with %s", err, rpcerrors.ReasonMfaPasskeyRefused)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("passkeys = %d, want none", got)
	}
}

// The recovery codes stand in for whichever factors the account holds: a
// passkey-only account signs in with one, a second factor issues no second
// batch, and turning the authenticator off keeps the codes the passkey still
// needs.
func TestDBAdminPasskeyShareTheRecoveryCodesOfTheAccount(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "")
	codes := registered.RecoveryCodes

	challenge := verifyChallenge(t, env, tenant)
	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challenge.Token,
		Code:           codes[0],
	})
	if err != nil {
		t.Fatalf("VerifyMfa with a recovery code on a passkey-only account: %v", err)
	}
	if !verified.RecoveryCodeUsed || verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("VerifyMfa = %+v, want a spent recovery code", verified)
	}

	_, second := addPasskey(t, env, tenant, "Phone", passkeyConfirmation(t, env, tenant, authenticator))
	if len(second.RecoveryCodes) != 0 {
		t.Fatalf("recovery codes on a second passkey = %d, want none while unused ones remain", len(second.RecoveryCodes))
	}

	secret, _ := enrollMfaConfirmed(t, env, tenant, passkeyConfirmation(t, env, tenant, authenticator))
	status, err := env.authClient().GetMfaStatus(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceGetMfaStatusRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if !status.Enabled || len(status.Methods) != 2 {
		t.Fatalf("status = %+v, want the authenticator and passkeys", status)
	}
	if _, err := env.authClient().DisableMfa(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaNextCode(t, secret),
	}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("unused recovery codes after turning the authenticator off = %d, want %d", got, mfa.RecoveryCodeCount)
	}
	status, err = env.authClient().GetMfaStatus(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceGetMfaStatusRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if status.Enabled || len(status.Methods) != 1 || status.Methods[0] != publiratypesv1.MfaMethod_MFA_METHOD_PASSKEY || status.RemainingRecoveryCodes != mfa.RecoveryCodeCount {
		t.Fatalf("status = %+v, want the passkeys alone with their recovery codes", status)
	}
}

func TestDBAdminPasskeyListRenameAndDelete(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	laptop, first := registerPasskey(t, env, tenant, "Laptop")
	phone, second := addPasskey(t, env, tenant, "Phone", passkeyConfirmation(t, env, tenant, laptop))
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	listed, err := env.authClient().ListPasskeys(ctx, &publiraadminv1.AdminAuthServiceListPasskeysRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("ListPasskeys: %v", err)
	}
	if len(listed.Passkeys) != 2 || listed.Passkeys[0].Id != first.Passkey.Id || listed.Passkeys[1].Id != second.Passkey.Id {
		t.Fatalf("passkeys = %+v, want both, oldest first", listed.Passkeys)
	}

	renamed, err := env.authClient().RenamePasskey(ctx, &publiraadminv1.AdminAuthServiceRenamePasskeyRequest{
		Tenant: tenant.tenantContext(),
		Id:     first.Passkey.Id,
		Name:   "  Work laptop  ",
	})
	if err != nil {
		t.Fatalf("RenamePasskey: %v", err)
	}
	if renamed.Passkey.Name != "Work laptop" {
		t.Fatalf("renamed passkey = %+v, want the trimmed name", renamed.Passkey)
	}
	if _, err := env.authClient().RenamePasskey(ctx, &publiraadminv1.AdminAuthServiceRenamePasskeyRequest{
		Tenant: tenant.tenantContext(),
		Id:     first.Passkey.Id,
		Name:   strings.Repeat("a", passkeyNameMaxLength+1),
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("RenamePasskey with a name too long = %v, want invalid_argument", err)
	}

	// A passkey's own assertion is proof enough to remove it.
	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant:       tenant.tenantContext(),
		Id:           first.Passkey.Id,
		Confirmation: passkeyConfirmation(t, env, tenant, laptop),
	}); err != nil {
		t.Fatalf("DeletePasskey: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes after removing one of two passkeys = %d, want %d", got, mfa.RecoveryCodeCount)
	}
	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant: tenant.tenantContext(),
		Id:     first.Passkey.Id,
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("DeletePasskey of a removed passkey = %v, want not_found", err)
	}

	// The last factor goes with its recovery codes, and the login takes the
	// password alone again.
	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant:       tenant.tenantContext(),
		Id:           second.Passkey.Id,
		Confirmation: passkeyConfirmation(t, env, tenant, phone),
	}); err != nil {
		t.Fatalf("DeletePasskey of the last passkey: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("recovery codes after removing the last factor = %d, want none", got)
	}
	if login := mfaLogin(t, env, tenant); login.AccessToken == nil {
		t.Fatalf("Login = %+v, want a session on the password alone", login)
	}
	for _, action := range []string{"admin_mfa_passkey_renamed", "admin_mfa_passkey_removed"} {
		if got := env.countRows(t,
			"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = $3 AND outcome = 'success'",
			tenant.Tenant.ID, tenant.User.ID, action); got == 0 {
			t.Fatalf("no audit_logs row for %s", action)
		}
	}
}

func TestDBAdminPasskeyDeleteRefusesTheLastFactorTheTenantRequires(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "")
	requireTenantAdminMFA(t, env)
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	_, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant:       tenant.tenantContext(),
		Id:           registered.Passkey.Id,
		Confirmation: passkeyConfirmation(t, env, tenant, authenticator),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || errorInfoReason(t, err) != rpcerrors.ReasonMfaLastRequiredFactor {
		t.Fatalf("DeletePasskey of the last required factor = %v, want failed_precondition with %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", tenant.User.ID); got != 1 {
		t.Fatalf("passkeys = %d, want the one refused removal kept", got)
	}

	// With an authenticator beside it, the passkey is no longer the last.
	enrollMfaConfirmed(t, env, tenant, passkeyConfirmation(t, env, tenant, authenticator))
	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant:       tenant.tenantContext(),
		Id:           registered.Passkey.Id,
		Confirmation: passkeyConfirmation(t, env, tenant, authenticator),
	}); err != nil {
		t.Fatalf("DeletePasskey beside an authenticator: %v", err)
	}
}

// The authenticator is held to the same rule as a passkey: where the tenant
// requires a second factor, it is not taken off while it is the last one,
// and the refusal spends none of the codes it was sent.
func TestDBAdminMfaDisableRefusesTheLastFactorTheTenantRequires(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, codes := enrollMfa(t, env, tenant)
	requireTenantAdminMFA(t, env)
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	for _, code := range []string{mfaNextCode(t, secret), codes[0]} {
		_, err := env.authClient().DisableMfa(ctx, &publiraadminv1.AdminAuthServiceDisableMfaRequest{
			Tenant: tenant.tenantContext(),
			Code:   code,
		})
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || errorInfoReason(t, err) != rpcerrors.ReasonMfaLastRequiredFactor {
			t.Fatalf("DisableMfa of the last required factor = %v, want failed_precondition with %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
		}
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1 AND enabled_at IS NOT NULL", tenant.User.ID); got != 1 {
		t.Fatalf("enabled user_mfa_totp rows = %d, want the refused one kept", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("unused recovery codes = %d, want the batch untouched (%d)", got, mfa.RecoveryCodeCount)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_mfa_disabled' AND outcome = 'failure'",
		tenant.Tenant.ID, tenant.User.ID); got != 2 {
		t.Fatalf("admin_mfa_disabled failures = %d, want 2", got)
	}

	// With a passkey beside it, the authenticator is no longer the last, and
	// the recovery codes stay with the passkey.
	addPasskey(t, env, tenant, "", codeConfirmation(mfaNextCode(t, secret)))
	if _, err := env.authClient().DisableMfa(ctx, &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   codes[0],
	}); err != nil {
		t.Fatalf("DisableMfa beside a passkey: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("user_mfa_totp rows = %d, want none", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want the batch kept for the passkey (%d)", got, mfa.RecoveryCodeCount)
	}
}

// A passkey is its owner's: another member of staff cannot name it, and the
// list holds only one's own.
func TestDBAdminPasskeyBelongsToItsOwner(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	_, registered := registerPasskey(t, env, tenant, "")
	other := tenant.as(env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "TENANTUSER02", "other@example.com", "Other"))
	ctx := testutil.WithBearer(context.Background(), other.token())

	listed, err := env.authClient().ListPasskeys(ctx, &publiraadminv1.AdminAuthServiceListPasskeysRequest{Tenant: other.tenantContext()})
	if err != nil {
		t.Fatalf("ListPasskeys: %v", err)
	}
	if len(listed.Passkeys) != 0 {
		t.Fatalf("another member's passkeys = %+v, want none", listed.Passkeys)
	}
	if _, err := env.authClient().RenamePasskey(ctx, &publiraadminv1.AdminAuthServiceRenamePasskeyRequest{
		Tenant: other.tenantContext(),
		Id:     registered.Passkey.Id,
		Name:   "Mine",
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("RenamePasskey of another member's passkey = %v, want not_found", err)
	}
	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant: other.tenantContext(),
		Id:     registered.Passkey.Id,
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("DeletePasskey of another member's passkey = %v, want not_found", err)
	}
}

// A passkey registered while the account's last other factor is being removed
// waits for that removal, and then finds the recovery codes gone with it and
// issues a batch of its own, rather than counting codes that are about to
// disappear and being left with none.
func TestDBAdminPasskeyRegistrationWaitsForARemovalOfTheLastFactor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	begun, err := env.authClient().BeginPasskeyRegistration(ctx, &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration: %v", err)
	}
	credential := webauthntest.New(t, passkeyConsoleOrigin).Register(t, begun.CreationOptionsJson)
	confirmation := passkeyConfirmation(t, env, tenant, authenticator)

	// The removal of the last passkey, under way: it holds the account's
	// factors, and deletes the credential and the recovery codes once the
	// registration has proved that passkey and is waiting to store its own.
	removal, err := env.PG.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer removal.Rollback() //nolint:errcheck
	if err := dbmodels.New(removal).LockUserMfaFactors(context.Background(), tenant.User.ID); err != nil {
		t.Fatalf("LockUserMfaFactors: %v", err)
	}

	type result struct {
		resp *publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationResponse
		err  error
	}
	finished := make(chan result, 1)
	go func() {
		resp, err := env.authClient().FinishPasskeyRegistration(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
			Tenant:         tenant.tenantContext(),
			CredentialJson: credential,
			Confirmation:   confirmation,
		})
		finished <- result{resp, err}
	}()
	testutil.WaitForBlockedCall(t, env.PG.DB, finished)
	for _, statement := range []string{
		"DELETE FROM user_webauthn_credentials WHERE user_id = $1",
		"DELETE FROM user_mfa_recovery_codes WHERE user_id = $1",
	} {
		if _, err := removal.ExecContext(context.Background(), statement, tenant.User.ID); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}
	if err := removal.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	got := <-finished
	if got.err != nil {
		t.Fatalf("FinishPasskeyRegistration: %v", got.err)
	}
	if len(got.resp.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d for the account's only factor", len(got.resp.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	if n := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); n != mfa.RecoveryCodeCount {
		t.Fatalf("stored recovery codes = %d, want %d", n, mfa.RecoveryCodeCount)
	}
}

// A passkey of an RP ID the console no longer derives is no factor now, but it
// becomes one again if the console moves back, so the recovery codes stay
// while one is stored: removing the last current passkey, or turning the
// authenticator off, leaves them in place.
func TestDBAdminPasskeyKeepsTheRecoveryCodesOfADormantPasskey(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "")
	secret, _ := enrollMfaConfirmed(t, env, tenant, passkeyConfirmation(t, env, tenant, authenticator))
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO user_webauthn_credentials (
			id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, aaguid, backup_eligible, backed_up
		) VALUES (gen_random_uuid(), 'DORMANT00001', $1, $2, 'admin_console', 'console.elsewhere.example', '\x01', '\x00', '00000000-0000-0000-0000-000000000000', false, false)
	`, tenant.Tenant.ID, tenant.User.ID); err != nil {
		t.Fatalf("insert dormant passkey: %v", err)
	}
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	if _, err := env.authClient().DeletePasskey(ctx, &publiraadminv1.AdminAuthServiceDeletePasskeyRequest{
		Tenant:       tenant.tenantContext(),
		Id:           registered.Passkey.Id,
		Confirmation: passkeyConfirmation(t, env, tenant, authenticator),
	}); err != nil {
		t.Fatalf("DeletePasskey: %v", err)
	}
	if _, err := env.authClient().DisableMfa(ctx, &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaNextCode(t, secret),
	}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d kept for the dormant passkey", got, mfa.RecoveryCodeCount)
	}
	listed, err := env.authClient().ListPasskeys(ctx, &publiraadminv1.AdminAuthServiceListPasskeysRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("ListPasskeys: %v", err)
	}
	if len(listed.Passkeys) != 0 {
		t.Fatalf("passkeys = %+v, want the dormant one left out", listed.Passkeys)
	}
}

// A second tab or device beginning its own verification does not void the
// first: each ceremony is spent by its own finish. An assertion over a
// ceremony that is no longer open is refused without counting toward the
// lock, since it could never have signed anyone in.
func TestDBAdminPasskeyCeremoniesRunSideBySide(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	first := beginPasskeyVerification(t, env, tenant, challenge.Token)
	second := beginPasskeyVerification(t, env, tenant, challenge.Token)
	firstAssertion := authenticator.Assert(t, first)
	secondAssertion := authenticator.Assert(t, second)

	if _, err := finishPasskeyVerification(env, tenant, challenge.Token, firstAssertion); err != nil {
		t.Fatalf("FinishPasskeyVerification of the first tab's ceremony: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies WHERE user_id = $1", tenant.User.ID); got != 1 {
		t.Fatalf("open ceremonies = %d, want the second tab's still open", got)
	}

	again := verifyChallenge(t, env, tenant)
	for range mfa.MaxFailedAttempts {
		_, err := finishPasskeyVerification(env, tenant, again.Token, firstAssertion)
		assertPasskeyRefused(t, err, "FinishPasskeyVerification over a spent ceremony")
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_lockouts WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("lockout rows = %d, want none for assertions over ceremonies no longer open", got)
	}
	if _, err := finishPasskeyVerification(env, tenant, again.Token, secondAssertion); err != nil {
		t.Fatalf("FinishPasskeyVerification of the second tab's ceremony: %v", err)
	}
}

// Calling a begin over and over keeps no more than a handful of ceremonies.
func TestDBAdminPasskeyBeginBoundsTheOpenCeremonies(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	registerPasskey(t, env, tenant, "")

	challenge := verifyChallenge(t, env, tenant)
	for range passkeyOpenCeremonies + 3 {
		beginPasskeyVerification(t, env, tenant, challenge.Token)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_ceremonies WHERE user_id = $1 AND ceremony = 'authentication'", tenant.User.ID); got != passkeyOpenCeremonies {
		t.Fatalf("open ceremonies = %d, want %d", got, passkeyOpenCeremonies)
	}
}

// Begins arriving together keep to the same bound: a begin counts the open
// ceremonies only once no other begin of the account is between its count and
// its insert, so it waits while one holds the account's ceremony lock.
func TestDBAdminPasskeyBeginWaitsForAConcurrentBegin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	registerPasskey(t, env, tenant, "")
	challenge := verifyChallenge(t, env, tenant)

	concurrent, err := env.PG.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer concurrent.Rollback() //nolint:errcheck
	if err := dbmodels.New(concurrent).LockUserWebauthnCeremonies(context.Background(), dbmodels.LockUserWebauthnCeremoniesParams{
		UserID:       tenant.User.ID,
		RelyingParty: tenantwebauthn.KindAdminConsole,
		Ceremony:     "authentication",
	}); err != nil {
		t.Fatalf("LockUserWebauthnCeremonies: %v", err)
	}

	begun := make(chan error, 1)
	go func() {
		_, err := env.authClient().BeginPasskeyVerification(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyVerificationRequest{
			Tenant:         tenant.tenantContext(),
			ChallengeToken: challenge.Token,
		})
		begun <- err
	}()
	testutil.WaitForBlockedCall(t, env.PG.DB, begun)
	if err := concurrent.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if err := <-begun; err != nil {
		t.Fatalf("BeginPasskeyVerification: %v", err)
	}
}

// An enroll challenge stands for an account with no second factor. Once the
// owner enrolls one under their own login, another login's enroll challenge
// can neither finish a passkey registration it had already begun nor start an
// authenticator, so whoever holds it cannot enroll a factor of their own and
// sign in past the owner's.
func TestDBAdminMfaEnrollChallengeGoesStaleOnceAFactorIsEnrolled(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)

	owner := mfaLogin(t, env, tenant).MfaChallenge
	other := mfaLogin(t, env, tenant).MfaChallenge
	if owner == nil || other == nil || owner.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL || other.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("challenges = %v and %v, want two ENROLL challenges", owner, other)
	}

	// The other login begins its own registration first.
	begunByOther, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: other.Token,
	})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration under the other challenge: %v", err)
	}

	begun, err := env.authClient().BeginPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: owner.Token,
	})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration: %v", err)
	}
	if _, err := env.authClient().FinishPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: owner.Token,
		CredentialJson: webauthntest.New(t, passkeyConsoleOrigin).Register(t, begun.CreationOptionsJson),
	}); err != nil {
		t.Fatalf("FinishPasskeyRegistration: %v", err)
	}

	_, err = env.authClient().FinishPasskeyRegistration(context.Background(), &publiraadminv1.AdminAuthServiceFinishPasskeyRegistrationRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: other.Token,
		CredentialJson: webauthntest.New(t, passkeyConsoleOrigin).Register(t, begunByOther.CreationOptionsJson),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("FinishPasskeyRegistration under a stale enroll challenge = %v, want unauthenticated", err)
	}
	if _, err := env.authClient().StartMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: other.Token,
	}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("StartMfaEnrollment under a stale enroll challenge = %v, want unauthenticated", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", tenant.User.ID); got != 1 {
		t.Fatalf("passkeys = %d, want only the owner's", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("authenticators = %d, want none", got)
	}
}

func beginPasskeyConfirmation(t *testing.T, env *adminDBEnv, tenant adminDBTenant) string {
	t.Helper()

	begun, err := env.authClient().BeginPasskeyConfirmation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("BeginPasskeyConfirmation: %v", err)
	}
	return begun.RequestOptionsJson
}

func regenerateWithPasskey(env *adminDBEnv, tenant adminDBTenant, credential string) (*publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesResponse, error) {
	return env.authClient().RegenerateMfaRecoveryCodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesRequest{
		Tenant:                tenant.tenantContext(),
		PasskeyCredentialJson: credential,
	})
}

// An account whose only second factor is a passkey replaces its recovery
// codes with an assertion made on the console, as one with an authenticator
// does with a code from it.
func TestDBAdminPasskeyRegeneratesTheRecoveryCodes(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "")
	old := registered.RecoveryCodes

	regenerated, err := regenerateWithPasskey(env, tenant, authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant)))
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes with a passkey: %v", err)
	}
	if len(regenerated.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(regenerated.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("stored recovery codes = %d, want %d", got, mfa.RecoveryCodeCount)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_mfa_recovery_codes_regenerated' AND outcome = 'success' AND reason = 'passkey'",
		tenant.Tenant.ID, tenant.User.ID); got != 1 {
		t.Fatalf("regeneration audit rows = %d, want 1 naming the passkey", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1 AND last_used_at IS NOT NULL", tenant.User.ID); got != 1 {
		t.Fatalf("passkeys marked used = %d, want the one that confirmed", got)
	}

	challenge := verifyChallenge(t, env, tenant)
	_, err = env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challenge.Token,
		Code:           old[0],
	})
	if errorInfoReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("VerifyMfa with a replaced recovery code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}
	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: challenge.Token,
		Code:           regenerated.RecoveryCodes[0],
	})
	if err != nil || !verified.RecoveryCodeUsed {
		t.Fatalf("VerifyMfa with a regenerated recovery code = %+v, %v, want a spent recovery code", verified, err)
	}
}

// A recovery code mints no batch on a passkey-only account either, and an
// assertion that does not verify mints none while counting toward the lock.
func TestDBAdminPasskeyRegenerationRefusesARecoveryCodeAndARefusedAssertion(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, registered := registerPasskey(t, env, tenant, "")
	unusedBatch := func(what string) {
		t.Helper()
		if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); got != mfa.RecoveryCodeCount {
			t.Fatalf("unused recovery codes after %s = %d, want the batch untouched (%d)", what, got, mfa.RecoveryCodeCount)
		}
	}

	_, err := env.authClient().RegenerateMfaRecoveryCodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesRequest{
		Tenant: tenant.tenantContext(),
		Code:   registered.RecoveryCodes[0],
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("RegenerateMfaRecoveryCodes with a recovery code = %v, want failed_precondition", err)
	}
	unusedBatch("a recovery code")

	_, err = env.authClient().RegenerateMfaRecoveryCodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesRequest{
		Tenant:                tenant.tenantContext(),
		Code:                  registered.RecoveryCodes[0],
		PasskeyCredentialJson: authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant)),
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("RegenerateMfaRecoveryCodes with a code and an assertion = %v, want invalid_argument", err)
	}
	unusedBatch("a code and an assertion")

	authenticator.Origin = passkeyStorefrontOrigin
	_, err = regenerateWithPasskey(env, tenant, authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant)))
	assertPasskeyRefused(t, err, "RegenerateMfaRecoveryCodes with an assertion from the storefront's origin")
	unusedBatch("a refused assertion")
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_lockouts WHERE user_id = $1 AND failed_attempts = 1", tenant.User.ID); got != 1 {
		t.Fatal("the refused assertion was not counted toward the lock")
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'admin_mfa_recovery_codes_regenerated' AND outcome = 'failure' AND reason = 'assertion_invalid'",
		tenant.Tenant.ID, tenant.User.ID); got != 1 {
		t.Fatalf("refused regeneration audit rows = %d, want 1", got)
	}

	// An assertion that already confirmed one regeneration confirms no other.
	authenticator.Origin = passkeyConsoleOrigin
	credential := authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant))
	if _, err := regenerateWithPasskey(env, tenant, credential); err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes with a passkey: %v", err)
	}
	_, err = regenerateWithPasskey(env, tenant, credential)
	assertPasskeyRefused(t, err, "RegenerateMfaRecoveryCodes with a replayed assertion")
}

// The lock refused assertions and codes share holds for the regeneration too,
// even for an assertion that would otherwise be accepted.
func TestDBAdminPasskeyRegenerationIsHeldByTheLock(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	authenticator, _ := registerPasskey(t, env, tenant, "")

	authenticator.Origin = passkeyStorefrontOrigin
	for attempt := 1; attempt <= mfa.MaxFailedAttempts; attempt++ {
		_, err := regenerateWithPasskey(env, tenant, authenticator.Assert(t, beginPasskeyConfirmation(t, env, tenant)))
		if attempt == mfa.MaxFailedAttempts {
			if errorInfoReason(t, err) != rpcerrors.ReasonMfaLocked {
				t.Fatalf("the attempt that reached the limit = %v, want %s", err, rpcerrors.ReasonMfaLocked)
			}
			break
		}
		assertPasskeyRefused(t, err, "RegenerateMfaRecoveryCodes from the storefront's origin")
	}

	_, err := env.authClient().BeginPasskeyConfirmation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationRequest{
		Tenant: tenant.tenantContext(),
	})
	if errorInfoReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("BeginPasskeyConfirmation while locked = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}
}

// Without a passkey for the console there is nothing to confirm with.
func TestDBAdminPasskeyConfirmationNeedsAPasskey(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)

	_, err := env.authClient().BeginPasskeyConfirmation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationRequest{
		Tenant: tenant.tenantContext(),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("BeginPasskeyConfirmation without a passkey = %v, want failed_precondition", err)
	}
	_, err = env.authClient().BeginPasskeyConfirmation(context.Background(), &publiraadminv1.AdminAuthServiceBeginPasskeyConfirmationRequest{
		Tenant: tenant.tenantContext(),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("BeginPasskeyConfirmation without a session = %v, want unauthenticated", err)
	}
	_, err = regenerateWithPasskey(env, tenant, `{"id":"x"}`)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("RegenerateMfaRecoveryCodes with an assertion and no passkey = %v, want failed_precondition", err)
	}
}
