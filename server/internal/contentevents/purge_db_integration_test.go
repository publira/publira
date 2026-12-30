package contentevents

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBRunDeletesOnlyExpiredEvents(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	now := time.Date(2026, time.August, 30, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PURGETENANT1", "purge.example.com", "Purge Tenant")
	otherTenant := pg.SeedTenant(t, "PURGETENANT2", "other-purge.example.com", "Other Purge Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PURGESERIES1"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PURGEEP0001"})
	otherSeries := pg.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "PURGESERIES2"})
	viewer := pg.SeedEndUser(t, tenant.ID, "PURGEVIEWER1", "viewer@purge.example.com", "Purge Viewer")
	otherViewer := pg.SeedEndUser(t, otherTenant.ID, "PURGEVIEWER2", "viewer@other-purge.example.com", "Other Purge Viewer")

	// The first tenant overrides the period down to thirty days; the other
	// follows a sixty-day default.
	table := retention.NewTable(
		retention.Periods{WithdrawnCommentDays: 180, ContentEventDays: 60, DailyRankingSnapshotDays: 90, WeeklyRankingSnapshotDays: 400},
		map[uuid.UUID]retention.Overrides{tenant.ID: {ContentEventDays: new(30)}},
	)
	cutoff := now.AddDate(0, 0, -30)
	otherCutoff := now.AddDate(0, 0, -60)

	// Three expired rows across two tenants, plus three rows that must
	// survive: one exactly at the cutoff (the period is exclusive), one after
	// it, and one the first tenant's shorter period would have taken but the
	// other tenant's does not.
	expired := []uuid.UUID{
		insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 1, occurredAt: cutoff.Add(-72 * time.Hour)}),
		insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 2, occurredAt: cutoff.Add(-time.Second)}),
		insertEvent(t, pg.DB, eventSeed{tenantID: otherTenant.ID, userID: otherViewer.ID, seriesID: otherSeries.ID, debounceBucket: 3, eventType: "series_view", occurredAt: otherCutoff.Add(-24 * time.Hour)}),
	}
	retained := []uuid.UUID{
		insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 4, occurredAt: cutoff}),
		insertEvent(t, pg.DB, eventSeed{tenantID: otherTenant.ID, userID: otherViewer.ID, seriesID: otherSeries.ID, debounceBucket: 5, eventType: "series_view", occurredAt: otherCutoff.Add(time.Hour)}),
		insertEvent(t, pg.DB, eventSeed{tenantID: otherTenant.ID, userID: otherViewer.ID, seriesID: otherSeries.ID, debounceBucket: 6, eventType: "series_view", occurredAt: cutoff.Add(-24 * time.Hour)}),
	}

	purger := New(pg.OpenContentStatsDB(t))
	opts := Options{Now: now, Retention: table}

	// A dry run reports the candidates and leaves every row in place.
	dryOpts := opts
	dryOpts.DryRun = true
	dry, err := purger.Run(context.Background(), dryOpts)
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if want := (Result{TenantCount: 2, RowCount: 3, DryRun: true}); dry != want {
		t.Fatalf("dry run result = %+v, want %+v", dry, want)
	}
	if got := countEvents(t, pg.DB); got != 6 {
		t.Fatalf("rows after dry run = %d, want 6", got)
	}

	// ChunkSize below the first tenant's candidate count forces its loop to
	// iterate: two chunks there, one for the tenant with a single candidate.
	opts.ChunkSize = 2
	result, err := purger.Run(context.Background(), opts)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (Result{TenantCount: 2, RowCount: 3, ChunkCount: 3}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, id := range expired {
		if eventExists(t, pg.DB, id) {
			t.Fatalf("expired event %s survived the purge", id)
		}
	}
	for _, id := range retained {
		if !eventExists(t, pg.DB, id) {
			t.Fatalf("retained event %s was purged", id)
		}
	}

	// Re-running finds nothing left to delete but still probes each tenant once.
	again, err := purger.Run(context.Background(), opts)
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (Result{TenantCount: 2, ChunkCount: 2}); again != want {
		t.Fatalf("second result = %+v, want %+v", again, want)
	}
}

