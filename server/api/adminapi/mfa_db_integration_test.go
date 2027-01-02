package adminapi

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/mfa"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/platformtenants"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/testutil"
)

// The MFA RPCs are exercised against a real PostgreSQL rather than sqlmock:
// the flow spans an encrypted secret, a lock counter, and ten hashed recovery
// codes, and what matters about it is the state each step leaves behind.

// errorInfoReason reads the Publira ErrorInfo reason an error carries, or ""
// when it carries none. A refused MFA code and a rejected session share the
// unauthenticated code, so the console tells them apart by this reason alone.
func errorInfoReason(t *testing.T, err error) string {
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
		info, ok := value.(*errdetails.ErrorInfo)
		if !ok {
			continue
		}
		if info.GetDomain() != rpcerrors.ErrorInfoDomain {
			continue
		}
		return info.GetReason()
	}
	return ""
}

func seedMfaTenant(t *testing.T, env *adminDBEnv) adminDBTenant {
	t.Helper()
	return env.seedTenantWithAdmin(t, "TENANT001", "tenant.example.com", "Tenant", "TENANTUSER01", "admin@example.com")
}

func mfaLogin(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *publiraadminv1.AdminAuthServiceLoginResponse {
	t.Helper()

	resp, err := env.authClient().Login(context.Background(), &publiraadminv1.AdminAuthServiceLoginRequest{
		Tenant:   tenant.tenantContext(),
		Email:    tenant.User.Email,
		Password: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	return resp
}

func mfaCode(t *testing.T, secret string) string {
	t.Helper()

	code, err := mfa.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateCode: %v", err)
	}
	return code
}

// mfaNextCode is the code for the period after the current one, still inside
// the acceptance window. A step is good once, so a test presenting a second
// code within the same period has to reach for the next one rather than
// repeat the step an earlier step of the test already spent.
func mfaNextCode(t *testing.T, secret string) string {
	t.Helper()

	code, err := mfa.GenerateCode(secret, time.Now().Add(mfa.Period*time.Second))
	if err != nil {
		t.Fatalf("GenerateCode: %v", err)
	}
	return code
}

// enrollMfa takes a signed-in account that holds no second factor yet through
// a whole enrollment and returns the secret its authenticator now holds
// together with the recovery codes it was handed exactly once.
func enrollMfa(t *testing.T, env *adminDBEnv, tenant adminDBTenant) (string, []string) {
	t.Helper()
	return enrollMfaConfirmed(t, env, tenant, nil)
}

// enrollMfaConfirmed is enrollMfa for an account that already holds a
// passkey, proved by confirmation.
func enrollMfaConfirmed(t *testing.T, env *adminDBEnv, tenant adminDBTenant, confirmation *publiraadminv1.MfaConfirmation) (string, []string) {
	t.Helper()

	started, err := env.authClient().StartMfaEnrollment(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:       tenant.tenantContext(),
		Confirmation: confirmation,
	})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	secret := started.Secret
	if secret == "" || started.OtpauthUri == "" {
		t.Fatalf("StartMfaEnrollment returned secret=%q otpauth_uri=%q", secret, started.OtpauthUri)
	}

	confirmed, err := env.authClient().ConfirmMfaEnrollment(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaCode(t, secret),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment: %v", err)
	}
	if len(confirmed.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(confirmed.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	// A session enrolled voluntarily already has one; nothing new is issued.
	if confirmed.AccessToken != nil {
		t.Fatal("ConfirmMfaEnrollment issued an access token to an account that was already signed in")
	}
	return secret, confirmed.RecoveryCodes
}

func TestDBAdminLoginIssuesASessionWhenNoFactorIsEnrolled(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)

	resp := mfaLogin(t, env, tenant)
	if resp.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none", resp.MfaChallenge)
	}
	if resp.AccessToken == nil || resp.AccessToken.Token == "" {
		t.Fatal("Login returned no access token")
	}
}

func TestDBAdminMfaEnrollmentStoresTheSecretEncrypted(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)

	secret, _ := enrollMfa(t, env, tenant)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var stored string
	if err := env.PG.DB.QueryRowContext(ctx, "SELECT secret_encrypted FROM user_mfa_totp WHERE user_id = $1", tenant.User.ID).Scan(&stored); err != nil {
		t.Fatalf("read stored secret: %v", err)
	}
	if stored == secret {
		t.Fatal("the TOTP secret is stored as plaintext")
	}
	if !secretcrypto.IsEncryptedEnvelope(stored) {
		t.Fatalf("stored secret = %q, want a secretcrypto envelope", stored)
	}
}

