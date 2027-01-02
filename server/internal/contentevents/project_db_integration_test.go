package contentevents

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

func insertEpisodeRead(t *testing.T, db *sql.DB, tenantID, userID, episodeID uuid.UUID, readAt time.Time) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	id := uuid.Must(uuid.NewV7())
	if _, err := db.ExecContext(ctx, `
		INSERT INTO episode_reads (id, tenant_id, user_id, episode_id, read_at)
		VALUES ($1, $2, $3, $4, $5)
	`, id, tenantID, userID, episodeID, readAt); err != nil {
		t.Fatalf("insert episode read: %v", err)
	}
	return id
}

func completeEventCount(t *testing.T, db *sql.DB, sourceID uuid.UUID) int64 {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int64
	if err := db.QueryRowContext(ctx, `
		SELECT count(*)
		FROM content_events
		WHERE event_type = 'episode_complete'
			AND source_table = 'episode_reads'
			AND source_id = $1
	`, sourceID).Scan(&count); err != nil {
		t.Fatalf("count projected events: %v", err)
	}
	return count
}

func TestDBProjectorFilesOneEventPerUnprojectedRead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	readAt := time.Date(2026, time.August, 30, 12, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PROJTENANT01", "project.example.com", "Project Tenant")
	otherTenant := pg.SeedTenant(t, "PROJTENANT02", "other-project.example.com", "Other Project Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PROJSERIES01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00001"})
	secondEpisode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00002"})
	otherSeries := pg.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "PROJSERIES02"})
	otherEpisode := pg.SeedEpisode(t, otherTenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "PROJEP00003"})
	member := pg.SeedEndUser(t, tenant.ID, "PROJMEMBER01", "member@project.example.com", "Project Member")
	secondMember := pg.SeedEndUser(t, tenant.ID, "PROJMEMBER02", "member2@project.example.com", "Project Member Two")
	otherMember := pg.SeedEndUser(t, otherTenant.ID, "PROJMEMBER03", "member@other-project.example.com", "Other Project Member")

	first := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, episode.ID, readAt)
	second := insertEpisodeRead(t, pg.DB, tenant.ID, secondMember.ID, episode.ID, readAt.Add(time.Minute))
	third := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, secondEpisode.ID, readAt.Add(2*time.Minute))
	foreign := insertEpisodeRead(t, pg.DB, otherTenant.ID, otherMember.ID, otherEpisode.ID, readAt.Add(3*time.Minute))

	projector := NewProjector(pg.OpenContentStatsDB(t))

	// A batch size below the backlog forces the loop to iterate.
	result, err := projector.Run(context.Background(), ProjectionOptions{BatchSize: 2})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (ProjectionResult{RowCount: 4, BatchCount: 3}); result != want {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	for _, sourceID := range []uuid.UUID{first, second, third, foreign} {
		if got := completeEventCount(t, pg.DB, sourceID); got != 1 {
			t.Fatalf("events for read %s = %d, want 1", sourceID, got)
		}
	}

	var (
		eventTenant uuid.UUID
		eventSeries uuid.UUID
		eventUser   uuid.UUID
		occurredAt  time.Time
	)
	if err := pg.DB.QueryRowContext(context.Background(), `
		SELECT tenant_id, series_id, user_id, occurred_at
		FROM content_events
		WHERE source_table = 'episode_reads' AND source_id = $1
	`, first).Scan(&eventTenant, &eventSeries, &eventUser, &occurredAt); err != nil {
		t.Fatalf("read the projected event: %v", err)
	}
	if eventTenant != tenant.ID || eventUser != member.ID {
		t.Fatalf("event actor = (%s, %s), want (%s, %s)", eventTenant, eventUser, tenant.ID, member.ID)
	}
	if eventSeries != series.ID {
		t.Fatalf("event series_id = %s, want the episode's own series %s", eventSeries, series.ID)
	}
	if !occurredAt.Equal(readAt) {
		t.Fatalf("occurred_at = %s, want the read time %s", occurredAt, readAt)
	}

	// Re-running writes nothing: every read already has its event, and the run
	// still probes once to find that out.
	again, err := projector.Run(context.Background(), ProjectionOptions{BatchSize: 2})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (ProjectionResult{BatchCount: 1}); again != want {
		t.Fatalf("second result = %+v, want %+v", again, want)
	}
	if got := countEvents(t, pg.DB); got != 4 {
		t.Fatalf("events after re-running = %d, want 4", got)
	}
}

