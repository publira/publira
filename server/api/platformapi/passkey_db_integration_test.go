package platformapi

import (
	"context"
	"encoding/json"
	"net/url"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfa"
	"github.com/publira/publira/server/internal/mfaflow"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantwebauthn"
	"github.com/publira/publira/server/internal/tenantwebauthn/webauthntest"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	operatorConsoleOrigin = "https://platform.example.com"
	operatorConsoleRPID   = "platform.example.com"
)

func operatorRelyingParty(t *testing.T, origin string) *tenantwebauthn.RelyingParty {
	t.Helper()
	parsed, err := url.Parse(origin)
	if err != nil {
		t.Fatalf("parse %s: %v", origin, err)
	}
	rp, err := tenantwebauthn.PlatformConsole(parsed)
	if err != nil {
		t.Fatalf("PlatformConsole: %v", err)
	}
	return rp
}

// registerPasskey registers a passkey on the signed-in operator's session, with
// confirmation where they already hold a factor.
func (e *operatorMfaEnv) registerPasskey(t *testing.T, name string, confirmation *publiraplatformv1.MfaConfirmation) (*webauthntest.Authenticator, *publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()
	authenticator := webauthntest.New(t, operatorConsoleOrigin)
	finished, err := e.finishRegistration(t, authenticator, name, confirmation)
	if err != nil {
		t.Fatalf("FinishPasskeyRegistration: %v", err)
	}
	if finished.AccessToken != nil {
		t.Fatal("FinishPasskeyRegistration issued an access token to an operator who was already signed in")
	}
	return authenticator, finished
}

func (e *operatorMfaEnv) finishRegistration(t *testing.T, authenticator *webauthntest.Authenticator, name string, confirmation *publiraplatformv1.MfaConfirmation) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse, error) {
	t.Helper()
	begun, err := e.auth.BeginPasskeyRegistration(e.session(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest{})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration: %v", err)
	}
	return e.auth.FinishPasskeyRegistration(e.session(), &publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationRequest{
		CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
		Name:           name,
		Confirmation:   confirmation,
	})
}

// registerAtEnrollment registers a passkey under the enroll challenge a sign-in
// stopped at.
func (e *operatorMfaEnv) registerAtEnrollment(t *testing.T) (*webauthntest.Authenticator, string, *publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()
	token := e.login(t, e.operator).GetMfaChallenge().GetToken()
	authenticator, finished := e.registerUnder(t, token)
	return authenticator, token, finished
}

func (e *operatorMfaEnv) registerUnder(t *testing.T, token string) (*webauthntest.Authenticator, *publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationResponse) {
	t.Helper()
	begun, err := e.auth.BeginPasskeyRegistration(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest{ChallengeToken: token})
	if err != nil {
		t.Fatalf("BeginPasskeyRegistration with an enroll challenge: %v", err)
	}
	authenticator := webauthntest.New(t, operatorConsoleOrigin)
	finished, err := e.auth.FinishPasskeyRegistration(context.Background(), &publiraplatformv1.PlatformAuthServiceFinishPasskeyRegistrationRequest{
		ChallengeToken: token,
		CredentialJson: authenticator.Register(t, begun.CreationOptionsJson),
	})
	if err != nil {
		t.Fatalf("FinishPasskeyRegistration with an enroll challenge: %v", err)
	}
	return authenticator, finished
}

func (e *operatorMfaEnv) verifyChallenge(t *testing.T) *publiraplatformv1.PlatformAuthServiceMfaChallenge {
	t.Helper()
	login := e.login(t, e.operator)
	if login.AccessToken != nil || login.GetMfaChallenge().GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("Login = %+v, want a VERIFY challenge and no session", login)
	}
	return login.MfaChallenge
}

func (e *operatorMfaEnv) beginVerification(t *testing.T, token string) string {
	t.Helper()
	begun, err := e.auth.BeginPasskeyVerification(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationRequest{ChallengeToken: token})
	if err != nil {
		t.Fatalf("BeginPasskeyVerification: %v", err)
	}
	return begun.RequestOptionsJson
}

func (e *operatorMfaEnv) finishVerification(token, credential string) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyVerificationResponse, error) {
	return e.auth.FinishPasskeyVerification(context.Background(), &publiraplatformv1.PlatformAuthServiceFinishPasskeyVerificationRequest{
		ChallengeToken: token,
		CredentialJson: credential,
	})
}

func (e *operatorMfaEnv) answerWithPasskey(t *testing.T, authenticator *webauthntest.Authenticator) {
	t.Helper()
	challenge := e.verifyChallenge(t)
	if _, err := e.finishVerification(challenge.Token, authenticator.Assert(t, e.beginVerification(t, challenge.Token))); err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}
}

// registerSignInPasskey registers the operator's passkey and answers a sign-in
// with the password with it, after which it signs them in alone.
func (e *operatorMfaEnv) registerSignInPasskey(t *testing.T) *webauthntest.Authenticator {
	t.Helper()
	authenticator, _ := e.registerPasskey(t, "", nil)
	e.answerWithPasskey(t, authenticator)
	return authenticator
}

