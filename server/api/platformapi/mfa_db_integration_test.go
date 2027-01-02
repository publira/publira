package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfa"
	"github.com/publira/publira/server/internal/platformoperators"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// The operator MFA RPCs are exercised against a real PostgreSQL rather than
// sqlmock: the flow spans an encrypted secret, a lock counter, and ten hashed
// recovery codes, and what matters about it is the state each step leaves.

type operatorMfaEnv struct {
	server   *httptest.Server
	pg       *testutil.PostgresEnv
	db       *sql.DB
	operator testutil.PlatformOperator
	api      *API
	auth     publiraplatformv1connect.PlatformAuthServiceClient
}

func newOperatorMfaEnv(t *testing.T) *operatorMfaEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	api := newAPI(db, dbmodels.New(db), slog.Default(), newTestEncryptor(t), nil, testutil.TokenManager(), nil, openMailGuard(), nil)
	api.server.passkeys = operatorRelyingParty(t, operatorConsoleOrigin)
	server := newPlatformTestServer(handlerFromServer(api.server))
	t.Cleanup(server.Close)
	return &operatorMfaEnv{
		api:      api,
		server:   server,
		pg:       pg,
		db:       db,
		operator: pg.SeedPlatformOperator(t, "PLATMFA0001", "operator@example.com", "MFA Operator"),
		auth:     publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(server.Client(), server.URL))),
	}
}

func (e *operatorMfaEnv) session() context.Context {
	return testutil.WithBearer(context.Background(), issueDBIntegrationToken(e.operator))
}

func (e *operatorMfaEnv) login(t *testing.T, operator testutil.PlatformOperator) *publiraplatformv1.PlatformAuthServiceLoginResponse {
	t.Helper()

	resp, err := e.auth.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	return resp
}

