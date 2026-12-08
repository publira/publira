package adminapi

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Staff sign in to the console with their address in any case, including an
// account the release before stored as it was typed.
func TestDBAdminLoginMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	asTyped := env.PG.SeedTenantAdmin(t, tenant.Tenant.ID, "TAUSER02", "Editor.In.Chief@Tenant-A.example.com", "Editor")
	client := env.authClient()

	for _, tc := range []struct {
		name     string
		email    string
		publicID string
	}{
		{name: "stored lowercased, typed in capitals", email: "ADMIN@Tenant-A.Example.COM", publicID: tenant.User.PublicID},
		{name: "stored as typed, typed lowercased", email: "editor.in.chief@tenant-a.example.com", publicID: asTyped.PublicID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			loggedIn, err := client.Login(context.Background(), &publiraadminv1.AdminAuthServiceLoginRequest{
				Tenant:   tenant.tenantContext(),
				Email:    tc.email,
				Password: testutil.SeededPassword,
			})
			if err != nil {
				t.Fatalf("Login %q: %v", tc.email, err)
			}
			if loggedIn.User.PublicId != tc.publicID {
				t.Fatalf("Login %q signed in to %q, want %q", tc.email, loggedIn.User.PublicId, tc.publicID)
			}
		})
	}
}

// An invitation is keyed on the address lowercased, and the account its
// acceptance opens is stored under that form: the one a reader's sign-up and
// an operator's creation store for the same input.
func TestDBAnInvitationStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := context.Background()

	if _, err := env.tenantMemberClient().CreateTenantAdminInvitation(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.CreateTenantAdminInvitationRequest{
		Tenant: tenant.tenantContext(), Email: "John.Doe@Tenant-A.Example.COM",
	}); err != nil {
		t.Fatalf("CreateTenantAdminInvitation: %v", err)
	}
	if count := env.countRows(t, `
		SELECT count(*) FROM tenant_admin_invitations WHERE tenant_id = $1 AND email = 'john.doe@tenant-a.example.com'
	`, tenant.Tenant.ID); count != 1 {
		t.Fatal("the invitation was not keyed on the lowercased address")
	}

	var payload []byte
	if err := env.PG.DB.QueryRowContext(ctx, `
		SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = $2
	`, tenant.Tenant.ID, outbox.EventTypeTenantAdminInvitationEmail).Scan(&payload); err != nil {
		t.Fatalf("load the invitation mail: %v", err)
	}
	var body outbox.TenantAdminInvitationPayload
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode the invitation mail: %v", err)
	}
	if _, err := env.authClient().AcceptTenantAdminInvitation(ctx, &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
		Tenant:   tenant.tenantContext(),
		Token:    body.Token,
		Name:     "John",
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("AcceptTenantAdminInvitation: %v", err)
	}
	if count := env.countRows(t, `
		SELECT count(*) FROM users WHERE tenant_id = $1 AND email = 'john.doe@tenant-a.example.com'
	`, tenant.Tenant.ID); count != 1 {
		t.Fatal("the account the invitation opened was not stored under the lowercased address")
	}
}
