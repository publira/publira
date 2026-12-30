package contentranking

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

// The cutoffs every purge test runs with under the default periods: 92 and
// 243 days before purgeNow. They are far apart so a period can be expired
// under one ranking key and still current under the other.
const (
	dailyCutoffDate  = "2026-06-01"
	weeklyCutoffDate = "2026-01-01"
)

var (
	purgeNow             = time.Date(2026, time.September, 1, 6, 0, 0, 0, time.UTC)
	defaultPurgePeriods  = retention.Periods{WithdrawnCommentDays: 180, ContentEventDays: 90, DailyRankingSnapshotDays: 92, WeeklyRankingSnapshotDays: 243}
	overriddenDailyDays  = 30
	overriddenDailyUntil = "2026-08-02"
)

func TestDBPurgeRunDeletesOnlyExpiredSnapshots(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	tenant := pg.SeedTenant(t, "PURGERANK001", "purge-rankings.example.com", "Purge Ranking Tenant")
	other := pg.SeedTenant(t, "PURGERANK002", "other-purge-rankings.example.com", "Other Purge Ranking Tenant")

	expired := []uuid.UUID{
		// Past the daily cutoff, with a newer daily period behind it.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-31"}),
		// The row an earlier algorithm_version left in that same period. It is
		// no more current than the row beside it, so retention takes it too.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-31", algorithmVersion: AlgorithmVersion - 1}),
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2025-12-31"}),
		// A second tenant proves the sweep is not scoped to the first one.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: other.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-01"}),
		// The second tenant keeps daily snapshots for thirty days only, so a
		// period the default would still keep is gone for it.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: other.ID, rankingKey: DailyRankingKey, periodEnd: "2026-07-15"}),
	}
	retained := []uuid.UUID{
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28"}),
		// Exactly at the cutoff: the comparison is exclusive.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: dailyCutoffDate}),
		// Long past the daily cutoff, but weekly snapshots are kept far longer.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2026-05-31"}),
		// The only episode ranking this tenant has, and expired. The newest
		// period of a group survives whatever the cutoff says, because it is
		// the one the public site reads.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-30", entityType: "episode"}),
		// A ranking key with no retention configured is left alone.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: "monthly", periodEnd: "2020-01-01"}),
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: other.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28"}),
		// The same period as the second tenant's expired one, kept under the
		// first tenant's default.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-07-15"}),
		// Exactly at the second tenant's own cutoff.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: other.ID, rankingKey: DailyRankingKey, periodEnd: overriddenDailyUntil}),
	}

	purger := NewPurger(pg.OpenContentStatsDB(t))
	options := purgeOptions(false)
	options.Retention = retention.NewTable(defaultPurgePeriods, map[uuid.UUID]retention.Overrides{
		other.ID: {DailyRankingSnapshotDays: &overriddenDailyDays},
	})

	// A dry run reports the candidates and leaves every row in place.
	dryOptions := options
	dryOptions.DryRun = true
	dry, err := purger.Run(context.Background(), dryOptions)
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 2, RowCount: 5, DryRun: true}); dry != want {
		t.Fatalf("dry run result = %+v, want %+v", dry, want)
	}
	if got := countSnapshots(t, pg.DB); got != 13 {
		t.Fatalf("rows after dry run = %d, want 13", got)
	}

	result, err := purger.Run(context.Background(), options)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 2, RowCount: 5, ChunkCount: 2}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, id := range expired {
		if snapshotExists(t, pg.DB, id) {
			t.Fatalf("expired snapshot %s survived the purge", id)
		}
	}
	for _, id := range retained {
		if !snapshotExists(t, pg.DB, id) {
			t.Fatalf("retained snapshot %s was purged", id)
		}
	}

	// Re-running over the same cutoffs finds nothing left to delete.
	repeat, err := purger.Run(context.Background(), options)
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 2, ChunkCount: 2}); repeat != want {
		t.Fatalf("second result = %+v, want %+v", repeat, want)
	}
	if got := countSnapshots(t, pg.DB); got != int64(len(retained)) {
		t.Fatalf("rows after purge = %d, want %d", got, len(retained))
	}
}

