package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
)

// discardRecorder stands in for an asynchronous recorder whose queue drops
// every entry, so a test sees only the entries a handler writes itself.
type discardRecorder struct{}

func (discardRecorder) RecordPlatform(context.Context, auditlog.PlatformEntry) {}
func (discardRecorder) RecordTenant(context.Context, auditlog.TenantEntry)     {}

// newChangeAuditDBEnv is newAdminDBEnv over a recorder that drops everything:
// an entry a test finds in audit_logs is one the handler wrote with its change.
func newChangeAuditDBEnv(t *testing.T) *adminDBEnv {
	t.Helper()

	return newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.recorder = discardRecorder{}
		server.requestScopedRecorder = false
	})
}

// refuseAuditEntries makes every write to audit_logs fail from here on, as a
// database that cannot take the entry would.
func (e *adminDBEnv) refuseAuditEntries(t *testing.T) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		CREATE FUNCTION refuse_audit_log() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'audit_logs refuses the entry';
		END
		$$;
		CREATE TRIGGER refuse_audit_log BEFORE INSERT ON audit_logs
			FOR EACH ROW EXECUTE FUNCTION refuse_audit_log();
	`); err != nil {
		t.Fatalf("refuse audit_logs: %v", err)
	}
}

// changeAuditEntries counts the success entries of action on targetID, by
// actor, that audit_logs holds.
func (e *adminDBEnv) changeAuditEntries(t *testing.T, actor adminDBTenant, action, targetID string) int {
	t.Helper()

	return e.countRows(t, `
		SELECT count(*) FROM audit_logs
		WHERE tenant_id = $1 AND actor_user_id = $2 AND action = $3 AND target_id = $4 AND outcome = 'success'
	`, actor.Tenant.ID, actor.User.ID, action, targetID)
}

// wantChangeAuditEntry fails the test unless audit_logs holds exactly one
// success entry of action on targetID by actor.
func (e *adminDBEnv) wantChangeAuditEntry(t *testing.T, actor adminDBTenant, action, targetID string) {
	t.Helper()

	if got := e.changeAuditEntries(t, actor, action, targetID); got != 1 {
		t.Errorf("%s entries on %s = %d, want 1", action, targetID, got)
	}
}

// wantReorderAuditEntry fails the test unless audit_logs holds exactly one
// success entry of action by actor on the target a reorder names: targetType
// and targetID, or targetType alone when targetID is empty, as for a list the
// tenant keeps only one of.
func (e *adminDBEnv) wantReorderAuditEntry(t *testing.T, actor adminDBTenant, action, targetType, targetID string) {
	t.Helper()

	if got := e.countRows(t, `
		SELECT count(*) FROM audit_logs
		WHERE tenant_id = $1 AND actor_user_id = $2 AND action = $3 AND outcome = 'success'
			AND target_type = $4 AND target_id IS NOT DISTINCT FROM NULLIF($5, '')
	`, actor.Tenant.ID, actor.User.ID, action, targetType, targetID); got != 1 {
		t.Errorf("%s entries on %s %q = %d, want 1", action, targetType, targetID, got)
	}
}

// wantInternalWithoutEntry fails the test unless err is the internal error a
// handler answers when its change's entry cannot be written.
func wantInternalWithoutEntry(t *testing.T, name string, err error) {
	t.Helper()

	if connect.CodeOf(err) != connect.CodeInternal {
		t.Errorf("%s code = %v, want internal (err=%v)", name, connect.CodeOf(err), err)
	}
}
