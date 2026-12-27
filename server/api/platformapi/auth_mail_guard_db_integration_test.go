package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// The platform console's password reset form belongs to no tenant, and takes an
// address from anyone who can reach it, so the mail behind it is bounded the
// same way a storefront's is.
func TestDBPlatformRequestPasswordResetStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	requestReset := func() error {
		_, err := authClient.RequestPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
			Email: operator.Email,
		})
		return err
	}

	if err := requestReset(); err != nil {
		t.Fatalf("the first RequestPasswordReset: %v", err)
	}
	if err := requestReset(); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second RequestPasswordReset code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}

	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordResetRequest); got != 1 {
		t.Fatalf("recorded reset requests = %d, want the one the allowance paid for", got)
	}
}

// The address an operator wants to move to is one nobody has confirmed, so the
// mail it receives is bounded like any other, session or no session.
func TestDBPlatformRequestEmailChangeStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	requestChange := func() (*connect.CallInfo, error) {
		ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)))
		_, err := authClient.RequestEmailChange(ctx, &publiraplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
			CurrentEmail:    operator.Email,
			NewEmail:        "moved@example.com",
			CurrentPassword: testutil.SeededPassword,
		})
		return call, err
	}

	if _, err := requestChange(); err != nil {
		t.Fatalf("the first RequestEmailChange: %v", err)
	}
	call, err := requestChange()
	requireRateLimited(t, "the second RequestEmailChange", call, err)

	// One request queues both halves of the confirmation, so the pair that is
	// there is the one the allowance paid for.
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformEmailChangeConfirmationEmail); got != 2 {
		t.Fatalf("queued confirmation mails = %d, want the two the allowance paid for", got)
	}
}

// An operator naming an address that already has an account is told so and
// mailed nothing, however often they ask, so none of those requests may spend
// the allowance of the account they named: its owner would be the one left
// without their own mail.
func TestDBPlatformRequestEmailChangeDoesNotSpendTheAllowanceOfAnAddressItRefuses(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	other := pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	authClient := publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	for attempt := 1; attempt <= 3; attempt++ {
		_, err := authClient.RequestEmailChange(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publiraplatformv1.PlatformAuthServiceRequestEmailChangeRequest{
			CurrentEmail:    operator.Email,
			NewEmail:        other.Email,
			CurrentPassword: testutil.SeededPassword,
		})
		if connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatalf("RequestEmailChange %d to a registered address code = %v, want already_exists (err=%v)", attempt, connect.CodeOf(err), err)
		}
	}

	if _, err := authClient.RequestPasswordReset(context.Background(), &publiraplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: other.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset for the address that was named: %v", err)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordResetRequest); got != 1 {
		t.Fatalf("recorded reset requests = %d, want the one its owner asked for", got)
	}
}