// A period saved before the bound was enforced is shorter than the jobs that
// read the events need. The purge deletes by the bound instead, so it never
// takes an event younger than that.
func TestDBRunKeepsEventsYoungerThanTheBoundWhateverIsSaved(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	now := time.Date(2026, time.August, 30, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PURGEFLOOR01", "purge-floor.example.com", "Purge Floor Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PURGEFLOORS1"})
	viewer := pg.SeedEndUser(t, tenant.ID, "PURGEFLOORV1", "viewer@purge-floor.example.com", "Purge Floor Viewer")
	if _, err := pg.DB.ExecContext(ctx, "INSERT INTO tenant_retention_settings (tenant_id, content_event_days) VALUES ($1, 2)", tenant.ID); err != nil {
		t.Fatalf("save a period below the bound: %v", err)
	}

	bound := now.AddDate(0, 0, -retention.MinContentEventDays)
	expired := insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, debounceBucket: 1, eventType: "series_view", occurredAt: bound.Add(-time.Second)})
	retained := []uuid.UUID{
		insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, debounceBucket: 2, eventType: "series_view", occurredAt: bound}),
		insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID, debounceBucket: 3, eventType: "series_view", occurredAt: now.AddDate(0, 0, -3)}),
	}

	db := pg.OpenContentStatsDB(t)
	table, err := retention.LoadTable(ctx, dbmodels.New(db))
	if err != nil {
		t.Fatalf("LoadTable: %v", err)
	}
	if _, err := New(db).Run(ctx, Options{Now: now, Retention: table}); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if eventExists(t, pg.DB, expired) {
		t.Fatalf("the event older than the bound survived the purge")
	}
	for _, id := range retained {
		if !eventExists(t, pg.DB, id) {
			t.Fatalf("event %s, younger than the bound, was purged", id)
		}
	}
}