func TestDBAdminMfaRecoveryCodesAreStoredHashed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)

	_, codes := enrollMfa(t, env, tenant)

	for _, code := range codes {
		if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND code_hash = $2", tenant.User.ID, code); got != 0 {
			t.Fatalf("recovery code %q is stored as plaintext", code)
		}
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("stored recovery codes = %d, want %d", got, mfa.RecoveryCodeCount)
	}
}

func TestDBAdminLoginStopsAtAVerifyChallengeOnceTheFactorIsEnrolled(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token before the second factor was settled")
	}
	if login.MfaChallenge == nil {
		t.Fatal("Login returned no mfa challenge")
	}
	if login.MfaChallenge.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_VERIFY {
		t.Fatalf("challenge kind = %v, want VERIFY", login.MfaChallenge.Kind)
	}

	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           mfaNextCode(t, secret),
	})
	if err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}
	if verified.AccessToken == nil || verified.AccessToken.Token == "" {
		t.Fatal("VerifyMfa returned no access token")
	}
	if verified.RecoveryCodeUsed {
		t.Fatal("recovery_code_used = true for a code from the authenticator")
	}
	if verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount {
		t.Fatalf("remaining recovery codes = %d, want %d", verified.RemainingRecoveryCodes, mfa.RecoveryCodeCount)
	}

	// The token VerifyMfa handed back is the session the login was after.
	me, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), verified.AccessToken.Token), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetMe with the token VerifyMfa issued: %v", err)
	}
	if me.User.PublicId != tenant.User.PublicID {
		t.Fatalf("GetMe user = %q, want %q", me.User.PublicId, tenant.User.PublicID)
	}
}

