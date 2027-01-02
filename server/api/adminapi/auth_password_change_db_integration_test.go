package adminapi

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) changePassword(tenant adminDBTenant, current, next string) (*publiraadminv1.AdminAuthServiceChangePasswordResponse, error) {
	return e.authClient().ChangePassword(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceChangePasswordRequest{
		Tenant:          tenant.tenantContext(),
		CurrentPassword: current,
		NewPassword:     next,
	})
}

// requirePasswordUnchanged confirms a refused change ended no session,
// reported nothing, and left the seeded password signing in.
func (e *adminDBEnv) requirePasswordUnchanged(t *testing.T, tenant adminDBTenant) {
	t.Helper()

	if _, err := e.authClient().GetMe(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()}); err != nil {
		t.Fatalf("GetMe after a refused change: %v", err)
	}
	if _, err := e.adminLogin(t, tenant, tenant.User.Email, testutil.SeededPassword); err != nil {
		t.Fatalf("Login with the password a refused change left: %v", err)
	}
	if notices := e.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordChangedNoticeEmail); len(notices) != 0 {
		t.Fatalf("queued password changed notices = %d, want none", len(notices))
	}
}

// The change ends every session of the account, the one it was made on
// included, and hands back the session that replaces that one.
func TestDBAdminChangePasswordKeepsTheCallerSignedInAndEndsTheOtherSessions(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()
	before := map[string]string{"calling": tenant.token(), "other device's": tenant.token()}

	const newPassword = "a-brand-new-password"
	changed, err := env.changePassword(tenant, testutil.SeededPassword, newPassword)
	if err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}

	me, err := client.GetMe(testutil.WithBearer(context.Background(), changed.GetAccessToken().GetToken()), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetMe with the replacement session: %v", err)
	}
	if me.GetUser().GetPublicId() != tenant.User.PublicID || me.GetUser().GetRole() != auth.RoleTenantAdmin {
		t.Fatalf("the replacement session signs in %v, want %s as a tenant_admin", me.GetUser(), tenant.User.PublicID)
	}
	for name, token := range before {
		_, err := client.GetMe(testutil.WithBearer(context.Background(), token), &publiraadminv1.AdminAuthServiceGetMeRequest{Tenant: tenant.tenantContext()})
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("GetMe with the %s session from before the change code = %v, want unauthenticated (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	if _, err := env.adminLogin(t, tenant, tenant.User.Email, newPassword); err != nil {
		t.Fatalf("Login with the new password: %v", err)
	}
	if _, err := env.adminLogin(t, tenant, tenant.User.Email, testutil.SeededPassword); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login with the old password code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if notices := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordChangedNoticeEmail); len(notices) != 1 {
		t.Fatalf("queued password changed notices = %d, want 1", len(notices))
	}
}

func TestDBAdminChangePasswordRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	const link = "a-link-mailed-before-the-change"
	if _, err := env.PG.DB.Exec(`
		INSERT INTO user_password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.Must(uuid.NewV7()), tenant.Tenant.ID, tenant.User.ID, auth.HashToken(link), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed a password reset: %v", err)
	}

	if _, err := env.changePassword(tenant, testutil.SeededPassword, "a-brand-new-password"); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	_, err := env.authClient().ConfirmPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
		Tenant:      tenant.tenantContext(),
		Token:       link,
		NewPassword: "a-password-from-the-old-link",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with the link mailed before the change code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

// A wrong current password is a refused field rather than an ended session, so
// the console does not sign its user out for a typo.
func TestDBAdminChangePasswordRejectsAWrongCurrentPassword(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := env.changePassword(tenant, "not-the-password", "a-brand-new-password")
	testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "current_password", "")
	env.requirePasswordUnchanged(t, tenant)
}

func TestDBAdminChangePasswordRejectsANewPasswordItCannotTake(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	for _, refused := range []struct{ password, reason string }{
		{password: strings.Repeat("a", auth.MinPasswordLength-1), reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: tenant.User.Email, reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: testutil.SeededPassword},
	} {
		_, err := env.changePassword(tenant, testutil.SeededPassword, refused.password)
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "new_password", refused.reason)
	}
	env.requirePasswordUnchanged(t, tenant)
}

// The guesses are counted with the ones made through the console's other
// password forms, and past the limit the right password is refused too.
func TestDBAdminChangePasswordRefusesPastThePasswordAllowance(t *testing.T) {
	t.Parallel()

	env := newStepUpLimitedEnv(t, 2)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	if err := tryEmailChange(t, env, tenant, "not-the-password"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("the first guess, through RequestEmailChange, code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := env.changePassword(tenant, "not-the-password", "a-brand-new-password"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("the second guess, through ChangePassword, code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := env.changePassword(tenant, testutil.SeededPassword, "a-brand-new-password"); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the right password past the limit code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	env.requirePasswordUnchanged(t, tenant)
}

// The entry lands with nothing from the recorder.
func TestDBAdminChangePasswordWritesItsAuditEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	if _, err := env.changePassword(tenant, testutil.SeededPassword, "a-brand-new-password"); err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	env.wantChangeAuditEntry(t, tenant, "admin_password_changed", tenant.User.PublicID)
}

// A change whose entry cannot be written leaves the old password in place.
func TestDBAdminChangePasswordRollsBackWhenItsAuditEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	env.refuseAuditEntries(t)

	_, err := env.changePassword(tenant, testutil.SeededPassword, "a-brand-new-password")
	wantInternalWithoutEntry(t, "ChangePassword", err)
	env.requirePasswordUnchanged(t, tenant)
}
