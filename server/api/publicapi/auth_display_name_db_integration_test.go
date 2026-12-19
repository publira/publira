package publicapi

import (
	"context"
	"testing"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An address typed with a display name around it, as mail.ParseAddress accepts
// it, is read as the address alone by every form that takes a reader's
// address, so the request reaches the account that address names.

func TestDBRequestPasswordResetReadsTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publirav1.RequestPasswordResetRequest{
		Tenant: tenantContext(tenant),
		Email:  "Member <member@tenant-a.example.com>",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processReaderAuthRequests(t)

	if tokens := countRows(t, env, `
		SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1
	`, member.ID); tokens != 1 {
		t.Fatalf("password reset tokens = %d, want 1", tokens)
	}
}

func TestDBRequestEmailVerificationReadsTheAddressWithoutItsDisplayName(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	pending := env.PG.SeedUnverifiedEndUser(t, tenant.ID, "ENDUSERA0001", "pending@tenant-a.example.com", "Pending")

	if _, err := env.authClient().RequestEmailVerification(context.Background(), &publirav1.RequestEmailVerificationRequest{
		Tenant: tenantContext(tenant),
		Email:  "Pending <pending@tenant-a.example.com>",
	}); err != nil {
		t.Fatalf("RequestEmailVerification: %v", err)
	}
	env.processReaderAuthRequests(t)

	if tokens := countRows(t, env, `
		SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1
	`, pending.ID); tokens != 1 {
		t.Fatalf("email verification tokens = %d, want 1", tokens)
	}
}

func TestDBRequestEmailChangeReadsBothAddressesWithoutTheirDisplayNames(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	if _, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.RequestEmailChangeRequest{
		Tenant:          tenantContext(tenant),
		CurrentEmail:    "Member <member@tenant-a.example.com>",
		NewEmail:        "Moved <moved@tenant-a.example.com>",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}

	if requested := countRows(t, env, `
		SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1 AND new_email = 'moved@tenant-a.example.com'
	`, member.ID); requested != 1 {
		t.Fatalf("requests for moved@tenant-a.example.com = %d, want 1", requested)
	}
}
