package tickerjobs_test

import (
	"context"
	"database/sql"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
	"github.com/publira/publira/server/internal/tickerjobs"
)

// The jobs run inside the worker, on the ticker role's own connection, while
// River's own tables belong to the worker's. Both halves are here: the work has
// to happen, and it has to happen through a row in river_job rather than a
// ticker of its own.

func TestDBNewRequiresEveryTenantRole(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	_, err := tickerjobs.New(tickerjobs.Config{DB: pg.OpenAdminDB(t)})
	if err == nil {
		t.Fatal("build ticker jobs with publira_admin: got nil error, want a role refusal")
	}
	if !strings.Contains(err.Error(), "ticker jobs") || !strings.Contains(err.Error(), "publira_rls_bypass") {
		t.Fatalf("build ticker jobs with publira_admin: error = %q, want ticker jobs and publira_rls_bypass", err)
	}

	if _, err := tickerjobs.New(tickerjobs.Config{DB: pg.OpenTickerDB(t)}); err != nil {
		t.Fatalf("build ticker jobs with publira_ticker: %v", err)
	}
}

func TestDBWorkerPublishesADueEpisodeAsAPeriodicJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0001", "tickerjobs.example.com", "Ticker Jobs Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKJOBSSER1", Title: "Ticker Jobs Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "TICKJOBSEP01",
		Title:       "Ticker Jobs Episode",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(-time.Minute),
	})
	pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the scheduled episode to be published", func() bool {
		var status string
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT status FROM episode_listings WHERE episode_id = $1", episode.ID,
		).Scan(&status); err != nil {
			t.Fatalf("read listing status: %v", err)
		}
		return status == "published"
	})

	assertJobRan(t, ctx, pg, "ticker.publish_episodes")
}

func TestDBWorkerAppliesAPassedFreeWindowAsAPeriodicJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0002", "windows.tickerjobs.example.com", "Ticker Windows Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKJOBSSER2", Title: "Ticker Windows Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "TICKJOBSEP02",
		Title:    "Ticker Windows Episode",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	windowID := pg.SeedEpisodeFreeWindow(t, tenant.ID, episode.ID, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the passed free window boundary to be recorded", func() bool {
		var startApplied sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT start_revalidated_at FROM episode_free_windows WHERE id = $1", windowID,
		).Scan(&startApplied); err != nil {
			t.Fatalf("read free window: %v", err)
		}
		return startApplied.Valid
	})

	assertJobRan(t, ctx, pg, "ticker.apply_free_windows")
}

func TestDBWorkerAppliesAPassedSeriesPublicationAsAPeriodicJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0003", "series.tickerjobs.example.com", "Ticker Series Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "TICKJOBSSER3",
		Title:       "Ticker Scheduled Series",
		Published:   true,
		PublishedAt: time.Now().Add(-time.Minute),
	})

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the passed series publication to be recorded", func() bool {
		var applied sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT publication_revalidated_at FROM series WHERE id = $1", series.ID,
		).Scan(&applied); err != nil {
			t.Fatalf("read series: %v", err)
		}
		return applied.Valid
	})

	assertJobRan(t, ctx, pg, "ticker.apply_series_publications")
}

func TestDBWorkerAppliesAPassedCampaignBannerBoundaryAsAPeriodicJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0004", "banners.tickerjobs.example.com", "Ticker Banners Tenant")
	banner := pg.SeedCampaignBanner(t, tenant.ID, testutil.CampaignBannerSeed{Published: true})

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the passed campaign banner start to be recorded", func() bool {
		var applied sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT start_revalidated_at FROM campaign_banners WHERE id = $1", banner.ID,
		).Scan(&applied); err != nil {
			t.Fatalf("read campaign banner: %v", err)
		}
		return applied.Valid
	})

	assertJobRan(t, ctx, pg, "ticker.apply_campaign_banners")
}

func TestDBWorkerAppliesAPassedCampaignPriceBoundaryAsAPeriodicJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0005", "prices.tickerjobs.example.com", "Ticker Prices Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKJOBSSER5", Title: "Ticker Campaign Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "TICKJOBSEP05",
		Title:    "Ticker Campaign Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	campaignID := pg.SeedEpisodeCampaignPrice(t, tenant.ID, episode.ID, 300, time.Now().Add(-time.Minute), time.Now().Add(time.Hour))

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the passed campaign price start to be recorded", func() bool {
		var applied sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT start_revalidated_at FROM episode_campaign_prices WHERE id = $1", campaignID,
		).Scan(&applied); err != nil {
			t.Fatalf("read campaign price: %v", err)
		}
		return applied.Valid
	})

	assertJobRan(t, ctx, pg, "ticker.apply_campaign_prices")
}

