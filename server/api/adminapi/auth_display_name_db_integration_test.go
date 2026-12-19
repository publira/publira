package adminapi

import (
	"context"
	"testing"

	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
)

// A password reset asked for with a display name around the address, as
// mail.ParseAddress accepts it, reaches the account the address names.
func TestDBAdminRequestPasswordResetReadsTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  "Admin <admin@tenant-a.example.com>",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processPasswordResetRequests(t)

	if events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail); len(events) != 1 {
		t.Fatalf("pending admin_password_reset_email events = %d, want 1", len(events))
	}
}