func TestDBPurgeRunDeletesInChunks(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PURGECHUNK01", "chunked-purge-rankings.example.com", "Chunked Purge Ranking Tenant")

	// Four expired periods plus the newest one, which is never a candidate.
	for _, periodEnd := range []string{"2026-05-27", "2026-05-28", "2026-05-29", "2026-05-30", "2026-08-28"} {
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: periodEnd})
	}

	options := purgeOptions(false)
	options.ChunkSize = 2
	result, err := NewPurger(pg.OpenContentStatsDB(t)).Run(context.Background(), options)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	// Two full chunks, then a third that comes up short and ends the run.
	if want := (PurgeResult{TenantCount: 1, RowCount: 4, ChunkCount: 3}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if got := countSnapshots(t, pg.DB); got != 1 {
		t.Fatalf("rows after purge = %d, want 1", got)
	}
}

func TestDBPurgeRunDropsGenreSnapshotsOnTheTenantWideCutoffs(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PURGEGENRE01", "genre-purge-rankings.example.com", "Genre Purge Ranking Tenant")
	action := pg.SeedGenre(t, tenant.ID, testutil.GenreSeed{Name: "Action"})
	romance := pg.SeedGenre(t, tenant.ID, testutil.GenreSeed{Name: "Romance"})

	expired := []uuid.UUID{
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-31", genreID: action.ID}),
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2025-12-31", genreID: action.ID}),
	}
	retained := []uuid.UUID{
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28", genreID: action.ID}),
		// Exactly at the cutoff: the comparison is exclusive.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: dailyCutoffDate, genreID: action.ID}),
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2026-08-28", genreID: action.ID}),
		// Expired, and the newest period of this genre's daily ranking. Newer
		// periods of the tenant-wide ranking and of another genre do not make
		// it any less the one a reader of this genre would be shown.
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-30", genreID: romance.ID}),
		insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28"}),
	}

	result, err := NewPurger(pg.OpenContentStatsDB(t)).Run(context.Background(), purgeOptions(false))
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 1, RowCount: int64(len(expired)), ChunkCount: 1}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, id := range expired {
		if snapshotExists(t, pg.DB, id) {
			t.Fatalf("expired genre snapshot %s survived the purge", id)
		}
	}
	for _, id := range retained {
		if !snapshotExists(t, pg.DB, id) {
			t.Fatalf("retained snapshot %s was purged", id)
		}
	}
}

func TestDBPurgeRunKeepsTheNewestPeriodOfEachSurface(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PURGESURF001", "surface-purge-rankings.example.com", "Surface Purge Ranking Tenant")
	drama := pg.SeedGenre(t, tenant.ID, testutil.GenreSeed{Name: "Drama"})

	var expired, retained []uuid.UUID
	for _, genreID := range []uuid.UUID{uuid.Nil, drama.ID} {
		expired = append(expired,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-31", genreID: genreID, surface: "web"}),
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-29", genreID: genreID, surface: "app"}),
		)
		retained = append(retained,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28", genreID: genreID, surface: "web"}),
			// Expired, and the newest period of the app's ranking. The web's
			// newer period does not make it any less the one an app reader
			// would be shown.
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-30", genreID: genreID, surface: "app"}),
		)
	}

	result, err := NewPurger(pg.OpenContentStatsDB(t)).Run(context.Background(), purgeOptions(false))
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 1, RowCount: int64(len(expired)), ChunkCount: 1}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, id := range expired {
		if snapshotExists(t, pg.DB, id) {
			t.Fatalf("expired snapshot %s survived the purge", id)
		}
	}
	for _, id := range retained {
		if !snapshotExists(t, pg.DB, id) {
			t.Fatalf("retained snapshot %s was purged", id)
		}
	}
}