// The purge records each tenant's cutoff before it deletes anything, and a
// later run under a longer period does not move the record back: the events
// the earlier run took are gone whatever the period says now. A dry run
// deletes nothing and records nothing.
func TestDBRunRecordsTheFurthestCutoffItApplied(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()

	now := time.Date(2026, time.August, 30, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PURGEMARK001", "purge-mark.example.com", "Purge Mark Tenant")
	purger := New(pg.OpenContentStatsDB(t))
	purgedBefore := func() (time.Time, bool) {
		t.Helper()
		return purgeRecord(t, pg.DB, tenant.ID)
	}

	if _, err := purger.Run(ctx, Options{Now: now, Retention: eventRetention(30), DryRun: true}); err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if at, ok := purgedBefore(); ok {
		t.Fatalf("a dry run recorded a purge before %s", at.Format(time.RFC3339))
	}

	if _, err := purger.Run(ctx, Options{Now: now, Retention: eventRetention(30)}); err != nil {
		t.Fatalf("Run under 30 days: %v", err)
	}
	want := now.AddDate(0, 0, -30)
	if at, ok := purgedBefore(); !ok || !at.Equal(want) {
		t.Fatalf("purged_before = %s (recorded %t), want %s", at.Format(time.RFC3339), ok, want.Format(time.RFC3339))
	}

	if _, err := purger.Run(ctx, Options{Now: now.AddDate(0, 0, 1), Retention: eventRetention(90)}); err != nil {
		t.Fatalf("Run under 90 days: %v", err)
	}
	if at, _ := purgedBefore(); !at.Equal(want) {
		t.Fatalf("purged_before = %s after a run under a longer period, want it kept at %s", at.Format(time.RFC3339), want.Format(time.RFC3339))
	}

	cutoffs, err := LoadCutoffs(ctx, dbmodels.New(pg.DB))
	if err != nil {
		t.Fatalf("LoadCutoffs: %v", err)
	}
	if got := cutoffs.For(tenant.ID, now.AddDate(0, 0, 1)); !got.Equal(want) {
		t.Fatalf("cutoff = %s, want the purge's %s", got.Format(time.RFC3339), want.Format(time.RFC3339))
	}
}

// The failing tenant is seeded first, and Run walks the tenants in id order,
// so whatever the healthy tenant lost was deleted after that failure.
func TestDBRunPurgesTheRemainingTenantsAfterOneFails(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	now := time.Date(2026, time.August, 30, 0, 0, 0, 0, time.UTC)
	cutoff := now.AddDate(0, 0, -30)
	broken := seedExpiredEvent(t, pg, "PURGEBROKEN1", "broken-purge.example.com", cutoff)
	healthy := seedExpiredEvent(t, pg, "PURGEHEALTH1", "healthy-purge.example.com", cutoff)
	rejectEventDeletesForTenant(t, pg.DB, broken.tenantID)

	result, err := New(pg.OpenContentStatsDB(t)).Run(t.Context(), Options{Now: now, Retention: eventRetention(30)})
	if err == nil || !strings.Contains(err.Error(), broken.tenantID.String()) {
		t.Fatalf("Run error = %v, want a failure naming tenant %s", err, broken.tenantID)
	}
	if strings.Contains(err.Error(), healthy.tenantID.String()) {
		t.Fatalf("Run error = %v, want no failure of tenant %s", err, healthy.tenantID)
	}
	if want := (Result{TenantCount: 1, RowCount: 1, ChunkCount: 1}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if !eventExists(t, pg.DB, broken.eventID) {
		t.Fatal("the failing tenant lost its event")
	}
	if eventExists(t, pg.DB, healthy.eventID) {
		t.Fatal("the expired event of the tenant after the failing one survived the purge")
	}
	// The mark goes down before the first delete, so the failure leaves it.
	if at, ok := purgeRecord(t, pg.DB, broken.tenantID); !ok || !at.Equal(cutoff) {
		t.Fatalf("purged_before of the failing tenant = %s (recorded %t), want %s", at.Format(time.RFC3339), ok, cutoff.Format(time.RFC3339))
	}
}

func TestDBRunStopsAtACancelledContext(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	now := time.Date(2026, time.August, 30, 0, 0, 0, 0, time.UTC)
	cutoff := now.AddDate(0, 0, -30)
	blocked := seedExpiredEvent(t, pg, "PURGEBLOCK01", "blocked-purge.example.com", cutoff)
	untried := seedExpiredEvent(t, pg, "PURGEUNTRIED", "untried-purge.example.com", cutoff)

	// SHARE lets the purge read the table and holds back its first DELETE, so
	// the context is cancelled while the first tenant is being purged.
	lock, err := pg.DB.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatalf("begin lock transaction: %v", err)
	}
	defer lock.Rollback() //nolint:errcheck
	if _, err := lock.ExecContext(t.Context(), "LOCK TABLE content_events IN SHARE MODE"); err != nil {
		t.Fatalf("lock content_events: %v", err)
	}

	type outcome struct {
		result Result
		err    error
	}
	purger := New(pg.OpenContentStatsDB(t))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	finished := make(chan outcome, 1)
	go func() {
		result, err := purger.Run(ctx, Options{Now: now, Retention: eventRetention(30)})
		finished <- outcome{result: result, err: err}
	}()
	testutil.WaitForBlockedCall(t, pg.DB, finished)
	cancel()

	got := <-finished
	if !errors.Is(got.err, context.Canceled) || !strings.Contains(got.err.Error(), blocked.tenantID.String()) {
		t.Fatalf("Run error = %v, want a cancellation naming tenant %s", got.err, blocked.tenantID)
	}
	if strings.Contains(got.err.Error(), untried.tenantID.String()) {
		t.Fatalf("Run error = %v, want the tenant after the cancellation left untried", got.err)
	}
	if got.result != (Result{}) {
		t.Fatalf("result = %+v, want nothing counted", got.result)
	}
	if !eventExists(t, pg.DB, untried.eventID) {
		t.Fatal("the tenant after the cancellation lost its event")
	}
	if at, ok := purgeRecord(t, pg.DB, untried.tenantID); ok {
		t.Fatalf("the run recorded a purge before %s for the tenant after the cancellation", at.Format(time.RFC3339))
	}
}

func TestDBRunRejectsTenantScopedRole(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	pg.SeedTenant(t, "PURGERLS0001", "rls-purge.example.com", "RLS Purge")

	_, err := New(pg.OpenAdminDB(t)).Run(context.Background(), Options{Now: time.Now().UTC()})
	if err == nil || !strings.Contains(err.Error(), "reaches every tenant") {
		t.Fatalf("Run error = %v, want the every-tenant requirement", err)
	}
}

func TestDBChunkQueryHasEligibleIndex(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin explain transaction: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	// Small tables tempt the planner into a sequential scan; the purge only
	// stays chunk-sized on large ones, where the index scan is what matters.
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable sequential scans: %v", err)
	}
	rows, err := tx.QueryContext(ctx, "EXPLAIN (COSTS OFF) "+dbmodels.DeleteExpiredContentEvents, uuid.Must(uuid.NewV7()), time.Now().UTC(), 10)
	if err != nil {
		t.Fatalf("explain chunk query: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var plan strings.Builder
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("scan plan: %v", err)
		}
		plan.WriteString(line)
		plan.WriteByte('\n')
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate plan: %v", err)
	}
	if !strings.Contains(plan.String(), "idx_content_events_tenant_occurred_at") {
		t.Fatalf("plan does not use idx_content_events_tenant_occurred_at:\n%s", plan.String())
	}
}