func (e *operatorMfaEnv) beginPasskeyLogin(t *testing.T) string {
	t.Helper()
	begun, err := e.auth.BeginPasskeyLogin(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginRequest{})
	if err != nil {
		t.Fatalf("BeginPasskeyLogin: %v", err)
	}
	return begun.RequestOptionsJson
}

func (e *operatorMfaEnv) finishPasskeyLogin(credential string) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginResponse, error) {
	return e.auth.FinishPasskeyLogin(context.Background(), &publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginRequest{CredentialJson: credential})
}

func (e *operatorMfaEnv) passkeyLogin(t *testing.T, authenticator *webauthntest.Authenticator) (*publiraplatformv1.PlatformAuthServiceFinishPasskeyLoginResponse, error) {
	t.Helper()
	return e.finishPasskeyLogin(authenticator.Assert(t, e.beginPasskeyLogin(t)))
}

func (e *operatorMfaEnv) assertPasskeySignsIn(t *testing.T, authenticator *webauthntest.Authenticator) {
	t.Helper()
	signedIn, err := e.passkeyLogin(t, authenticator)
	if err != nil {
		t.Fatalf("FinishPasskeyLogin: %v", err)
	}
	if signedIn.User.GetPublicId() != e.operator.PublicID || signedIn.User.GetRole() != auth.RolePlatformOperator {
		t.Fatalf("user = %+v, want %s as %s", signedIn.User, e.operator.PublicID, auth.RolePlatformOperator)
	}
	if _, err := e.auth.GetMe(testutil.WithBearer(context.Background(), signedIn.AccessToken.GetToken()), &publiraplatformv1.PlatformAuthServiceGetMeRequest{}); err != nil {
		t.Fatalf("GetMe with the token FinishPasskeyLogin issued: %v", err)
	}
}

func (e *operatorMfaEnv) passkeyConfirmation(t *testing.T, authenticator *webauthntest.Authenticator) *publiraplatformv1.MfaConfirmation {
	t.Helper()
	return &publiraplatformv1.MfaConfirmation{PasskeyCredentialJson: e.confirmationAssertion(t, authenticator)}
}

func (e *operatorMfaEnv) confirmationAssertion(t *testing.T, authenticator *webauthntest.Authenticator) string {
	t.Helper()
	begun, err := e.auth.BeginPasskeyConfirmation(e.session(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyConfirmationRequest{})
	if err != nil {
		t.Fatalf("BeginPasskeyConfirmation: %v", err)
	}
	return authenticator.Assert(t, begun.RequestOptionsJson)
}

func (e *operatorMfaEnv) exec(t *testing.T, statement string, args ...any) {
	t.Helper()
	if _, err := e.pg.DB.ExecContext(context.Background(), statement, args...); err != nil {
		t.Fatalf("%s: %v", statement, err)
	}
}

func (e *operatorMfaEnv) auditEntries(t *testing.T, action, outcome, reason string) int {
	t.Helper()
	return countRows(t, e.pg,
		"SELECT count(*) FROM platform_audit_logs WHERE actor_platform_user_id = $1 AND action = $2 AND outcome = $3 AND COALESCE(reason, '') = $4",
		e.operator.ID, action, outcome, reason)
}

func assertPasskeyRefused(t *testing.T, err error, what string) {
	t.Helper()
	if connect.CodeOf(err) != connect.CodeUnauthenticated || mfaErrorReason(t, err) != rpcerrors.ReasonMfaPasskeyRefused {
		t.Fatalf("%s = %v, want unauthenticated with %s", what, err, rpcerrors.ReasonMfaPasskeyRefused)
	}
}

// An operator whose only second factor is a passkey gets no session for the
// password alone, and gets one for an assertion made on the console.
func TestDBOperatorPasskeySettlesTheSecondFactorOfALogin(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator, registered := env.registerPasskey(t, " Laptop ", nil)
	if len(registered.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d for the operator's first factor", len(registered.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	if registered.Passkey.GetName() != "Laptop" || registered.Passkey.GetId() == "" || registered.Passkey.GetLastUsedAt() != "" {
		t.Fatalf("passkey = %+v, want a named, unused passkey with an id", registered.Passkey)
	}
	status, err := env.auth.GetMfaStatus(env.session(), &publiraplatformv1.PlatformAuthServiceGetMfaStatusRequest{})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	challenge := env.verifyChallenge(t)
	for what, methods := range map[string][]publiratypesv1.MfaMethod{"status": status.Methods, "challenge": challenge.Methods} {
		if len(methods) != 1 || methods[0] != publiratypesv1.MfaMethod_MFA_METHOD_PASSKEY {
			t.Fatalf("%s methods = %v, want the passkey alone", what, methods)
		}
	}

	options := env.beginVerification(t, challenge.Token)
	authenticator.UserVerified = false
	_, err = env.finishVerification(challenge.Token, authenticator.Assert(t, options))
	assertPasskeyRefused(t, err, "FinishPasskeyVerification without user verification")
	authenticator.UserVerified = true

	assertion := authenticator.Assert(t, env.beginVerification(t, challenge.Token))
	verified, err := env.finishVerification(challenge.Token, assertion)
	if err != nil {
		t.Fatalf("FinishPasskeyVerification: %v", err)
	}
	if verified.AccessToken.GetToken() == "" || verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount {
		t.Fatalf("FinishPasskeyVerification = %+v, want a session and every recovery code left", verified)
	}
	_, err = env.finishVerification(env.verifyChallenge(t).Token, assertion)
	assertPasskeyRefused(t, err, "FinishPasskeyVerification with an assertion already spent")

	if got := env.auditEntries(t, operatorMfaAuditActions.Verified, "success", "passkey"); got != 1 {
		t.Fatalf("passkey verifications in the audit trail = %d, want 1", got)
	}
	if got := env.auditEntries(t, auditActionMfaPasskeyRegistered, "success", ""); got != 1 {
		t.Fatalf("passkey registrations in the audit trail = %d, want 1", got)
	}
}

// Under the requirement of a second factor, a passkey registered at the sign-in
// the requirement stopped finishes it, buys no other session, and signs its
// operator in from then on with no password and no challenge.
func TestDBOperatorPasskeyLoginSatisfiesTheRequiredSecondFactor(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	requireOperatorMfa(t, env.pg)
	authenticator, token, finished := env.registerAtEnrollment(t)
	if finished.AccessToken.GetToken() == "" || len(finished.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("FinishPasskeyRegistration = %+v, want a session and the recovery codes", finished)
	}
	if _, err := env.auth.BeginPasskeyRegistration(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest{ChallengeToken: token}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("BeginPasskeyRegistration with a spent enroll challenge = %v, want unauthenticated", err)
	}
	if _, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: token}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("StartMfaEnrollment with a spent enroll challenge = %v, want unauthenticated", err)
	}

	env.assertPasskeySignsIn(t, authenticator)
	if got := env.auditEntries(t, auditActionPasskeySignedIn, "success", ""); got != 1 {
		t.Fatalf("passkey sign-ins in the audit trail = %d, want 1", got)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_webauthn_ceremonies"); got != 0 {
		t.Fatalf("ceremonies left behind = %d, want every one spent", got)
	}
}

