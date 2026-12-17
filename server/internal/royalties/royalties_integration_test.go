package royalties

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/csvexport"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/tenantconn"
	"github.com/publira/publira/server/internal/testutil"
)

// royaltyTenant is one tenant with a priced episode and a reader to buy it.
type royaltyTenant struct {
	pg      *testutil.PostgresEnv
	id      uuid.UUID
	reader  uuid.UUID
	episode uuid.UUID
	// db hands the close and the preview a connection of a role they run as in
	// production, so a missing grant or a row-level security policy that
	// hides a row fails a test. pg.DB, the superuser, only seeds and reads
	// back. The caller gives the connection back with release.
	db func(t *testing.T) (db TxBeginner, release func())
}

// seedRoyaltyTenant names the tenant's rows after prefix, which is ten
// characters so that each public ID fills its twelve.
func seedRoyaltyTenant(t *testing.T, pg *testutil.PostgresEnv, prefix, timeZone string) royaltyTenant {
	t.Helper()
	tenant := pg.SeedTenant(t, prefix+"TN", prefix+".example.com", "Royalty "+prefix)
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: prefix + "SE"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: prefix + "EP",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	reader := pg.SeedEndUser(t, tenant.ID, prefix+"RD", "reader@"+prefix+".example.com", "Reader")
	admin := pg.OpenAdminDB(t)
	f := royaltyTenant{pg: pg, id: tenant.ID, reader: reader.ID, episode: episode.ID}
	f.db = func(t *testing.T) (TxBeginner, func()) { return tenantConn(t, admin, f.id) }
	f.setTimeZone(t, timeZone)
	return f
}

// tenantConn is a connection of db bound to the tenant, which is what the
// admin API hands the close and the preview for each request: publira_admin
// sees only the rows of the tenant app.current_tenant_id names. It is a
// connection of its own each time, as two requests are, so a close made while
// another is open does not wait for that one's transaction.
func tenantConn(t *testing.T, db *sql.DB, tenantID uuid.UUID) (*sql.Conn, func()) {
	t.Helper()
	conn, release, err := tenantconn.Acquire(context.Background(), db, tenantID, nil)
	if err != nil {
		t.Fatalf("bind a connection to tenant %s: %v", tenantID, err)
	}
	return conn, release
}

// conn is a connection f.db hands out, given back when the test ends, for a
// test that calls CloseStatement or PreviewStatement itself.
func (f royaltyTenant) conn(t *testing.T) TxBeginner {
	t.Helper()
	db, release := f.db(t)
	t.Cleanup(release)
	return db
}

// onMaintenancePool is f with the close and the preview run as
// publira_content_stats, the login of the maintenance job that closes a
// month on a tenant's close day, which reaches every tenant without binding a
// connection to one.
func (f royaltyTenant) onMaintenancePool(t *testing.T) royaltyTenant {
	t.Helper()
	maintenance := f.pg.OpenContentStatsDB(t)
	f.db = func(*testing.T) (TxBeginner, func()) { return maintenance, func() {} }
	return f
}

// setTimeZone stands in for a Tenant admin saving another zone, which is the
// zone every month not closed yet is resolved in from then on.
func (f royaltyTenant) setTimeZone(t *testing.T, timeZone string) {
	t.Helper()
	if _, err := f.pg.DB.ExecContext(context.Background(), "UPDATE tenants SET timezone = $2 WHERE id = $1", f.id, timeZone); err != nil {
		t.Fatalf("set tenant time zone to %s: %v", timeZone, err)
	}
}

func (f royaltyTenant) sell(t *testing.T, purchasedAt time.Time) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	if _, err := f.pg.DB.ExecContext(context.Background(), `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, 500, $5, $6)
	`, id, f.id, f.reader, f.episode, purchasedAt, f.pg.TenantCurrency(t, f.id)); err != nil {
		t.Fatalf("insert sale at %s: %v", purchasedAt.Format(time.RFC3339), err)
	}
	return id
}

