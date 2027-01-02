package mfaflow

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfa"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// fakeAccount keeps one account's second factor in memory. It stores the
// authenticator's secret as it is: the encryptor it hands out seals nothing.
type fakeAccount struct {
	totp          Totp
	totpFound     bool
	lastStep      int64
	failures      int
	lockedUntil   time.Time
	recoveryCodes map[uuid.UUID]string
	usedCodes     map[uuid.UUID]bool
	challengeUsed bool
	passkeys      int64
	passkeysErr   error
	// passkeysRemovedInTx is how many passkeys InTx finds removed by the
	// time it holds the account, as if another request took them meanwhile.
	passkeysRemovedInTx int64
	// countErr and issueSessionErr are what counting the recovery codes and
	// issuing the session fail with, when they are set.
	countErr        error
	issueSessionErr error
	sessionsIssued  int
	audits          []string
	logs            []string
}

func newFakeAccount(t *testing.T) (*fakeAccount, string) {
	t.Helper()
	enrollment, err := mfa.GenerateEnrollment("Publira", "member@example.com")
	if err != nil {
		t.Fatalf("GenerateEnrollment: %v", err)
	}
	return &fakeAccount{
		totp:          Totp{SecretEncrypted: enrollment.Secret, EnabledAt: sql.NullTime{Time: time.Now(), Valid: true}},
		totpFound:     true,
		recoveryCodes: map[uuid.UUID]string{},
		usedCodes:     map[uuid.UUID]bool{},
	}, enrollment.Secret
}