// A passkey signs in alone only once the operator's current password was given
// beside it: one added on a session is a second factor only until it has
// answered a sign-in, and a changed password makes it one again.
func TestDBOperatorPasskeyLoginNeedsThePasswordGivenBesideThePasskeyOnce(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	refused := func(what string, authenticator *webauthntest.Authenticator) {
		t.Helper()
		_, err := env.passkeyLogin(t, authenticator)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonPasskeySignInNotEnabled {
			t.Fatalf("%s = %v, want failed_precondition with %s", what, err, rpcerrors.ReasonPasskeySignInNotEnabled)
		}
	}

	authenticator, _ := env.registerPasskey(t, "", nil)
	refused("FinishPasskeyLogin with a passkey added on a session", authenticator)
	// Confirming a change on the session proves no password either.
	if _, err := env.auth.RegenerateMfaRecoveryCodes(env.session(), &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest{
		PasskeyCredentialJson: env.confirmationAssertion(t, authenticator),
	}); err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	refused("FinishPasskeyLogin with a passkey that confirmed a change", authenticator)

	env.answerWithPasskey(t, authenticator)
	env.assertPasskeySignsIn(t, authenticator)

	env.exec(t, "UPDATE platform_users SET credentials_version = credentials_version + 1 WHERE id = $1", env.operator.ID)
	refused("FinishPasskeyLogin after the password changed", authenticator)
	env.answerWithPasskey(t, authenticator)
	env.assertPasskeySignsIn(t, authenticator)
}

