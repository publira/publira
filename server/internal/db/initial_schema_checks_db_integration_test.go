package dbtest

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/testutil"
)

// The amounts, roles, and audit outcomes from the initial schema refuse a value
// outside what the server writes: a negative price, a refund of more than was
// paid, and a role or an outcome nothing in the server names.
func TestDBInitialSchemaChecksRefuseValuesOutsideTheirRange(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEA0001", Title: "Paid", Price: 500, Status: testutil.EpisodeStatusPublished})
	reader := pg.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "reader@tenant-a.example.com", "Reader")
	staff := pg.SeedTenantAdmin(t, tenant.ID, "ADMINA000001", "admin@tenant-a.example.com", "Admin")
	operator := pg.SeedPlatformOperator(t, "OPERATOR0001", "operator@example.com", "Operator")
	pg.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	for _, tc := range []struct {
		name       string
		constraint string
		statement  string
		args       []any
	}{
		{
			name:       "a negative listing price",
			constraint: "episode_listings_price_check",
			statement:  `UPDATE episode_listings SET price = -1 WHERE episode_id = $1`,
			args:       []any{episode.ID},
		},
		{
			name:       "a negative purchase price",
			constraint: "purchases_price_at_purchase_check",
			statement: `INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency)
				VALUES ($1, $2, $3, $4, -1, 'JPY')`,
			args: []any{uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, episode.ID},
		},
		{
			name:       "a refund of more than was paid",
			constraint: "purchases_refunded_amount_check",
			statement:  `UPDATE purchases SET refunded_amount = price_at_purchase + 1 WHERE tenant_id = $1`,
			args:       []any{tenant.ID},
		},
		{
			name:       "a negative refund",
			constraint: "purchases_refunded_amount_check",
			statement:  `UPDATE purchases SET refunded_amount = -1 WHERE tenant_id = $1`,
			args:       []any{tenant.ID},
		},
		{
			name:       "a staff role nothing grants",
			constraint: "tenant_user_roles_role_check",
			statement:  `INSERT INTO tenant_user_roles (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'editor')`,
			args:       []any{uuid.Must(uuid.NewV7()), tenant.ID, reader.ID},
		},
		{
			name:       "an operator role nothing grants",
			constraint: "platform_user_roles_role_check",
			statement:  `INSERT INTO platform_user_roles (id, platform_user_id, role) VALUES ($1, $2, 'operator')`,
			args:       []any{uuid.Must(uuid.NewV7()), operator.ID},
		},
		{
			name:       "an audit entry under a role nothing grants",
			constraint: "audit_logs_actor_role_check",
			statement: `INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_role, action, outcome)
				VALUES ($1, $2, $3, 'editor', 'series_updated', 'success')`,
			args: []any{uuid.Must(uuid.NewV7()), tenant.ID, staff.ID},
		},
		{
			name:       "an audit entry with an unknown outcome",
			constraint: "audit_logs_outcome_check",
			statement: `INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_role, action, outcome)
				VALUES ($1, $2, $3, 'tenant_admin', 'series_updated', 'denied')`,
			args: []any{uuid.Must(uuid.NewV7()), tenant.ID, staff.ID},
		},
		{
			name:       "a platform audit entry under a tenant role",
			constraint: "platform_audit_logs_actor_role_check",
			statement: `INSERT INTO platform_audit_logs (id, actor_platform_user_id, actor_role, action, outcome)
				VALUES ($1, $2, 'tenant_admin', 'tenant_created', 'success')`,
			args: []any{uuid.Must(uuid.NewV7()), operator.ID},
		},
		{
			name:       "a platform audit entry with an unknown outcome",
			constraint: "platform_audit_logs_outcome_check",
			statement: `INSERT INTO platform_audit_logs (id, actor_platform_user_id, actor_role, action, outcome)
				VALUES ($1, $2, 'platform_operator', 'tenant_created', 'denied')`,
			args: []any{uuid.Must(uuid.NewV7()), operator.ID},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := pg.DB.ExecContext(ctx, tc.statement, tc.args...)
			if !isCheckViolation(err) || checkName(err) != tc.constraint {
				t.Fatalf("err = %v, want %s violated", err, tc.constraint)
			}
		})
	}

	// The edges stay open: a free episode, and a purchase refunded in full.
	mustExec(t, ctx, pg.DB, `UPDATE episode_listings SET price = 0 WHERE episode_id = $1`, episode.ID)
	mustExec(t, ctx, pg.DB, `UPDATE purchases SET refunded_amount = price_at_purchase WHERE tenant_id = $1`, tenant.ID)
}