// A read removed before its event was filed is still a completion, and the one
// its reader finished again afterwards is not another.
func TestDBProjectorFilesTheFirstFinishOfARemovedRead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	readAt := time.Date(2026, time.August, 30, 12, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PROJTENANT09", "again.example.com", "Again Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PROJSERIES09"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00091"})
	member := pg.SeedEndUser(t, tenant.ID, "PROJMEMBER91", "member@again.example.com", "Again Member")
	projector := NewProjector(pg.OpenContentStatsDB(t))

	first := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, episode.ID, readAt)
	if err := dbmodels.New(pg.DB).DeleteMyReadingHistoryEntry(context.Background(), dbmodels.DeleteMyReadingHistoryEntryParams{
		TenantID: tenant.ID, UserID: member.ID, EpisodeID: episode.ID,
	}); err != nil {
		t.Fatalf("DeleteMyReadingHistoryEntry: %v", err)
	}
	insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, episode.ID, readAt.Add(48*time.Hour))

	for range 2 {
		if _, err := projector.Run(context.Background(), ProjectionOptions{}); err != nil {
			t.Fatalf("Run: %v", err)
		}
	}
	var sourceID uuid.UUID
	var occurredAt time.Time
	if err := pg.DB.QueryRowContext(context.Background(), "SELECT source_id, occurred_at FROM content_events WHERE event_type = 'episode_complete'").Scan(&sourceID, &occurredAt); err != nil {
		t.Fatalf("read the event: %v", err)
	}
	if sourceID != first || !occurredAt.Equal(readAt) {
		t.Errorf("event = %s at %s, want the first finish, %s at %s", sourceID, occurredAt, first, readAt)
	}
	if got := countEvents(t, pg.DB); got != 1 {
		t.Errorf("events = %d, want the first completion alone", got)
	}
}

func TestDBProjectorLeavesAlreadyProjectedReadsAlone(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	readAt := time.Date(2026, time.August, 30, 12, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PROJTENANT03", "projected.example.com", "Projected Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PROJSERIES03"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00004"})
	member := pg.SeedEndUser(t, tenant.ID, "PROJMEMBER04", "member@projected.example.com", "Projected Member")

	read := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, episode.ID, readAt)
	projector := NewProjector(pg.OpenContentStatsDB(t))
	if _, err := projector.Run(context.Background(), ProjectionOptions{}); err != nil {
		t.Fatalf("first Run: %v", err)
	}

	var firstEventID uuid.UUID
	if err := pg.DB.QueryRowContext(context.Background(),
		"SELECT id FROM content_events WHERE source_table = 'episode_reads' AND source_id = $1", read,
	).Scan(&firstEventID); err != nil {
		t.Fatalf("read the projected event id: %v", err)
	}

	// A second read of the same episode by the same member is the same row, so
	// re-running cannot produce a second completion for it.
	if _, err := pg.DB.ExecContext(context.Background(), `
		UPDATE episode_reads SET read_at = $1 WHERE id = $2
	`, readAt.Add(time.Hour), read); err != nil {
		t.Fatalf("touch the read: %v", err)
	}
	if _, err := projector.Run(context.Background(), ProjectionOptions{}); err != nil {
		t.Fatalf("second Run: %v", err)
	}

	if got := completeEventCount(t, pg.DB, read); got != 1 {
		t.Fatalf("events for read %s = %d, want 1", read, got)
	}
	var currentEventID uuid.UUID
	if err := pg.DB.QueryRowContext(context.Background(),
		"SELECT id FROM content_events WHERE source_table = 'episode_reads' AND source_id = $1", read,
	).Scan(&currentEventID); err != nil {
		t.Fatalf("re-read the projected event id: %v", err)
	}
	if currentEventID != firstEventID {
		t.Fatalf("event id = %s, want the first projection %s", currentEventID, firstEventID)
	}
}