// A sign-in with a provider gives no password, so the passkey that is its
// second step, or is registered at it, stays a second factor only.
func TestDBOperatorPasskeySignInIsNotEnabledByAProvidersSignIn(t *testing.T) {
	t.Parallel()

	refused := func(t *testing.T, env *identityEnv, authenticator *webauthntest.Authenticator) {
		t.Helper()
		_, err := env.passkeyLogin(t, authenticator)
		assertReason(t, "FinishPasskeyLogin after a sign-in with Google", err, rpcerrors.ReasonPasskeySignInNotEnabled)
		if got := env.auditEntries(t, auditActionPasskeySignInEnabled, auditlog.OutcomeSuccess, ""); got != 0 {
			t.Fatalf("%s entries = %d, want none", auditActionPasskeySignInEnabled, got)
		}
	}

	t.Run("as the second step", func(t *testing.T) {
		t.Parallel()

		env := newIdentityEnv(t)
		env.link(t, googleIdentity)
		authenticator, _ := env.registerPasskey(t, "", nil)
		resp := env.signInForChallenge(t, "verify")
		assertChallenge(t, "sign-in of an operator with a passkey", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
		if methods := resp.MfaChallenge.Methods; len(methods) != 1 || methods[0] != publiratypesv1.MfaMethod_MFA_METHOD_PASSKEY {
			t.Fatalf("methods = %v, want the passkey alone", methods)
		}
		token := resp.MfaChallenge.Token
		if _, err := env.finishVerification(token, authenticator.Assert(t, env.beginVerification(t, token))); err != nil {
			t.Fatalf("FinishPasskeyVerification: %v", err)
		}
		refused(t, env, authenticator)

		env.answerWithPasskey(t, authenticator)
		env.assertPasskeySignsIn(t, authenticator)
	})

	t.Run("registered at it", func(t *testing.T) {
		t.Parallel()

		env := newIdentityEnv(t)
		env.link(t, googleIdentity)
		requireOperatorMfa(t, env.pg)
		authenticator, finished := env.registerUnder(t, env.signInForChallenge(t, "enroll").MfaChallenge.GetToken())
		if finished.AccessToken.GetToken() == "" {
			t.Fatal("FinishPasskeyRegistration under an enroll challenge issued no session")
		}
		refused(t, env, authenticator)
	})
}

// Letting a passkey sign in alone commits with the entry that says so, and
// takes a challenge that has not bought a session yet.
func TestDBOperatorPasskeySignInIsEnabledWithItsAuditEntry(t *testing.T) {
	t.Parallel()

	signsInAlone := "SELECT count(*) FROM platform_user_webauthn_credentials WHERE sign_in_credentials_version IS NOT NULL"

	t.Run("recorded once", func(t *testing.T) {
		t.Parallel()

		env := newOperatorMfaEnv(t)
		authenticator := env.registerSignInPasskey(t)
		env.answerWithPasskey(t, authenticator)
		if got := env.auditEntries(t, auditActionPasskeySignInEnabled, auditlog.OutcomeSuccess, ""); got != 1 {
			t.Fatalf("%s entries = %d, want 1", auditActionPasskeySignInEnabled, got)
		}
	})

	t.Run("rolled back without its entry", func(t *testing.T) {
		t.Parallel()

		env := newOperatorMfaEnv(t)
		authenticator, _ := env.registerPasskey(t, "", nil)
		challenge := env.verifyChallenge(t)
		options := env.beginVerification(t, challenge.Token)
		refusePlatformAuditEntries(t, env.pg, "TRUE")
		if _, err := env.finishVerification(challenge.Token, authenticator.Assert(t, options)); connect.CodeOf(err) != connect.CodeInternal {
			t.Fatalf("FinishPasskeyVerification without its audit entry = %v, want internal", err)
		}
		if got := countRows(t, env.pg, signsInAlone); got != 0 {
			t.Fatalf("passkeys that sign in alone = %d, want none", got)
		}
	})

	t.Run("not for a spent challenge", func(t *testing.T) {
		t.Parallel()

		env := newOperatorMfaEnv(t)
		first, _ := env.registerPasskey(t, "", nil)
		second, _ := env.registerPasskey(t, "", env.passkeyConfirmation(t, first))
		challenge := env.verifyChallenge(t)
		if _, err := env.finishVerification(challenge.Token, first.Assert(t, env.beginVerification(t, challenge.Token))); err != nil {
			t.Fatalf("FinishPasskeyVerification: %v", err)
		}
		if _, err := env.finishVerification(challenge.Token, second.Assert(t, env.beginVerification(t, challenge.Token))); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("FinishPasskeyVerification with a spent challenge = %v, want unauthenticated", err)
		}
		if got := countRows(t, env.pg, signsInAlone); got != 1 {
			t.Fatalf("passkeys that sign in alone = %d, want the one the challenge was answered with", got)
		}
	})
}

func TestDBOperatorPasskeyLoginRefusesWhatDoesNotVerify(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator := env.registerSignInPasskey(t)

	assertion := authenticator.Assert(t, env.beginPasskeyLogin(t))
	if _, err := env.finishPasskeyLogin(assertion); err != nil {
		t.Fatalf("FinishPasskeyLogin: %v", err)
	}
	_, err := env.finishPasskeyLogin(assertion)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with an assertion already spent")

	// The ceremony of a second step is its operator's, and signs no one in.
	_, err = env.finishPasskeyLogin(authenticator.Assert(t, env.beginVerification(t, env.verifyChallenge(t).Token)))
	assertPasskeyRefused(t, err, "FinishPasskeyLogin over the challenge of a second step")

	authenticator.UserVerified = false
	_, err = env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin without user verification")
	authenticator.UserVerified = true

	authenticator.Origin = "https://admin.example.com"
	_, err = env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin from a tenant console's origin")
	authenticator.Origin = operatorConsoleOrigin

	handle := authenticator.UserHandle
	authenticator.UserHandle = []byte("PLATMFA0099")
	_, err = env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with another operator's user handle")
	authenticator.UserHandle = handle

	authenticator.SignCount = 0
	_, err = env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with a counter that went backwards")
}