// enroll takes the signed-in operator through a whole enrollment and returns
// the secret its authenticator now holds together with the recovery codes it
// was handed exactly once.
func (e *operatorMfaEnv) enroll(t *testing.T) (string, []string) {
	t.Helper()

	started, err := e.auth.StartMfaEnrollment(e.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	if started.Secret == "" || started.OtpauthUri == "" {
		t.Fatalf("StartMfaEnrollment returned secret=%q otpauth_uri=%q", started.Secret, started.OtpauthUri)
	}
	confirmed, err := e.auth.ConfirmMfaEnrollment(e.session(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{
		Code: operatorMfaCode(t, started.Secret, 0),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment: %v", err)
	}
	if len(confirmed.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(confirmed.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	// A session enrolled voluntarily already has one; nothing new is issued.
	if confirmed.AccessToken != nil {
		t.Fatal("ConfirmMfaEnrollment issued an access token to an operator that was already signed in")
	}
	return started.Secret, confirmed.RecoveryCodes
}

// operatorMfaCode is the code for the period periods after the current one.
// A step is good once, so a test presenting a second code within the same
// period reaches for the next one rather than repeat a step already spent.
func operatorMfaCode(t *testing.T, secret string, periods int) string {
	t.Helper()

	code, err := mfa.GenerateCode(secret, time.Now().Add(time.Duration(periods*mfa.Period)*time.Second))
	if err != nil {
		t.Fatalf("GenerateCode: %v", err)
	}
	return code
}

// mfaErrorReason reads the Publira ErrorInfo reason an error carries, or ""
// when it carries none. A refused code and a rejected session share the
// unauthenticated code, so the console tells them apart by this reason alone.
func mfaErrorReason(t *testing.T, err error) string {
	t.Helper()

	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		t.Fatalf("error is not a connect error: %v", err)
	}
	for _, detail := range connectErr.Details() {
		value, valueErr := connectproto.UnmarshalErrorDetail(detail)
		if valueErr != nil {
			continue
		}
		if info, ok := value.(*errdetails.ErrorInfo); ok && info.GetDomain() == rpcerrors.ErrorInfoDomain {
			return info.GetReason()
		}
	}
	return ""
}

func requireOperatorMfa(t *testing.T, pg *testutil.PostgresEnv) {
	t.Helper()
	policy := platformpolicy.Defaults()
	policy.MFARequiredForPlatformOperator = true
	pg.SavePlatformPolicy(t, policy)
}

func TestDBOperatorLoginIssuesASessionWhenNoFactorIsEnrolled(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)

	resp := env.login(t, env.operator)
	if resp.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none", resp.MfaChallenge)
	}
	if resp.AccessToken.GetToken() == "" {
		t.Fatal("Login returned no access token")
	}
}

func TestDBOperatorMfaStoresTheSecretEncryptedAndTheCodesHashed(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var stored string
	if err := env.pg.DB.QueryRowContext(ctx, "SELECT secret_encrypted FROM platform_user_mfa_totp WHERE platform_user_id = $1", env.operator.ID).Scan(&stored); err != nil {
		t.Fatalf("read stored secret: %v", err)
	}
	if stored == secret || !secretcrypto.IsEncryptedEnvelope(stored) {
		t.Fatalf("stored secret = %q, want a secretcrypto envelope", stored)
	}
	for _, code := range codes {
		if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE code_hash = $1", code); got != 0 {
			t.Fatalf("recovery code %q is stored as plaintext", code)
		}
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE platform_user_id = $1", env.operator.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("stored recovery codes = %d, want %d", got, mfa.RecoveryCodeCount)
	}
}

func TestDBOperatorLoginStopsAtAVerifyChallengeOnceTheFactorIsEnrolled(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)

	login := env.login(t, env.operator)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token before the second factor was settled")
	}
	if login.MfaChallenge.GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("mfa challenge = %v, want a VERIFY challenge", login.MfaChallenge)
	}

	// A challenge stands for half a sign-in. Nothing that authorizes on a
	// session may accept it, or the second factor would be optional.
	if _, err := env.auth.GetMe(testutil.WithBearer(context.Background(), login.MfaChallenge.Token), &publiraplatformv1.PlatformAuthServiceGetMeRequest{}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with a challenge token = %v, want unauthenticated", err)
	}

	verified, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: login.MfaChallenge.Token,
		Code:           operatorMfaCode(t, secret, 1),
	})
	if err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	if verified.RecoveryCodeUsed || verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount {
		t.Fatalf("VerifyMfa = recovery_code_used %v, remaining %d; want false, %d", verified.RecoveryCodeUsed, verified.RemainingRecoveryCodes, mfa.RecoveryCodeCount)
	}
	me, err := env.auth.GetMe(testutil.WithBearer(context.Background(), verified.AccessToken.GetToken()), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
	if err != nil {
		t.Fatalf("GetMe with the token VerifyMfa issued: %v", err)
	}
	if me.User.PublicId != env.operator.PublicID {
		t.Fatalf("GetMe user = %q, want %q", me.User.PublicId, env.operator.PublicID)
	}

	// The challenge bought one session; presenting it again buys none, even
	// with a code that is good on its own.
	_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: login.MfaChallenge.Token,
		Code:           codes[0],
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated || mfaErrorReason(t, err) != "" {
		t.Fatalf("VerifyMfa with a spent challenge = %v, want unauthenticated with no MFA reason", err)
	}
}

// A challenge one console earned is no use at the other: the admin audience
// names a tenant, and the platform API verifies only its own.
func TestDBOperatorMfaRefusesAnAdminChallenge(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	env.enroll(t)

	adminChallenge, _, err := testutil.TokenManager().IssueMFAChallengeToken(env.operator.PublicID, auth.AudienceAdminMFAVerify, "tenant", "", env.operator.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("IssueMFAChallengeToken: %v", err)
	}
	_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: adminChallenge,
		Code:           "000000",
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa with an admin challenge = %v, want unauthenticated", err)
	}
}

func TestDBOperatorMfaSpendsARecoveryCodeOnce(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	_, codes := env.enroll(t)

	first := env.login(t, env.operator)
	verified, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: first.MfaChallenge.Token,
		Code:           codes[0],
	})
	if err != nil {
		t.Fatalf("VerifyMfa with a recovery code: %v", err)
	}
	if !verified.RecoveryCodeUsed || verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("VerifyMfa = recovery_code_used %v, remaining %d; want true, %d", verified.RecoveryCodeUsed, verified.RemainingRecoveryCodes, mfa.RecoveryCodeCount-1)
	}

	second := env.login(t, env.operator)
	_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
		ChallengeToken: second.MfaChallenge.Token,
		Code:           codes[0],
	})
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("VerifyMfa with a spent recovery code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}
}