func TestDBPurgeRunKeepsTheNewestPeriodOfEachAgeRating(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PURGERATE001", "rating-purge-rankings.example.com", "Rating Purge Ranking Tenant")

	var expired, retained []uuid.UUID
	for _, ageRating := range []string{"", "all", "r15", "r18"} {
		expired = append(expired,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-29", ageRating: ageRating}),
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2025-12-30", ageRating: ageRating}),
		)
		retained = append(retained,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: WeeklyRankingKey, periodEnd: "2026-08-28", ageRating: ageRating}),
		)
	}
	// The mixed and the all-ages rankings have a newer daily period; the rated
	// ones do not, so their expired periods are still the newest a reader of
	// that rating would be shown.
	for _, ageRating := range []string{"", "all"} {
		retained = append(retained,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28", ageRating: ageRating}),
		)
	}
	for _, ageRating := range []string{"r15", "r18"} {
		retained = append(retained,
			insertRetentionSnapshot(t, pg.DB, snapshotSeed{tenantID: tenant.ID, rankingKey: DailyRankingKey, periodEnd: "2026-05-30", ageRating: ageRating}),
		)
	}

	result, err := NewPurger(pg.OpenContentStatsDB(t)).Run(context.Background(), purgeOptions(false))
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (PurgeResult{TenantCount: 1, RowCount: int64(len(expired)), ChunkCount: 1}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, id := range expired {
		if snapshotExists(t, pg.DB, id) {
			t.Fatalf("expired snapshot %s survived the purge", id)
		}
	}
	for _, id := range retained {
		if !snapshotExists(t, pg.DB, id) {
			t.Fatalf("retained snapshot %s was purged", id)
		}
	}
}

// The failing tenant is seeded first, and Run walks the tenants in id order,
// so whatever the healthy tenant lost was deleted after that failure.
func TestDBPurgeRunPurgesTheRemainingTenantsAfterOneFails(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	broken := pg.SeedTenant(t, "PURGEBROKEN1", "broken-purge-rankings.example.com", "Broken Purge Ranking Tenant")
	healthy := pg.SeedTenant(t, "PURGEHEALTH1", "healthy-purge-rankings.example.com", "Healthy Purge Ranking Tenant")
	brokenExpired := insertExpiredSnapshot(t, pg.DB, broken.ID)
	healthyExpired := insertExpiredSnapshot(t, pg.DB, healthy.ID)
	rejectSnapshotDeletesForTenant(t, pg.DB, broken.ID)

	result, err := NewPurger(pg.OpenContentStatsDB(t)).Run(t.Context(), purgeOptions(false))
	if err == nil || !strings.Contains(err.Error(), broken.ID.String()) {
		t.Fatalf("Run error = %v, want a failure naming tenant %s", err, broken.ID)
	}
	if strings.Contains(err.Error(), healthy.ID.String()) {
		t.Fatalf("Run error = %v, want no failure of tenant %s", err, healthy.ID)
	}
	if want := (PurgeResult{TenantCount: 1, RowCount: 1, ChunkCount: 1}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if !snapshotExists(t, pg.DB, brokenExpired) {
		t.Fatal("the failing tenant lost its snapshot")
	}
	if snapshotExists(t, pg.DB, healthyExpired) {
		t.Fatal("the expired snapshot of the tenant after the failing one survived the purge")
	}
}

func TestDBPurgeRunStopsAtACancelledContext(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	blocked := pg.SeedTenant(t, "PURGEBLOCK01", "blocked-purge-rankings.example.com", "Blocked Purge Ranking Tenant")
	untried := pg.SeedTenant(t, "PURGEUNTRIED", "untried-purge-rankings.example.com", "Untried Purge Ranking Tenant")
	insertExpiredSnapshot(t, pg.DB, blocked.ID)
	untriedExpired := insertExpiredSnapshot(t, pg.DB, untried.ID)

	// SHARE lets the purge read the table and holds back its first DELETE, so
	// the context is cancelled while the first tenant is being purged.
	lock, err := pg.DB.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatalf("begin lock transaction: %v", err)
	}
	defer lock.Rollback() //nolint:errcheck
	if _, err := lock.ExecContext(t.Context(), "LOCK TABLE content_ranking_snapshots IN SHARE MODE"); err != nil {
		t.Fatalf("lock content_ranking_snapshots: %v", err)
	}

	type outcome struct {
		result PurgeResult
		err    error
	}
	purger := NewPurger(pg.OpenContentStatsDB(t))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	finished := make(chan outcome, 1)
	go func() {
		result, err := purger.Run(ctx, purgeOptions(false))
		finished <- outcome{result: result, err: err}
	}()
	testutil.WaitForBlockedCall(t, pg.DB, finished)
	cancel()

	got := <-finished
	if !errors.Is(got.err, context.Canceled) || !strings.Contains(got.err.Error(), blocked.ID.String()) {
		t.Fatalf("Run error = %v, want a cancellation naming tenant %s", got.err, blocked.ID)
	}
	if strings.Contains(got.err.Error(), untried.ID.String()) {
		t.Fatalf("Run error = %v, want the tenant after the cancellation left untried", got.err)
	}
	if got.result != (PurgeResult{}) {
		t.Fatalf("result = %+v, want nothing counted", got.result)
	}
	if !snapshotExists(t, pg.DB, untriedExpired) {
		t.Fatal("the tenant after the cancellation lost its snapshot")
	}
}

