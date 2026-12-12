package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// newStepUpEnv is newOperatorMfaEnv signed in as a platform_super_admin, the
// role every operator management RPC requires.
func newStepUpEnv(t *testing.T) *operatorMfaEnv {
	t.Helper()

	env := newOperatorMfaEnv(t)
	env.operator = env.pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	return env
}

// reauthenticate answers the step-up token the session sessionToken names
// earns with req's proof.
func reauthenticate(t *testing.T, env *operatorMfaEnv, sessionToken string, req *publirasplatformv1.PlatformAuthServiceReauthenticateRequest) (string, error) {
	t.Helper()

	resp, err := env.auth.Reauthenticate(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		return "", err
	}
	if resp.GetStepUpToken().GetToken() == "" || resp.GetStepUpToken().GetExpiresAt() == "" {
		t.Fatalf("Reauthenticate = %+v, want a token and its expiry", resp)
	}
	return resp.GetStepUpToken().GetToken(), nil
}

// createOperatorSteppedUp is CreateOperator, one of the RPCs that ask for a
// step-up, on sessionToken with stepUp in the step-up header when it is set.
func createOperatorSteppedUp(env *operatorMfaEnv, sessionToken, stepUp, email string) error {
	ctx := testutil.WithBearer(context.Background(), sessionToken)
	if stepUp != "" {
		ctx = testutil.WithRequestHeader(ctx, StepUpHeader, stepUp)
	}
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	_, err := client.CreateOperator(ctx, &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: email,
		Role:  auth.RolePlatformOperator,
	})
	return err
}

func assertReauthenticationRequired(t *testing.T, err error, what string) {
	t.Helper()
	if connect.CodeOf(err) != connect.CodePermissionDenied || mfaErrorReason(t, err) != rpcerrors.ReasonReauthenticationRequired {
		t.Fatalf("%s = %v, want permission_denied with %s", what, err, rpcerrors.ReasonReauthenticationRequired)
	}
}

// The password earns a step-up token that admits the operations asking for one
// beside the session it was earned on, and beside no other session of the
// same operator, nor once that session has signed out.
func TestDBReauthenticateWithThePasswordAdmitsItsOwnSession(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	session, otherSession := issueDBIntegrationToken(env.operator), issueDBIntegrationToken(env.operator)

	_, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Password: "not-the-password"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Reauthenticate with a wrong password = %v, want invalid_argument", err)
	}
	stepUp, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Password: testutil.SeededPassword})
	if err != nil {
		t.Fatalf("Reauthenticate with the password: %v", err)
	}

	if err := createOperatorSteppedUp(env, session, stepUp, "first@example.com"); err != nil {
		t.Fatalf("CreateOperator beside the session the step-up was earned on: %v", err)
	}
	assertReauthenticationRequired(t, createOperatorSteppedUp(env, otherSession, stepUp, "second@example.com"), "CreateOperator beside another session of the operator")
	assertReauthenticationRequired(t, createOperatorSteppedUp(env, session, otherSession, "third@example.com"), "CreateOperator with a session token as the step-up")
	assertReauthenticationRequired(t, createOperatorSteppedUp(env, session, "not-a-token", "fourth@example.com"), "CreateOperator with a malformed step-up")

	if _, err := env.auth.Logout(testutil.WithBearer(context.Background(), session), &publirasplatformv1.PlatformAuthServiceLogoutRequest{}); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	if err := createOperatorSteppedUp(env, session, stepUp, "fifth@example.com"); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("CreateOperator on a signed-out session with its step-up = %v, want unauthenticated", err)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_users WHERE email IN ('first@example.com', 'second@example.com', 'third@example.com', 'fourth@example.com', 'fifth@example.com')"); got != 1 {
		t.Fatalf("operators created = %d, want only the one the admitted request created", got)
	}

	for outcome, reason := range map[string]string{"failure": "invalid_password", "success": "password"} {
		if got := countRows(t, env.pg,
			"SELECT count(*) FROM platform_audit_logs WHERE actor_platform_user_id = $1 AND action = $2 AND outcome = $3 AND reason = $4",
			env.operator.ID, auditActionReauthenticated, outcome, reason); got != 1 {
			t.Fatalf("%s re-authentications by %s in the audit trail = %d, want 1", outcome, reason, got)
		}
	}
}

