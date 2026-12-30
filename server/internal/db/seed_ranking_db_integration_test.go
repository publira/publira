package dbtest

import (
	"context"
	"database/sql"
	"io"
	"log/slog"
	"path/filepath"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/maintenance"
	"github.com/publira/publira/server/internal/testutil"
)

// db/seeds/scenarios/170_ranking.sql writes the rankings the E2E stack starts
// from, and the worker keeps rebuilding rankings while a run goes on. The
// screens read the newest period, so a pass that ranks a day after the seeded
// periods hides them behind a snapshot of nothing. The tenant's midnight is
// passed by moving the tenant from UTC-12 to UTC+12 between applying the file
// and running the chain: the two zones are a day apart at every instant, so the
// chain sees the day after the one the file was applied on, whatever the time
// of day the test runs at.
func TestDBRankingScenarioSurvivesTheTenantsMidnight(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	applyRankingScenario(ctx, t, pg.DB, "Etc/GMT+12")

	const newestPeriod = `
		SELECT max(s.period_end)
		FROM content_ranking_snapshots s
		JOIN tenants t ON t.id = s.tenant_id
		WHERE t.public_id = 'SeedTNNTAAA1'`

	var seeded time.Time
	if err := pg.DB.QueryRowContext(ctx, newestPeriod).Scan(&seeded); err != nil {
		t.Fatalf("read the seeded periods: %v", err)
	}

	setSeedTenantTimeZone(ctx, t, pg.DB, "Etc/GMT-12")
	deps := maintenance.Deps{DB: pg.DB, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	if err := (maintenance.EpisodeReadProjection{BatchSize: 500}).CatchUp(ctx, deps); err != nil {
		t.Fatalf("project episode reads: %v", err)
	}
	if err := (maintenance.ContentStatsAggregation{}).CatchUp(ctx, deps); err != nil {
		t.Fatalf("aggregate content stats: %v", err)
	}
	if err := (maintenance.RankingAggregation{ItemLimit: 10}).CatchUp(ctx, deps); err != nil {
		t.Fatalf("aggregate rankings: %v", err)
	}

	var newest time.Time
	if err := pg.DB.QueryRowContext(ctx, newestPeriod).Scan(&newest); err != nil {
		t.Fatalf("read the periods after the worker's pass: %v", err)
	}
	if !newest.Equal(seeded) {
		t.Fatalf("the worker ranked a period ending %s in front of the seeded one ending %s",
			newest.Format(time.DateOnly), seeded.Format(time.DateOnly))
	}
}

// The batch ranks a period once it has ended in the tenant's time zone, so a
// seeded snapshot computed before that, or after the moment the file is
// applied, is one it could not have written. The zones are the two furthest from
// UTC, where a day taken in UTC instead of the tenant's own is off by one for
// most of the day.
func TestDBRankingScenarioIsComputedAfterItsPeriods(t *testing.T) {
	t.Parallel()

	for _, zone := range []string{"Etc/GMT+12", "Etc/GMT-14"} {
		t.Run(zone, func(t *testing.T) {
			t.Parallel()

			pg := testutil.StartIsolatedPostgres(t)

			ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
			defer cancel()

			applyRankingScenario(ctx, t, pg.DB, zone)

			var total, early, late int
			if err := pg.DB.QueryRowContext(ctx, `
				SELECT count(*),
					count(*) FILTER (WHERE (s.computed_at AT TIME ZONE t.timezone)::date <= s.period_end),
					count(*) FILTER (WHERE s.computed_at > now())
				FROM content_ranking_snapshots s
				JOIN tenants t ON t.id = s.tenant_id
				WHERE t.public_id = 'SeedTNNTAAA1'`,
			).Scan(&total, &early, &late); err != nil {
				t.Fatalf("read the seeded snapshots: %v", err)
			}
			if total == 0 {
				t.Fatal("the scenario seeded no snapshot")
			}
			if early != 0 || late != 0 {
				t.Errorf("of %d snapshots, %d are computed before their period ended and %d in the future, want none",
					total, early, late)
			}
		})
	}
}

// applyRankingScenario applies the development seed and then the ranking
// scenario, with the seed tenant in zone.
func applyRankingScenario(ctx context.Context, t *testing.T, db *sql.DB, zone string) {
	t.Helper()

	devSeed := filepath.Join("..", "..", "..", "db", "seeds", "dev.sql")
	if _, err := db.ExecContext(ctx, readSeedSQL(t, devSeed, map[string]string{"tenant_port": "3080"})); err != nil {
		t.Fatalf("apply %s: %v", devSeed, err)
	}

	setSeedTenantTimeZone(ctx, t, db, zone)

	ranking := filepath.Join("..", "..", "..", "db", "seeds", "scenarios", "170_ranking.sql")
	if _, err := db.ExecContext(ctx, readSeedSQL(t, ranking, map[string]string{})); err != nil {
		t.Fatalf("apply %s: %v", ranking, err)
	}
}

func setSeedTenantTimeZone(ctx context.Context, t *testing.T, db *sql.DB, zone string) {
	t.Helper()

	if _, err := db.ExecContext(ctx,
		`UPDATE tenants SET timezone = $1 WHERE public_id = 'SeedTNNTAAA1'`, zone,
	); err != nil {
		t.Fatalf("move the seed tenant to %s: %v", zone, err)
	}
}
