package platformapi

import (
	"context"
	"log/slog"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformsignin"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/testutil"
)

// signInForChallenge signs in as a console that handles a challenge does.
func (e *identityEnv) signInForChallenge(t *testing.T, nonce string) *publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse {
	t.Helper()
	resp, err := e.auth.LoginWithIdToken(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginWithIdTokenRequest{
		Identity: e.token(t, googleIdentity, nonce), AcceptsMfaChallenge: true,
	})
	if err != nil {
		t.Fatalf("LoginWithIdToken: %v", err)
	}
	return resp
}

func (e *identityEnv) setProviderMfaAccepted(t *testing.T, accepted bool) {
	t.Helper()
	ctx := context.Background()
	config, err := platformsignin.Get(ctx, dbmodels.New(e.db))
	if err != nil {
		t.Fatalf("read the sign-in settings: %v", err)
	}
	if _, err := platformsignin.Save(ctx, e.db, slog.Default(), nil, auditlog.SystemPlatformActor, platformsignin.SaveParams{
		ProviderMfaAccepted: &accepted,
		ExpectedRevision:    config.Revision,
	}); err != nil {
		t.Fatalf("accept the provider's second factor = %t: %v", accepted, err)
	}
}

func assertSession(t *testing.T, what string, resp *publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse) {
	t.Helper()
	if resp.AccessToken.GetToken() == "" || resp.User == nil || resp.MfaChallenge != nil {
		t.Fatalf("%s = %+v, want a session and no challenge", what, resp)
	}
}

func assertChallenge(t *testing.T, what string, resp *publiraplatformv1.PlatformAuthServiceLoginWithIdTokenResponse, want publiratypesv1.MfaChallengeKind) {
	t.Helper()
	if resp.AccessToken != nil || resp.User != nil || resp.MfaChallenge.GetKind() != want || resp.MfaChallenge.GetToken() == "" {
		t.Fatalf("%s = %+v, want a challenge of kind %v and no session", what, resp, want)
	}
}

// A provider's sign-in of an operator who holds a second factor is asked for
// it, and is a sign-in on the audit trail only once it is answered.
func TestDBProviderSignInAsksForTheFactorTheOperatorHolds(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	secret, _ := env.enroll(t)
	// A challenge a provider's sign-in earned is no password sign-in, so it
	// outlives the password sign-in being off.
	env.setPasswordSignIn(t, true)

	resp := env.signInForChallenge(t, "verify")
	assertChallenge(t, "sign-in of an operator with an authenticator", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
	if got := env.auditRows(t, auditActionIdentitySignedIn, auditlog.OutcomeSuccess, signin.ProviderGoogle); got != 0 {
		t.Fatalf("sign-in entries before the code = %d, want none", got)
	}
	verified, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: resp.MfaChallenge.Token, Code: operatorMfaCode(t, secret, 1),
	})
	if err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	if _, err := env.auth.GetMe(testutil.WithBearer(context.Background(), verified.AccessToken.GetToken()), &publiraplatformv1.PlatformAuthServiceGetMeRequest{}); err != nil {
		t.Fatalf("GetMe on the issued session: %v", err)
	}
	if got := env.auditRows(t, auditActionIdentitySignedIn, auditlog.OutcomeSuccess, signin.ProviderGoogle); got != 1 {
		t.Fatalf("sign-in entries after the code = %d, want 1", got)
	}
}

// An operator who holds no factor enrolls one where the policy requires it, and
// signs in with the provider alone otherwise.
func TestDBProviderSignInEnrollsTheFactorThePolicyRequires(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	assertSession(t, "sign-in the policy asks no factor of", env.signInForChallenge(t, "not required"))

	requireOperatorMfa(t, env.pg)
	resp := env.signInForChallenge(t, "enroll")
	assertChallenge(t, "sign-in of an operator without a factor", resp, publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL)
	env.setPasswordSignIn(t, true)

	started, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: resp.MfaChallenge.Token})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	confirmed, err := env.auth.ConfirmMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{
		ChallengeToken: resp.MfaChallenge.Token, Code: operatorMfaCode(t, started.Secret, 0),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment: %v", err)
	}
	if confirmed.AccessToken.GetToken() == "" || len(confirmed.RecoveryCodes) == 0 {
		t.Fatalf("ConfirmMfaEnrollment = %+v, want a session and recovery codes", confirmed)
	}
	// One without a challenge, and the one the enrollment finished.
	if got := env.auditRows(t, auditActionIdentitySignedIn, auditlog.OutcomeSuccess, signin.ProviderGoogle); got != 2 {
		t.Fatalf("sign-in entries = %d, want 2", got)
	}
}

// The console of the release before does not say that it handles a challenge,
// and is answered with a session whatever the operator owes.
func TestDBProviderSignInFromAConsoleThatCannotAskIsLetIn(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	requireOperatorMfa(t, env.pg)
	signIn := func(what string) {
		t.Helper()
		resp, err := env.signIn(env.token(t, googleIdentity, what))
		if err != nil {
			t.Fatalf("LoginWithIdToken %s: %v", what, err)
		}
		assertSession(t, "sign-in "+what, resp)
	}
	signIn("owing an enrollment")
	env.enroll(t)
	signIn("owing a code")
}

// A pending challenge ends with the link that earned it, and another account of
// the provider linked in its place does not bring it back.
func TestDBProviderSignInChallengeEndsWithTheLink(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	env.link(t, microsoftIdentity)
	secret, _ := env.enroll(t)
	challenge := env.signInForChallenge(t, "pending").MfaChallenge
	if _, err := env.auth.UnlinkIdentity(env.session(), &publiraplatformv1.PlatformAuthServiceUnlinkIdentityRequest{Provider: googleIdentity, Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("UnlinkIdentity: %v", err)
	}
	verify := func(what string) {
		t.Helper()
		_, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
			ChallengeToken: challenge.GetToken(), Code: operatorMfaCode(t, secret, 1),
		})
		assertCode(t, "VerifyMfa "+what, err, connect.CodeUnauthenticated)
	}
	verify("once the account is unlinked")
	if _, err := env.auth.LinkIdentity(env.session(), &publiraplatformv1.PlatformAuthServiceLinkIdentityRequest{
		Identity: env.googleToken(t, consoleGoogleClientID, "google-other", "link another"),
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("LinkIdentity: %v", err)
	}
	verify("once another account is linked in its place")
}

// With the setting on, neither a factor the operator holds nor one the policy
// requires is asked for.
func TestDBProviderMfaAcceptedStandsInForTheConsoles(t *testing.T) {
	t.Parallel()

	env := newIdentityEnv(t)
	env.link(t, googleIdentity)
	requireOperatorMfa(t, env.pg)
	env.setProviderMfaAccepted(t, true)
	assertSession(t, "sign-in without a factor", env.signInForChallenge(t, "required"))
	env.enroll(t)
	assertSession(t, "sign-in with a factor", env.signInForChallenge(t, "held"))

	env.setProviderMfaAccepted(t, false)
	assertChallenge(t, "sign-in with the setting off again", env.signInForChallenge(t, "off"), publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY)
}