func (a *fakeAccount) Queries(context.Context) dbmodels.Querier { return nil }
func (a *fakeAccount) InTx(_ context.Context, fn func(dbmodels.Querier) error) error {
	a.passkeys -= a.passkeysRemovedInTx
	a.passkeysRemovedInTx = 0
	return fn(nil)
}
func (a *fakeAccount) Totp(context.Context, dbmodels.Querier) (Totp, bool, error) {
	return a.totp, a.totpFound, nil
}
func (a *fakeAccount) Passkeys(context.Context, dbmodels.Querier) (int64, error) {
	return a.passkeys, a.passkeysErr
}
func (a *fakeAccount) StoreTotpSecret(_ context.Context, _ dbmodels.Querier, encrypted string) error {
	a.totp, a.totpFound = Totp{SecretEncrypted: encrypted}, true
	return nil
}
func (a *fakeAccount) ClaimTotpStep(_ context.Context, _ dbmodels.Querier, step int64) (bool, error) {
	if step <= a.lastStep {
		return false, nil
	}
	a.lastStep = step
	return true, nil
}
func (a *fakeAccount) EnableTotp(context.Context, dbmodels.Querier) (bool, error) {
	if a.totp.EnabledAt.Valid {
		return false, nil
	}
	a.totp.EnabledAt = sql.NullTime{Time: time.Now(), Valid: true}
	return true, nil
}
func (a *fakeAccount) DeleteTotp(context.Context, dbmodels.Querier) error {
	a.totp, a.totpFound = Totp{}, false
	return nil
}
func (a *fakeAccount) Locked(context.Context, dbmodels.Querier) (bool, error) {
	return a.lockedUntil.After(time.Now()), nil
}
func (a *fakeAccount) ReserveAttempt(ctx context.Context, q dbmodels.Querier) (bool, bool, error) {
	if a.lockedUntil.After(time.Now()) {
		return false, false, nil
	}
	startedLock, err := a.CountFailure(ctx, q)
	return true, startedLock, err
}
func (a *fakeAccount) CountFailure(context.Context, dbmodels.Querier) (bool, error) {
	a.failures++
	if a.failures >= mfa.MaxFailedAttempts {
		a.failures = 0
		a.lockedUntil = time.Now().Add(mfa.LockDuration)
	}
	return a.lockedUntil.After(time.Now()), nil
}
func (a *fakeAccount) ResetFailures(context.Context, dbmodels.Querier) error {
	a.failures, a.lockedUntil = 0, time.Time{}
	return nil
}
func (a *fakeAccount) UnusedRecoveryCodes(context.Context, dbmodels.Querier) ([]RecoveryCode, error) {
	var codes []RecoveryCode
	for id, hash := range a.recoveryCodes {
		if !a.usedCodes[id] {
			codes = append(codes, RecoveryCode{ID: id, CodeHash: hash})
		}
	}
	return codes, nil
}
func (a *fakeAccount) MarkRecoveryCodeUsed(_ context.Context, _ dbmodels.Querier, id uuid.UUID) (bool, error) {
	if a.usedCodes[id] {
		return false, nil
	}
	a.usedCodes[id] = true
	return true, nil
}
func (a *fakeAccount) CountUnusedRecoveryCodes(ctx context.Context, q dbmodels.Querier) (int64, error) {
	if a.countErr != nil {
		return 0, a.countErr
	}
	codes, err := a.UnusedRecoveryCodes(ctx, q)
	return int64(len(codes)), err
}
func (a *fakeAccount) DeleteRecoveryCodes(context.Context, dbmodels.Querier) error {
	a.recoveryCodes, a.usedCodes = map[uuid.UUID]string{}, map[uuid.UUID]bool{}
	return nil
}
func (a *fakeAccount) CreateRecoveryCode(_ context.Context, _ dbmodels.Querier, id uuid.UUID, hash string) error {
	a.recoveryCodes[id] = hash
	return nil
}
func (a *fakeAccount) ReleaseRecoveryCodes(ctx context.Context, q dbmodels.Querier) error {
	return a.DeleteRecoveryCodes(ctx, q)
}
func (a *fakeAccount) FromChallenge() bool { return true }
func (a *fakeAccount) ClaimChallenge(context.Context, dbmodels.Querier) (bool, error) {
	if a.challengeUsed {
		return false, nil
	}
	a.challengeUsed = true
	return true, nil
}
func (a *fakeAccount) ChallengeSpent(context.Context, dbmodels.Querier) (bool, error) {
	return a.challengeUsed, nil
}
func (a *fakeAccount) CanIssueSession() bool { return true }
func (a *fakeAccount) IssueSession(context.Context) (*publiratypesv1.User, *publiratypesv1.AccessToken, error) {
	if a.issueSessionErr != nil {
		return nil, nil, a.issueSessionErr
	}
	a.sessionsIssued++
	return &publiratypesv1.User{}, &publiratypesv1.AccessToken{Token: "session"}, nil
}
func (a *fakeAccount) Encryptor() secretcrypto.SecretManager { return plainEncryptor{} }
func (a *fakeAccount) SecretBinding() secretcrypto.Binding {
	return secretcrypto.ForPlatform(secretcrypto.PurposePlatformOperatorTOTP)
}
func (a *fakeAccount) OTPAuthLabel() (string, string) {
	return "Publira", "member@example.com"
}
func (a *fakeAccount) Actions() Actions {
	return Actions{Enrolled: "enrolled", Verified: "verified", RecoveryCodeUsed: "recovery_code_used", Disabled: "disabled", RecoveryCodesRegenerated: "regenerated"}
}
func (a *fakeAccount) Audit(_ context.Context, action, outcome, reason string) {
	a.audits = append(a.audits, action+"/"+outcome+"/"+reason)
}
func (a *fakeAccount) AuditChange(_ context.Context, _ dbmodels.Querier, action, reason string) error {
	a.audits = append(a.audits, action+"/success/"+reason)
	return nil
}
func (a *fakeAccount) LogVerification(_ context.Context, outcome, reason string) {
	a.logs = append(a.logs, outcome+"/"+reason)
}
func (a *fakeAccount) NotifyChange(context.Context, dbmodels.Querier, Change) error { return nil }
func (a *fakeAccount) InternalError(_ context.Context, msg string, err error) error {
	return connect.NewError(connect.CodeInternal, msg).WithCause(err)
}

type plainEncryptor struct{}

func (plainEncryptor) EncryptString(b secretcrypto.Binding, plaintext string) (string, error) {
	return plaintext, nil
}
func (plainEncryptor) DecryptString(b secretcrypto.Binding, value string) (string, error) {
	return value, nil
}

func currentCode(t *testing.T, secret string) string {
	t.Helper()
	code, err := mfa.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateCode: %v", err)
	}
	return code
}

func TestCheckCodeAcceptsACodeOnce(t *testing.T) {
	acct, secret := newFakeAccount(t)
	code := currentCode(t, secret)

	if _, err := CheckCode(context.Background(), acct, &acct.totp, code, false); err != nil {
		t.Fatalf("CheckCode with a current code: %v", err)
	}
	outcome, err := CheckCode(context.Background(), acct, &acct.totp, code, false)
	if connect.CodeOf(err) != connect.CodeUnauthenticated || outcome.Reason != "code_reused" {
		t.Fatalf("CheckCode with the same code again = %v, %q; want unauthenticated, code_reused", err, outcome.Reason)
	}
}