// A challenge stands for half a login. Nothing that authorizes on a session
// may accept it, or the second factor would be optional in practice.
func TestDBAdminMfaChallengeTokenIsNotASession(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if login.MfaChallenge == nil {
		t.Fatal("Login returned no mfa challenge")
	}

	_, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), login.MfaChallenge.Token), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("GetMe with a challenge token = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// The verify and enroll challenges are separate audiences, so the token that
// may only finish an enrollment cannot answer a verification challenge.
func TestDBAdminMfaVerifyChallengeCannotStartAnEnrollment(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if login.MfaChallenge == nil {
		t.Fatal("Login returned no mfa challenge")
	}

	_, err := env.authClient().StartMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("StartMfaEnrollment with a verify challenge = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// A pending challenge ends with whatever ends a session, so a password that
// leaked before a password change, a suspension, or the loss of the member's
// role cannot still be turned into a session, and neither can a challenge
// taken to another tenant's console. Each case changes one thing about an
// account of its own and leaves the rest as the challenge found it.
func TestDBAdminMfaChallengeRefusals(t *testing.T) {
	// Not parallel: the refusal is recorded through the slog default, which
	// the test replaces to read it.
	audit := testutil.CaptureAuthAudit(t)

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	other := env.seedTenantWithAdmin(t, "TENANT002", "other.example.com", "Other", "TENANTUSER09", "admin@other.example.com")
	change := func(t *testing.T, query string, args ...any) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := env.PG.DB.ExecContext(ctx, query, args...); err != nil {
			t.Fatalf("change the member: %v", err)
		}
	}

	for _, tc := range []struct {
		name     string
		publicID string
		// refuse makes the change the case is about and returns the challenge
		// to present with the tenant it is presented to.
		refuse func(t *testing.T, member adminDBTenant, challenge string) (string, adminDBTenant)
	}{
		{
			name:     "another tenant's console",
			publicID: "MFAMEMBER001",
			refuse: func(_ *testing.T, _ adminDBTenant, challenge string) (string, adminDBTenant) {
				return challenge, other
			},
		},
		{
			// The account belongs to the tenant it is presented to, so the
			// tenant the token names is the only thing that refuses it.
			name:     "a challenge signed for another tenant",
			publicID: "MFAMEMBER002",
			refuse: func(t *testing.T, member adminDBTenant, _ string) (string, adminDBTenant) {
				token, _, err := testutil.TokenManager().IssueMFAChallengeToken(member.User.PublicID, auth.AudienceAdminMFAVerify, other.Tenant.ID.String(), "", member.User.CredentialsVersion, time.Now())
				if err != nil {
					t.Fatalf("IssueMFAChallengeToken: %v", err)
				}
				return token, member
			},
		},
		{
			name:     "a password changed since",
			publicID: "MFAMEMBER003",
			refuse: func(t *testing.T, member adminDBTenant, challenge string) (string, adminDBTenant) {
				change(t, "UPDATE users SET credentials_version = credentials_version + 1 WHERE id = $1", member.User.ID)
				return challenge, member
			},
		},
		{
			name:     "a suspension",
			publicID: "MFAMEMBER004",
			refuse: func(t *testing.T, member adminDBTenant, challenge string) (string, adminDBTenant) {
				change(t, "UPDATE users SET status = 'suspended' WHERE id = $1", member.User.ID)
				return challenge, member
			},
		},
		{
			name:     "a removed tenant role",
			publicID: "MFAMEMBER005",
			refuse: func(t *testing.T, member adminDBTenant, challenge string) (string, adminDBTenant) {
				change(t, "DELETE FROM tenant_user_roles WHERE tenant_id = $1 AND user_id = $2", member.Tenant.ID, member.User.ID)
				return challenge, member
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			member := tenant.as(env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, tc.publicID, tc.publicID+"@example.com", "Member"))
			secret, _ := enrollMfa(t, env, member)
			challenge := mfaLogin(t, env, member).MfaChallenge.GetToken()
			if challenge == "" {
				t.Fatal("Login returned no mfa challenge")
			}
			token, to := tc.refuse(t, member, challenge)

			refusals := audit.Count("admin_mfa_verify", "failure", "invalid_challenge")
			resp, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
				Tenant:         to.tenantContext(),
				ChallengeToken: token,
				Code:           mfaNextCode(t, secret),
			})
			if connect.CodeOf(err) != connect.CodeUnauthenticated || errorInfoReason(t, err) != "" {
				t.Fatalf("VerifyMfa = %v, want unauthenticated with no MFA reason", err)
			}
			if resp.GetAccessToken() != nil {
				t.Fatal("VerifyMfa issued a session for a refused challenge")
			}
			if got := audit.Count("admin_mfa_verify", "failure", "invalid_challenge") - refusals; got != 1 {
				t.Fatalf("invalid_challenge audit records = %d, want 1", got)
			}
		})
	}
}

func TestDBAdminMfaVerifySpendsARecoveryCodeOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	_, codes := enrollMfa(t, env, tenant)
	code := codes[0]

	login := mfaLogin(t, env, tenant)
	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           code,
	})
	if err != nil {
		t.Fatalf("VerifyMfa with a recovery code: %v", err)
	}
	if !verified.RecoveryCodeUsed {
		t.Fatal("recovery_code_used = false for a recovery code")
	}
	if verified.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("remaining recovery codes = %d, want %d", verified.RemainingRecoveryCodes, mfa.RecoveryCodeCount-1)
	}

	second := mfaLogin(t, env, tenant)
	_, err = env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: second.MfaChallenge.Token,
		Code:           code,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa reusing a spent recovery code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// The acceptance window is wider than one period, so a code seen over a
// shoulder is still current for a while after it was used.
func TestDBAdminMfaVerifyRefusesAReplayedCode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)
	code := mfaNextCode(t, secret)

	first := mfaLogin(t, env, tenant)
	if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: first.MfaChallenge.Token,
		Code:           code,
	}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}

	second := mfaLogin(t, env, tenant)
	_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: second.MfaChallenge.Token,
		Code:           code,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa replaying a code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// A challenge token is a signed claim, so nothing about it changes when it is
