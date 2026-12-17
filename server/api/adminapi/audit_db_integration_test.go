package adminapi

import (
	"context"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// TestDBSeriesCreateWritesTenantAuditLog guards the RLS side of audit logging:
// audit_logs is tenant-isolated, so an entry written through a connection that
// carries no app.current_tenant_id is refused by the policy and the event
// disappears with only a log line. Recording has to go through the request's
// tenant-scoped connection, which sqlmock cannot show.
func TestDBSeriesCreateWritesTenantAuditLog(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	created, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: tenant.tenantContext(),
		Title:  "Audited Series",
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}

	if count := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2 AND target_id = $3",
		tenant.Tenant.ID, "series_created", created.Series.PublicId,
	); count != 1 {
		t.Fatalf("series_created audit rows = %d, want 1", count)
	}

	listed, err := env.auditClient().ListAuditLogs(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListAuditLogsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(listed.AuditLogs) != 1 {
		t.Fatalf("audit log count = %d, want 1", len(listed.AuditLogs))
	}
	entry := listed.AuditLogs[0]
	if entry.Action != "series_created" || entry.TargetId != created.Series.PublicId {
		t.Fatalf("audit entry = %+v, want series_created for %s", entry, created.Series.PublicId)
	}
	if entry.ActorUserPublicId != tenant.User.PublicID {
		t.Fatalf("audit actor = %q, want %q", entry.ActorUserPublicId, tenant.User.PublicID)
	}
	if entry.Outcome != "success" {
		t.Fatalf("audit outcome = %q, want success", entry.Outcome)
	}
}

func TestDBListAuditLogsExcludesOtherTenants(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	if _, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: second.tenantContext(),
		Title:  "Tenant B Series",
	}); err != nil {
		t.Fatalf("CreateSeries for tenant B: %v", err)
	}

	if count := env.countRows(t, "SELECT count(*) FROM audit_logs"); count != 1 {
		t.Fatalf("audit rows overall = %d, want 1", count)
	}

	listed, err := env.auditClient().ListAuditLogs(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListAuditLogsRequest{
		Tenant: first.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListAuditLogs for tenant A: %v", err)
	}
	if len(listed.AuditLogs) != 0 {
		t.Fatalf("tenant A sees %d audit entries, want 0", len(listed.AuditLogs))
	}
}

