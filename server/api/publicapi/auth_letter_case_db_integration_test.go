package publicapi

import (
	"context"
	"testing"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An address names one account however its letters are cased: every form that
// takes one matches it in any case. These cases drive the forms against a
// real database.

// A reader signs in with their address in any case, including an account
// stored as it was typed at sign-up.
func TestDBLoginMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	lowered := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "john@tenant-a.example.com", "John")
	asTyped := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "Jane.Doe@Tenant-A.example.com", "Jane")
	// Two accounts holding one address in two cases, as the release before can
	// still write them while an upgrade replaces it: the older one lowercased.
	twinOlder := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0003", "twin@tenant-a.example.com", "Twin")
	twinNewer := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0004", "Twin@tenant-a.example.com", "Twin")
	client := env.authClient()

	for _, tc := range []struct {
		name     string
		email    string
		publicID string
	}{
		{name: "stored lowercased, typed in capitals", email: "JOHN@Tenant-A.Example.COM", publicID: lowered.PublicID},
		{name: "stored lowercased, typed with space around it", email: " john@tenant-a.example.com ", publicID: lowered.PublicID},
		{name: "stored as typed, typed lowercased", email: "jane.doe@tenant-a.example.com", publicID: asTyped.PublicID},
		{name: "stored as typed, typed as stored", email: asTyped.Email, publicID: asTyped.PublicID},
		{name: "two cases stored, typed as the newer one", email: "Twin@tenant-a.example.com", publicID: twinNewer.PublicID},
		{name: "two cases stored, typed as the older one", email: "twin@tenant-a.example.com", publicID: twinOlder.PublicID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			login, err := client.Login(context.Background(), &publirav1.LoginRequest{
				Tenant:   tenantContext(tenant),
				Email:    tc.email,
				Password: testutil.SeededPassword,
			})
			if err != nil {
				t.Fatalf("Login %q: %v", tc.email, err)
			}
			if login.User.PublicId != tc.publicID {
				t.Fatalf("Login %q signed in to %q, want %q", tc.email, login.User.PublicId, tc.publicID)
			}
		})
	}
}

// A second sign-up with the address in another case is answered as a
// registered address rather than opening a second account.
func TestDBCreateUserOpensOneAccountForAnAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	for _, email := range []string{"John.Doe@Tenant-A.Example.COM", "john.doe@tenant-a.example.com"} {
		if _, err := env.authClient().CreateUser(context.Background(), &publirav1.CreateUserRequest{
			Tenant:   tenantContext(tenant),
			Name:     "John",
			Email:    email,
			Password: "a-reader-password",
		}); err != nil {
			t.Fatalf("CreateUser %s: %v", email, err)
		}
	}
	env.processReaderAuthRequests(t)

	if accounts := countRows(t, env, `SELECT count(*) FROM users WHERE tenant_id = $1`, tenant.ID); accounts != 1 {
		t.Fatalf("accounts = %d, want one for both spellings", accounts)
	}
}

// A password reset asked for in another case reaches the account, so a reader
// who does not remember how they typed their address can still get back in.
func TestDBRequestPasswordResetMatchesTheAddressInAnyLetterCase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	if _, err := env.authClient().RequestPasswordReset(context.Background(), &publirav1.RequestPasswordResetRequest{
		Tenant: tenantContext(tenant),
		Email:  "Member@Tenant-A.Example.com",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processReaderAuthRequests(t)

	if tokens := countRows(t, env, `
		SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1
	`, member.ID.String()); tokens != 1 {
		t.Fatalf("password reset tokens = %d, want 1", tokens)
	}
}