// exchanged. The spent jti recorded in user_mfa_used_challenges is what makes
// one login one session: the second exchange is refused even though the code
// it presents is a good one the account has not spent.
func TestDBAdminMfaVerifyRefusesAReusedChallenge(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, codes := enrollMfa(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	// A recovery code for the first exchange, so the TOTP step the second one
	// presents is still unspent and the challenge is the only thing that can
	// refuse it.
	verified, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           codes[0],
	})
	if err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}

	_, err = env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           mfaNextCode(t, secret),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa reusing a challenge = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	// A recovery code presented on the spent challenge is refused before it
	// is checked, so the account keeps it.
	_, err = env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           codes[1],
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa reusing a challenge with a recovery code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	// The audit trail says a spent challenge, not a database that could not
	// answer — the two reach the client as the same error and are told apart
	// only here.
	if got := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = $3 AND outcome = $4 AND reason = $5",
		tenant.Tenant.ID, tenant.User.ID, mfaAuditActions.Verified, auditlog.OutcomeFailure, "challenge_spent"); got != 2 {
		t.Fatalf("audit rows for a spent challenge = %d, want 2", got)
	}

	// The refusal is about the challenge, not the account: the session the
	// first exchange handed out keeps working, and only the code it spent is
	// gone.
	status, err := env.authClient().GetMfaStatus(testutil.WithBearer(context.Background(), verified.AccessToken.Token), &publiraadminv1.AdminAuthServiceGetMfaStatusRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if status.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("remaining recovery codes = %d, want %d", status.RemainingRecoveryCodes, mfa.RecoveryCodeCount-1)
	}
}

// Two requests carrying the same code both read the step before either
// writes, so the claim on it has to be the UPDATE rather than a comparison in
// Go. Exactly one of them may end up with a session.
func TestDBAdminMfaVerifyAcceptsAConcurrentlyPresentedCodeOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)
	code := mfaNextCode(t, secret)

	challenges := []string{
		mfaLogin(t, env, tenant).MfaChallenge.Token,
		mfaLogin(t, env, tenant).MfaChallenge.Token,
	}

	var start sync.WaitGroup
	start.Add(1)
	results := make(chan error, len(challenges))
	for _, challenge := range challenges {
		go func() {
			start.Wait()
			_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
				Tenant:         tenant.tenantContext(),
				ChallengeToken: challenge,
				Code:           code,
			})
			results <- err
		}()
	}
	start.Done()

	accepted := 0
	for range challenges {
		if err := <-results; err == nil {
			accepted++
		} else if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("VerifyMfa error = %v, want unauthenticated for the losing request (err=%v)", connect.CodeOf(err), err)
		}
	}
	if accepted != 1 {
		t.Fatalf("accepted requests = %d, want exactly 1", accepted)
	}
}

func TestDBAdminMfaVerifyLocksTheAccountAfterRepeatedFailures(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)

	for attempt := 1; attempt <= mfa.MaxFailedAttempts; attempt++ {
		login := mfaLogin(t, env, tenant)
		_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
			Tenant:         tenant.tenantContext(),
			ChallengeToken: login.MfaChallenge.Token,
			Code:           "000000",
		})
		want := connect.CodeUnauthenticated
		wantReason := rpcerrors.ReasonMfaInvalidCode
		if attempt == mfa.MaxFailedAttempts {
			want = connect.CodeResourceExhausted
			wantReason = rpcerrors.ReasonMfaLocked
		}
		if connect.CodeOf(err) != want {
			t.Fatalf("VerifyMfa attempt %d = %v, want %v (err=%v)", attempt, connect.CodeOf(err), want, err)
		}
		if reason := errorInfoReason(t, err); reason != wantReason {
			t.Fatalf("VerifyMfa attempt %d reason = %q, want %q", attempt, reason, wantReason)
		}
	}

	// The lock holds even for a code that would otherwise be right. The
	// enrollment spent the current step, so a code from it would be refused
	// as a reuse with no lock at all; the next one is still unspent.
	login := mfaLogin(t, env, tenant)
	_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           mfaNextCode(t, secret),
	})
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("VerifyMfa while locked = %v, want resource exhausted (err=%v)", connect.CodeOf(err), err)
	}
}

