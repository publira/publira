package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The console's password reset form takes an address from anyone who can reach
// it, so the mail behind it is bounded like the storefront's.
func TestDBAdminRequestPasswordResetStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	requestReset := func() error {
		_, err := env.authClient().RequestPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
			Tenant: tenant.tenantContext(),
			Email:  tenant.User.Email,
		})
		return err
	}

	if err := requestReset(); err != nil {
		t.Fatalf("the first RequestPasswordReset: %v", err)
	}
	if err := requestReset(); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second RequestPasswordReset code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}

	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetRequest)
	if len(events) != 1 {
		t.Fatalf("recorded admin_password_reset_request events = %d, want the one the allowance paid for", len(events))
	}
}

// The address a member of staff wants to move to is one nobody has confirmed,
// so the mail it receives is bounded like any other, session or no session.
func TestDBAdminRequestEmailChangeStopsAtTheLimit(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	requestChange := func() (*connect.CallInfo, error) {
		ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), tenant.token()))
		_, err := env.authClient().RequestEmailChange(ctx, &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
			Tenant:          tenant.tenantContext(),
			CurrentEmail:    tenant.User.Email,
			NewEmail:        "moved@tenant-a.example.com",
			CurrentPassword: testutil.SeededPassword,
		})
		return call, err
	}

	if _, err := requestChange(); err != nil {
		t.Fatalf("the first RequestEmailChange: %v", err)
	}
	call, err := requestChange()
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second RequestEmailChange code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	if call.ResponseHeader().Get("Retry-After") == "" {
		t.Fatal("the second RequestEmailChange carries no Retry-After")
	}

	// One request queues both halves of the confirmation, so the pair that is
	// there is the one the allowance paid for.
	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail)
	if len(events) != 2 {
		t.Fatalf("queued confirmation mails = %d, want the two the allowance paid for", len(events))
	}
}

// A member of staff naming an address that already has an account is told so
// and mailed nothing, however often they ask, so none of those requests may
// spend the allowance of the account they named: its owner would be the one
// left without their own mail.
func TestDBAdminRequestEmailChangeDoesNotSpendTheAllowanceOfAnAddressItRefuses(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "TAUSER02", "other@tenant-a.example.com", "Other Admin")

	for attempt := 1; attempt <= 3; attempt++ {
		_, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
			Tenant:          tenant.tenantContext(),
			CurrentEmail:    tenant.User.Email,
			NewEmail:        other.Email,
			CurrentPassword: testutil.SeededPassword,
		})
		if connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatalf("RequestEmailChange %d to a registered address code = %v, want already_exists (err=%v)", attempt, connect.CodeOf(err), err)
		}
	}

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  other.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset for the address that was named: %v", err)
	}
	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetRequest)
	if len(events) != 1 {
		t.Fatalf("recorded admin_password_reset_request events = %d, want the one its owner asked for", len(events))
	}
}
