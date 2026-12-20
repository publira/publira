package dbtest

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// db/seeds/dev.sql gives the login roles and the sample accounts the passwords
// this repository publishes, so it writes nothing to a database that holds
// tenants or platform operators unless it seeded that database itself.
func TestDevSeedRefusesADatabaseItDidNotSeed(t *testing.T) {
	pg := testutil.StartPostgres(t)

	for name, populate := range map[string]func(t *testing.T){
		"a tenant": func(t *testing.T) {
			pg.SeedTenant(t, "GuardTNNTAA1", "books.example.test", "Guard Tenant")
		},
		"a platform operator": func(t *testing.T) {
			pg.SeedPlatformSuperAdmin(t, "GuardPFUSAA1", "platform@example.com", "Guard Operator")
		},
	} {
		t.Run(name, func(t *testing.T) {
			pg.Reset(t)
			populate(t)

			ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
			defer cancel()

			before := platformUserState(ctx, t, pg)

			_, err := pg.DB.ExecContext(ctx, devSeedSQL(t))
			if err == nil {
				t.Fatal("dev.sql applied, want a refusal")
			}
			if !strings.Contains(err.Error(), "refusing to apply the development seed") {
				t.Fatalf("dev.sql failed with %v, want the seed's refusal", err)
			}

			var seedTenants int
			if err := pg.DB.QueryRowContext(ctx,
				`SELECT count(*) FROM tenants WHERE public_id = 'SeedTNNTAAA1'`,
			).Scan(&seedTenants); err != nil {
				t.Fatalf("count seed tenants: %v", err)
			}
			if seedTenants != 0 {
				t.Errorf("dev.sql wrote the seed tenant before refusing")
			}
			if after := platformUserState(ctx, t, pg); after != before {
				t.Errorf("platform_users changed from %q to %q", before, after)
			}
		})
	}
}

// The seed runs on an empty database and again on the one it seeded, whatever
// tenants a scenario added beside its own since.
func TestDevSeedRunsAgainOnTheDatabaseItSeeded(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	if _, err := pg.DB.ExecContext(ctx, devSeedSQL(t)); err != nil {
		t.Fatalf("apply dev.sql to an empty database: %v", err)
	}
	pg.SeedTenant(t, "GuardTNNTAA1", "books.example.test", "Guard Tenant")
	if _, err := pg.DB.ExecContext(ctx, devSeedSQL(t)); err != nil {
		t.Fatalf("apply dev.sql again: %v", err)
	}
}

// devSeedSQL reads db/seeds/dev.sql with what `PUBLIRA_DB_SEED=dev pnpm seed:db` passes.
func devSeedSQL(t *testing.T) string {
	t.Helper()
	path := filepath.Join("..", "..", "..", "db", "seeds", "dev.sql")
	return readSeedSQL(t, path, map[string]string{"tenant_port": "3080"})
}

func platformUserState(ctx context.Context, t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var state string
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT coalesce(string_agg(public_id || ' ' || email || ' ' || status || ' ' || password_hash, ', ' ORDER BY public_id), '')
		FROM platform_users
	`).Scan(&state); err != nil {
		t.Fatalf("read platform_users: %v", err)
	}
	return state
}