// Wrong codes sent at once are counted as they arrive, not once each has been
// checked, so no more of them are checked than the limit allows: the ones
// past it are refused with the lock, however many read the account unlocked.
func TestDBAdminMfaVerifyChecksNoMoreConcurrentCodesThanTheLimit(t *testing.T) {
	t.Parallel()

	// Not a multiple of the limit, so that attempts past it which were
	// checked and counted would leave the counter short of zero.
	const attempts = 4*mfa.MaxFailedAttempts + 2
	// Every request holds a connection of its own, so a pool no wider than
	// the limit would serialise the guesses into batches the limit absorbs.
	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.db.SetMaxOpenConns(attempts)
	})
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)
	challenge := mfaLogin(t, env, tenant).MfaChallenge.Token
	// A wrong code shaped like a recovery code is compared against every
	// recovery code the account holds, which keeps each check open long
	// enough for the others to read the lock before it is counted.
	guesses, err := mfa.GenerateRecoveryCodes()
	if err != nil {
		t.Fatalf("GenerateRecoveryCodes: %v", err)
	}
	guess := guesses[0]

	var start sync.WaitGroup
	start.Add(1)
	results := make(chan error, attempts)
	for range attempts {
		go func() {
			start.Wait()
			_, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
				Tenant:         tenant.tenantContext(),
				ChallengeToken: challenge,
				Code:           guess,
			})
			results <- err
		}()
	}
	start.Done()

	refused := 0
	for range attempts {
		err := <-results
		switch connect.CodeOf(err) {
		case connect.CodeUnauthenticated:
			refused++
		case connect.CodeResourceExhausted:
		default:
			t.Fatalf("VerifyMfa = %v, want unauthenticated or resource exhausted (err=%v)", connect.CodeOf(err), err)
		}
	}
	// The attempt that reaches the limit is answered with the lock it started.
	if refused != mfa.MaxFailedAttempts-1 {
		t.Fatalf("codes refused as wrong = %d, want %d", refused, mfa.MaxFailedAttempts-1)
	}
	// Starting the lock put the counter back to zero, and an attempt is
	// counted before it is checked, so a count above zero is an attempt
	// checked past the limit.
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_lockouts WHERE user_id = $1 AND failed_attempts = 0 AND locked_until > now()", tenant.User.ID); got != 1 {
		t.Fatal("the lockout counted attempts past the limit, or is not locked")
	}
}

func TestDBAdminMfaRegenerateReplacesEveryRecoveryCode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, old := enrollMfa(t, env, tenant)

	regenerated, err := env.authClient().RegenerateMfaRecoveryCodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaNextCode(t, secret),
	})
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	if len(regenerated.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(regenerated.RecoveryCodes), mfa.RecoveryCodeCount)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("stored recovery codes = %d, want %d", got, mfa.RecoveryCodeCount)
	}

	login := mfaLogin(t, env, tenant)
	_, err = env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           old[0],
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("VerifyMfa with a replaced recovery code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

// Only the authenticator can mint a new batch: a leaked recovery code that
// could mint ten more would never expire.
func TestDBAdminMfaRegenerateRefusesARecoveryCode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	_, codes := enrollMfa(t, env, tenant)

	_, err := env.authClient().RegenerateMfaRecoveryCodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRegenerateMfaRecoveryCodesRequest{
		Tenant: tenant.tenantContext(),
		Code:   codes[0],
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("RegenerateMfaRecoveryCodes with a recovery code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("unused recovery codes = %d, want the batch untouched (%d)", got, mfa.RecoveryCodeCount)
	}
}

func TestDBAdminMfaDisableRemovesTheFactorAndItsRecoveryCodes(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, _ := enrollMfa(t, env, tenant)

	if _, err := env.authClient().DisableMfa(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaNextCode(t, secret),
	}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}

	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("user_mfa_totp rows = %d, want none", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("user_mfa_recovery_codes rows = %d, want none", got)
	}

	login := mfaLogin(t, env, tenant)
	if login.MfaChallenge != nil {
		t.Fatal("Login still asks for a second factor after it was disabled")
	}
	if login.AccessToken == nil {
		t.Fatal("Login returned no access token after the factor was disabled")
	}
}