func TestDBOperatorMfaRefusesAReplayedCode(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, _ := env.enroll(t)
	code := operatorMfaCode(t, secret, 1)

	first := env.login(t, env.operator)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: first.MfaChallenge.Token, Code: code}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	second := env.login(t, env.operator)
	_, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: second.MfaChallenge.Token, Code: code})
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("VerifyMfa with a replayed code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}
}

// Two requests carrying the same code race for its step, and only one may
// have it.
func TestDBOperatorMfaAcceptsAConcurrentlyPresentedCodeOnce(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, _ := env.enroll(t)
	code := operatorMfaCode(t, secret, 1)
	challenges := []string{env.login(t, env.operator).MfaChallenge.Token, env.login(t, env.operator).MfaChallenge.Token}

	var wg sync.WaitGroup
	errs := make([]error, len(challenges))
	for i, challenge := range challenges {
		wg.Go(func() {
			_, errs[i] = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge, Code: code})
		})
	}
	wg.Wait()

	accepted := 0
	for _, err := range errs {
		if err == nil {
			accepted++
		}
	}
	if accepted != 1 {
		t.Fatalf("accepted %d of two concurrent presentations of one code, want 1 (errors: %v)", accepted, errs)
	}
}

func TestDBOperatorMfaLocksAfterRepeatedFailures(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, _ := env.enroll(t)

	login := env.login(t, env.operator)
	var err error
	for range mfa.MaxFailedAttempts {
		_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: "000000"})
	}
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("attempt %d = %v, want %s", mfa.MaxFailedAttempts, err, rpcerrors.ReasonMfaLocked)
	}
	// The lock holds against a right code as well.
	_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: operatorMfaCode(t, secret, 1)})
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaLocked {
		t.Fatalf("a right code while locked = %v, want %s", err, rpcerrors.ReasonMfaLocked)
	}
}

// An accepted code and a restarted enrollment each forget the attempts refused
// before them, so neither leaves the operator closer to the lock.
func TestDBOperatorMfaForgetsFailuresOnAnAcceptedCodeAndANewEnrollment(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	assertFailures := func(step string, failed int, locked bool) {
		t.Helper()
		if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_lockouts WHERE platform_user_id = $1 AND failed_attempts = $2 AND (locked_until IS NOT NULL) = $3", env.operator.ID, failed, locked); got != 1 && (failed != 0 || locked || countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_lockouts WHERE platform_user_id = $1", env.operator.ID) != 0) {
			t.Fatalf("after %s: the operator does not hold failed_attempts = %d and locked = %t", step, failed, locked)
		}
	}
	start := func() {
		t.Helper()
		if _, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{}); err != nil {
			t.Fatalf("StartMfaEnrollment: %v", err)
		}
	}

	start()
	for range mfa.MaxFailedAttempts {
		if _, err := env.auth.ConfirmMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{Code: "000000"}); err == nil {
			t.Fatal("ConfirmMfaEnrollment accepted a wrong code")
		}
	}
	assertFailures("a stalled enrollment", 0, true)
	start()
	assertFailures("a new enrollment", 0, false)

	secret, codes := env.enroll(t)
	challenge := env.login(t, env.operator).MfaChallenge.Token
	refuse := func() {
		t.Helper()
		_, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge, Code: "000000"})
		if mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
			t.Fatalf("VerifyMfa with a wrong code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
		}
	}
	refuse()
	assertFailures("a wrong code", 1, false)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge, Code: operatorMfaCode(t, secret, 1)}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	assertFailures("an accepted code", 0, false)

	challenge = env.login(t, env.operator).MfaChallenge.Token
	refuse()
	assertFailures("another wrong code", 1, false)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge, Code: codes[0]}); err != nil {
		t.Fatalf("VerifyMfa with a recovery code: %v", err)
	}
	assertFailures("an accepted recovery code", 0, false)
}