// Every role and outcome the server writes is one the constraints accept, so
// a role added to server/internal/auth without a migration fails here rather
// than on the first write that uses it.
func TestDBInitialSchemaChecksAcceptWhatTheServerWrites(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	apiKeyID := uuid.Must(uuid.NewV7())

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	mustExec(t, ctx, pg.DB, `
		INSERT INTO tenant_api_keys (id, tenant_id, name, prefix, key_hash, scopes)
		VALUES ($1, $2, 'Key', 'abcdefghijkl', $3, ARRAY['catalog:read'])
	`, apiKeyID, tenant.ID, make([]byte, 32))

	outcomes := []string{auditlog.OutcomeSuccess, auditlog.OutcomeFailure}
	for i, role := range []string{auth.RoleTenantAdmin, auth.RoleTenantEditor, auth.RoleTenantAuditor} {
		staff := pg.SeedTenantUser(t, tenant.ID, fmt.Sprintf("STAFFA%06d", i+1), fmt.Sprintf("staff%d@tenant-a.example.com", i+1), "Staff", role)
		for _, outcome := range outcomes {
			mustExec(t, ctx, pg.DB, `
				INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_role, action, outcome)
				VALUES ($1, $2, $3, $4, 'series_updated', $5)
			`, uuid.Must(uuid.NewV7()), tenant.ID, staff.ID, role, outcome)
		}
	}
	for _, outcome := range outcomes {
		mustExec(t, ctx, pg.DB, `
			INSERT INTO audit_logs (id, tenant_id, actor_role, action, outcome)
			VALUES ($1, $2, $3, 'comment_hidden', $4)
		`, uuid.Must(uuid.NewV7()), tenant.ID, auditlog.RoleSystem, outcome)
		mustExec(t, ctx, pg.DB, `
			INSERT INTO audit_logs (id, tenant_id, actor_api_key_id, actor_role, action, outcome)
			VALUES ($1, $2, $3, $4, 'series_updated', $5)
		`, uuid.Must(uuid.NewV7()), tenant.ID, apiKeyID, auditlog.RoleAPIKey, outcome)
	}

	operators := map[string]testutil.PlatformOperator{
		auth.RolePlatformSuperAdmin: pg.SeedPlatformSuperAdmin(t, "OPERATOR0001", "super@example.com", "Super Admin"),
		auth.RolePlatformOperator:   pg.SeedPlatformOperator(t, "OPERATOR0002", "operator@example.com", "Operator"),
		auth.RolePlatformAuditor:    pg.SeedPlatformAuditor(t, "OPERATOR0003", "auditor@example.com", "Auditor"),
	}
	for role, operator := range operators {
		for _, outcome := range outcomes {
			mustExec(t, ctx, pg.DB, `
				INSERT INTO platform_audit_logs (id, actor_platform_user_id, actor_role, action, outcome)
				VALUES ($1, $2, $3, 'tenant_created', $4)
			`, uuid.Must(uuid.NewV7()), operator.ID, role, outcome)
		}
	}
	for _, outcome := range outcomes {
		mustExec(t, ctx, pg.DB, `
			INSERT INTO platform_audit_logs (id, actor_role, action, outcome)
			VALUES ($1, $2, 'tenant_created', $3)
		`, uuid.Must(uuid.NewV7()), auditlog.RoleSystem, outcome)
	}
}