// An account whose authenticator is gone gets itself back with a recovery
// code rather than waiting for an operator.
func TestDBAdminMfaDisableAcceptsARecoveryCode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	_, codes := enrollMfa(t, env, tenant)

	if _, err := env.authClient().DisableMfa(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   codes[0],
	}); err != nil {
		t.Fatalf("DisableMfa with a recovery code: %v", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1", tenant.User.ID); got != 0 {
		t.Fatalf("user_mfa_totp rows = %d, want none", got)
	}
}

func TestDBAdminMfaStartRefusesToReplaceAConfirmedFactor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)

	_, err := env.authClient().StartMfaEnrollment(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant: tenant.tenantContext(),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartMfaEnrollment on an enrolled account = %v, want failed precondition (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBAdminMfaStatusReportsTheEnrollmentAndWhatIsLeft(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)

	before, err := env.authClient().GetMfaStatus(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceGetMfaStatusRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if before.Enabled || before.Required {
		t.Fatalf("status before enrollment = %+v, want neither enabled nor required", before)
	}

	_, codes := enrollMfa(t, env, tenant)
	login := mfaLogin(t, env, tenant)
	if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           codes[0],
	}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}

	after, err := env.authClient().GetMfaStatus(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceGetMfaStatusRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetMfaStatus: %v", err)
	}
	if !after.Enabled || after.EnabledAt == "" {
		t.Fatalf("status after enrollment = %+v, want enabled with a timestamp", after)
	}
	if after.RemainingRecoveryCodes != mfa.RecoveryCodeCount-1 {
		t.Fatalf("remaining recovery codes = %d, want %d", after.RemainingRecoveryCodes, mfa.RecoveryCodeCount-1)
	}
}

// With the factor required, a tenant admin that has not enrolled gets no
// session at all: the only thing its challenge can complete is the
// enrollment, and doing so finishes the login.
func TestDBAdminLoginForcesEnrollmentWhenTheFactorIsRequired(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)

	login := mfaLogin(t, env, tenant)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token to an account that owes an enrollment")
	}
	if login.MfaChallenge == nil || login.MfaChallenge.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("mfa challenge = %v, want an ENROLL challenge", login.MfaChallenge)
	}

	started, err := env.authClient().StartMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with an enroll challenge: %v", err)
	}

	confirmed, err := env.authClient().ConfirmMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           mfaCode(t, started.Secret),
	})
	if err != nil {
		t.Fatalf("ConfirmMfaEnrollment with an enroll challenge: %v", err)
	}
	if confirmed.AccessToken == nil || confirmed.AccessToken.Token == "" {
		t.Fatal("ConfirmMfaEnrollment did not finish the login it was reached from")
	}
	if len(confirmed.RecoveryCodes) != mfa.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(confirmed.RecoveryCodes), mfa.RecoveryCodeCount)
	}

	if _, err := env.authClient().GetMe(testutil.WithBearer(context.Background(), confirmed.AccessToken.Token), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()}); err != nil {
		t.Fatalf("GetMe with the token ConfirmMfaEnrollment issued: %v", err)
	}
}