// Wrong codes sent at once are counted as they arrive, not once each has been
// checked, so no more of them are checked than the limit allows.
func TestDBOperatorMfaChecksNoMoreConcurrentCodesThanTheLimit(t *testing.T) {
	t.Parallel()

	// Not a multiple of the limit, so that attempts past it which were
	// checked and counted would leave the counter short of zero.
	const attempts = 4*mfa.MaxFailedAttempts + 2
	// Every request holds a connection of its own, so a pool no wider than
	// the limit would serialise the guesses into batches the limit absorbs.
	env := newOperatorMfaEnv(t)
	env.db.SetMaxOpenConns(attempts)
	env.enroll(t)
	challenge := env.login(t, env.operator).MfaChallenge.Token
	// A wrong code shaped like a recovery code is compared against every
	// recovery code the account holds, which keeps each check open long
	// enough for the others to read the lock before it is counted.
	guesses, err := mfa.GenerateRecoveryCodes()
	if err != nil {
		t.Fatalf("GenerateRecoveryCodes: %v", err)
	}
	guess := guesses[0]

	var wg sync.WaitGroup
	errs := make([]error, attempts)
	for i := range attempts {
		wg.Go(func() {
			_, errs[i] = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: challenge, Code: guess})
		})
	}
	wg.Wait()

	refused := 0
	for _, err := range errs {
		switch mfaErrorReason(t, err) {
		case rpcerrors.ReasonMfaInvalidCode:
			refused++
		case rpcerrors.ReasonMfaLocked:
		default:
			t.Fatalf("VerifyMfa = %v, want %s or %s", err, rpcerrors.ReasonMfaInvalidCode, rpcerrors.ReasonMfaLocked)
		}
	}
	// The attempt that reaches the limit is answered with the lock it started.
	if refused != mfa.MaxFailedAttempts-1 {
		t.Fatalf("codes refused as wrong = %d, want %d", refused, mfa.MaxFailedAttempts-1)
	}
	// Starting the lock put the counter back to zero, and an attempt is
	// counted before it is checked, so a count above zero is an attempt
	// checked past the limit.
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_lockouts WHERE platform_user_id = $1 AND failed_attempts = 0 AND locked_until > now()", env.operator.ID); got != 1 {
		t.Fatal("the operator's count took attempts past the limit, or is not locked")
	}
}

func TestDBOperatorMfaRegenerateReplacesEveryRecoveryCode(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)

	// Only the authenticator may ask for a new batch.
	_, err := env.auth.RegenerateMfaRecoveryCodes(env.session(), &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest{Code: codes[0]})
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("RegenerateMfaRecoveryCodes with a recovery code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}

	regenerated, err := env.auth.RegenerateMfaRecoveryCodes(env.session(), &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest{Code: operatorMfaCode(t, secret, 1)})
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	if len(regenerated.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("regenerated codes = %d, want %d", len(regenerated.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	login := env.login(t, env.operator)
	_, err = env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: codes[1]})
	if mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("VerifyMfa with a replaced recovery code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: regenerated.RecoveryCodes[0]}); err != nil {
		t.Fatalf("VerifyMfa with a regenerated recovery code: %v", err)
	}
}

func TestDBOperatorMfaDisableRemovesTheFactorAndItsRecoveryCodes(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	_, codes := env.enroll(t)

	// A recovery code may take the factor off: an operator whose
	// authenticator is gone has to be able to enroll a new one.
	if _, err := env.auth.DisableMfa(env.session(), &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: codes[0]}); err != nil {
		t.Fatalf("DisableMfa with a recovery code: %v", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_totp WHERE platform_user_id = $1", env.operator.ID); got != 0 {
		t.Fatalf("totp rows after disable = %d, want 0", got)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE platform_user_id = $1", env.operator.ID); got != 0 {
		t.Fatalf("recovery code rows after disable = %d, want 0", got)
	}
	if resp := env.login(t, env.operator); resp.MfaChallenge != nil || resp.AccessToken.GetToken() == "" {
		t.Fatalf("Login after disable = %v, want a session on the password alone", resp)
	}
}

// While the platform policy requires the factor, the operator cannot take it
// off: their session would keep the console open without one until it ended.
func TestDBOperatorMfaDisableKeepsAFactorThePolicyRequires(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)
	requireOperatorMfa(t, env.pg)

	for _, code := range []string{operatorMfaCode(t, secret, 0), codes[0]} {
		_, err := env.auth.DisableMfa(env.session(), &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: code})
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonMfaLastRequiredFactor {
			t.Fatalf("DisableMfa while required = %v, want failed_precondition with %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
		}
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_totp WHERE platform_user_id = $1 AND enabled_at IS NOT NULL", env.operator.ID); got != 1 {
		t.Fatalf("enabled totp rows after the refusal = %d, want 1", got)
	}
	// The refusal checks no code, so the recovery code it was sent is unspent.
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE platform_user_id = $1 AND used_at IS NULL", env.operator.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("unused recovery codes after the refusal = %d, want %d", got, mfa.RecoveryCodeCount)
	}
	if got := countRows(t, env.pg,
		"SELECT count(*) FROM platform_audit_logs WHERE actor_platform_user_id = $1 AND action = 'operator_mfa_disabled' AND outcome = 'failure'",
		env.operator.ID); got != 2 {
		t.Fatalf("operator_mfa_disabled failures = %d, want 2", got)
	}
}