func TestDBProjectorLeavesReadsThePurgeTookAlone(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	now := time.Date(2026, time.December, 7, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "PROJTENANT04", "purged.example.com", "Purged Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PROJSERIES04"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00005"})
	secondEpisode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PROJEP00006"})
	member := pg.SeedEndUser(t, tenant.ID, "PROJMEMBER05", "member@purged.example.com", "Purged Member")

	table := retention.NewTable(
		retention.Periods{WithdrawnCommentDays: 180, ContentEventDays: 90, DailyRankingSnapshotDays: 90, WeeklyRankingSnapshotDays: 400},
		nil,
	)
	cutoff := now.AddDate(0, 0, -90)

	// One read past the period and one at the cutoff itself, which the purge
	// keeps because the period is exclusive.
	expired := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, episode.ID, cutoff.Add(-24*time.Hour))
	kept := insertEpisodeRead(t, pg.DB, tenant.ID, member.ID, secondEpisode.ID, cutoff)

	db := pg.OpenContentStatsDB(t)
	projector := NewProjector(db)
	if _, err := projector.Run(context.Background(), ProjectionOptions{}); err != nil {
		t.Fatalf("first Run: %v", err)
	}
	if got := completeEventCount(t, pg.DB, expired); got != 1 {
		t.Fatalf("events for the expired read before the purge = %d, want 1", got)
	}

	if _, err := New(db).Run(context.Background(), Options{Now: now, Retention: table}); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if got := completeEventCount(t, pg.DB, expired); got != 0 {
		t.Fatalf("events for the expired read after the purge = %d, want 0", got)
	}

	// A tenant created since the purge has no mark, so its reads are projected
	// whatever their age, and a read the request path lost inside the period
	// is still filed.
	unpurged := pg.SeedTenant(t, "PROJTENANT05", "unpurged.example.com", "Unpurged Tenant")
	unpurgedSeries := pg.SeedSeries(t, unpurged.ID, testutil.SeriesSeed{PublicID: "PROJSERIES05"})
	unpurgedEpisode := pg.SeedEpisode(t, unpurged.ID, unpurgedSeries.ID, testutil.EpisodeSeed{PublicID: "PROJEP00007"})
	unpurgedMember := pg.SeedEndUser(t, unpurged.ID, "PROJMEMBER06", "member@unpurged.example.com", "Unpurged Member")
	old := insertEpisodeRead(t, pg.DB, unpurged.ID, unpurgedMember.ID, unpurgedEpisode.ID, cutoff.Add(-24*time.Hour))
	if _, err := pg.DB.ExecContext(context.Background(), `
		DELETE FROM content_events WHERE source_table = 'episode_reads' AND source_id = $1
	`, kept); err != nil {
		t.Fatalf("drop the kept read's event: %v", err)
	}

	result, err := projector.Run(context.Background(), ProjectionOptions{})
	if err != nil {
		t.Fatalf("Run after the purge: %v", err)
	}
	if want := (ProjectionResult{RowCount: 2, BatchCount: 1}); result != want {
		t.Fatalf("result after the purge = %+v, want %+v", result, want)
	}
	for sourceID, want := range map[uuid.UUID]int64{expired: 0, kept: 1, old: 1} {
		if got := completeEventCount(t, pg.DB, sourceID); got != want {
			t.Fatalf("events for read %s after the purge = %d, want %d", sourceID, got, want)
		}
	}
}

func TestDBProjectorRejectsTenantScopedRole(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	pg.SeedTenant(t, "PROJRLS00001", "rls-project.example.com", "RLS Project")

	_, err := NewProjector(pg.OpenAdminDB(t)).Run(context.Background(), ProjectionOptions{})
	if err == nil || !strings.Contains(err.Error(), "reaches every tenant") {
		t.Fatalf("Run error = %v, want the every-tenant requirement", err)
	}
}
