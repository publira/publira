package maintenance

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/royalties"
	"github.com/publira/publira/server/internal/testutil"
)

// Seoul is ahead of UTC, so a tenant's close day begins on the UTC day before
// it and a run placed by UTC alone would close a day late.
var royaltySeoul = mustLoadLocation("Asia/Seoul")

// A tenant on automatic closing with the 5th as its close day is closed on
// the 5th in its own zone and not before, and a second run the same day closes
// nothing twice. The tenants that are not the job's — one closing by hand, one
// that chose automatic closing only after the month ended — are left alone.
func TestDBRoyaltyStatementCloseRunsOnEachTenantsCloseDay(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	automatic := seedRoyaltyTenant(t, pg, "ROYALTYAUTO1")
	setAutomaticClose(t, pg.DB, automatic, 5, time.Date(2026, time.June, 15, 9, 0, 0, 0, royaltySeoul))
	manual := seedRoyaltyTenant(t, pg, "ROYALTYMANU1")
	if _, err := pg.DB.ExecContext(ctx,
		"INSERT INTO tenant_royalty_config (tenant_id, close_mode) VALUES ($1, 'manual')", manual,
	); err != nil {
		t.Fatalf("set manual closing: %v", err)
	}
	late := seedRoyaltyTenant(t, pg, "ROYALTYLATE1")
	setAutomaticClose(t, pg.DB, late, 5, time.Date(2026, time.August, 2, 9, 0, 0, 0, royaltySeoul))

	job := RoyaltyStatementClose{}
	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	runAt := func(at time.Time) {
		t.Helper()
		if err := job.run(ctx, deps, at); err != nil {
			t.Fatalf("run at %s: %v", at.Format(time.RFC3339), err)
		}
	}

	// The day before: June is owed and closed, July is not due yet.
	runAt(time.Date(2026, time.August, 4, 23, 59, 0, 0, royaltySeoul))
	assertClosedPeriods(t, pg.DB, automatic, "2026-06")

	// The close day, twice.
	runAt(time.Date(2026, time.August, 5, 0, 30, 0, 0, royaltySeoul))
	runAt(time.Date(2026, time.August, 5, 1, 30, 0, 0, royaltySeoul))
	assertClosedPeriods(t, pg.DB, automatic, "2026-06", "2026-07")
	assertClosedPeriods(t, pg.DB, manual)
	assertClosedPeriods(t, pg.DB, late)

	// A month after: August for the automatic tenant, and August is the first
	// month the late tenant owes.
	runAt(time.Date(2026, time.September, 5, 12, 0, 0, 0, royaltySeoul))
	assertClosedPeriods(t, pg.DB, automatic, "2026-06", "2026-07", "2026-08")
	assertClosedPeriods(t, pg.DB, manual)
	assertClosedPeriods(t, pg.DB, late, "2026-08")

	// No user closed any of them, and the audit log says the platform did.
	if got := countRows(t, pg.DB,
		"SELECT count(*) FROM royalty_statements WHERE tenant_id = $1 AND closed_by_user_id IS NULL", automatic,
	); got != 3 {
		t.Fatalf("statements closed by no user = %d, want 3", got)
	}
	if got := countRows(t, pg.DB,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'royalty_statement_closed' AND actor_role = 'system' AND actor_user_id IS NULL",
		automatic,
	); got != 3 {
		t.Fatalf("system audit entries = %d, want 3", got)
	}
}

