package adminapi

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seedResetLink stores a reset link for the account and returns its token.
func (e *adminDBEnv) seedResetLink(t *testing.T, account adminDBTenant) string {
	t.Helper()

	token := uuid.NewString()
	if _, err := e.PG.DB.Exec(`
		INSERT INTO user_password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.Must(uuid.NewV7()), account.Tenant.ID, account.User.ID, auth.HashToken(token), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed a password reset: %v", err)
	}
	return token
}

// seedEmailChangeLinks stores a request to move the account to newEmail and
// returns the tokens of its two links, the current address's first.
func (e *adminDBEnv) seedEmailChangeLinks(t *testing.T, account adminDBTenant, newEmail string) [2]string {
	t.Helper()

	links := [2]string{uuid.NewString(), uuid.NewString()}
	if _, err := e.PG.DB.Exec(`
		INSERT INTO user_email_change_tokens
			(id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, uuid.Must(uuid.NewV7()), account.Tenant.ID, account.User.ID, account.User.Email, newEmail,
		auth.HashToken(links[0]), auth.HashToken(links[1]), time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("seed an email change: %v", err)
	}
	return links
}

func (e *adminDBEnv) confirmResetLink(account adminDBTenant, token string) error {
	_, err := e.authClient().ConfirmPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
		Tenant:      account.tenantContext(),
		Token:       token,
		NewPassword: "a-brand-new-password",
	})
	return err
}

func (e *adminDBEnv) confirmEmailChangeLink(account adminDBTenant, token string) (*publiraadminv1.AdminAuthServiceConfirmEmailChangeResponse, error) {
	return e.authClient().ConfirmEmailChange(context.Background(), &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
		Tenant: account.tenantContext(),
		Token:  token,
	})
}

// wantCredentialChangeEntries fails the test unless audit_logs holds exactly
// want entries of action that name the account as actor and target alike,
// under role.
func (e *adminDBEnv) wantCredentialChangeEntries(t *testing.T, account adminDBTenant, action, role string, want int) {
	t.Helper()

	if got := e.countRows(t, `
		SELECT count(*) FROM audit_logs
		WHERE tenant_id = $1 AND actor_user_id = $2 AND actor_role = $3 AND action = $4
			AND target_type = 'user' AND target_id = $5 AND outcome = 'success'
	`, account.Tenant.ID, account.User.ID, role, action, account.User.PublicID); got != want {
		t.Errorf("%s entries by the account as %s = %d, want %d", action, role, got, want)
	}
}

// A change made from a mailed link carries no session, so its entry takes the
// actor and the role from the account the link was mailed for. A link followed
// again changes nothing and adds no entry.
func TestDBAdminChangesFromAMailedLinkWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	editor := adminDBTenant{Tenant: admin.Tenant, User: env.seedMember(t, admin, "TAEDITOR1", "editor@tenant-a.example.com", auth.RoleTenantEditor)}

	for _, member := range []struct {
		account adminDBTenant
		role    string
	}{
		{admin, auth.RoleTenantAdmin},
		{editor, auth.RoleTenantEditor},
	} {
		links := env.seedEmailChangeLinks(t, member.account, "moved-"+member.account.User.Email)
		pending, err := env.confirmEmailChangeLink(member.account, links[0])
		if err != nil {
			t.Fatalf("ConfirmEmailChange with the first link: %v", err)
		}
		if pending.Changed {
			t.Fatal("ConfirmEmailChange changed the address on one side alone")
		}
		env.wantCredentialChangeEntries(t, member.account, "admin_email_changed", member.role, 0)
		for range 2 {
			if _, err := env.confirmEmailChangeLink(member.account, links[1]); err != nil {
				t.Fatalf("ConfirmEmailChange with the second link: %v", err)
			}
		}
		env.wantCredentialChangeEntries(t, member.account, "admin_email_changed", member.role, 1)

		reset := env.seedResetLink(t, member.account)
		for range 2 {
			if err := env.confirmResetLink(member.account, reset); err != nil {
				t.Fatalf("ConfirmPasswordReset: %v", err)
			}
		}
		env.wantCredentialChangeEntries(t, member.account, "admin_password_reset", member.role, 1)
	}
}

func TestDBAdminChangesFromAMailedLinkRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	reset := env.seedResetLink(t, tenant)
	links := env.seedEmailChangeLinks(t, tenant, "moved@tenant-a.example.com")
	if _, err := env.confirmEmailChangeLink(tenant, links[0]); err != nil {
		t.Fatalf("ConfirmEmailChange with the first link: %v", err)
	}
	env.refuseAuditEntries(t)

	wantInternalWithoutEntry(t, "ConfirmPasswordReset", env.confirmResetLink(tenant, reset))
	_, err := env.confirmEmailChangeLink(tenant, links[1])
	wantInternalWithoutEntry(t, "ConfirmEmailChange", err)

	if _, err := env.adminLogin(t, tenant, tenant.User.Email, testutil.SeededPassword); err != nil {
		t.Errorf("Login with the address and the password from before the refused changes: %v", err)
	}
	if got := env.countRows(t, `SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1 AND completed_at IS NULL`, tenant.User.ID); got != 1 {
		t.Errorf("reset links left to use = %d, want 1", got)
	}
	if got := env.countRows(t, `SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1 AND completed_at IS NULL`, tenant.User.ID); got != 1 {
		t.Errorf("email changes left to confirm = %d, want 1", got)
	}
}

// Readers share the email change links, so one the site mailed is taken here
// too. It is no act of the staff's, and the log says nothing about it.
func TestDBAdminConfirmEmailChangeWritesNoEntryForAReader(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	reader := adminDBTenant{Tenant: tenant.Tenant, User: env.PG.SeedEndUser(t, tenant.Tenant.ID, "READER01", "reader@tenant-a.example.com", "Reader")}

	var changed bool
	for _, link := range env.seedEmailChangeLinks(t, reader, "moved@tenant-a.example.com") {
		confirmed, err := env.confirmEmailChangeLink(reader, link)
		if err != nil {
			t.Fatalf("ConfirmEmailChange: %v", err)
		}
		changed = confirmed.Changed
	}
	if !changed {
		t.Fatal("ConfirmEmailChange left the address as it was with both links followed")
	}
	if got := env.countRows(t, `SELECT count(*) FROM audit_logs WHERE tenant_id = $1`, tenant.Tenant.ID); got != 0 {
		t.Errorf("entries after a reader's change = %d, want none", got)
	}
}