// A passkey a tenant's console holds is not an operator's, even where it was
// registered for the very host the Platform Console is served on, and neither
// is an operator's own passkey of another host.
func TestDBOperatorPasskeyLoginRefusesAPasskeyOfAnotherRelyingParty(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator := env.registerSignInPasskey(t)

	tenant := env.pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	staff := env.pg.SeedTenantUser(t, tenant.ID, "TENANTUSER01", "admin@tenant.example.com", "Staff", auth.RoleTenantAdmin)
	env.exec(t, `
		INSERT INTO user_webauthn_credentials (
			id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, sign_count, aaguid, transports,
			backup_eligible, backed_up, sign_in_credentials_version
		)
		SELECT gen_random_uuid(), 'STAFFPASSKEY', $1, $2, 'admin_console', rp_id, credential_id, public_key, sign_count, aaguid, transports,
			backup_eligible, backed_up, 1
		FROM platform_user_webauthn_credentials`, tenant.ID, staff.ID)
	env.exec(t, "DELETE FROM platform_user_webauthn_credentials")
	_, err := env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with a tenant console's passkey")

	authenticator = env.registerSignInPasskey(t)
	env.exec(t, "UPDATE platform_user_webauthn_credentials SET rp_id = 'platform.elsewhere.example'")
	_, err = env.passkeyLogin(t, authenticator)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin with a passkey of another host")
}

func TestDBOperatorPasskeyLoginRefusesAnOperatorWhoMayNotSignIn(t *testing.T) {
	t.Parallel()

	for name, statement := range map[string]string{
		"suspended":      "UPDATE platform_users SET status = 'suspended' WHERE id = $1",
		"without a role": "DELETE FROM platform_user_roles WHERE platform_user_id = $1",
		"deleted":        "DELETE FROM platform_users WHERE id = $1",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			env := newOperatorMfaEnv(t)
			authenticator, _ := env.registerPasskey(t, "", nil)
			env.exec(t, "UPDATE platform_user_webauthn_credentials SET sign_in_credentials_version = (SELECT credentials_version FROM platform_users WHERE id = $1)", env.operator.ID)
			env.exec(t, "DELETE FROM platform_audit_logs")
			env.exec(t, statement, env.operator.ID)
			_, err := env.passkeyLogin(t, authenticator)
			assertPasskeyRefused(t, err, "FinishPasskeyLogin")
		})
	}
}