// A worker that was down over two close days comes back to two months owed,
// and a month the tenant closed by hand in the meantime stays as it was closed.
func TestDBRoyaltyStatementCloseCatchesUpMissedMonths(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	tenant := seedRoyaltyTenant(t, pg, "ROYALTYMISS1")
	setAutomaticClose(t, pg.DB, tenant, 5, time.Date(2026, time.June, 15, 9, 0, 0, 0, royaltySeoul))
	series := pg.SeedSeries(t, tenant, testutil.SeriesSeed{PublicID: "ROYALTYMSER1"})
	episode := pg.SeedEpisode(t, tenant, series.ID, testutil.EpisodeSeed{
		PublicID: "ROYALTYMEP01",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	creator := pg.SeedCreator(t, tenant, testutil.CreatorSeed{PublicID: "ROYALTYMCR01", Name: "Paid Creator"})
	pg.SeedEpisodeCreator(t, tenant, episode.ID, creator.ID, "")
	if _, err := pg.DB.ExecContext(ctx,
		"UPDATE episode_creators SET share_bps = 1000 WHERE episode_id = $1 AND creator_id = $2", episode.ID, creator.ID,
	); err != nil {
		t.Fatalf("set share: %v", err)
	}
	reader := pg.SeedEndUser(t, tenant, "ROYALTYMRD01", "reader@royaltymiss1.example.com", "Reader")
	seedRoyaltySale(t, pg, tenant, reader.ID, episode.ID, 500, time.Date(2026, time.July, 20, 12, 0, 0, 0, royaltySeoul))

	// July was closed by hand before its close day.
	admin := pg.SeedTenantAdmin(t, tenant, "ROYALTYMAD01", "admin@royaltymiss1.example.com", "Admin")
	july := royalties.Month{TenantID: tenant, Period: time.Date(2026, time.July, 1, 0, 0, 0, 0, time.UTC), TimeZone: royaltySeoul.String()}
	if _, err := royalties.CloseStatement(ctx, pg.DB, july, uuid.NullUUID{UUID: admin.ID, Valid: true}, nil); err != nil {
		t.Fatalf("close July by hand: %v", err)
	}

	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	if err := (RoyaltyStatementClose{}).run(ctx, deps, time.Date(2026, time.October, 20, 12, 0, 0, 0, royaltySeoul)); err != nil {
		t.Fatalf("run: %v", err)
	}
	assertClosedPeriods(t, pg.DB, tenant, "2026-06", "2026-07", "2026-08", "2026-09")

	var closedBy uuid.NullUUID
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT closed_by_user_id FROM royalty_statements WHERE tenant_id = $1 AND period = '2026-07-01'", tenant,
	).Scan(&closedBy); err != nil {
		t.Fatalf("read July: %v", err)
	}
	if closedBy.UUID != admin.ID {
		t.Fatalf("July closed by %v, want the admin who closed it by hand", closedBy)
	}
	var payout int64
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT total_payout FROM royalty_statements WHERE tenant_id = $1 AND period = '2026-07-01'", tenant,
	).Scan(&payout); err != nil {
		t.Fatalf("read July payout: %v", err)
	}
	if payout != 50 {
		t.Fatalf("July payout = %d, want 50 from the hand close", payout)
	}
}