func TestCheckCodeLocksOnTheAttemptThatReachesTheLimit(t *testing.T) {
	acct, secret := newFakeAccount(t)

	var outcome Outcome
	var err error
	for range mfa.MaxFailedAttempts {
		outcome, err = CheckCode(context.Background(), acct, &acct.totp, "000000", false)
	}
	if connect.CodeOf(err) != connect.CodeResourceExhausted || outcome.Reason != "locked" {
		t.Fatalf("attempt %d = %v, %q; want resource_exhausted, locked", mfa.MaxFailedAttempts, err, outcome.Reason)
	}
	// The lock holds against a right code as well.
	if _, err := CheckCode(context.Background(), acct, &acct.totp, currentCode(t, secret), false); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a right code while locked = %v, want resource_exhausted", err)
	}
}

// The attempt that reaches the limit is still checked, and a right code on it
// is accepted and clears the count rather than leaving the account locked.
func TestCheckCodeAcceptsARightCodeOnTheAttemptThatReachesTheLimit(t *testing.T) {
	acct, secret := newFakeAccount(t)

	for attempt := 1; attempt < mfa.MaxFailedAttempts; attempt++ {
		if _, err := CheckCode(context.Background(), acct, &acct.totp, "000000", false); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("attempt %d = %v, want unauthenticated", attempt, err)
		}
	}
	if _, err := CheckCode(context.Background(), acct, &acct.totp, currentCode(t, secret), false); err != nil {
		t.Fatalf("a right code on attempt %d: %v", mfa.MaxFailedAttempts, err)
	}
	if acct.failures != 0 || !acct.lockedUntil.IsZero() {
		t.Fatalf("after a right code: %d failures, locked until %v; want neither", acct.failures, acct.lockedUntil)
	}
}

// A missing code checks nothing, so it spends none of the account's attempts.
func TestCheckCodeCountsNoAttemptForAMissingCode(t *testing.T) {
	acct, _ := newFakeAccount(t)

	outcome, err := CheckCode(context.Background(), acct, &acct.totp, " ", false)
	if connect.CodeOf(err) != connect.CodeInvalidArgument || outcome.Reason != "code_missing" {
		t.Fatalf("CheckCode with no code = %v, %q; want invalid_argument, code_missing", err, outcome.Reason)
	}
	if acct.failures != 0 {
		t.Fatalf("failures after a missing code = %d, want 0", acct.failures)
	}
}

func TestCheckCodeSpendsARecoveryCodeOnlyWhereAllowed(t *testing.T) {
	acct, _ := newFakeAccount(t)
	codes, err := ReplaceRecoveryCodes(context.Background(), acct, nil)
	if err != nil {
		t.Fatalf("ReplaceRecoveryCodes: %v", err)
	}

	if _, err := CheckCode(context.Background(), acct, &acct.totp, codes[0], false); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("a recovery code where none is allowed = %v, want unauthenticated", err)
	}
	outcome, err := CheckCode(context.Background(), acct, &acct.totp, codes[0], true)
	if err != nil || !outcome.RecoveryUsed {
		t.Fatalf("a recovery code where one is allowed = %v, recovery used %v; want accepted", err, outcome.RecoveryUsed)
	}
	if _, err := CheckCode(context.Background(), acct, &acct.totp, codes[0], true); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("a spent recovery code = %v, want unauthenticated", err)
	}
	if remaining, _ := RemainingRecoveryCodes(context.Background(), acct); remaining != mfa.RecoveryCodeCount-1 {
		t.Fatalf("remaining recovery codes = %d, want %d", remaining, mfa.RecoveryCodeCount-1)
	}
}

func TestCompleteVerificationBuysOneSessionPerChallenge(t *testing.T) {
	acct, _ := newFakeAccount(t)

	if _, err := CompleteVerification(context.Background(), acct, FactorTotp); err != nil {
		t.Fatalf("CompleteVerification: %v", err)
	}
	if _, err := CompleteVerification(context.Background(), acct, FactorTotp); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("CompleteVerification with a spent challenge = %v, want unauthenticated", err)
	}
	want := []string{"verified/success/totp", "verified/failure/challenge_spent"}
	if len(acct.audits) != len(want) || acct.audits[0] != want[0] || acct.audits[1] != want[1] {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
}