// A refused assertion and a wrong code count toward one lock, which then
// refuses the right answer of either kind, and a sign-in with the passkey
// alone.
func TestDBOperatorPasskeyFailuresCountTowardTheLockCodesDo(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator := env.registerSignInPasskey(t)

	authenticator.UserVerified = false
	for range 2 {
		_, err := env.passkeyLogin(t, authenticator)
		assertPasskeyRefused(t, err, "FinishPasskeyLogin without user verification")
	}
	challenge := env.verifyChallenge(t)
	options := env.beginVerification(t, challenge.Token)
	for range mfa.MaxFailedAttempts - 3 {
		if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge.Token, Code: "000000"}); mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
			t.Fatalf("VerifyMfa with a wrong code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
		}
	}
	if _, err := env.finishVerification(challenge.Token, authenticator.Assert(t, options)); mfaErrorReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("the attempt that reached the limit = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}

	authenticator.UserVerified = true
	if _, err := env.passkeyLogin(t, authenticator); connect.CodeOf(err) != connect.CodeResourceExhausted || mfaErrorReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("FinishPasskeyLogin while locked = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}
	if _, err := env.auth.BeginPasskeyVerification(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationRequest{ChallengeToken: challenge.Token}); mfaErrorReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("BeginPasskeyVerification while locked = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}
}

// One origin keeps no more than signInOpenCeremonies open, and one operator no
// more than passkeyOpenCeremonies.
func TestDBOperatorPasskeyBeginsBoundTheOpenCeremonies(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator := env.registerSignInPasskey(t)
	first := authenticator.Assert(t, env.beginPasskeyLogin(t))
	for range signInOpenCeremonies {
		env.beginPasskeyLogin(t)
	}
	token := env.verifyChallenge(t).Token
	for range passkeyOpenCeremonies + 1 {
		env.beginVerification(t, token)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_webauthn_ceremonies WHERE platform_user_id IS NULL"); got != signInOpenCeremonies {
		t.Fatalf("open sign-ins = %d, want %d", got, signInOpenCeremonies)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_webauthn_ceremonies WHERE platform_user_id = $1", env.operator.ID); got != passkeyOpenCeremonies {
		t.Fatalf("the operator's open ceremonies = %d, want %d", got, passkeyOpenCeremonies)
	}
	_, err := env.finishPasskeyLogin(first)
	assertPasskeyRefused(t, err, "FinishPasskeyLogin over a ceremony that was dropped")
}

// Turning the password sign-in off leaves the providers as the only ways in,
// so a passkey is none.
func TestDBOperatorPasskeyLoginIsOffWithThePasswordSignIn(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator := env.registerSignInPasskey(t)
	options := env.beginPasskeyLogin(t)
	env.exec(t, `
		INSERT INTO platform_sign_in_config (google_client_id, password_sign_in_disabled)
		VALUES ('1234567890-abc.apps.googleusercontent.com', TRUE)`)

	if _, err := env.auth.BeginPasskeyLogin(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginRequest{}); mfaErrorReason(t, err) != rpcerrors.ReasonPasswordSignInDisabled {
		t.Fatalf("BeginPasskeyLogin = %v, want %s", err, rpcerrors.ReasonPasswordSignInDisabled)
	}
	if _, err := env.finishPasskeyLogin(authenticator.Assert(t, options)); mfaErrorReason(t, err) != rpcerrors.ReasonPasswordSignInDisabled {
		t.Fatalf("FinishPasskeyLogin of a sign-in begun before = %v, want %s", err, rpcerrors.ReasonPasswordSignInDisabled)
	}
}

// An operator who holds a factor proves it before another is added or one is
// removed, with any factor they hold, and every change is in the audit trail
// with the factor that proved it.
func TestDBOperatorFactorChangeAsksForAFactorTheOperatorHolds(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)
	laptop := webauthntest.New(t, operatorConsoleOrigin)
	if _, err := env.finishRegistration(t, laptop, "", nil); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("FinishPasskeyRegistration with no confirmation = %v, want invalid_argument", err)
	}
	if _, err := env.finishRegistration(t, laptop, "", &publiraplatformv1.MfaConfirmation{Code: "000000"}); mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("FinishPasskeyRegistration confirmed with a wrong code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_webauthn_credentials"); got != 0 {
		t.Fatalf("passkeys = %d, want none stored unconfirmed", got)
	}

	laptop, byCode := env.registerPasskey(t, "Laptop", &publiraplatformv1.MfaConfirmation{Code: operatorMfaCode(t, secret, 1)})
	_, byRecoveryCode := env.registerPasskey(t, "Phone", &publiraplatformv1.MfaConfirmation{Code: codes[0]})
	if len(byCode.RecoveryCodes) != 0 || len(byRecoveryCode.RecoveryCodes) != 0 {
		t.Fatal("a passkey added beside a factor issued a batch of recovery codes")
	}
	remove := func(id string, confirmation *publiraplatformv1.MfaConfirmation) error {
		_, err := env.auth.DeletePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceDeletePasskeyRequest{Id: id, Confirmation: confirmation})
		return err
	}
	if err := remove(byRecoveryCode.Passkey.Id, nil); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("DeletePasskey with no confirmation = %v, want invalid_argument", err)
	}
	if err := remove(byRecoveryCode.Passkey.Id, env.passkeyConfirmation(t, laptop)); err != nil {
		t.Fatalf("DeletePasskey confirmed with a passkey: %v", err)
	}

	for _, entry := range []struct{ action, reason string }{
		{auditActionMfaPasskeyRegistered, mfaflow.FactorTotp},
		{auditActionMfaPasskeyRegistered, mfaflow.FactorRecoveryCode},
		{auditActionMfaPasskeyRemoved, mfaflow.FactorPasskey},
	} {
		if got := env.auditEntries(t, entry.action, "success", entry.reason); got != 1 {
			t.Fatalf("%s confirmed by %s in the audit trail = %d, want 1", entry.action, entry.reason, got)
		}
	}
	for change, want := range map[mfaflow.Change]int{mfaflow.ChangePasskeyRegistered: 2, mfaflow.ChangePasskeyRemoved: 1} {
		if got := countRows(t, env.pg, "SELECT count(*) FROM outbox_events WHERE event_type = 'platform_mfa_changed_notice_email' AND payload->>'change' = $1", string(change)); got != want {
			t.Fatalf("notices of %s = %d, want %d", change, got, want)
		}
	}

	// The passkey stays with its codes once the authenticator goes, and takes
	// them with it when it is the last factor.
	if _, err := env.auth.DisableMfa(env.session(), &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: codes[1]}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE used_at IS NULL"); got != mfa.RecoveryCodeCount-2 {
		t.Fatalf("unused recovery codes = %d, want the ones left kept for the passkey", got)
	}
	if err := remove(byCode.Passkey.Id, env.passkeyConfirmation(t, laptop)); err != nil {
		t.Fatalf("DeletePasskey of the last factor: %v", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes"); got != 0 {
		t.Fatalf("recovery codes = %d, want none once no factor is left", got)
	}
}

// An authenticator whose set-up began before a passkey was registered, when the
// operator held nothing to prove, is not confirmed past the passkey.
func TestDBOperatorMfaEnrollmentStartedBeforeAPasskeyIsNotConfirmedAfterIt(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	started, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	authenticator, _ := env.registerPasskey(t, "", nil)
	if _, err := env.auth.ConfirmMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{Code: operatorMfaCode(t, started.Secret, 0)}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmMfaEnrollment of an authenticator started before the passkey = %v, want failed_precondition", err)
	}

	if _, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("StartMfaEnrollment with no confirmation = %v, want invalid_argument", err)
	}
	started, err = env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{Confirmation: env.passkeyConfirmation(t, authenticator)})
	if err != nil {
		t.Fatalf("StartMfaEnrollment confirmed with the passkey: %v", err)
	}
	if _, err := env.auth.ConfirmMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{Code: operatorMfaCode(t, started.Secret, 0)}); err != nil {
		t.Fatalf("ConfirmMfaEnrollment: %v", err)
	}
}