// The automatic close resolves a month in the tenant's zone as it is on the
// close day, so a tenant that moved from Tokyo to UTC after March was closed
// has April closed from where March ended. A sale late on 31 March in UTC,
// which Tokyo counted as April's, is then paid in April instead of in neither.
func TestDBRoyaltyStatementCloseStartsWhereTheClosedMonthEnded(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	tokyo := mustLoadLocation("Asia/Tokyo")

	tenant := seedRoyaltyTenant(t, pg, "ROYALTYZONE1")
	setTenantTimeZone(t, pg.DB, tenant, tokyo.String())
	setAutomaticClose(t, pg.DB, tenant, 5, time.Date(2026, time.March, 15, 9, 0, 0, 0, tokyo))
	series := pg.SeedSeries(t, tenant, testutil.SeriesSeed{PublicID: "ROYALTYZSER1"})
	episode := pg.SeedEpisode(t, tenant, series.ID, testutil.EpisodeSeed{
		PublicID: "ROYALTYZEP01",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	reader := pg.SeedEndUser(t, tenant, "ROYALTYZRD01", "reader@royaltyzone1.example.com", "Reader")
	seedRoyaltySale(t, pg, tenant, reader.ID, episode.ID, 500, time.Date(2026, time.March, 31, 20, 0, 0, 0, time.UTC))

	job := RoyaltyStatementClose{}
	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	if err := job.run(ctx, deps, time.Date(2026, time.April, 5, 9, 0, 0, 0, tokyo)); err != nil {
		t.Fatalf("run on March's close day: %v", err)
	}
	setTenantTimeZone(t, pg.DB, tenant, "UTC")
	if err := job.run(ctx, deps, time.Date(2026, time.May, 5, 9, 0, 0, 0, time.UTC)); err != nil {
		t.Fatalf("run on April's close day: %v", err)
	}
	assertClosedPeriods(t, pg.DB, tenant, "2026-03", "2026-04")

	for _, want := range []struct {
		period string
		gross  int64
	}{{"2026-03-01", 0}, {"2026-04-01", 500}} {
		var gross int64
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT total_gross FROM royalty_statements WHERE tenant_id = $1 AND period = $2", tenant, want.period,
		).Scan(&gross); err != nil {
			t.Fatalf("read %s: %v", want.period, err)
		}
		if gross != want.gross {
			t.Fatalf("%s gross = %d, want %d", want.period, gross, want.gross)
		}
	}
}

// A close day that comes moments after the month ended on the database's
// clock is not yet the month's: the pass closes what is over, stops at the
// month that is not, and succeeds, leaving it to the next pass. August is
// written here as closed and starting a minute ago, so July ended then.
func TestDBRoyaltyStatementCloseLeavesAMonthJustEndedToTheNextPass(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	tenant := seedRoyaltyTenant(t, pg, "ROYALTYJUST1")
	setAutomaticClose(t, pg.DB, tenant, 5, time.Date(2026, time.June, 15, 9, 0, 0, 0, royaltySeoul))
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO royalty_statements (id, tenant_id, period, time_zone, starts_at, ends_at, currency, total_gross, total_refunded, total_adjustment, total_payout)
		VALUES ($1, $2, '2026-08-01', $3, now() - interval '1 minute', now(), $4, 0, 0, 0, 0)
	`, uuid.Must(uuid.NewV7()), tenant, royaltySeoul.String(), pg.TenantCurrency(t, tenant)); err != nil {
		t.Fatalf("write August as closed: %v", err)
	}

	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	if err := (RoyaltyStatementClose{}).run(ctx, deps, time.Date(2026, time.September, 5, 12, 0, 0, 0, royaltySeoul)); err != nil {
		t.Fatalf("run: %v", err)
	}
	assertClosedPeriods(t, pg.DB, tenant, "2026-06", "2026-08")
}

// A tenant whose close fails on its second month keeps the month after it open
// too, so no month is settled ahead of an earlier one. The tenants on either
// side of it are closed, the pass reports the failure as that tenant's, and the
// next pass closes both months it left.
func TestDBRoyaltyStatementCloseStopsATenantAtTheMonthThatFailed(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	since := time.Date(2026, time.June, 15, 9, 0, 0, 0, royaltySeoul)
	before := seedRoyaltyTenant(t, pg, "ROYALTYBFOR1")
	setAutomaticClose(t, pg.DB, before, 5, since)
	failing := seedRoyaltyTenant(t, pg, "ROYALTYFAIL1")
	setAutomaticClose(t, pg.DB, failing, 5, since)
	after := seedRoyaltyTenant(t, pg, "ROYALTYAFTR1")
	setAutomaticClose(t, pg.DB, after, 5, since)
	if _, err := pg.DB.ExecContext(ctx, fmt.Sprintf(`
		CREATE FUNCTION refuse_july() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'July is refused';
		END $$;
		CREATE TRIGGER refuse_july BEFORE INSERT ON royalty_statements
			FOR EACH ROW WHEN (NEW.tenant_id = '%s' AND NEW.period = '2026-07-01')
			EXECUTE FUNCTION refuse_july();
	`, failing)); err != nil {
		t.Fatalf("refuse July of the failing tenant: %v", err)
	}

	job := RoyaltyStatementClose{}
	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	now := time.Date(2026, time.September, 5, 12, 0, 0, 0, royaltySeoul)
	err := job.run(ctx, deps, now)
	if err == nil {
		t.Fatal("a pass with a failed month returned no error, want one")
	}
	if want := fmt.Sprintf("tenant %s: close 2026-07: ", failing); !strings.HasPrefix(err.Error(), want) || !strings.Contains(err.Error(), "July is refused") {
		t.Fatalf("run error = %q, want the refusal of July after %q", err, want)
	}
	for _, healthy := range []uuid.UUID{before, after} {
		if strings.Contains(err.Error(), healthy.String()) {
			t.Fatalf("run error = %q, want nothing about tenant %s", err, healthy)
		}
		assertClosedPeriods(t, pg.DB, healthy, "2026-06", "2026-07", "2026-08")
	}
	assertClosedPeriods(t, pg.DB, failing, "2026-06")

	if _, err := pg.DB.ExecContext(ctx, "DROP TRIGGER refuse_july ON royalty_statements"); err != nil {
		t.Fatalf("accept July again: %v", err)
	}
	if err := job.run(ctx, deps, now); err != nil {
		t.Fatalf("run after the failure: %v", err)
	}
	assertClosedPeriods(t, pg.DB, failing, "2026-06", "2026-07", "2026-08")
}

// A month someone closes by hand while the pass is running, after the pass
// listed the closed ones, is passed over: it stays as it was closed, the month
// after it is closed, and the pass succeeds. The trigger closes July in the
// transaction that closes June, which is always between the two.
func TestDBRoyaltyStatementClosePassesOverAMonthClosedByHandMeanwhile(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	tenant := seedRoyaltyTenant(t, pg, "ROYALTYHAND1")
	setAutomaticClose(t, pg.DB, tenant, 5, time.Date(2026, time.June, 15, 9, 0, 0, 0, royaltySeoul))
	admin := pg.SeedTenantAdmin(t, tenant, "ROYALTYHAD01", "admin@royaltyhand1.example.com", "Admin")
	if _, err := pg.DB.ExecContext(ctx, fmt.Sprintf(`
		CREATE FUNCTION close_july_by_hand() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			INSERT INTO royalty_statements (id, tenant_id, period, time_zone, starts_at, ends_at, closed_by_user_id, currency, total_gross, total_refunded, total_adjustment, total_payout)
			VALUES (gen_random_uuid(), NEW.tenant_id, '2026-07-01', NEW.time_zone, NEW.ends_at, NEW.ends_at + interval '31 days', '%s', NEW.currency, 0, 0, 0, 0);
			RETURN NULL;
		END $$;
		CREATE TRIGGER close_july_by_hand AFTER INSERT ON royalty_statements
			FOR EACH ROW WHEN (NEW.period = '2026-06-01')
			EXECUTE FUNCTION close_july_by_hand();
	`, admin.ID)); err != nil {
		t.Fatalf("close July by hand once June is closed: %v", err)
	}

	deps := Deps{DB: pg.OpenContentStatsDB(t), Logger: discardLogger()}
	if err := (RoyaltyStatementClose{}).run(ctx, deps, time.Date(2026, time.September, 5, 12, 0, 0, 0, royaltySeoul)); err != nil {
		t.Fatalf("run: %v", err)
	}
	assertClosedPeriods(t, pg.DB, tenant, "2026-06", "2026-07", "2026-08")

	if got := countRows(t, pg.DB,
		"SELECT count(*) FROM royalty_statements WHERE tenant_id = $1 AND period = '2026-07-01' AND closed_by_user_id = $2", tenant, admin.ID,
	); got != 1 {
		t.Fatalf("July statements closed by the admin = %d, want 1", got)
	}
	// The pass records the months it closed, and July is not one of them.
	if got := countRows(t, pg.DB,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'royalty_statement_closed'", tenant,
	); got != 2 {
		t.Fatalf("audit entries of the pass = %d, want 2", got)
	}
}

// Row-level security would hide every tenant's config from a role that does not
// reach every tenant, and a pass that saw none would succeed having closed
// nothing.
func TestDBRoyaltyStatementCloseRefusesARoleUnderRowLevelSecurity(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	deps := Deps{DB: pg.OpenAdminDB(t), Logger: discardLogger()}
	if err := (RoyaltyStatementClose{}).Run(context.Background(), deps); err == nil {
		t.Fatal("Run under row-level security returned no error, want one")
	}
}

// A pass counts a tenant's owed months from when it chose automatic closing,
// so the schema refuses an automatic row that does not say when that was.
func TestDBAutomaticRoyaltyConfigRequiresItsStart(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	tenant := seedRoyaltyTenant(t, pg, "ROYALTYNOSN1")
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO tenant_royalty_config (tenant_id, close_mode, auto_close_day)
		VALUES ($1, 'automatic', 5)
	`, tenant); err == nil {
		t.Fatal("automatic closing without automatic_since was stored, want it refused")
	}
}