// resetMfaAsCommandLine removes the operator's factor the way `publiractl
// operator reset-mfa` does, as publira_platform and with no code.
func resetMfaAsCommandLine(t *testing.T, env *operatorMfaEnv) {
	t.Helper()

	ctx := context.Background()
	tx, err := env.pg.OpenPlatformDB(t).BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := platformoperators.ResetMFA(ctx, tx, slog.Default(), auditlog.SystemPlatformActor, platformoperators.ResetMFAParams{
		UserPublicID: env.operator.PublicID,
	}); err != nil {
		t.Fatalf("ResetMFA: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
}

// An operator that lost the authenticator and every recovery code signs in
// with the password alone once the factor is removed from the command line.
func TestDBOperatorLoginTakesThePasswordAloneOnceTheCommandLineResetsTheFactor(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	env.enroll(t)
	if login := env.login(t, env.operator); login.MfaChallenge == nil {
		t.Fatal("Login asks for no second factor before the reset")
	}

	resetMfaAsCommandLine(t, env)

	login := env.login(t, env.operator)
	if login.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none after the reset", login.MfaChallenge)
	}
	if login.AccessToken.GetToken() == "" {
		t.Fatal("Login returned no access token after the reset")
	}
}

// Where the platform requires the factor of every operator, the operator the
// command line reset is asked to enroll again rather than let in.
func TestDBOperatorLoginAsksForAnEnrollmentOnceTheCommandLineResetsARequiredFactor(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	env.enroll(t)
	requireOperatorMfa(t, env.pg)

	resetMfaAsCommandLine(t, env)

	login := env.login(t, env.operator)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token to an operator that owes an enrollment")
	}
	if login.MfaChallenge.GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("mfa challenge = %v, want an ENROLL challenge", login.MfaChallenge)
	}
}

func TestDBOperatorMfaStartRefusesToReplaceAConfirmedFactor(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	env.enroll(t)

	_, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartMfaEnrollment over a confirmed factor = %v, want failed_precondition", err)
	}
}

func TestDBOperatorMfaStatusReportsTheEnrollmentAndThePolicy(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)

	before, err := env.auth.GetMfaStatus(env.session(), &publiraplatformv1.PlatformAuthServiceGetMfaStatusRequest{})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if before.Enabled || before.Required {
		t.Fatalf("status before enrolling = %v, want neither enabled nor required", before)
	}

	_, codes := env.enroll(t)
	login := env.login(t, env.operator)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: codes[0]}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	requireOperatorMfa(t, env.pg)

	after, err := env.auth.GetMfaStatus(env.session(), &publiraplatformv1.PlatformAuthServiceGetMfaStatusRequest{})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if !after.Enabled || after.EnabledAt == "" || !after.Required || after.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("status after enrolling = %v, want enabled and required with %d codes left", after, mfa.RecoveryCodeCount-1)
	}
}

// With the factor required, an operator that has not enrolled gets no session
// at all: the only thing its challenge can complete is the enrollment, and
// doing so finishes the sign-in. Every role is held to it, an auditor too.
func TestDBOperatorLoginForcesEnrollmentWhenTheFactorIsRequired(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	requireOperatorMfa(t, env.pg)
	auditor := env.pg.SeedPlatformAuditor(t, "PLATMFA0002", "auditor@example.com", "MFA Auditor")

	login := env.login(t, auditor)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token to an operator that owes an enrollment")
	}
	if login.MfaChallenge.GetKind() != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("mfa challenge = %v, want an ENROLL challenge", login.MfaChallenge)
	}

	// An enroll challenge answers no verification.
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: "000000"}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa with an enroll challenge = %v, want unauthenticated", err)
	}

	started, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: login.MfaChallenge.Token})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with an enroll challenge: %v", err)
	}
	confirmed, err := env.auth.ConfirmMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{
		ChallengeToken: login.MfaChallenge.Token,
		Code:           operatorMfaCode(t, started.Secret, 0),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment with an enroll challenge: %v", err)
	}
	if confirmed.AccessToken.GetToken() == "" || len(confirmed.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("ConfirmMfaEnrollment = %v, want a session and %d recovery codes", confirmed, mfa.RecoveryCodeCount)
	}
	me, err := env.auth.GetMe(testutil.WithBearer(context.Background(), confirmed.AccessToken.Token), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
	if err != nil {
		t.Fatalf("GetMe with the token ConfirmMfaEnrollment issued: %v", err)
	}
	if me.User.Role != auth.RolePlatformAuditor {
		t.Fatalf("GetMe role = %q, want %s", me.User.Role, auth.RolePlatformAuditor)
	}

	// The same token cannot enroll the operator a second time.
	if _, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: login.MfaChallenge.Token}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("StartMfaEnrollment with a used enroll challenge = %v, want unauthenticated", err)
	}
}