func TestCompleteVerificationWithMakesNoChangeForASpentChallenge(t *testing.T) {
	acct, _ := newFakeAccount(t)
	changes := 0
	change := func(dbmodels.Querier) error { changes++; return nil }

	if _, err := CompleteVerificationWith(context.Background(), acct, FactorPasskey, change); err != nil {
		t.Fatalf("CompleteVerificationWith: %v", err)
	}
	if _, err := CompleteVerificationWith(context.Background(), acct, FactorPasskey, change); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("CompleteVerificationWith with a spent challenge = %v, want unauthenticated", err)
	}
	if changes != 1 {
		t.Fatalf("changes made = %d, want the one of the challenge that bought a session", changes)
	}
}

func TestCompleteVerificationWithIssuesNoSessionForAChangeThatFailed(t *testing.T) {
	acct, _ := newFakeAccount(t)
	refused := connect.NewError(connect.CodeInternal, "the change was refused")

	if _, err := CompleteVerificationWith(context.Background(), acct, FactorPasskey, func(dbmodels.Querier) error { return refused }); !errors.Is(err, refused) {
		t.Fatalf("CompleteVerificationWith = %v, want the error of the change", err)
	}
	if acct.sessionsIssued != 0 {
		t.Fatalf("sessions issued = %d, want none", acct.sessionsIssued)
	}
	if want := []string{"verified/failure/change_failed"}; !slices.Equal(acct.audits, want) {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
}

func TestCompleteVerificationRecordsASessionItCouldNotIssue(t *testing.T) {
	acct, _ := newFakeAccount(t)
	acct.issueSessionErr = connect.NewError(connect.CodeInternal, "token manager is not configured")

	if _, err := CompleteVerification(context.Background(), acct, FactorTotp); connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("CompleteVerification with no session to issue = %v, want internal", err)
	}
	if want := []string{"verified/failure/session_issue_failed"}; !slices.Equal(acct.audits, want) {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
	if want := []string{"failure/session_issue_failed"}; !slices.Equal(acct.logs, want) {
		t.Fatalf("security log = %v, want %v", acct.logs, want)
	}
}

// A count that cannot be read answers before anything is issued or spent, so
// the error leaves no session behind and the challenge can still be used.
func TestCompleteVerificationIssuesNoSessionWhenTheRecoveryCodesCannotBeCounted(t *testing.T) {
	acct, _ := newFakeAccount(t)
	acct.countErr = errors.New("connection reset")

	if _, err := CompleteVerification(context.Background(), acct, FactorRecoveryCode); connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("CompleteVerification with an unreadable count = %v, want internal", err)
	}
	if acct.sessionsIssued != 0 || acct.challengeUsed {
		t.Fatalf("after the refusal: %d sessions issued, challenge spent %v; want neither", acct.sessionsIssued, acct.challengeUsed)
	}
	if want := []string{"verified/failure/recovery_codes_count_failed"}; !slices.Equal(acct.audits, want) {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
	if want := []string{"failure/recovery_codes_count_failed"}; !slices.Equal(acct.logs, want) {
		t.Fatalf("security log = %v, want %v", acct.logs, want)
	}

	acct.countErr = nil
	verification, err := CompleteVerification(context.Background(), acct, FactorRecoveryCode)
	if err != nil || verification.AccessToken == nil {
		t.Fatalf("CompleteVerification once the count reads = %v, %v; want a session", verification.AccessToken, err)
	}
}

func TestVerifyKeepsTheCodeWhenTheChallengeIsSpent(t *testing.T) {
	acct, secret := newFakeAccount(t)
	codes, err := ReplaceRecoveryCodes(context.Background(), acct, nil)
	if err != nil {
		t.Fatalf("ReplaceRecoveryCodes: %v", err)
	}
	acct.challengeUsed = true

	for _, code := range []string{codes[0], currentCode(t, secret)} {
		if _, err := Verify(context.Background(), acct, code); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("Verify with a spent challenge = %v, want unauthenticated", err)
		}
	}
	if remaining, _ := RemainingRecoveryCodes(context.Background(), acct); remaining != mfa.RecoveryCodeCount {
		t.Fatalf("remaining recovery codes = %d, want %d", remaining, mfa.RecoveryCodeCount)
	}
	if acct.lastStep != 0 || acct.failures != 0 {
		t.Fatalf("after the refusals: last step %d, %d failures; want neither", acct.lastStep, acct.failures)
	}
	want := []string{"verified/failure/challenge_spent", "verified/failure/challenge_spent"}
	if !slices.Equal(acct.audits, want) {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
	if want := []string{"failure/challenge_spent", "failure/challenge_spent"}; !slices.Equal(acct.logs, want) {
		t.Fatalf("security log = %v, want %v", acct.logs, want)
	}
}

func TestDisableReleasesTheRecoveryCodes(t *testing.T) {
	acct, _ := newFakeAccount(t)
	codes, err := ReplaceRecoveryCodes(context.Background(), acct, nil)
	if err != nil {
		t.Fatalf("ReplaceRecoveryCodes: %v", err)
	}

	if err := Disable(context.Background(), acct, codes[0], notRequired); err != nil {
		t.Fatalf("Disable with a recovery code: %v", err)
	}
	if acct.totpFound || len(acct.recoveryCodes) != 0 {
		t.Fatalf("after Disable: authenticator found %v, %d recovery codes; want neither", acct.totpFound, len(acct.recoveryCodes))
	}
	if err := Disable(context.Background(), acct, codes[1], notRequired); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("Disable without an authenticator = %v, want failed_precondition", err)
	}
}