// A start sent for an operator with no factor is checked again where the secret
// is stored: a passkey whose registration committed in between is seen there.
func TestDBOperatorMfaEnrollmentStartSeesAPasskeyRegisteredMeanwhile(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	registration, err := env.pg.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer registration.Rollback() //nolint:errcheck
	if err := dbmodels.New(registration).LockPlatformUserMfaFactors(context.Background(), env.operator.ID); err != nil {
		t.Fatalf("LockPlatformUserMfaFactors: %v", err)
	}
	if _, err := registration.ExecContext(context.Background(), insertPasskeySQL, "MEANWHILE001", env.operator.ID, operatorConsoleRPID); err != nil {
		t.Fatalf("insert passkey: %v", err)
	}

	started := make(chan error, 1)
	go func() {
		_, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{})
		started <- err
	}()
	testutil.WaitForBlockedCall(t, env.pg.DB, started)
	if err := registration.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if err := <-started; connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("StartMfaEnrollment once a passkey was registered meanwhile = %v, want invalid_argument", err)
	}
}

const insertPasskeySQL = `
	INSERT INTO platform_user_webauthn_credentials (
		id, public_id, platform_user_id, rp_id, credential_id, public_key, aaguid, backup_eligible, backed_up
	) VALUES (gen_random_uuid(), $1::text, $2, $3, convert_to($1::text, 'UTF8'), '\x00', '00000000-0000-0000-0000-000000000000', false, false)`

func TestDBOperatorPasskeyListRenameAndDelete(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	authenticator, registered := env.registerPasskey(t, "", nil)
	// One of a host the console was served on before is not a factor, is not
	// listed, and keeps the recovery codes.
	env.exec(t, insertPasskeySQL, "DORMANT00001", env.operator.ID, "platform.elsewhere.example")
	other := env.pg.SeedPlatformOperator(t, "PLATMFA0002", "other@example.com", "Other")
	env.exec(t, insertPasskeySQL, "OTHERS000001", other.ID, operatorConsoleRPID)

	// The second changes nothing, so it leaves no entry.
	for _, name := range []string{"Security key", " Security key "} {
		renamed, err := env.auth.RenamePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceRenamePasskeyRequest{Id: registered.Passkey.Id, Name: name})
		if err != nil || renamed.Passkey.GetName() != "Security key" {
			t.Fatalf("RenamePasskey to %q = %+v, %v", name, renamed, err)
		}
	}
	if got := env.auditEntries(t, auditActionMfaPasskeyRenamed, "success", ""); got != 1 {
		t.Fatalf("passkey renames in the audit trail = %d, want 1", got)
	}
	listed, err := env.auth.ListPasskeys(env.session(), &publiraplatformv1.PlatformAuthServiceListPasskeysRequest{})
	if err != nil {
		t.Fatalf("ListPasskeys: %v", err)
	}
	if len(listed.Passkeys) != 1 || listed.Passkeys[0].Id != registered.Passkey.Id || listed.Passkeys[0].Name != "Security key" {
		t.Fatalf("passkeys = %+v, want the operator's own for this host", listed.Passkeys)
	}
	for _, id := range []string{"OTHERS000001", "DORMANT00001"} {
		if _, err := env.auth.RenamePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceRenamePasskeyRequest{Id: id, Name: "Mine"}); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("RenamePasskey of %s = %v, want not_found", id, err)
		}
		if _, err := env.auth.DeletePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceDeletePasskeyRequest{Id: id}); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("DeletePasskey of %s = %v, want not_found", id, err)
		}
	}

	if _, err := env.auth.DeletePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceDeletePasskeyRequest{Id: registered.Passkey.Id, Confirmation: env.passkeyConfirmation(t, authenticator)}); err != nil {
		t.Fatalf("DeletePasskey: %v", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE platform_user_id = $1", env.operator.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want them kept for the passkey of the other host", got)
	}
}

