package adminapi

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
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

// The request stores the new address in the form emailaddress.Normalize
// answers, as an invitation does, and the confirmation lowercases it again for
// a request the release before recorded as typed.
func TestDBAdminConfirmEmailChangeStoresTheAddressLowercased(t *testing.T) {
	t.Parallel()

	const typed = "Moved.Admin@Tenant-A.Example.COM"
	for _, tc := range []struct {
		name     string
		recorded string
	}{
		{name: "recorded by this release"},
		{name: "recorded as typed by the release before", recorded: typed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newAdminDBEnv(t)
			tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
			client := env.authClient()

			if _, err := client.RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
				Tenant:          tenant.tenantContext(),
				CurrentEmail:    tenant.User.Email,
				NewEmail:        typed,
				CurrentPassword: testutil.SeededPassword,
			}); err != nil {
				t.Fatalf("RequestEmailChange: %v", err)
			}
			if requested := env.countRows(t, `
				SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1 AND new_email = $2
			`, tenant.User.ID, emailaddress.Normalize(typed)); requested != 1 {
				t.Fatalf("requests for %q = %d, want 1", emailaddress.Normalize(typed), requested)
			}
			if tc.recorded != "" {
				if _, err := env.PG.DB.ExecContext(context.Background(), `
					UPDATE user_email_change_tokens SET new_email = $2 WHERE user_id = $1
				`, tenant.User.ID, tc.recorded); err != nil {
					t.Fatalf("record the address as typed: %v", err)
				}
			}
			for _, event := range env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail) {
				var payload outbox.AdminEmailChangeConfirmationEmailPayload
				if err := json.Unmarshal(event.Payload, &payload); err != nil {
					t.Fatalf("decode payload: %v", err)
				}
				if _, err := client.ConfirmEmailChange(context.Background(), &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
					Tenant: tenant.tenantContext(),
					Token:  payload.Token,
				}); err != nil {
					t.Fatalf("ConfirmEmailChange: %v", err)
				}
			}

			if moved := env.countRows(t, `
				SELECT count(*) FROM users WHERE id = $1 AND email = $2
			`, tenant.User.ID, emailaddress.Normalize(typed)); moved != 1 {
				t.Fatalf("the address did not move to %q", emailaddress.Normalize(typed))
			}
		})
	}
}