func TestDBPurgeRunRejectsTenantScopedRole(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	pg.SeedTenant(t, "PURGERLS0001", "rls-purge-rankings.example.com", "RLS Purge Ranking Tenant")

	_, err := NewPurger(pg.OpenAdminDB(t)).Run(context.Background(), purgeOptions(false))
	if err == nil || !strings.Contains(err.Error(), "reaches every tenant") {
		t.Fatalf("Run error = %v, want the every-tenant requirement", err)
	}
}

func purgeOptions(dryRun bool) PurgeOptions {
	return PurgeOptions{
		Now:       purgeNow,
		Retention: retention.NewTable(defaultPurgePeriods, nil),
		DryRun:    dryRun,
	}
}

// The default periods are what put the cutoffs on the dates the seeds are
// written against.
func TestDefaultPurgePeriodsLandOnTheSeededCutoffs(t *testing.T) {
	cutoffs := retentionCutoffs(defaultPurgePeriods, purgeNow)
	if got := cutoffs[DailyRankingKey]; !got.Equal(at(dailyCutoffDate)) {
		t.Fatalf("daily cutoff = %s, want %s", got, dailyCutoffDate)
	}
	if got := cutoffs[WeeklyRankingKey]; !got.Equal(at(weeklyCutoffDate)) {
		t.Fatalf("weekly cutoff = %s, want %s", got, weeklyCutoffDate)
	}
	overridden := retentionCutoffs(retention.Periods{DailyRankingSnapshotDays: overriddenDailyDays, WeeklyRankingSnapshotDays: 1}, purgeNow)
	if got := overridden[DailyRankingKey]; !got.Equal(at(overriddenDailyUntil)) {
		t.Fatalf("overridden daily cutoff = %s, want %s", got, overriddenDailyUntil)
	}
}

type snapshotSeed struct {
	tenantID         uuid.UUID
	rankingKey       string
	periodEnd        string
	entityType       string
	algorithmVersion int
	// genreID files the snapshot as that genre's ranking. Zero is the
	// tenant-wide ranking.
	genreID uuid.UUID
	// surface is the surface a series ranking was cut for. Empty is the web
	// for a series ranking and none for an episode ranking.
	surface string
	// ageRating is the rating a tenant-wide series ranking was cut for. Empty
	// is every rating together, and a genre's ranking is always all-ages.
	ageRating string
}