func TestDBOperatorPasskeyDeleteRefusesTheLastFactorThePlatformRequires(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	requireOperatorMfa(t, env.pg)
	authenticator, registered := env.registerPasskey(t, "", nil)
	_, err := env.auth.DeletePasskey(env.session(), &publiraplatformv1.PlatformAuthServiceDeletePasskeyRequest{Id: registered.Passkey.Id, Confirmation: env.passkeyConfirmation(t, authenticator)})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonMfaLastRequiredFactor {
		t.Fatalf("DeletePasskey of the last factor while one is required = %v, want %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_webauthn_credentials"); got != 1 {
		t.Fatalf("passkeys = %d, want the last one kept", got)
	}
	if got := env.auditEntries(t, auditActionMfaPasskeyRemoved, "failure", mfaflow.ReasonLastRequiredFactor); got != 1 {
		t.Fatalf("refused removals in the audit trail = %d, want 1", got)
	}
}

// A passkey confirms who is at the keyboard for the operations that ask for a
// step-up, as does a recovery code of an operator who holds no authenticator.
func TestDBReauthenticateTakesAPasskey(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	session := issueDBIntegrationToken(env.operator)
	if _, err := reauthenticate(t, env, session, &publiraplatformv1.PlatformAuthServiceReauthenticateRequest{PasskeyCredentialJson: "{}"}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("Reauthenticate with a passkey for an operator who holds no factor = %v, want failed_precondition", err)
	}
	authenticator, registered := env.registerPasskey(t, "", nil)

	if _, err := reauthenticate(t, env, session, &publiraplatformv1.PlatformAuthServiceReauthenticateRequest{
		Password:              testutil.SeededPassword,
		PasskeyCredentialJson: env.confirmationAssertion(t, authenticator),
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Reauthenticate with a password and a passkey = %v, want invalid_argument", err)
	}
	assertion := env.confirmationAssertion(t, authenticator)
	stepUp, err := reauthenticate(t, env, session, &publiraplatformv1.PlatformAuthServiceReauthenticateRequest{PasskeyCredentialJson: assertion})
	if err != nil {
		t.Fatalf("Reauthenticate with a passkey: %v", err)
	}
	if err := createOperatorSteppedUp(env, session, stepUp, "by-passkey@example.com"); err != nil {
		t.Fatalf("CreateOperator beside a step-up earned with a passkey: %v", err)
	}
	_, err = reauthenticate(t, env, session, &publiraplatformv1.PlatformAuthServiceReauthenticateRequest{PasskeyCredentialJson: assertion})
	assertPasskeyRefused(t, err, "Reauthenticate with an assertion already spent")
	if _, err := reauthenticate(t, env, session, &publiraplatformv1.PlatformAuthServiceReauthenticateRequest{Code: registered.RecoveryCodes[0]}); err != nil {
		t.Fatalf("Reauthenticate with a recovery code: %v", err)
	}
	if got := env.auditEntries(t, auditActionReauthenticated, "success", mfaflow.FactorPasskey); got != 1 {
		t.Fatalf("re-authentications by passkey in the audit trail = %d, want 1", got)
	}
}

// A server that was not told the console's address refuses every ceremony, and
// does not let an operator who holds a passkey in on the password alone: their
// recovery code still settles the sign-in.
func TestDBOperatorPasskeysAreRefusedWithoutTheConsolesAddress(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	_, registered := env.registerPasskey(t, "", nil)
	env.api.server.passkeys = nil

	challenge := env.verifyChallenge(t)
	if len(challenge.Methods) != 0 {
		t.Fatalf("challenge methods = %v, want none this server can verify", challenge.Methods)
	}
	for what, call := range map[string]func() error{
		"BeginPasskeyLogin": func() error {
			_, err := env.auth.BeginPasskeyLogin(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyLoginRequest{})
			return err
		},
		"BeginPasskeyRegistration": func() error {
			_, err := env.auth.BeginPasskeyRegistration(env.session(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest{})
			return err
		},
		"BeginPasskeyVerification": func() error {
			_, err := env.auth.BeginPasskeyVerification(context.Background(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyVerificationRequest{ChallengeToken: challenge.Token})
			return err
		},
		"ListPasskeys": func() error {
			_, err := env.auth.ListPasskeys(env.session(), &publiraplatformv1.PlatformAuthServiceListPasskeysRequest{})
			return err
		},
	} {
		if err := call(); connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonPasskeysNotConfigured {
			t.Fatalf("%s = %v, want failed_precondition with %s", what, err, rpcerrors.ReasonPasskeysNotConfigured)
		}
	}
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge.Token, Code: registered.RecoveryCodes[0]}); err != nil {
		t.Fatalf("VerifyMfa with a recovery code: %v", err)
	}
}

// An authenticator lists the passkey under the name the install gave its
// console.
func TestDBOperatorPasskeyRegistrationNamesTheConsole(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	name := func() string {
		t.Helper()
		begun, err := env.auth.BeginPasskeyRegistration(env.session(), &publiraplatformv1.PlatformAuthServiceBeginPasskeyRegistrationRequest{})
		if err != nil {
			t.Fatalf("BeginPasskeyRegistration: %v", err)
		}
		var options struct {
			RP struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"rp"`
		}
		if err := json.Unmarshal([]byte(begun.CreationOptionsJson), &options); err != nil {
			t.Fatalf("read creation options: %v", err)
		}
		if options.RP.ID != operatorConsoleRPID {
			t.Fatalf("RP ID = %q, want %q", options.RP.ID, operatorConsoleRPID)
		}
		return options.RP.Name
	}
	env.exec(t, "DELETE FROM platform_config")
	if got := name(); got != "Publira Platform Console" {
		t.Fatalf("RP name before the settings are saved = %q", got)
	}
	env.exec(t, "INSERT INTO platform_config (default_locale, console_name) VALUES ('en', 'Kitsune Console')")
	if got := name(); got != "Kitsune Console" {
		t.Fatalf("RP name = %q, want the console's own", got)
	}
}