// An enroll challenge buys one session. Two confirmations racing with
// different codes of the window would otherwise both enable the factor and
// both sign in, and a challenge kept after its enrollment could enroll an
// authenticator of its holder's own once the factor is taken off.
func TestDBAdminMfaEnrollChallengeBuysOneSession(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)

	login := mfaLogin(t, env, tenant)
	started, err := env.authClient().StartMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with an enroll challenge: %v", err)
	}

	codes := []string{mfaCode(t, started.Secret), mfaNextCode(t, started.Secret)}
	var wg sync.WaitGroup
	responses := make([]*publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentResponse, len(codes))
	errs := make([]error, len(codes))
	for i, code := range codes {
		wg.Go(func() {
			responses[i], errs[i] = env.authClient().ConfirmMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
				Tenant:         tenant.tenantContext(),
				ChallengeToken: login.MfaChallenge.Token,
				Code:           code,
			})
		})
	}
	wg.Wait()

	var session *publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentResponse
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
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1", tenant.User.ID); got != mfa.RecoveryCodeCount {
		t.Fatalf("recovery code rows = %d, want the %d of the one confirmation that went through", got, mfa.RecoveryCodeCount)
	}

	// The account cannot take a required factor off, so an operator resets it
	// instead, which leaves the challenge's credentials version as it was.
	resetMfaAsOperator(t, env, tenant)
	restarted, err := env.authClient().StartMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
	})
	if err != nil {
		t.Fatalf("StartMfaEnrollment with the spent enroll challenge: %v", err)
	}
	_, err = env.authClient().ConfirmMfaEnrollment(context.Background(), &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           mfaCode(t, restarted.Secret),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated || errorInfoReason(t, err) != "" {
		t.Fatalf("ConfirmMfaEnrollment with the spent enroll challenge = %v, want an unauthenticated session error", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM user_mfa_totp WHERE user_id = $1 AND enabled_at IS NOT NULL", tenant.User.ID); got != 0 {
		t.Fatalf("confirmed totp rows = %d, want the spent challenge to have enabled nothing", got)
	}
}

// A signed-in account confirming twice at once gets one batch of recovery
// codes. Were both let through, the later commit would replace the codes the
// earlier response handed out, and the account would hold ten that no longer
// work.
func TestDBAdminMfaConfirmsAConcurrentEnrollmentOnce(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	signedIn := testutil.WithBearer(context.Background(), tenant.token())

	started, err := env.authClient().StartMfaEnrollment(signedIn, &publiraadminv1.AdminAuthServiceStartMfaEnrollmentRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}

	codes := []string{mfaCode(t, started.Secret), mfaNextCode(t, started.Secret)}
	var wg sync.WaitGroup
	responses := make([]*publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentResponse, len(codes))
	errs := make([]error, len(codes))
	for i, code := range codes {
		wg.Go(func() {
			// A context of its own per call: connect resets the CallInfo a
			// client context carries at the start of every call, so two calls
			// sharing signedIn would write its header maps at once.
			ctx := testutil.WithBearer(context.Background(), tenant.token())
			responses[i], errs[i] = env.authClient().ConfirmMfaEnrollment(ctx, &publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentRequest{
				Tenant: tenant.tenantContext(),
				Code:   code,
			})
		})
	}
	wg.Wait()

	var confirmed *publiraadminv1.AdminAuthServiceConfirmMfaEnrollmentResponse
	for i, err := range errs {
		if err != nil {
			// The loser is refused for the enrollment the winner confirmed, or,
			// when the later code's step landed first, for the earlier code.
			if connect.CodeOf(err) != connect.CodeFailedPrecondition && errorInfoReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
				t.Fatalf("ConfirmMfaEnrollment error = %v, want failed_precondition or an invalid code for the losing request", err)
			}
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

	login := mfaLogin(t, env, tenant)
	if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           confirmed.RecoveryCodes[0],
	}); err != nil {
		t.Fatalf("VerifyMfa with a recovery code the confirmation handed out: %v", err)
	}
}

// Only tenant_admin is held back. An editor may enroll, and is never stopped
// from signing in for not having.
func TestDBAdminLoginDoesNotForceEnrollmentOnAnEditor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)
	editor := tenant.as(env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TENANTUSER02", "editor@example.com", "Editor", auth.RoleTenantEditor))

	login := mfaLogin(t, env, editor)
	if login.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none for an editor", login.MfaChallenge)
	}
	if login.AccessToken == nil {
		t.Fatal("Login returned no access token for an editor")
	}
}

// The requirement covers tenant_admin alone, so an editor keeps the choice to
// turn the authenticator off.
func TestDBAdminMfaDisableLeavesAnEditorFree(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	requireTenantAdminMFA(t, env)
	tenant := seedMfaTenant(t, env)
	editor := tenant.as(env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TENANTUSER02", "editor@example.com", "Editor", auth.RoleTenantEditor))
	_, codes := enrollMfa(t, env, editor)

	if _, err := env.authClient().DisableMfa(testutil.WithBearer(context.Background(), editor.token()), &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: editor.tenantContext(),
		Code:   codes[0],
	}); err != nil {
		t.Fatalf("DisableMfa as an editor while tenant admins are required: %v", err)
	}
}

