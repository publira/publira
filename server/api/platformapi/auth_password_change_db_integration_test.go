package platformapi

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func passwordChangeClient(ts *httptest.Server) publiraplatformv1connect.PlatformAuthServiceClient {
	return publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
}

func changePassword(ts *httptest.Server, operator testutil.PlatformOperator, current, next string) (*publiraplatformv1.PlatformAuthServiceChangePasswordResponse, error) {
	return passwordChangeClient(ts).ChangePassword(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publiraplatformv1.PlatformAuthServiceChangePasswordRequest{
		CurrentPassword: current,
		NewPassword:     next,
	})
}

// requirePasswordUnchanged confirms a refused change ended no session,
// reported nothing, and left the seeded password signing in.
func requirePasswordUnchanged(t *testing.T, ts *httptest.Server, pg *testutil.PostgresEnv, operator testutil.PlatformOperator) {
	t.Helper()

	client := passwordChangeClient(ts)
	if _, err := client.GetMe(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publiraplatformv1.PlatformAuthServiceGetMeRequest{}); err != nil {
		t.Fatalf("GetMe after a refused change: %v", err)
	}
	if _, err := client.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{Email: operator.Email, Password: testutil.SeededPassword}); err != nil {
		t.Fatalf("Login with the password a refused change left: %v", err)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordChangedNoticeEmail); got != 0 {
		t.Fatalf("queued password changed notices = %d, want none", got)
	}
}

// The change ends every session of the operator, the one it was made on
// included, and hands back the session that replaces that one.
func TestDBChangePasswordKeepsTheCallerSignedInAndEndsTheOtherSessions(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	client := passwordChangeClient(ts)
	before := map[string]string{"calling": issueDBIntegrationToken(operator), "other device's": issueDBIntegrationToken(operator)}

	const newPassword = "a-brand-new-password"
	changed, err := changePassword(ts, operator, testutil.SeededPassword, newPassword)
	if err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}

	me, err := client.GetMe(testutil.WithBearer(context.Background(), changed.GetAccessToken().GetToken()), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
	if err != nil {
		t.Fatalf("GetMe with the replacement session: %v", err)
	}
	if me.GetUser().GetPublicId() != operator.PublicID {
		t.Fatalf("the replacement session signs in %v, want %s", me.GetUser(), operator.PublicID)
	}
	for name, token := range before {
		_, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publiraplatformv1.PlatformAuthServiceGetMeRequest{})
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("GetMe with the %s session from before the change code = %v, want unauthenticated (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	if _, err := client.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{Email: operator.Email, Password: newPassword}); err != nil {
		t.Fatalf("Login with the new password: %v", err)
	}
	if _, err := client.Login(context.Background(), &publiraplatformv1.PlatformAuthServiceLoginRequest{Email: operator.Email, Password: testutil.SeededPassword}); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the old password code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordChangedNoticeEmail); got != 1 {
		t.Fatalf("queued password changed notices = %d, want 1", got)
	}
}

func TestDBChangePasswordRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	const link = "a-link-mailed-before-the-change"
	if _, err := pg.DB.Exec(`
		INSERT INTO platform_user_password_reset_tokens (id, platform_user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4)
	`, uuid.Must(uuid.NewV7()), operator.ID, auth.HashToken(link), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed a password reset: %v", err)
	}

	if _, err := changePassword(ts, operator, testutil.SeededPassword, "a-brand-new-password"); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	_, err := passwordChangeClient(ts).ConfirmPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       link,
		NewPassword: "a-password-from-the-old-link",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with the link mailed before the change code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

// A wrong current password is a refused field rather than an ended session, so
// the console does not sign its operator out for a typo.
func TestDBChangePasswordRejectsAWrongCurrentPassword(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")

	_, err := changePassword(ts, operator, "not-the-password", "a-brand-new-password")
	testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "current_password", "")
	requirePasswordUnchanged(t, ts, pg, operator)
}

func TestDBChangePasswordRejectsANewPasswordItCannotTake(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")

	for _, refused := range []struct{ password, reason string }{
		{password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: operator.Email, reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: testutil.SeededPassword},
	} {
		_, err := changePassword(ts, operator, testutil.SeededPassword, refused.password)
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", refused.reason)
	}
	requirePasswordUnchanged(t, ts, pg, operator)
}

// The guesses are counted with the ones made through the console's other
// password forms, and past the limit the right password is refused too.
func TestDBChangePasswordRefusesPastThePasswordAllowance(t *testing.T) {
	t.Parallel()

	ts, pg, operator := newStepUpLimitedServer(t, 2)

	if err := tryEmailChange(t, ts, operator, "not-the-password"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("the first guess, through RequestEmailChange, code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := changePassword(ts, operator, "not-the-password", "a-brand-new-password"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("the second guess, through ChangePassword, code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := changePassword(ts, operator, testutil.SeededPassword, "a-brand-new-password"); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the right password past the limit code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	requirePasswordUnchanged(t, ts, pg, operator)
}

// The entry lands with nothing from the recorder.
func TestDBChangePasswordWritesItsAuditEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)

	if _, err := changePassword(env.mfa.server, env.superAdmin, testutil.SeededPassword, "a-brand-new-password"); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	if got := countRows(t, env.pg, `
		SELECT count(*) FROM platform_audit_logs
		WHERE actor_platform_user_id = $1 AND action = 'operator_password_changed' AND outcome = 'success'
			AND target_type = 'operator' AND target_id = $2
	`, env.superAdmin.ID, env.superAdmin.ID.String()); got != 1 {
		t.Fatalf("operator_password_changed entries = %d, want 1", got)
	}
}

// A change whose entry cannot be written leaves the old password in place.
func TestDBChangePasswordRollsBackWhenItsAuditEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)
	env.refuseAuditEntries(t)

	_, err := changePassword(env.mfa.server, env.superAdmin, testutil.SeededPassword, "a-brand-new-password")
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("ChangePassword code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	requirePasswordUnchanged(t, env.mfa.server, env.pg, env.superAdmin)
}
