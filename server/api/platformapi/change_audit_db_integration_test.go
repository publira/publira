package platformapi

import (
	"context"
	"log/slog"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// discardRecorder stands in for an asynchronous recorder whose queue drops
// every entry, so a test sees only the entries a handler writes itself.
type discardRecorder struct{}

func (discardRecorder) RecordPlatform(context.Context, auditlog.PlatformEntry) {}
func (discardRecorder) RecordTenant(context.Context, auditlog.TenantEntry)     {}

// changeAuditEnv is a platform API over a real PostgreSQL whose recorder
// drops everything, with a super admin to act as and a reader to act on.
type changeAuditEnv struct {
	pg         *testutil.PostgresEnv
	superAdmin testutil.PlatformOperator
	reader     dbmodels.User
	operators  publiraplatformv1connect.PlatformOperatorServiceClient
	users      publiraplatformv1connect.PlatformUserServiceClient
	audit      publiraplatformv1connect.PlatformAuditLogServiceClient
	mfa        *operatorMfaEnv
}

func newChangeAuditEnv(t *testing.T) *changeAuditEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	api := newAPI(db, dbmodels.New(db), slog.Default(), newTestEncryptor(t), nil, testutil.TokenManager(), discardRecorder{}, openMailGuard(), nil)
	server := newPlatformTestServer(handlerFromServer(api.server))
	t.Cleanup(server.Close)

	transport := connecthttp.NewTransport(server.Client(), server.URL)
	superAdmin := pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	return &changeAuditEnv{
		pg:         pg,
		superAdmin: superAdmin,
		reader:     seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One"),
		operators:  publiraplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(transport)),
		users:      publiraplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(transport)),
		audit:      publiraplatformv1connect.NewPlatformAuditLogServiceClient(connect.NewClient(transport)),
		mfa: &operatorMfaEnv{
			server:   server,
			pg:       pg,
			db:       db,
			operator: superAdmin,
			auth:     publiraplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(transport)),
		},
	}
}

func (e *changeAuditEnv) session() context.Context {
	return testutil.WithBearer(context.Background(), issueDBIntegrationToken(e.superAdmin))
}

// refuseAuditEntries makes every write to platform_audit_logs fail from here
// on, as a database that cannot take the entry would.
func (e *changeAuditEnv) refuseAuditEntries(t *testing.T) {
	t.Helper()

	refusePlatformAuditEntries(t, e.pg, "TRUE")
}

// refusePlatformAuditEntries makes the writes to platform_audit_logs that meet
// the trigger condition when fail from here on.
func refusePlatformAuditEntries(t *testing.T, pg *testutil.PostgresEnv, when string) {
	t.Helper()

	if _, err := pg.DB.ExecContext(context.Background(), `
		CREATE FUNCTION refuse_platform_audit_log() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'platform_audit_logs refuses the entry';
		END
		$$;
		CREATE TRIGGER refuse_platform_audit_log BEFORE INSERT ON platform_audit_logs
			FOR EACH ROW WHEN (`+when+`) EXECUTE FUNCTION refuse_platform_audit_log();
	`); err != nil {
		t.Fatalf("refuse platform_audit_logs: %v", err)
	}
}

// Every change to an operator, to an end user, and to an operator's own second
// factor, and every export of the log, lands its entry with nothing from the
// recorder.
func TestDBPlatformChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)
	ctx := env.session()

	created, err := env.operators.CreateOperator(ctx, &publiraplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new-operator@example.com",
		Role:  auth.RolePlatformOperator,
	})
	if err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	operatorID := created.Operator.Id
	if _, err := env.operators.UpdateOperatorRole(ctx, &publiraplatformv1.UpdateOperatorRoleRequest{OperatorId: operatorID, Role: auth.RolePlatformAuditor}); err != nil {
		t.Fatalf("UpdateOperatorRole: %v", err)
	}
	if _, err := env.operators.SuspendOperator(ctx, &publiraplatformv1.SuspendOperatorRequest{OperatorId: operatorID}); err != nil {
		t.Fatalf("SuspendOperator: %v", err)
	}
	if _, err := env.operators.UnsuspendOperator(ctx, &publiraplatformv1.UnsuspendOperatorRequest{OperatorId: operatorID}); err != nil {
		t.Fatalf("UnsuspendOperator: %v", err)
	}
	if _, err := env.operators.DeactivateOperator(ctx, &publiraplatformv1.DeactivateOperatorRequest{OperatorId: operatorID}); err != nil {
		t.Fatalf("DeactivateOperator: %v", err)
	}

	readerID := env.reader.ID.String()
	if _, err := env.users.SuspendEndUser(ctx, &publiraplatformv1.SuspendEndUserRequest{UserId: readerID}); err != nil {
		t.Fatalf("SuspendEndUser: %v", err)
	}
	if _, err := env.users.UnsuspendEndUser(ctx, &publiraplatformv1.UnsuspendEndUserRequest{UserId: readerID}); err != nil {
		t.Fatalf("UnsuspendEndUser: %v", err)
	}
	if _, err := env.users.DeleteEndUser(ctx, &publiraplatformv1.DeleteEndUserRequest{UserId: readerID}); err != nil {
		t.Fatalf("DeleteEndUser: %v", err)
	}

	secret, _ := env.mfa.enroll(t)
	regenerated, err := env.mfa.auth.RegenerateMfaRecoveryCodes(ctx, &publiraplatformv1.PlatformAuthServiceRegenerateMfaRecoveryCodesRequest{Code: operatorMfaCode(t, secret, 1)})
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	if _, err := env.mfa.auth.DisableMfa(ctx, &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: regenerated.RecoveryCodes[0]}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}

	if _, err := env.audit.ExportAuditLogs(ctx, &publiraplatformv1.ExportAuditLogsRequest{StartDate: "2026-01-10", EndDate: "2026-01-11"}); err != nil {
		t.Fatalf("ExportAuditLogs: %v", err)
	}

	superAdminID := env.superAdmin.ID.String()
	for _, want := range []struct {
		action, targetID, reason string
	}{
		{"operator_created", operatorID, "role=platform_operator"},
		{"operator_updated", operatorID, "role=platform_operator->platform_auditor"},
		{"operator_suspended", operatorID, ""},
		{"operator_unsuspended", operatorID, ""},
		{"operator_deactivated", operatorID, ""},
		{"user_suspended", readerID, ""},
		{"user_unsuspended", readerID, ""},
		{"user_deleted", readerID, ""},
		{"operator_mfa_enrolled", superAdminID, "totp"},
		{"operator_mfa_recovery_codes_regenerated", superAdminID, "totp"},
		{"operator_mfa_disabled", superAdminID, "recovery_code"},
		{"audit_log_exported", "2026-01-10/2026-01-11", ""},
	} {
		if got := countRows(t, env.pg, `
			SELECT count(*) FROM platform_audit_logs
			WHERE actor_platform_user_id = $1 AND action = $2 AND target_id = $3
				AND outcome = 'success' AND COALESCE(reason, '') = $4
		`, env.superAdmin.ID, want.action, want.targetID, want.reason); got != 1 {
			t.Errorf("%s entries on %s with reason %q = %d, want 1", want.action, want.targetID, want.reason, got)
		}
	}
}