func seedRoyaltyTenant(t *testing.T, pg *testutil.PostgresEnv, publicID string) uuid.UUID {
	t.Helper()
	tenant := pg.SeedTenant(t, publicID, strings.ToLower(publicID)+".example.com", "Royalty "+publicID)
	setTenantTimeZone(t, pg.DB, tenant.ID, royaltySeoul.String())
	return tenant.ID
}

func setAutomaticClose(t *testing.T, db *sql.DB, tenantID uuid.UUID, closeDay int, since time.Time) {
	t.Helper()
	if _, err := db.ExecContext(context.Background(), `
		INSERT INTO tenant_royalty_config (tenant_id, close_mode, auto_close_day, automatic_since)
		VALUES ($1, 'automatic', $2, $3)
	`, tenantID, closeDay, since); err != nil {
		t.Fatalf("set automatic closing: %v", err)
	}
}

func seedRoyaltySale(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID, episodeID uuid.UUID, price int32, purchasedAt time.Time) {
	t.Helper()
	currency := pg.TenantCurrency(t, tenantID)
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, uuid.Must(uuid.NewV7()), tenantID, userID, episodeID, price, purchasedAt, currency); err != nil {
		t.Fatalf("insert sale: %v", err)
	}
}

func assertClosedPeriods(t *testing.T, db *sql.DB, tenantID uuid.UUID, want ...string) {
	t.Helper()
	rows, err := db.QueryContext(context.Background(),
		"SELECT period FROM royalty_statements WHERE tenant_id = $1 ORDER BY period", tenantID,
	)
	if err != nil {
		t.Fatalf("list statements: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	got := []string{}
	for rows.Next() {
		var period time.Time
		if err := rows.Scan(&period); err != nil {
			t.Fatalf("scan statement: %v", err)
		}
		got = append(got, royalties.FormatPeriod(period))
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list statements: %v", err)
	}
	if want == nil {
		want = []string{}
	}
	if !slices.Equal(got, want) {
		t.Fatalf("closed months of tenant %s = %v, want %v", tenantID, got, want)
	}
}

func mustLoadLocation(name string) *time.Location {
	location, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return location
}