// refundInFull stands in for a refund notification of the whole price.
func (f royaltyTenant) refundInFull(t *testing.T, purchaseID uuid.UUID) {
	t.Helper()
	if _, err := f.pg.DB.ExecContext(context.Background(), `
		UPDATE purchases SET refunded_amount = price_at_purchase, refunded_at = now(), revoked_at = now(), revocation_reason = 'refund' WHERE id = $1
	`, purchaseID); err != nil {
		t.Fatalf("refund purchase %s: %v", purchaseID, err)
	}
}

func (f royaltyTenant) month(period string, timeZone string) Month {
	parsed, err := ParsePeriod(period)
	if err != nil {
		panic(err)
	}
	return Month{TenantID: f.id, Period: parsed, TimeZone: timeZone}
}

func (f royaltyTenant) close(t *testing.T, month Month) dbmodels.RoyaltyStatement {
	t.Helper()
	db, release := f.db(t)
	defer release()
	statement, err := CloseStatement(context.Background(), db, month, uuid.NullUUID{}, nil)
	if err != nil {
		t.Fatalf("close %s in %s: %v", FormatPeriod(month.Period), month.TimeZone, err)
	}
	return statement
}

func (f royaltyTenant) preview(t *testing.T, month Month, now time.Time) Computation {
	t.Helper()
	db, release := f.db(t)
	defer release()
	computation, err := PreviewStatement(context.Background(), db, month, now)
	if err != nil {
		t.Fatalf("preview %s in %s: %v", FormatPeriod(month.Period), month.TimeZone, err)
	}
	return computation
}

func utc(year int, month time.Month, day, hour int) time.Time {
	return time.Date(year, month, day, hour, 0, 0, 0, time.UTC)
}

func assertBounds(t *testing.T, label string, got Bounds, start, end time.Time) {
	t.Helper()
	if !got.Start.Equal(start) || !got.End.Equal(end) {
		t.Fatalf("%s runs from %s to %s, want %s to %s", label,
			got.Start.UTC().Format(time.RFC3339), got.End.UTC().Format(time.RFC3339),
			start.Format(time.RFC3339), end.Format(time.RFC3339))
	}
}

func TestDBMonthEndsAtTheNextMidnightInItsZone(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	f := seedRoyaltyTenant(t, pg, "ROYALSEOUL", "Asia/Seoul")
	july := f.month("2026-07", "Asia/Seoul")
	endOfJulyInSeoul := utc(2026, time.July, 31, 15)

	if _, err := PreviewStatement(context.Background(), f.conn(t), july, utc(2026, time.June, 30, 15).Add(-time.Second)); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("preview a second before the Seoul month starts error = %v, want ErrNotStarted", err)
	}
	statement := f.close(t, july)
	assertBounds(t, "July", Bounds{Start: statement.StartsAt, End: statement.EndsAt}, utc(2026, time.June, 30, 15), endOfJulyInSeoul)
}

// A sale late on 31 March in UTC is early on 1 April in Tokyo, so it is the
// one the two zones disagree about. Whichever way the zone changes after
// March is closed, the sale is counted in exactly one of the two months, and
// April ends at its own midnight in the zone the tenant has now.
func TestDBMonthAfterAClosedStatementStartsWhereItEnded(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	sale := utc(2026, time.March, 31, 20)

	cases := []struct {
		name        string
		prefix      string
		closedIn    string
		changedTo   string
		marchGross  int64
		aprilGross  int64
		aprilStarts time.Time
		aprilEnds   time.Time
	}{
		{
			name:        "Asia/Tokyo to UTC",
			prefix:      "ROYALJPUTC",
			closedIn:    "Asia/Tokyo",
			changedTo:   "UTC",
			marchGross:  0,
			aprilGross:  500,
			aprilStarts: utc(2026, time.March, 31, 15),
			aprilEnds:   utc(2026, time.May, 1, 0),
		},
		{
			name:        "UTC to Asia/Tokyo",
			prefix:      "ROYALUTCJP",
			closedIn:    "UTC",
			changedTo:   "Asia/Tokyo",
			marchGross:  500,
			aprilGross:  0,
			aprilStarts: utc(2026, time.April, 1, 0),
			aprilEnds:   utc(2026, time.April, 30, 15),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := seedRoyaltyTenant(t, pg, tc.prefix, tc.closedIn)
			f.sell(t, sale)

			march := f.close(t, f.month("2026-03", tc.closedIn))
			if march.TotalGross != tc.marchGross {
				t.Fatalf("March gross = %d, want %d", march.TotalGross, tc.marchGross)
			}

			f.setTimeZone(t, tc.changedTo)
			april := f.month("2026-04", tc.changedTo)

			preview := f.preview(t, april, utc(2026, time.April, 15, 0))
			assertBounds(t, "April's preview", preview.Bounds, tc.aprilStarts, tc.aprilEnds)
			if preview.Totals.Gross != tc.aprilGross {
				t.Fatalf("April's preview gross = %d, want %d", preview.Totals.Gross, tc.aprilGross)
			}

			statement := f.close(t, april)
			assertBounds(t, "April's statement", Bounds{Start: statement.StartsAt, End: statement.EndsAt}, tc.aprilStarts, tc.aprilEnds)
			if statement.TotalGross != tc.aprilGross {
				t.Fatalf("April's statement gross = %d, want %d", statement.TotalGross, tc.aprilGross)
			}
			if statement.TimeZone != tc.changedTo {
				t.Fatalf("April's statement zone = %q, want %q", statement.TimeZone, tc.changedTo)
			}
		})
	}
}