// insertRetentionSnapshot files one snapshot at seed.periodEnd. Only the end
// of the period decides retention, so a daily period covering one day and a
// weekly one covering seven are seeded the same way.
func insertRetentionSnapshot(t *testing.T, db *sql.DB, seed snapshotSeed) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	entityType := seed.entityType
	if entityType == "" {
		entityType = "series"
	}
	algorithmVersion := seed.algorithmVersion
	if algorithmVersion == 0 {
		algorithmVersion = AlgorithmVersion
	}
	surface := sql.NullString{String: seed.surface, Valid: seed.surface != ""}
	if !surface.Valid && entityType == "series" {
		surface = sql.NullString{String: "web", Valid: true}
	}
	periodStart := seed.periodEnd
	if seed.rankingKey == WeeklyRankingKey {
		periodStart = at(seed.periodEnd).AddDate(0, 0, -(weeklyWindowDays - 1)).Format(time.DateOnly)
	}

	id := uuid.Must(uuid.NewV7())
	genreID := uuid.NullUUID{UUID: seed.genreID, Valid: seed.genreID != uuid.Nil}
	ageRating := sql.NullString{String: seed.ageRating, Valid: seed.ageRating != ""}
	if genreID.Valid {
		ageRating = sql.NullString{String: "all", Valid: true}
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO content_ranking_snapshots (
			id, tenant_id, ranking_key, period_start, period_end, entity_type, items, algorithm_version, genre_id, surface, age_rating
		) VALUES ($1, $2, $3, $4::date, $5::date, $6, '[]'::jsonb, $7, $8, $9, $10)
	`, id, seed.tenantID, seed.rankingKey, periodStart, seed.periodEnd, entityType, algorithmVersion, genreID, surface, ageRating); err != nil {
		t.Fatalf("insert %s snapshot ending %s: %v", seed.rankingKey, seed.periodEnd, err)
	}
	return id
}

// insertExpiredSnapshot files an expired daily snapshot, with the newer one
// behind it that makes it a candidate, and returns the expired one.
func insertExpiredSnapshot(t *testing.T, db *sql.DB, tenantID uuid.UUID) uuid.UUID {
	t.Helper()
	insertRetentionSnapshot(t, db, snapshotSeed{tenantID: tenantID, rankingKey: DailyRankingKey, periodEnd: "2026-08-28"})
	return insertRetentionSnapshot(t, db, snapshotSeed{tenantID: tenantID, rankingKey: DailyRankingKey, periodEnd: "2026-05-31"})
}

// rejectSnapshotDeletesForTenant makes every snapshot delete for one tenant
// fail, so a test can watch what the run does with the tenants after it.
func rejectSnapshotDeletesForTenant(t *testing.T, db *sql.DB, tenantID uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := db.ExecContext(ctx, `
		CREATE FUNCTION reject_ranking_snapshot_delete() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'ranking snapshot delete rejected by test trigger';
		END;
		$$
	`); err != nil {
		t.Fatalf("create rejection function: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		CREATE TRIGGER reject_ranking_snapshot_delete
		BEFORE DELETE ON content_ranking_snapshots
		FOR EACH ROW WHEN (OLD.tenant_id = '%s'::uuid)
		EXECUTE FUNCTION reject_ranking_snapshot_delete()
	`, tenantID)); err != nil {
		t.Fatalf("create rejection trigger: %v", err)
	}
}

func countSnapshots(t *testing.T, db *sql.DB) int64 {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int64
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM content_ranking_snapshots").Scan(&count); err != nil {
		t.Fatalf("count ranking snapshots: %v", err)
	}
	return count
}

func snapshotExists(t *testing.T, db *sql.DB, id uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var exists bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM content_ranking_snapshots WHERE id = $1)", id).Scan(&exists); err != nil {
		t.Fatalf("look up ranking snapshot: %v", err)
	}
	return exists
}