// reasonOf is the ErrorInfo reason err carries, or "" for none.
func reasonOf(err error) string {
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		return ""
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

func notRequired(context.Context) (bool, error) { return false, nil }

func required(context.Context) (bool, error) { return true, nil }

func TestDisableKeepsTheLastFactorTheAccountIsRequiredToHold(t *testing.T) {
	acct, secret := newFakeAccount(t)

	err := Disable(context.Background(), acct, currentCode(t, secret), required)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || reasonOf(err) != rpcerrors.ReasonMfaLastRequiredFactor {
		t.Fatalf("Disable of the last required factor = %v, want failed_precondition with %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
	}
	if !acct.totpFound || !acct.totp.EnabledAt.Valid {
		t.Fatal("the authenticator was taken off an account required to hold a factor")
	}
	// The refusal comes before the code is checked, so the code is still
	// good for the next step and nothing counted against the lock.
	if acct.lastStep != 0 || acct.failures != 0 {
		t.Fatalf("after the refusal: last step %d, %d failures; want the code unspent", acct.lastStep, acct.failures)
	}
	want := []string{"disabled/failure/last_required_factor"}
	if len(acct.audits) != 1 || acct.audits[0] != want[0] {
		t.Fatalf("audit entries = %v, want %v", acct.audits, want)
	}
}

func TestDisableTakesTheAuthenticatorOffWhileAPasskeyStays(t *testing.T) {
	acct, secret := newFakeAccount(t)
	acct.passkeys = 1

	if err := Disable(context.Background(), acct, currentCode(t, secret), required); err != nil {
		t.Fatalf("Disable with a passkey left: %v", err)
	}
	if acct.totpFound {
		t.Fatal("the authenticator is still there")
	}
}

func TestDisableSeesAPasskeyRemovedBeforeItCommits(t *testing.T) {
	acct, secret := newFakeAccount(t)
	acct.passkeys = 1
	acct.passkeysRemovedInTx = 1

	err := Disable(context.Background(), acct, currentCode(t, secret), required)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || reasonOf(err) != rpcerrors.ReasonMfaLastRequiredFactor {
		t.Fatalf("Disable after the last passkey went = %v, want failed_precondition with %s", err, rpcerrors.ReasonMfaLastRequiredFactor)
	}
	if !acct.totpFound {
		t.Fatal("the authenticator was taken off after the last passkey went")
	}
	if got := acct.audits[len(acct.audits)-1]; got != "disabled/failure/last_required_factor" {
		t.Fatalf("last audit entry = %q, want the refusal", got)
	}
}

func TestDisableReturnsTheRequirementsError(t *testing.T) {
	acct, secret := newFakeAccount(t)
	want := connect.NewError(connect.CodeInternal, "policy unavailable")

	err := Disable(context.Background(), acct, currentCode(t, secret), func(context.Context) (bool, error) { return false, want })
	if !errors.Is(err, want) {
		t.Fatalf("Disable with a failed requirement = %v, want %v", err, want)
	}
	if !acct.totpFound {
		t.Fatal("the authenticator was taken off when the requirement could not be read")
	}
}

// A failure to read the factors reaches the client as the generic internal
// error, never as the database's own.
func TestFactorsOfAnswersAFailedPasskeyCountAsInternal(t *testing.T) {
	acct, _ := newFakeAccount(t)
	acct.passkeysErr = errors.New("driver: connection reset")

	_, err := FactorsOf(context.Background(), acct, nil)
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("FactorsOf with a failed passkey count = %v, want internal", err)
	}
}