// Months may be closed out of order, so the month before a closed one ends
// where that statement started, not at its own midnight in the zone the
// tenant has moved to since.
func TestDBMonthBeforeAClosedStatementEndsWhereItStarted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	f := seedRoyaltyTenant(t, pg, "ROYALGAP01", "Asia/Tokyo")
	f.sell(t, utc(2026, time.March, 31, 20))

	april := f.close(t, f.month("2026-04", "Asia/Tokyo"))
	if april.TotalGross != 500 {
		t.Fatalf("April gross = %d, want 500", april.TotalGross)
	}

	f.setTimeZone(t, "UTC")
	march := f.month("2026-03", "UTC")
	// March ends at April's start, nine hours before its UTC midnight.
	statement := f.close(t, march)
	assertBounds(t, "March", Bounds{Start: statement.StartsAt, End: statement.EndsAt}, utc(2026, time.March, 1, 0), utc(2026, time.March, 31, 15))
	if statement.TotalGross != 0 {
		t.Fatalf("March gross = %d, want 0: the sale is April's", statement.TotalGross)
	}
}

// Two adjacent months closed at once each resolve their bounds before the
// other's statement is visible. Here April is closed in UTC while March, cut
// in Tokyo, is about to commit: March is rolled back, runs again, and ends
// where April starts, so the sale late on 31 March in UTC is counted once.
func TestDBAdjacentMonthsClosedAtOnceShareTheirBoundary(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	f := seedRoyaltyTenant(t, pg, "ROYALRACE1", "Asia/Tokyo")
	f.sell(t, utc(2026, time.March, 31, 20))

	var april dbmodels.RoyaltyStatement
	attempts := 0
	march, err := CloseStatement(context.Background(), f.conn(t), f.month("2026-03", "Asia/Tokyo"), uuid.NullUUID{},
		func(context.Context, *dbmodels.Queries, dbmodels.RoyaltyStatement) error {
			attempts++
			if attempts == 1 {
				april = f.close(t, f.month("2026-04", "UTC"))
			}
			return nil
		})
	if err != nil {
		t.Fatalf("close March beside April: %v", err)
	}
	if attempts != 2 {
		t.Fatalf("March was written %d times, want twice: once beside an April it could not see, once after", attempts)
	}

	assertBounds(t, "April", Bounds{Start: april.StartsAt, End: april.EndsAt}, utc(2026, time.April, 1, 0), utc(2026, time.May, 1, 0))
	assertBounds(t, "March", Bounds{Start: march.StartsAt, End: march.EndsAt}, utc(2026, time.February, 28, 15), april.StartsAt)
	if march.TotalGross+april.TotalGross != 500 || march.TotalGross != 500 {
		t.Fatalf("March gross = %d and April gross = %d, want the sale in March alone", march.TotalGross, april.TotalGross)
	}
}

