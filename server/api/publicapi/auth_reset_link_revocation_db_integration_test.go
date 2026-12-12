package publicapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A reset link speaks for the address it was mailed to and for the password it
// would replace. Once either changes, a link mailed before the change no longer
// resets anything.

// assertResetLinkRefused confirms the link is turned away and leaves the
// account signing in with password at email.
func assertResetLinkRefused(t *testing.T, env *publicDBEnv, tenant testutil.Tenant, link, email, password string) {
	t.Helper()

	client := env.authClient()
	_, err := client.ConfirmPasswordReset(context.Background(), &publirav1.ConfirmPasswordResetRequest{
		Tenant:      tenantContext(tenant),
		Token:       link,
		NewPassword: "a-password-from-the-old-link",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with the link mailed before the change code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.Login(context.Background(), &publirav1.LoginRequest{
		Tenant:   tenantContext(tenant),
		Email:    email,
		Password: password,
	}); err != nil {
		t.Fatalf("Login with the password the link did not replace: %v", err)
	}
}

func TestDBConfirmEmailChangeRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, member.Email)

	const moved = "moved@tenant-a.example.com"
	if _, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.RequestEmailChangeRequest{
		Tenant:          tenantContext(tenant),
		CurrentEmail:    member.Email,
		NewEmail:        moved,
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	confirmEveryEmailChangeLink(t, env, tenant)

	assertResetLinkRefused(t, env, tenant, link, moved, testutil.SeededPassword)
}

func TestDBChangePasswordRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	link := requestReaderResetLink(t, env, tenant, member.Email)

	const newPassword = "a-brand-new-password"
	if _, err := env.authClient().ChangePassword(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.ChangePasswordRequest{
		Tenant:          tenantContext(tenant),
		CurrentPassword: testutil.SeededPassword,
		NewPassword:     newPassword,
	}); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}

	assertResetLinkRefused(t, env, tenant, link, member.Email, newPassword)
}
