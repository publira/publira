package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/testutil"
)

// royaltyStatementTables are the tables a closed royalty statement is kept in.
var royaltyStatementTables = []string{
	"royalty_statements",
	"royalty_statement_lines",
	"royalty_statement_purchases",
	"royalty_statement_subscription_payments",
	"royalty_statement_subscription_parts",
	"royalty_statement_creator_subtotals",
}

// No app role may rewrite or remove what a closed royalty statement holds: the
// worker erases a marked tenant's statements through
// erase_tenant_royalty_statements, which runs as the tables' owner. The
// statements name no row a policy could hide, so a role holding the privilege
// would succeed on zero rows, which assertRefused fails on.
func TestDBRoyaltyStatementsRefuseEveryAppRoleAChange(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	for _, role := range []struct {
		name string
		open func(*testing.T) *sql.DB
	}{
		{name: "publira_platform", open: pg.OpenPlatformDB},
		{name: "publira_admin", open: pg.OpenAdminDB},
		{name: "publira_public", open: pg.OpenPublicDB},
		{name: "publira_content_stats", open: pg.OpenContentStatsDB},
		{name: "publira_outbox", open: pg.OpenOutboxDB},
		{name: "publira_ticker", open: pg.OpenTickerDB},
	} {
		t.Run(role.name, func(t *testing.T) {
			conn := role.open(t)
			for _, table := range royaltyStatementTables {
				assertRefused(t, ctx, conn, role.name, "UPDATE "+table+" SET tenant_id = tenant_id")
				assertRefused(t, ctx, conn, role.name, "DELETE FROM "+table)
			}
		})
	}
}

// The guard on a closed statement lets a change through only as the table's
// owner, which a foreign key's own action runs as, and refuses a role that
// holds DELETE, even on a statement of a tenant marked for deletion, whether
// the delete is made directly or from inside another trigger. The privilege is
// given back to the maintenance role in this test's own database, since the
// seed's refusal would otherwise come first.
func TestDBRoyaltyStatementGuardLetsOnlyTheOwnerThrough(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "RSGTENANT001", "statement-guard.example.com", "admin-statement-guard.example.com", "Statement Guard")
	mustInsertRoyaltyStatement(t, ctx, pg, tenantID)
	mustExec(t, ctx, pg.DB, "UPDATE tenants SET status = 'suspended', deletion_requested_at = now() WHERE id = $1", tenantID)
	mustExec(t, ctx, pg.DB, "GRANT DELETE ON royalty_statements TO publira_content_stats")

	conn, err := pg.OpenContentStatsDB(t).Conn(ctx)
	if err != nil {
		t.Fatalf("open content stats connection: %v", err)
	}
	defer conn.Close() //nolint:errcheck
	if _, err := conn.ExecContext(ctx, "DELETE FROM royalty_statements"); !isRestrictViolation(err) {
		t.Fatalf("delete a marked tenant's statement as publira_content_stats: error = %v, want restrict_violation", err)
	}
	for _, statement := range []string{
		"CREATE TEMP TABLE statement_guard_probe (n integer)",
		`CREATE FUNCTION pg_temp.statement_guard_probe_delete() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			DELETE FROM public.royalty_statements;
			RETURN NEW;
		END;
		$$`,
		"CREATE TRIGGER statement_guard_probe AFTER INSERT ON statement_guard_probe FOR EACH ROW EXECUTE FUNCTION pg_temp.statement_guard_probe_delete()",
	} {
		if _, err := conn.ExecContext(ctx, statement); err != nil {
			t.Fatalf("%q as publira_content_stats: %v", statement, err)
		}
	}
	if _, err := conn.ExecContext(ctx, "INSERT INTO statement_guard_probe VALUES (1)"); !isRestrictViolation(err) {
		t.Fatalf("delete a statement from inside another trigger: error = %v, want restrict_violation", err)
	}
	if got := countRoyaltyStatements(t, ctx, pg.DB, tenantID); got != 1 {
		t.Fatalf("statements after the refused deletes = %d, want 1", got)
	}

	mustExec(t, ctx, pg.DB, "DELETE FROM tenants WHERE id = $1", tenantID)
	if got := countRoyaltyStatements(t, ctx, pg.DB, tenantID); got != 0 {
		t.Fatalf("statements after the tenant was deleted = %d, want the cascade to take them", got)
	}
}

// erase_tenant_royalty_statements deletes a statement only of a tenant an
// operator asked to delete, only from the tables a statement is kept in, and
// only for the maintenance role it is granted to.
func TestDBEraseTenantRoyaltyStatementsErasesOnlyAMarkedTenantsStatements(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "RSETENANT001", "statement-erase.example.com", "admin-statement-erase.example.com", "Statement Erase")
	mustInsertRoyaltyStatement(t, ctx, pg, tenantID)
	maintenance := pg.OpenContentStatsDB(t)

	_, err := maintenance.ExecContext(ctx, "SELECT erase_tenant_royalty_statements($1, 'royalty_statements', 10)", tenantID)
	if !isRestrictViolation(err) {
		t.Fatalf("erase a tenant no one asked to delete: error = %v, want restrict_violation", err)
	}
	assertRefused(t, ctx, pg.OpenAdminDB(t), "publira_admin", "SELECT erase_tenant_royalty_statements(gen_random_uuid(), 'royalty_statements', 10)")

	mustExec(t, ctx, pg.DB, "UPDATE tenants SET status = 'suspended', deletion_requested_at = now() WHERE id = $1", tenantID)
	_, err = maintenance.ExecContext(ctx, "SELECT erase_tenant_royalty_statements($1, 'purchases', 10)", tenantID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "22023" {
		t.Fatalf("erase a table that keeps no statement: error = %v, want invalid_parameter_value", err)
	}

	var erased int64
	mustQueryRow(t, ctx, maintenance, "SELECT erase_tenant_royalty_statements($1, 'royalty_statements', 10)", &erased, tenantID)
	if erased != 1 {
		t.Fatalf("erased = %d, want the tenant's one statement", erased)
	}
	if got := countRoyaltyStatements(t, ctx, pg.DB, tenantID); got != 0 {
		t.Fatalf("statements after the erasure = %d, want 0", got)
	}
}

func mustInsertRoyaltyStatement(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantID uuid.UUID) {
	t.Helper()
	mustExec(t, ctx, pg.DB, `
		INSERT INTO royalty_statements (id, tenant_id, period, time_zone, starts_at, ends_at, currency, total_gross, total_refunded, total_adjustment, total_payout)
		VALUES ($1, $2, '2026-08-01', 'UTC', '2026-08-01T00:00:00Z', '2026-09-01T00:00:00Z', $3, 0, 0, 0, 0)
	`, uuid.Must(uuid.NewV7()), tenantID, pg.TenantCurrency(t, tenantID))
}

func countRoyaltyStatements(t *testing.T, ctx context.Context, db *sql.DB, tenantID uuid.UUID) int {
	t.Helper()
	var n int
	mustQueryRow(t, ctx, db, "SELECT count(*) FROM royalty_statements WHERE tenant_id = $1", &n, tenantID)
	return n
}