type eventSeed struct {
	tenantID       uuid.UUID
	eventType      string
	userID         uuid.UUID
	seriesID       uuid.UUID
	episodeID      uuid.UUID
	debounceBucket int64
	occurredAt     time.Time
}

func insertEvent(t *testing.T, db *sql.DB, seed eventSeed) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	eventType := seed.eventType
	if eventType == "" {
		eventType = "episode_view"
	}
	var episodeID any
	if seed.episodeID != uuid.Nil {
		episodeID = seed.episodeID
	}
	id := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO content_events (
			id, tenant_id, event_type, user_id, series_id, episode_id,
			debounce_bucket, occurred_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, id, seed.tenantID, eventType, seed.userID, seed.seriesID, episodeID, seed.debounceBucket, seed.occurredAt); err != nil {
		t.Fatalf("insert %s event: %v", eventType, err)
	}
	return id
}

// eventRetention keeps every tenant's content events for days.
func eventRetention(days int) retention.Table {
	return retention.NewTable(
		retention.Periods{WithdrawnCommentDays: 180, ContentEventDays: days, DailyRankingSnapshotDays: 90, WeeklyRankingSnapshotDays: 400},
		nil,
	)
}

type expiredEvent struct {
	tenantID uuid.UUID
	eventID  uuid.UUID
}

// seedExpiredEvent seeds a tenant whose only event expired an hour before
// cutoff. publicID also names its series and viewer.
func seedExpiredEvent(t *testing.T, pg *testutil.PostgresEnv, publicID, domain string, cutoff time.Time) expiredEvent {
	t.Helper()
	tenant := pg.SeedTenant(t, publicID, domain, "Purge Tenant "+publicID)
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: publicID})
	viewer := pg.SeedEndUser(t, tenant.ID, publicID, "viewer@"+domain, "Purge Viewer")
	return expiredEvent{
		tenantID: tenant.ID,
		eventID: insertEvent(t, pg.DB, eventSeed{
			tenantID: tenant.ID, userID: viewer.ID, seriesID: series.ID,
			debounceBucket: 1, eventType: "series_view", occurredAt: cutoff.Add(-time.Hour),
		}),
	}
}

// rejectEventDeletesForTenant makes every content event delete for one tenant
// fail, so a test can watch what the run does with the tenants after it.
func rejectEventDeletesForTenant(t *testing.T, db *sql.DB, tenantID uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := db.ExecContext(ctx, `
		CREATE FUNCTION reject_content_event_delete() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'content event delete rejected by test trigger';
		END;
		$$
	`); err != nil {
		t.Fatalf("create rejection function: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		CREATE TRIGGER reject_content_event_delete
		BEFORE DELETE ON content_events
		FOR EACH ROW WHEN (OLD.tenant_id = '%s'::uuid)
		EXECUTE FUNCTION reject_content_event_delete()
	`, tenantID)); err != nil {
		t.Fatalf("create rejection trigger: %v", err)
	}
}

// purgeRecord reads the cutoff content_event_purges holds for the tenant, and
// whether it holds one.
func purgeRecord(t *testing.T, db *sql.DB, tenantID uuid.UUID) (time.Time, bool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var at time.Time
	err := db.QueryRowContext(ctx, "SELECT purged_before FROM content_event_purges WHERE tenant_id = $1", tenantID).Scan(&at)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, false
	}
	if err != nil {
		t.Fatalf("read the purge record: %v", err)
	}
	return at, true
}

func countEvents(t *testing.T, db *sql.DB) int64 {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int64
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM content_events").Scan(&count); err != nil {
		t.Fatalf("count content events: %v", err)
	}
	return count
}

func eventExists(t *testing.T, db *sql.DB, id uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM content_events WHERE id = $1)", id).Scan(&exists); err != nil {
		t.Fatalf("look up content event: %v", err)
	}
	return exists
}
