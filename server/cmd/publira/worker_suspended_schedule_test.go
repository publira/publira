package main

import (
	"context"
	"io"
	"log/slog"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/publishepisodes"
	"github.com/publira/publira/server/internal/scheduledannouncements"
	"github.com/publira/publira/server/internal/seriespublications"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/testutil"
)

// A suspended tenant's schedule goes on, and what it publishes and delivers is
// in its readers' inboxes once it is resumed: an episode scheduled into a
// public series, an episode published while its series was hidden and owed to
// its followers once the series' scheduled publication passes, and a scheduled
// announcement. The push and the mail that mirror the inbox rows are dropped
// rather than sent, and nothing is told a second time after the resumption.
//
// The handlers are the ones workerConfig registers, so the test pins which
// events of a suspended tenant are run and which are dropped where the worker
// decides it; only the push and the mail are replaced, to see whether anything
// would have been sent.
func TestWorkerFilesASuspendedTenantsScheduledWorkInTheInboxes(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	tenant := pg.SeedTenant(t, "SUSSCHED0001", "suspended-schedule.example.com", "Suspended Schedule Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "SUSREADER001", "reader@suspended-schedule.example.com", "Reader")

	public := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SUSPUBLIC001", Title: "Public Series", Published: true})
	scheduled := pg.SeedEpisode(t, tenant.ID, public.ID, testutil.EpisodeSeed{
		PublicID:    "SUSSCHEDEP01",
		Title:       "Scheduled Episode",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(-time.Minute),
	})
	pg.SeedEpisodeImage(t, tenant.ID, scheduled.ID, 1)

	hidden := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SUSHIDDEN001",
		Title:       "Hidden Series",
		Published:   true,
		PublishedAt: time.Now().Add(time.Hour),
	})
	owed := pg.SeedEpisode(t, tenant.ID, hidden.ID, testutil.EpisodeSeed{
		PublicID: "SUSOWEDEP001",
		Title:    "Owed Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	execSQL(t, ctx, pg, `UPDATE episode_listings SET announcement_owed = true WHERE episode_id = $1`, owed.ID)
	execSQL(t, ctx, pg, `UPDATE series SET published_at = now() - interval '1 minute' WHERE id = $1`, hidden.ID)

	for _, seriesID := range []uuid.UUID{public.ID, hidden.ID} {
		execSQL(t, ctx, pg, `INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)`, tenant.ID, reader.ID, seriesID)
	}

	announcementID := uuid.Must(uuid.NewV7())
	execSQL(t, ctx, pg, `
		INSERT INTO announcements (id, tenant_id, announcement_type, deliver_at, delivered_at)
		VALUES ($1, $2, 'announcement', now() - interval '1 minute', NULL)
	`, announcementID, tenant.ID)
	execSQL(t, ctx, pg, `
		INSERT INTO announcement_translations (id, announcement_id, tenant_id, locale, title, body)
		SELECT uuidv7(), $1, id, default_locale, 'Maintenance tonight', 'The site closes at 2:00.'
		FROM tenants WHERE id = $2
	`, announcementID, tenant.ID)

	pg.SetTenantStatus(t, tenant.ID, tenantstatus.Suspended)

	runTickers := func() {
		publishepisodes.New(pg.DB, dbmodels.New(pg.DB), nil, logger, 0).RunOnce(ctx)
		scheduledannouncements.New(pg.OpenTickerDB(t), nil, logger).RunOnce(ctx)
		seriespublications.New(pg.DB, dbmodels.New(pg.DB), nil, logger).RunOnce(ctx)
	}
	runTickers()

	outboxDB := pg.OpenOutboxDB(t)
	cfg := workerConfig(logger, nil,
		outbox.EmailHandlerConfig{}, outbox.PushHandlerConfig{}, outbox.StaffNotificationHandlerConfig{},
		outbox.AnnouncementNotificationHandlerConfig{DB: outboxDB, Logger: logger},
		outbox.EpisodePublishedNotificationHandlerConfig{DB: outboxDB, Logger: logger},
		outbox.CommentApprovedNotificationHandlerConfig{},
		outbox.DataExportReadyNotificationHandlerConfig{},
		outbox.GooglePlayHandlerConfig{}, outbox.AppleSignInHandlerConfig{},
		outbox.SubscriptionCancelHandlerConfig{},
		nil, nil, nil, nil)
	var (
		mu   sync.Mutex
		sent []string
	)
	messages := []string{
		outbox.EventTypeMemberPushNotification,
		outbox.EventTypeAnnouncementPushNotification,
		outbox.EventTypeNotificationEmail,
	}
	for _, eventType := range messages {
		if !cfg.Handlers.IsMessage(eventType) {
			t.Fatalf("%s is not registered as a message", eventType)
		}
		cfg.Handlers.RegisterMessage(eventType, func(_ context.Context, event dbmodels.OutboxEvent) error {
			mu.Lock()
			defer mu.Unlock()
			sent = append(sent, event.IdempotencyKey)
			return nil
		})
	}
	cfg.DrainInterval = 50 * time.Millisecond
	cfg.FetchCooldown = 10 * time.Millisecond
	cfg.FetchPollInterval = 20 * time.Millisecond
	cfg.RetryDelay = func(int) time.Duration { return time.Millisecond }
	worker, err := outbox.Start(ctx, pg.DB, cfg)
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

	fanOuts := []string{outbox.EventTypeAnnouncementNotification, outbox.EventTypeEpisodePublishedNotification}
	waitForOutboxEvents(t, ctx, pg, slices.Concat(fanOuts, messages))

	pg.SetTenantStatus(t, tenant.ID, tenantstatus.Active)
	runTickers()
	waitForOutboxEvents(t, ctx, pg, slices.Concat(fanOuts, messages))

	var delivered bool
	if err := pg.DB.QueryRowContext(ctx, `SELECT delivered_at IS NOT NULL FROM announcements WHERE id = $1`, announcementID).Scan(&delivered); err != nil {
		t.Fatalf("read the announcement: %v", err)
	}
	if !delivered {
		t.Fatal("the scheduled announcement was not delivered")
	}
	var status string
	if err := pg.DB.QueryRowContext(ctx, `SELECT status FROM episode_listings WHERE episode_id = $1`, scheduled.ID).Scan(&status); err != nil {
		t.Fatalf("read the scheduled episode: %v", err)
	}
	if status != "published" {
		t.Fatalf("scheduled episode is %q, want published", status)
	}

	got := inboxSubjects(t, ctx, pg, reader.ID)
	want := []string{
		outbox.AnnouncementSubjectKey(announcementID),
		outbox.EpisodeSubjectKey(owed.PublicID),
		outbox.EpisodeSubjectKey(scheduled.PublicID),
	}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("the reader's inbox holds %v, want %v", got, want)
	}

	var dropped int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = ANY($2)
	`, tenant.ID, messages).Scan(&dropped); err != nil {
		t.Fatalf("count the push and the mail: %v", err)
	}
	if dropped == 0 {
		t.Fatal("no push or mail was queued, so nothing shows they are dropped")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 0 {
		t.Fatalf("sent %v while the tenant was suspended, want nothing", sent)
	}
}

func execSQL(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, query string, args ...any) {
	t.Helper()
	if _, err := pg.DB.ExecContext(ctx, query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

// waitForOutboxEvents waits until every event of eventTypes is done, and fails
// on one that ended in any other state.
func waitForOutboxEvents(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, eventTypes []string) {
	t.Helper()
	for {
		var open, failed int
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT count(*) FILTER (WHERE status IN ('pending', 'processing')),
				count(*) FILTER (WHERE status NOT IN ('pending', 'processing', 'done'))
			FROM outbox_events WHERE event_type = ANY($1)
		`, eventTypes).Scan(&open, &failed); err != nil {
			t.Fatalf("read the outbox: %v", err)
		}
		if failed > 0 {
			t.Fatalf("%d events of %v did not finish done", failed, eventTypes)
		}
		if open == 0 {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("%d events of %v still open: %v", open, eventTypes, ctx.Err())
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func inboxSubjects(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, userID uuid.UUID) []string {
	t.Helper()
	rows, err := pg.DB.QueryContext(ctx, `SELECT subject_key FROM notifications WHERE user_id = $1 ORDER BY subject_key`, userID)
	if err != nil {
		t.Fatalf("list notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var subjects []string
	for rows.Next() {
		var subject string
		if err := rows.Scan(&subject); err != nil {
			t.Fatalf("scan notification: %v", err)
		}
		subjects = append(subjects, subject)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate notifications: %v", err)
	}
	return subjects
}
