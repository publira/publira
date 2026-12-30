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
func TestDBDevSeedRefusesADatabaseItDidNotSeed(t *testing.T) {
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
func TestDBDevSeedRunsAgainOnTheDatabaseItSeeded(t *testing.T) {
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

// An address is unique within a tenant only, so a reader of another tenant may
// have signed up with the seed admin's or the seed member's. Applying the seeds
// again gives such a reader no role and no audit row, and leaves the reader's
// notifications in place.
func TestDBSeedsLeaveReadersOfAnotherTenantAlone(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	applySeeds(ctx, t, pg.DB)

	tenant := pg.SeedTenant(t, "GuardTNNTAA1", "books.example.test", "Guard Tenant")
	pg.SeedEndUser(t, tenant.ID, "GuardMMBRAA1", "admin@example.com", "Guard Reader 1")
	member := pg.SeedEndUser(t, tenant.ID, "GuardMMBRAA2", "member@example.com", "Guard Reader 2")
	// The type and subject of the notification that
	// scenarios/310_mobile_reader_records.sql replaces.
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, payload, category)
		VALUES (uuidv7(), $1, $2, 'episode_published', 'episode:SeedEPSDAAA1', '{}', 'followed_episodes')
	`, tenant.ID, member.ID); err != nil {
		t.Fatalf("insert the reader's notification: %v", err)
	}

	applySeeds(ctx, t, pg.DB)

	for name, tc := range map[string]struct {
		query string
		want  int
	}{
		"console roles": {
			query: `SELECT count(*) FROM tenant_user_roles r JOIN users u ON u.id = r.user_id WHERE u.tenant_id = $1`,
			want:  0,
		},
		"audit rows": {
			query: `SELECT count(*) FROM audit_logs a JOIN users u ON u.id = a.actor_user_id WHERE u.tenant_id = $1`,
			want:  0,
		},
		"notifications": {
			query: `SELECT count(*) FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.tenant_id = $1`,
			want:  1,
		},
	} {
		var got int
		if err := pg.DB.QueryRowContext(ctx, tc.query, tenant.ID).Scan(&got); err != nil {
			t.Fatalf("count the readers' %s: %v", name, err)
		}
		if got != tc.want {
			t.Errorf("the readers of the other tenant have %d %s, want %d", got, name, tc.want)
		}
	}
}

// devSeedSQL reads the whole of db/seeds/dev.sql with what
// `PUBLIRA_DB_SEED=dev pnpm seed:db` passes. It changes the login roles, which
// every database of the container shares, so a test that applies it runs alone.
func devSeedSQL(t *testing.T) string {
	t.Helper()
	path := filepath.Join("..", "..", "..", "db", "seeds", "dev.sql")
	return testutil.SeedSQL(t, path, map[string]string{"tenant_port": "3080"})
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