// A change whose entry cannot be written does not happen, and an export whose
// entry cannot be written hands out no file.
func TestDBPlatformChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	env := newChangeAuditEnv(t)
	ctx := env.session()
	target := env.pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	secret, _ := env.mfa.enroll(t)
	env.refuseAuditEntries(t)

	wantInternal := func(name string, err error) {
		t.Helper()
		if connect.CodeOf(err) != connect.CodeInternal {
			t.Errorf("%s code = %v, want internal (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	_, err := env.operators.CreateOperator(ctx, &publiraplatformv1.CreateOperatorRequest{Name: "New Operator", Email: "new-operator@example.com", Role: auth.RolePlatformOperator})
	wantInternal("CreateOperator", err)
	_, err = env.operators.UpdateOperatorRole(ctx, &publiraplatformv1.UpdateOperatorRoleRequest{OperatorId: target.ID.String(), Role: auth.RolePlatformSuperAdmin})
	wantInternal("UpdateOperatorRole", err)
	_, err = env.operators.SuspendOperator(ctx, &publiraplatformv1.SuspendOperatorRequest{OperatorId: target.ID.String()})
	wantInternal("SuspendOperator", err)
	_, err = env.operators.DeactivateOperator(ctx, &publiraplatformv1.DeactivateOperatorRequest{OperatorId: target.ID.String()})
	wantInternal("DeactivateOperator", err)
	_, err = env.users.SuspendEndUser(ctx, &publiraplatformv1.SuspendEndUserRequest{UserId: env.reader.ID.String()})
	wantInternal("SuspendEndUser", err)
	_, err = env.users.DeleteEndUser(ctx, &publiraplatformv1.DeleteEndUserRequest{UserId: env.reader.ID.String()})
	wantInternal("DeleteEndUser", err)
	_, err = env.mfa.auth.DisableMfa(ctx, &publiraplatformv1.PlatformAuthServiceDisableMfaRequest{Code: operatorMfaCode(t, secret, 1)})
	wantInternal("DisableMfa", err)
	exported, err := env.audit.ExportAuditLogs(ctx, &publiraplatformv1.ExportAuditLogsRequest{StartDate: "2026-01-10", EndDate: "2026-01-11"})
	wantInternal("ExportAuditLogs", err)
	if exported != nil {
		t.Errorf("ExportAuditLogs answered %d bytes of CSV without its entry", len(exported.Csv))
	}

	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_users WHERE email = 'new-operator@example.com'"); got != 0 {
		t.Errorf("created operators = %d, want none", got)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_roles WHERE platform_user_id = $1 AND role = $2", target.ID, auth.RolePlatformOperator); got != 1 {
		t.Errorf("target's platform_operator role rows = %d, want the role kept", got)
	}
	stored := platformUserByPublicID(t, env.pg, target.PublicID)
	if stored.Status != userStatusActive || stored.CredentialsVersion != target.CredentialsVersion {
		t.Errorf("target status = %q, credentials_version = %d, want %s and %d untouched", stored.Status, stored.CredentialsVersion, userStatusActive, target.CredentialsVersion)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM users WHERE id = $1 AND status = $2 AND credentials_version = $3", env.reader.ID, userStatusActive, env.reader.CredentialsVersion); got != 1 {
		t.Errorf("readers left active and untouched = %d, want 1", got)
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_user_mfa_totp WHERE platform_user_id = $1 AND enabled_at IS NOT NULL", env.superAdmin.ID); got != 1 {
		t.Errorf("enabled authenticators = %d, want the factor kept", got)
	}
}