// A statement is in the currency the tenant sold in when it was closed, and
// keeps it once the tenant sells in another: its totals are amounts of that
// currency, which the tenant's later one would misstate. A month still open
// counts only the sales paid in the tenant's currency as it is now.
func TestDBStatementKeepsTheCurrencyItWasClosedIn(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	f := seedRoyaltyTenant(t, pg, "ROYALCURRY", "UTC")
	closedIn := pg.TenantCurrency(t, f.id)
	f.sell(t, utc(2026, time.July, 10, 0))
	f.sell(t, utc(2026, time.August, 10, 0))
	statement := f.close(t, f.month("2026-07", "UTC"))
	if statement.Currency != closedIn || statement.TotalGross != 500 {
		t.Fatalf("July closed in %s with gross %d, want %s with 500", statement.Currency, statement.TotalGross, closedIn)
	}

	changedTo := "EUR"
	if closedIn == changedTo {
		changedTo = "GBP"
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_locale, default_currency)
		VALUES (TRUE, 'en', $1)
		ON CONFLICT (singleton) DO UPDATE SET default_currency = EXCLUDED.default_currency
	`, changedTo); err != nil {
		t.Fatalf("change the platform default currency to %s: %v", changedTo, err)
	}

	stored, err := dbmodels.New(pg.DB).GetRoyaltyStatementByPeriod(ctx, dbmodels.GetRoyaltyStatementByPeriodParams{
		TenantID: f.id,
		Period:   statement.Period,
	})
	if err != nil {
		t.Fatalf("read July: %v", err)
	}
	if stored.Currency != closedIn {
		t.Fatalf("July reads as %s after the change, want %s as closed", stored.Currency, closedIn)
	}
	august := f.preview(t, f.month("2026-08", "UTC"), utc(2026, time.September, 1, 0))
	if august.Currency != changedTo || august.Totals.Gross != 0 {
		t.Fatalf("August previews in %s with gross %d, want %s with no sale in it", august.Currency, august.Totals.Gross, changedTo)
	}
}

// Two months closed at once, neither next to the other, would each carry a
// refund of an earlier month that neither yet sees the other carrying. Here
// April carries it while February is about to commit: February is rolled
// back, runs again, finds the refund carried, and carries nothing.
func TestDBRefundCarriedByTwoClosesAtOnceIsTakenBackOnce(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	f := seedRoyaltyTenant(t, pg, "ROYALTWICE", "UTC")
	sale := f.sell(t, utc(2026, time.January, 10, 0))
	f.close(t, f.month("2026-01", "UTC"))
	f.refundInFull(t, sale)

	var april dbmodels.RoyaltyStatement
	attempts := 0
	february, err := CloseStatement(context.Background(), f.conn(t), f.month("2026-02", "UTC"), uuid.NullUUID{},
		func(context.Context, *dbmodels.Queries, dbmodels.RoyaltyStatement) error {
			attempts++
			if attempts == 1 {
				april = f.close(t, f.month("2026-04", "UTC"))
			}
			return nil
		})
	if err != nil {
		t.Fatalf("close February beside April: %v", err)
	}
	if attempts != 2 {
		t.Fatalf("February was written %d times, want twice: once beside an April it could not see, once after", attempts)
	}
	if april.TotalAdjustment != -500 || february.TotalAdjustment != 0 {
		t.Fatalf("April adjustment = %d and February adjustment = %d, want the refund in April alone", april.TotalAdjustment, february.TotalAdjustment)
	}
}

// A close that read an Author's credit before the Author was deleted does not
// write a line naming nobody. The deletion here takes the credit away and the
// Author with it in one transaction, which is what the close sees when the
// last credit is removed after it read them and the Author deleted before it
// writes its lines: the close waits for the deletion, is rolled back, and runs
// again without the credit.
func TestDBCloseWaitsForAnAuthorBeingDeleted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	f := seedRoyaltyTenant(t, pg, "ROYALGONE0", "UTC")
	creator := pg.SeedCreator(t, f.id, testutil.CreatorSeed{PublicID: "ROYALGONE0CR", Name: "Author being deleted"})
	pg.SeedEpisodeCreator(t, f.id, f.episode, creator.ID, "")
	f.sell(t, utc(2026, time.March, 10, 0))

	ctx := context.Background()
	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	for _, query := range []string{
		"DELETE FROM episode_creators WHERE creator_id = $1",
		"DELETE FROM creators WHERE id = $1",
	} {
		if _, err := tx.ExecContext(ctx, query, creator.ID); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}

	db := f.conn(t)
	closed := make(chan error, 1)
	go func() {
		_, err := CloseStatement(ctx, db, f.month("2026-03", "UTC"), uuid.NullUUID{}, nil)
		closed <- err
	}()

	select {
	case err := <-closed:
		t.Fatalf("the close did not wait for the Author being deleted: %v", err)
	case <-time.After(500 * time.Millisecond):
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}

	if err := <-closed; err != nil {
		t.Fatalf("close March once the Author is gone: %v", err)
	}
	for _, table := range []string{"royalty_statement_lines", "royalty_statement_creator_subtotals"} {
		var count int
		if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM "+table+" WHERE creator_id = $1", creator.ID).Scan(&count); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if count != 0 {
			t.Errorf("rows of %s naming the deleted Author = %d, want 0", table, count)
		}
	}
}

// A month is over a few minutes after it ends, on the database's clock: a sale
// is dated by the start of the transaction that records it, and one that began
// just before the end may still be committing. August is written here as
// closed and starting some time ago by that clock, so that July ends then.
func TestDBMonthIsOverAFewMinutesAfterItEndsOnTheDatabaseClock(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	cases := []struct {
		name     string
		prefix   string
		endedAgo time.Duration
		want     error
	}{
		{name: "a minute ago", prefix: "ROYALMARG1", endedAgo: time.Minute, want: ErrNotOver},
		{name: "ten minutes ago", prefix: "ROYALMARG2", endedAgo: 10 * time.Minute},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := seedRoyaltyTenant(t, pg, tc.prefix, "UTC")
			var databaseNow time.Time
			if err := pg.DB.QueryRowContext(ctx, "SELECT now()").Scan(&databaseNow); err != nil {
				t.Fatalf("read the database clock: %v", err)
			}
			august := f.month("2026-08", "UTC")
			if _, err := dbmodels.New(pg.DB).InsertRoyaltyStatement(ctx, dbmodels.InsertRoyaltyStatementParams{
				ID:       uuid.Must(uuid.NewV7()),
				TenantID: f.id,
				Period:   august.Period,
				TimeZone: august.TimeZone,
				StartsAt: databaseNow.Add(-tc.endedAgo),
				EndsAt:   databaseNow,
				Currency: pg.TenantCurrency(t, f.id),
			}); err != nil {
				t.Fatalf("write August as closed: %v", err)
			}

			_, err := CloseStatement(ctx, f.conn(t), f.month("2026-07", "UTC"), uuid.NullUUID{}, nil)
			if !errors.Is(err, tc.want) {
				t.Fatalf("close July error = %v, want %v", err, tc.want)
			}
		})
	}
}

// A sale whose transaction began before its month ended and committed after
// the month was closed is in no statement of that month. The next close of a
// later month counts it with its own sales, on the line of the episode's
// credit, and no close after that counts it again: a refund of it is taken
// back from the line that counted it. The admin API and the maintenance job
// both close a month, so it is checked on the role of each.
func TestDBSaleRecordedAfterItsMonthWasClosedIsCountedByTheNextClose(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	cases := []struct {
		name   string
		prefix string
		role   func(t *testing.T, f royaltyTenant) royaltyTenant
	}{
		{
			name:   "admin API",
			prefix: "ROYALLATE1",
			role:   func(_ *testing.T, f royaltyTenant) royaltyTenant { return f },
		},
		{
			name:   "maintenance job",
			prefix: "ROYALLATE2",
			role:   func(t *testing.T, f royaltyTenant) royaltyTenant { return f.onMaintenancePool(t) },
		},
	}
	// One after the other: on tables this small PostgreSQL takes a
	// serializable read's locks on the whole relation, so two tenants closed
	// at once conflict past the close's retries.
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			saleRecordedAfterItsMonthWasClosed(t, tc.role(t, seedRoyaltyTenant(t, pg, tc.prefix, "UTC")), tc.prefix)
		})
	}
}

func saleRecordedAfterItsMonthWasClosed(t *testing.T, f royaltyTenant, prefix string) {
	t.Helper()
	pg := f.pg
	ctx := context.Background()
	creator := pg.SeedCreator(t, f.id, testutil.CreatorSeed{PublicID: prefix + "CR", Name: "Author"})
	pg.SeedEpisodeCreator(t, f.id, f.episode, creator.ID, "")
	if _, err := pg.DB.ExecContext(ctx, "UPDATE episode_creators SET share_bps = 5000 WHERE episode_id = $1", f.episode); err != nil {
		t.Fatalf("set the share: %v", err)
	}

	f.sell(t, utc(2026, time.July, 10, 0))
	july := f.close(t, f.month("2026-07", "UTC"))
	if july.TotalGross != 500 {
		t.Fatalf("July gross = %d, want 500", july.TotalGross)
	}

	late := f.sell(t, utc(2026, time.July, 31, 23))
	f.sell(t, utc(2026, time.August, 10, 0))
	// An earlier month closed out of order counts none of July's late sales,
	// as it carries none of July's refunds.
	if june := f.close(t, f.month("2026-06", "UTC")); june.TotalGross != 0 {
		t.Fatalf("June gross = %d, want 0", june.TotalGross)
	}
	if preview := f.preview(t, f.month("2026-08", "UTC"), utc(2026, time.August, 15, 0)); preview.Totals.Gross != 1000 {
		t.Fatalf("August's preview gross = %d, want 1000 with July's late sale", preview.Totals.Gross)
	}
	august := f.close(t, f.month("2026-08", "UTC"))
	if august.TotalGross != 1000 || august.TotalPayout != 500 {
		t.Fatalf("August gross = %d and payout = %d, want 1000 and 500 with July's late sale", august.TotalGross, august.TotalPayout)
	}
	augustLines, err := dbmodels.New(pg.DB).ListRoyaltyStatementLinesForExport(ctx, dbmodels.ListRoyaltyStatementLinesForExportParams{
		TenantID:    f.id,
		StatementID: august.ID,
		RowLimit:    csvexport.MaxRows,
	})
	if err != nil {
		t.Fatalf("read August's lines: %v", err)
	}
	if len(augustLines) != 1 || augustLines[0].SaleCount != 2 || augustLines[0].GrossAmount != 1000 {
		t.Fatalf("August's lines = %+v, want one line of both sales", augustLines)
	}

	if september := f.close(t, f.month("2026-09", "UTC")); september.TotalGross != 0 || september.TotalAdjustment != 0 {
		t.Fatalf("September gross = %d and adjustment = %d, want nothing counted twice", september.TotalGross, september.TotalAdjustment)
	}

	f.refundInFull(t, late)
	october := f.close(t, f.month("2026-10", "UTC"))
	if october.TotalAdjustment != -500 || october.TotalPayout != -250 {
		t.Fatalf("October adjustment = %d and payout = %d, want -500 and -250", october.TotalAdjustment, october.TotalPayout)
	}
	octoberLines, err := dbmodels.New(pg.DB).ListRoyaltyStatementLinesForExport(ctx, dbmodels.ListRoyaltyStatementLinesForExportParams{
		TenantID:    f.id,
		StatementID: october.ID,
		RowLimit:    csvexport.MaxRows,
	})
	if err != nil {
		t.Fatalf("read October's lines: %v", err)
	}
	if len(octoberLines) != 1 || octoberLines[0].AdjustedStatementID != (uuid.NullUUID{UUID: august.ID, Valid: true}) || octoberLines[0].SaleCount != -1 {
		t.Fatalf("October's lines = %+v, want one adjustment of August's line", octoberLines)
	}

	var (
		counted   int
		countedBy uuid.UUID
	)
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*), (array_agg(statement_id))[1]
		FROM royalty_statement_purchases
		WHERE purchase_id = $1 AND sale_count = 1
	`, late).Scan(&counted, &countedBy); err != nil {
		t.Fatalf("read what counted the late sale: %v", err)
	}
	if counted != 1 || countedBy != august.ID {
		t.Fatalf("statements counting the late sale = %d, first %s, want August's %s alone", counted, countedBy, august.ID)
	}
}