// An enroll challenge buys one session. Two confirmations racing with
// different codes of the window would otherwise both enable the factor and
// both sign in, and a challenge kept after its enrollment could enroll an
// authenticator of its holder's own once the factor is taken off.
func TestDBOperatorMfaEnrollChallengeBuysOneSession(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	requireOperatorMfa(t, env.pg)

	login := env.login(t, env.operator)
	started, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: login.MfaChallenge.Token})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with an enroll challenge: %v", err)
	}

	codes := []string{operatorMfaCode(t, started.Secret, 0), operatorMfaCode(t, started.Secret, 1)}
	var wg sync.WaitGroup
	responses := make([]*publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse, len(codes))
	errs := make([]error, len(codes))
	for i, code := range codes {
		wg.Go(func() {
			responses[i], errs[i] = env.auth.ConfirmMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{
				ChallengeToken: login.MfaChallenge.Token,
				Code:           code,
			})
		})
	}
	wg.Wait()

	var session *publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse
	for i, err := range errs {
		if err != nil {
			continue
		}
		if session != nil {
			t.Fatalf("two concurrent confirmations of one enroll challenge both succeeded (errors: %v)", errs)
		}
		session = responses[i]
	}
	if session.GetAccessToken().GetToken() == "" {
		t.Fatalf("no concurrent confirmation of the enroll challenge issued a session (errors: %v)", errs)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_recovery_codes WHERE platform_user_id = $1", env.operator.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery code rows = %d, want the %d of the one confirmation that went through", got, mfa.RecoveryCodeCount)
	}

	// The operator cannot take a required factor off, so it is reset from the
	// command line instead, which leaves the challenge's credentials version
	// as it was.
	resetMfaAsCommandLine(t, env)
	restarted, err := env.auth.StartMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{ChallengeToken: login.MfaChallenge.Token})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with the spent enroll challenge: %v", err)
	}
	_, err = env.auth.ConfirmMfaEnrollment(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{
		ChallengeToken: login.MfaChallenge.Token,
		Code:           operatorMfaCode(t, restarted.Secret, 0),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated || mfaErrorReason(t, err) != "" {
		t.Fatalf("ConfirmMfaEnrollment with the spent enroll challenge = %v, want an unauthenticated session error", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_totp WHERE platform_user_id = $1 AND enabled_at IS NOT NULL", env.operator.ID); got != 0 {
		t.Fatalf("confirmed totp rows = %d, want the spent challenge to have enabled nothing", got)
	}
}

// A signed-in operator confirming twice at once gets one batch of recovery
// codes. Were both let through, the later commit would replace the codes the
// earlier response handed out, and the operator would hold ten that no longer
// work.
func TestDBOperatorMfaConfirmsAConcurrentEnrollmentOnce(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	started, err := env.auth.StartMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceStartMfaEnrollmentRequest{})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}

	codes := []string{operatorMfaCode(t, started.Secret, 0), operatorMfaCode(t, started.Secret, 1)}
	var wg sync.WaitGroup
	responses := make([]*publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse, len(codes))
	errs := make([]error, len(codes))
	for i, code := range codes {
		wg.Go(func() {
			responses[i], errs[i] = env.auth.ConfirmMfaEnrollment(env.session(), &publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentRequest{Code: code})
		})
	}
	wg.Wait()

	var confirmed *publiraplatformv1.PlatformAuthServiceConfirmMfaEnrollmentResponse
	for i, err := range errs {
		if err != nil {
			continue
		}
		if confirmed != nil {
			t.Fatalf("two concurrent confirmations of one enrollment both succeeded (errors: %v)", errs)
		}
		confirmed = responses[i]
	}
	if confirmed == nil {
		t.Fatalf("no concurrent confirmation of the enrollment succeeded (errors: %v)", errs)
	}

	login := env.login(t, env.operator)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: confirmed.RecoveryCodes[0]}); err != nil {
		t.Fatalf("VerifyMfa with a recovery code the confirmation handed out: %v", err)
	}
}