func TestDBAdminMfaWritesTheAuditTrail(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	secret, codes := enrollMfa(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: login.MfaChallenge.Token,
		Code:           codes[0],
	}); err != nil {
		t.Fatalf("VerifyMfa: %v", err)
	}

	failed := mfaLogin(t, env, tenant)
	if _, err := env.authClient().VerifyMfa(context.Background(), &publiraadminv1.AdminAuthServiceVerifyMfaRequest{
		Tenant:         tenant.tenantContext(),
		ChallengeToken: failed.MfaChallenge.Token,
		Code:           "000000",
	}); err == nil {
		t.Fatal("VerifyMfa accepted a wrong code")
	}

	if _, err := env.authClient().DisableMfa(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceDisableMfaRequest{
		Tenant: tenant.tenantContext(),
		Code:   mfaNextCode(t, secret),
	}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}

	for _, want := range []struct {
		action  string
		outcome string
	}{
		{action: "admin_mfa_enrolled", outcome: "success"},
		{action: "admin_mfa_verified", outcome: "success"},
		{action: "admin_mfa_recovery_code_used", outcome: "success"},
		{action: "admin_mfa_verified", outcome: "failure"},
		{action: "admin_mfa_disabled", outcome: "success"},
	} {
		got := env.countRows(t,
			"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND actor_user_id = $2 AND action = $3 AND outcome = $4",
			tenant.Tenant.ID, tenant.User.ID, want.action, want.outcome)
		if got == 0 {
			t.Fatalf("no audit_logs row for action %q outcome %q", want.action, want.outcome)
		}
	}
}

// resetMfaAsOperator removes the account's factor the way `publiractl tenant
// member reset-mfa` does, as publira_platform and with no code.
func resetMfaAsOperator(t *testing.T, env *adminDBEnv, tenant adminDBTenant) {
	t.Helper()

	ctx := context.Background()
	tx, err := env.PG.OpenPlatformDB(t).BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := platformtenants.ResetMemberMFA(ctx, tx, slog.Default(), auditlog.SystemPlatformActor, tenantmembers.ResetMFAParams{
		TenantID:     tenant.Tenant.ID,
		UserPublicID: tenant.User.PublicID,
	}); err != nil {
		t.Fatalf("ResetMemberMFA: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
}

// An account that lost its authenticator and every recovery code signs in with
// its password alone once the operator has removed the factor.
func TestDBAdminLoginTakesThePasswordAloneOnceAnOperatorResetsTheFactor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)
	if login := mfaLogin(t, env, tenant); login.MfaChallenge == nil {
		t.Fatal("Login asks for no second factor before the reset")
	}

	resetMfaAsOperator(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if login.MfaChallenge != nil {
		t.Fatalf("mfa_challenge = %v, want none after the reset", login.MfaChallenge)
	}
	if login.AccessToken == nil || login.AccessToken.Token == "" {
		t.Fatal("Login returned no access token after the reset")
	}
}

// Where the platform requires the factor of a tenant admin, the account the
// operator reset is asked to enroll again rather than let in.
func TestDBAdminLoginAsksForAnEnrollmentOnceAnOperatorResetsARequiredFactor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := seedMfaTenant(t, env)
	enrollMfa(t, env, tenant)
	requireTenantAdminMFA(t, env)

	resetMfaAsOperator(t, env, tenant)

	login := mfaLogin(t, env, tenant)
	if login.AccessToken != nil {
		t.Fatal("Login issued an access token to an account that owes an enrollment")
	}
	if login.MfaChallenge == nil || login.MfaChallenge.Kind != publiratypesv1.MfaChallengeKind_MFA_CHALLENGE_KIND_ENROLL {
		t.Fatalf("mfa challenge = %v, want an ENROLL challenge", login.MfaChallenge)
	}
}

// requireTenantAdminMFA saves a platform policy that makes the second factor a
// condition of a tenant admin's login.
func requireTenantAdminMFA(t *testing.T, env *adminDBEnv) {
	t.Helper()
	policy := platformpolicy.Defaults()
	policy.MFARequiredForTenantAdmin = true
	env.PG.SavePlatformPolicy(t, policy)
}