// An announcement scheduled for a time that passed while no worker was running
// is delivered on the first pass once one starts: it reads as delivered, and
// its notification event is queued.
func TestDBWorkerDeliversAnAnnouncementWhoseTimePassedWhileItWasDown(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKJOBS0006", "announcements.tickerjobs.example.com", "Ticker Announcements Tenant")
	announcementID := uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO announcements (id, tenant_id, announcement_type, deliver_at, delivered_at)
		VALUES ($1, $2, 'announcement', $3, NULL)
	`, announcementID, tenant.ID, time.Now().Add(-time.Hour)); err != nil {
		t.Fatalf("insert scheduled announcement: %v", err)
	}

	startWorkerWithTickerJobs(t, pg)

	waitFor(t, ctx, "the scheduled announcement to be delivered", func() bool {
		var delivered sql.NullTime
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT delivered_at FROM announcements WHERE id = $1", announcementID,
		).Scan(&delivered); err != nil {
			t.Fatalf("read announcement: %v", err)
		}
		return delivered.Valid
	})
	var queued int
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT count(*) FROM outbox_events WHERE idempotency_key = $1", outbox.AnnouncementIdempotencyKey(announcementID),
	).Scan(&queued); err != nil {
		t.Fatalf("count announcement events: %v", err)
	}
	if queued != 1 {
		t.Fatalf("queued %d notification events for the announcement, want 1", queued)
	}

	assertJobRan(t, ctx, pg, "ticker.deliver_announcements")
}

// The kinds come from ServiceNames rather than from the schedule, so a job
// dropped from the schedule is still waited for here.
func TestDBWorkerEnqueuesEveryTickerJob(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	failures := startWorkerWithTickerJobs(t, pg)

	for _, name := range tickerjobs.ServiceNames() {
		kind := "ticker." + strings.ReplaceAll(strings.TrimPrefix(name, "publira-"), "-", "_")
		assertJobRan(t, ctx, pg, kind)
	}
	if logged := failures.String(); logged != "" {
		t.Fatalf("ticker jobs reported failures:\n%s", logged)
	}
}

// startWorkerWithTickerJobs boots the worker the way `publira worker` does: River
// on the superuser pool that owns its schema, and the jobs on the ticker role's
// own connection. It returns what the jobs log at warning level and above, the
// only place a failed pass shows: none of them returns its error to River, so
// its river_job row reads completed all the same.
func startWorkerWithTickerJobs(t *testing.T, pg *testutil.PostgresEnv) *testutil.SyncBuffer {
	t.Helper()

	failures := &testutil.SyncBuffer{}
	jobs, err := tickerjobs.New(tickerjobs.Config{
		DB:                 pg.OpenTickerDB(t),
		Logger:             slog.New(slog.NewTextHandler(failures, &slog.HandlerOptions{Level: slog.LevelWarn})),
		PublishInterval:    100 * time.Millisecond,
		FreeWindowInterval: 100 * time.Millisecond,
		TenantDayInterval:  100 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("build ticker jobs: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	worker, err := outbox.Start(ctx, pg.DB, outbox.Config{
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		Periodic:          []outbox.PeriodicRegistrar{jobs},
		DrainInterval:     50 * time.Millisecond,
		FetchCooldown:     10 * time.Millisecond,
		FetchPollInterval: 20 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("start worker: %v", err)
	}
	t.Cleanup(func() {
		stopCtx, stopCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer stopCancel()
		if err := worker.Stop(stopCtx); err != nil {
			t.Errorf("stop worker: %v", err)
		}
	})
	return failures
}

// assertJobRan is the half an operator cares about: the finished run is a
// river_job row they can query, not a line in one process's log.
func assertJobRan(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, kind string) {
	t.Helper()
	waitFor(t, ctx, "a completed "+kind+" row in river_job", func() bool {
		var rows int
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT count(*) FROM river_job WHERE kind = $1 AND state = 'completed'", kind,
		).Scan(&rows); err != nil {
			t.Fatalf("count %s jobs: %v", kind, err)
		}
		return rows > 0
	})
}

func waitFor(t *testing.T, ctx context.Context, what string, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if done() {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("waiting for %s: %v", what, ctx.Err())
		case <-time.After(50 * time.Millisecond):
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}