// A pending challenge ends with whatever ends a session: a password change, a
// suspension, and a lost platform role each refuse it, so a password that
// leaked before any of them cannot still be turned into a session. Each
// change is made on its own, so the suspension keeps the credentials version
// the challenge was signed with and the operator stays active when the role
// goes.
func TestDBOperatorMfaChallengeRefusals(t *testing.T) {
	// Not parallel: the refusal is recorded through the slog default, which
	// the test replaces to read it.
	audit := testutil.CaptureAuthAudit(t)

	for _, tc := range []struct {
		name   string
		change string
	}{
		{"a password changed since", "UPDATE platform_users SET credentials_version = credentials_version + 1 WHERE id = $1"},
		{"a suspension", "UPDATE platform_users SET status = 'suspended' WHERE id = $1"},
		{"a removed platform role", "DELETE FROM platform_user_roles WHERE platform_user_id = $1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := newOperatorMfaEnv(t)
			secret, _ := env.enroll(t)
			challenge := env.login(t, env.operator).MfaChallenge.GetToken()
			if challenge == "" {
				t.Fatal("Login returned no mfa challenge")
			}

			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if _, err := env.pg.DB.ExecContext(ctx, tc.change, env.operator.ID); err != nil {
				t.Fatalf("change the operator: %v", err)
			}

			refusals := audit.Count("platform_mfa_verify", "failure", "invalid_challenge")
			resp, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{
				ChallengeToken: challenge,
				Code:           operatorMfaCode(t, secret, 1),
			})
			if connect.CodeOf(err) != connect.CodeUnauthenticated || mfaErrorReason(t, err) != "" {
				t.Fatalf("VerifyMfa = %v, want unauthenticated with no MFA reason", err)
			}
			if resp.GetAccessToken() != nil {
				t.Fatal("VerifyMfa issued a session for a refused challenge")
			}
			if got := audit.Count("platform_mfa_verify", "failure", "invalid_challenge") - refusals; got != 1 {
				t.Fatalf("invalid_challenge audit records = %d, want 1", got)
			}
		})
	}
}

func TestDBOperatorMfaWritesThePlatformAuditLog(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	secret, codes := env.enroll(t)

	login := env.login(t, env.operator)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: login.MfaChallenge.Token, Code: codes[0]}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	failed := env.login(t, env.operator)
	if _, err := env.auth.VerifyMfa(context.Background(), &publiraplatformv1.PlatformAuthServiceVerifyMfaRequest{ChallengeToken: failed.MfaChallenge.Token, Code: "000000"}); err == nil {
		t.Fatal("VerifyMfa accepted a wrong code")
	}
	regenerated, err := env.auth.RegenerateMfaRecoveryCodes(env.session(), &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest{Code: operatorMfaCode(t, secret, 1)})
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	if _, err := env.auth.DisableMfa(env.session(), &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: regenerated.RecoveryCodes[0]}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}

	for _, want := range []struct {
		action  string
		outcome string
	}{
		{"operator_mfa_enrolled", "success"},
		{"operator_mfa_verified", "success"},
		{"operator_mfa_recovery_code_used", "success"},
		{"operator_mfa_verified", "failure"},
		{"operator_mfa_recovery_codes_regenerated", "success"},
		{"operator_mfa_disabled", "success"},
	} {
		got := countRows(t, env.pg,
			"SELECT count(*) FROM platform_audit_logs WHERE actor_platform_user_id = $1 AND action = $2 AND outcome = $3 AND target_type = 'operator' AND target_id = $4",
			env.operator.ID, want.action, want.outcome, env.operator.ID.String())
		if got == 0 {
			t.Fatalf("no platform_audit_logs row for action %q outcome %q", want.action, want.outcome)
		}
	}
}