// The actor filter names a member by primary key, and the previous release's
// public ID twin is still read while the key is empty. A key reaches only the
// entries of an account that still exists, since deleting one clears its key
// from the entries it filed, and a key of another tenant's member reaches
// nothing.
func TestDBListAuditLogsNarrowsToAnActorByKey(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "AUDACT", "audact.example.com", "Audit Actor", "AUDACTADMIN1", "admin@audact.example.com")
	other := env.seedTenantWithAdmin(t, "AUDACO", "audaco.example.com", "Other Tenant", "AUDACOADMIN1", "admin@audaco.example.com")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "AUDACTEDIT01", "editor@audact.example.com", "Editor", auth.RoleTenantEditor)
	at := time.Date(2026, 1, 10, 3, 0, 0, 0, time.UTC)
	env.seedAuditEntry(t, tenant, "series_created", "AUDACTSERIES1", "", at)
	env.seedAuditEntry(t, tenant.as(editor), "series_updated", "AUDACTSERIES1", "", at.Add(time.Minute))
	env.seedAuditEntry(t, other, "series_created", "AUDACOSERIES1", "", at)
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO audit_logs (id, tenant_id, actor_role, actor_public_id, actor_name, action, target_type, target_id, outcome, created_at)
		VALUES ($1, $2, 'tenant_editor', 'AUDACTGONE01', 'Gone', 'series_deleted', 'series', 'AUDACTSERIES2', 'success', $3)
	`, uuid.New(), tenant.Tenant.ID, at.Add(2*time.Minute)); err != nil {
		t.Fatalf("seed the entry of a deleted member: %v", err)
	}

	list := func(req *publiraadminv1.ListAuditLogsRequest) []*publiraadminv1.AdminAuditLog {
		t.Helper()
		req.Tenant = tenant.tenantContext()
		res, err := env.auditClient().ListAuditLogs(testutil.WithBearer(context.Background(), tenant.token()), req)
		if err != nil {
			t.Fatalf("ListAuditLogs: %v", err)
		}
		return res.AuditLogs
	}
	actions := func(entries []*publiraadminv1.AdminAuditLog) []string {
		got := make([]string, 0, len(entries))
		for _, entry := range entries {
			got = append(got, entry.Action)
		}
		return got
	}

	all := list(&publiraadminv1.ListAuditLogsRequest{})
	if got, want := actions(all), []string{"series_deleted", "series_updated", "series_created"}; !slices.Equal(got, want) {
		t.Fatalf("entries = %v, want %v", got, want)
	}
	if got := all[1]; got.ActorUserId != editor.ID.String() || got.ActorUserPublicId != "AUDACTEDIT01" {
		t.Fatalf("editor's entry names %q / %q, want %s / AUDACTEDIT01", got.ActorUserId, got.ActorUserPublicId, editor.ID)
	}
	if got := all[0]; got.ActorUserId != "" || got.ActorUserPublicId != "AUDACTGONE01" {
		t.Fatalf("deleted member's entry names %q / %q, want no key / AUDACTGONE01", got.ActorUserId, got.ActorUserPublicId)
	}

	for name, tt := range map[string]struct {
		req  *publiraadminv1.ListAuditLogsRequest
		want []string
	}{
		"the admin by key":                  {&publiraadminv1.ListAuditLogsRequest{ActorUserId: tenant.User.ID.String()}, []string{"series_created"}},
		"the editor by key over its twin":   {&publiraadminv1.ListAuditLogsRequest{ActorUserId: editor.ID.String(), ActorUserPublicId: "AUDACTADMIN1"}, []string{"series_updated"}}, //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		"the editor by public ID":           {&publiraadminv1.ListAuditLogsRequest{ActorUserPublicId: "AUDACTEDIT01"}, []string{"series_updated"}},                                  //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		"a deleted member by public ID":     {&publiraadminv1.ListAuditLogsRequest{ActorUserPublicId: "AUDACTGONE01"}, []string{"series_deleted"}},                                  //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		"another tenant's member by key":    {&publiraadminv1.ListAuditLogsRequest{ActorUserId: other.User.ID.String()}, []string{}},
		"an unknown key with an action too": {&publiraadminv1.ListAuditLogsRequest{ActorUserId: uuid.Must(uuid.NewV7()).String(), Action: "series_created"}, []string{}},
	} {
		if got := actions(list(tt.req)); !slices.Equal(got, tt.want) {
			t.Fatalf("%s: entries = %v, want %v", name, got, tt.want)
		}
	}

	_, err := env.auditClient().ListAuditLogs(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListAuditLogsRequest{
		Tenant:      tenant.tenantContext(),
		ActorUserId: "not-a-key",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("a key that is not one: error = %v, want invalid_argument", err)
	}

	res, err := env.auditClient().ExportAuditLogs(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ExportAuditLogsRequest{
		Tenant:      tenant.tenantContext(),
		StartDate:   "2026-01-01",
		EndDate:     "2026-01-31",
		ActorUserId: editor.ID.String(),
	})
	if err != nil {
		t.Fatalf("ExportAuditLogs: %v", err)
	}
	if got, want := string(res.Csv), csvFile(
		"time,actor_public_id,actor_name,actor_role,action,outcome,reason,target_type,target_id,client_ip",
		"2026-01-10T03:01:00Z,AUDACTEDIT01,Editor,tenant_admin,series_updated,success,,series,AUDACTSERIES1,",
	); got != want {
		t.Fatalf("export narrowed to the editor =\n%q\nwant\n%q", got, want)
	}
}
