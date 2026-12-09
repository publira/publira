package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Staff sign in to the console with their address in any case, including an
// account stored as it was typed.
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