// An operator who holds an authenticator re-authenticates with a code from it,
// or with a recovery code, and one who holds none has no code to answer with.
func TestDBReauthenticateTakesACode(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	session := issueDBIntegrationToken(env.operator)

	_, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Code: "123456"})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("Reauthenticate with a code for an operator without an authenticator = %v, want failed_precondition", err)
	}

	secret, recoveryCodes := env.enroll(t)
	if _, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{
		Password: testutil.SeededPassword,
		Code:     operatorMfaCode(t, secret, 1),
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Reauthenticate with a password and a code = %v, want invalid_argument", err)
	}
	if _, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Reauthenticate with no proof = %v, want invalid_argument", err)
	}
	if _, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Code: "000000"}); mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("Reauthenticate with a wrong code = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}

	stepUp, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Code: operatorMfaCode(t, secret, 1)})
	if err != nil {
		t.Fatalf("Reauthenticate with a code: %v", err)
	}
	if err := createOperatorSteppedUp(env, session, stepUp, "by-code@example.com"); err != nil {
		t.Fatalf("CreateOperator beside a step-up earned with a code: %v", err)
	}
	if _, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Code: recoveryCodes[0]}); err != nil {
		t.Fatalf("Reauthenticate with a recovery code: %v", err)
	}
	if _, err := reauthenticate(t, env, session, &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Code: recoveryCodes[0]}); mfaErrorReason(t, err) != rpcerrors.ReasonMfaInvalidCode {
		t.Fatalf("Reauthenticate with a recovery code already spent = %v, want %s", err, rpcerrors.ReasonMfaInvalidCode)
	}

	for reason, want := range map[string]int{"totp": 1, "recovery_code": 1} {
		if got := countRows(t, env.pg,
			"SELECT count(*) FROM platform_audit_logs WHERE actor_platform_user_id = $1 AND action = $2 AND outcome = 'success' AND reason = $3",
			env.operator.ID, auditActionReauthenticated, reason); got != want {
			t.Fatalf("re-authentications by %s in the audit trail = %d, want %d", reason, got, want)
		}
	}
}

// A password tried here spends the allowance every step-up password check
// spends, so re-authenticating buys a guesser no attempts of its own.
func TestDBReauthenticateSharesTheStepUpPasswordAllowance(t *testing.T) {
	t.Parallel()

	ts, _, operator := newStepUpLimitedServer(t, 1)
	client := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	reauthenticateWith := func(password string) error {
		_, err := client.Reauthenticate(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.PlatformAuthServiceReauthenticateRequest{Password: password})
		return err
	}

	if err := reauthenticateWith("not-the-password"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Reauthenticate with a wrong password = %v, want invalid_argument", err)
	}
	if err := tryEmailChange(t, ts, operator, testutil.SeededPassword); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("RequestEmailChange with the right password past the shared limit = %v, want resource_exhausted", err)
	}
	if err := reauthenticateWith(testutil.SeededPassword); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("Reauthenticate with the right password past the limit = %v, want resource_exhausted", err)
	}
}

// A role the operation does not admit is refused for its role, not asked to
// re-authenticate for an operation it could not make anyway.
func TestDBStepUpLeavesAWeakerRoleToTheHandler(t *testing.T) {
	t.Parallel()

	env := newOperatorMfaEnv(t)
	err := createOperatorSteppedUp(env, issueDBIntegrationToken(env.operator), "not-a-token", "new@example.com")
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("CreateOperator as a platform_operator = %v, want permission_denied", err)
	}
	if reason := mfaErrorReason(t, err); reason == rpcerrors.ReasonReauthenticationRequired {
		t.Fatal("CreateOperator as a platform_operator asked for a re-authentication, want the role's refusal")
	}
}

// A session alone, however fresh, does not admit an operation that asks for a
// re-authentication, and the operation changes nothing.
func TestDBStepUpProceduresRefuseASessionAlone(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(sessionOnlyClient(env.server), env.server.URL)))

	_, err := client.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(env.operator)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new@example.com",
		Role:  auth.RolePlatformOperator,
	})
	assertReauthenticationRequired(t, err, "CreateOperator on a session alone")
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_users WHERE email = 'new@example.com'"); got != 0 {
		t.Fatalf("operators created = %d, want none", got)
	}
}
