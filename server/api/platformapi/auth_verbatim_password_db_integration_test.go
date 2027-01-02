package platformapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// A password whose surrounding spaces are part of what the operator typed is
// stored and checked with them: the sign-in form sends it as typed, and so does
// every other form that asks for it. The current password an address change
// asks for is compared as typed too.
func TestDBConfirmPasswordResetKeepsThePasswordAsTyped(t *testing.T) {
	t.Parallel()

	const spacedPassword = "  correct horse battery staple  "
	trimmed := strings.TrimSpace(spacedPassword)
	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	if _, err := authClient.RequestPasswordReset(ctx, &publiraplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)
	resetToken := platformOutboxToken(t, pg, outbox.EventTypePlatformPasswordResetEmail, "")

	// A password the account may not be given is refused and leaves the link unspent.
	for _, tc := range []struct {
		password string
		reason   string
	}{
		{password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: operator.Email, reason: rpcerrors.FieldReasonPasswordTooCommon},
	} {
		_, err := authClient.ConfirmPasswordReset(ctx, &publiraplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
			Token:       resetToken,
			NewPassword: tc.password,
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", tc.reason)
	}

	if _, err := authClient.ConfirmPasswordReset(ctx, &publiraplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       resetToken,
		NewPassword: spacedPassword,
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset: %v", err)
	}

	login, err := authClient.Login(ctx, &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: spacedPassword,
	})
	if err != nil {
		t.Fatalf("Login with the password as typed: %v", err)
	}
	_, err = authClient.Login(ctx, &publiraplatformv1.PlatformAuthServiceLoginRequest{
		Email:    operator.Email,
		Password: trimmed,
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the password trimmed code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}

	_, err = authClient.RequestEmailChange(testutil.WithBearer(ctx, login.AccessToken.GetToken()), &publiraplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
		CurrentEmail:    operator.Email,
		NewEmail:        "moved@example.com",
		CurrentPassword: trimmed,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("RequestEmailChange with the current password trimmed code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertFieldViolation(t, err, "current_password")
}
