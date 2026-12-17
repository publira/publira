package adminapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// memberChangeAuditFixture is a tenant with an admin, a member to change the
// role of, a member to remove, a reader to add, and three pending invitations:
// one to send again, one to cancel, and one to accept.
type memberChangeAuditFixture struct {
	env      *adminDBEnv
	admin    adminDBTenant
	editor   testutil.TenantUser
	leaving  testutil.TenantUser
	reader   testutil.TenantUser
	resent   memberChangeAuditInvitation
	canceled memberChangeAuditInvitation
	accepted memberChangeAuditInvitation
}

// memberChangeAuditInvitation is a pending invitation and the token its link
// carries.
type memberChangeAuditInvitation struct {
	id    uuid.UUID
	email string
	token string
}

const (
	memberChangeAuditInvitee  = "invitee@member-audit.example.com"
	memberChangeAuditPassword = "the invitee's own password"
)

func newMemberChangeAuditFixture(t *testing.T) *memberChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "MBRAUDIT", "member-audit.example.com", "Member Audit", "MBRADMIN01", "admin@member-audit.example.com")
	return &memberChangeAuditFixture{
		env:      env,
		admin:    admin,
		editor:   env.seedMember(t, admin, "MBREDITOR1", "editor@member-audit.example.com", auth.RoleTenantEditor),
		leaving:  env.seedMember(t, admin, "MBRLEAVING", "leaving@member-audit.example.com", auth.RoleTenantAuditor),
		reader:   env.PG.SeedProvenEndUser(t, admin.Tenant.ID, "MBRREADER1", "reader@member-audit.example.com", "Reader To Be"),
		resent:   env.seedMemberChangeAuditInvitation(t, admin, "resent@member-audit.example.com", "member-audit-resent-token"),
		canceled: env.seedMemberChangeAuditInvitation(t, admin, "canceled@member-audit.example.com", "member-audit-canceled-token"),
		accepted: env.seedMemberChangeAuditInvitation(t, admin, "accepted@member-audit.example.com", "member-audit-accepted-token"),
	}
}

// seedMemberChangeAuditInvitation is seedAdminInvitation that answers the
// invitation's id, which sending it again and cancelling it name.
func (e *adminDBEnv) seedMemberChangeAuditInvitation(t *testing.T, tenant adminDBTenant, email, token string) memberChangeAuditInvitation {
	t.Helper()

	e.seedAdminInvitation(t, tenant, email, token)
	var id uuid.UUID
	if err := e.PG.DB.QueryRowContext(context.Background(),
		`SELECT id FROM tenant_admin_invitations WHERE tenant_id = $1 AND email = $2`, tenant.Tenant.ID, email,
	).Scan(&id); err != nil {
		t.Fatalf("read invitation of %s: %v", email, err)
	}
	return memberChangeAuditInvitation{id: id, email: email, token: token}
}

// changeAll makes each change to the staff and their invitations, and answers
// each RPC's error by its name.
func (f *memberChangeAuditFixture) changeAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.tenantMemberClient()
	errs := map[string]error{}
	_, errs["UpdateTenantMemberRole"] = client.UpdateTenantMemberRole(ctx, &publiraadminv1.UpdateTenantMemberRoleRequest{Tenant: tenant, UserId: f.editor.ID.String(), Role: auth.RoleTenantAuditor})
	_, errs["AddTenantMember"] = client.AddTenantMember(ctx, &publiraadminv1.AddTenantMemberRequest{Tenant: tenant, Email: f.reader.Email, Role: auth.RoleTenantEditor})
	_, errs["RemoveTenantMember"] = client.RemoveTenantMember(ctx, &publiraadminv1.RemoveTenantMemberRequest{Tenant: tenant, UserId: f.leaving.ID.String()})
	_, errs["CreateTenantAdminInvitation"] = client.CreateTenantAdminInvitation(ctx, &publiraadminv1.CreateTenantAdminInvitationRequest{Tenant: tenant, Email: memberChangeAuditInvitee, Role: auth.RoleTenantEditor})
	_, errs["ResendTenantAdminInvitation"] = client.ResendTenantAdminInvitation(ctx, &publiraadminv1.ResendTenantAdminInvitationRequest{Tenant: tenant, InvitationId: f.resent.id.String()})
	_, errs["CancelTenantAdminInvitation"] = client.CancelTenantAdminInvitation(ctx, &publiraadminv1.CancelTenantAdminInvitationRequest{Tenant: tenant, InvitationId: f.canceled.id.String()})
	_, errs["AcceptTenantAdminInvitation"] = f.env.authClient().AcceptTenantAdminInvitation(context.Background(), &publiraadminv1.AdminAuthServiceAcceptTenantAdminInvitationRequest{
		Tenant: tenant, Token: f.accepted.token, Name: "Invitee", Password: memberChangeAuditPassword,
	})
	return errs
}

// Every change to the staff lands its entry with nothing from the recorder.
func TestDBTenantMemberChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newMemberChangeAuditFixture(t)
	for name, err := range f.changeAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "tenant_member_role_updated", f.editor.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "tenant_member_added", f.reader.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "tenant_member_removed", f.leaving.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "tenant_admin_invited", memberChangeAuditInvitee)
	f.env.wantChangeAuditEntry(t, f.admin, "tenant_admin_invite_resent", f.resent.email)
	f.env.wantChangeAuditEntry(t, f.admin, "tenant_admin_invite_canceled", f.canceled.email)
	// The invitee accepts without a session, so the entry is filed under the
	// account the acceptance made.
	if got := f.env.countRows(t, `
		SELECT count(*) FROM audit_logs
		WHERE tenant_id = $1 AND action = 'tenant_admin_invite_accepted' AND target_id = $2 AND outcome = 'success'
			AND actor_user_id = (SELECT id FROM users WHERE tenant_id = $1 AND email = $2)
	`, f.admin.Tenant.ID, f.accepted.email); got != 1 {
		t.Errorf("tenant_admin_invite_accepted entries on %s = %d, want 1", f.accepted.email, got)
	}
}

// A change to the staff whose entry cannot be written changes nothing.
func TestDBTenantMemberChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newMemberChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.changeAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for user, want := range map[testutil.TenantUser]string{
		f.editor:  auth.RoleTenantEditor,
		f.leaving: auth.RoleTenantAuditor,
		f.reader:  "",
	} {
		if got := f.env.roleOf(t, user); got != want {
			t.Errorf("roles of %s = %q, want %q", user.PublicID, got, want)
		}
	}
	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM tenant_admin_invitations WHERE email = $1", []any{memberChangeAuditInvitee}, 0},
		{"SELECT count(*) FROM tenant_admin_invitations WHERE id = $1 AND token_hash = $2", []any{f.resent.id, auth.HashToken(f.resent.token)}, 1},
		{"SELECT count(*) FROM tenant_admin_invitations WHERE id = $1 AND canceled_at IS NULL", []any{f.canceled.id}, 1},
		{"SELECT count(*) FROM tenant_admin_invitations WHERE id = $1 AND accepted_at IS NULL", []any{f.accepted.id}, 1},
		{"SELECT count(*) FROM users WHERE email = $1", []any{f.accepted.email}, 0},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
