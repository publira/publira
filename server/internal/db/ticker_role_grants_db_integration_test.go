package dbtest

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/campaignbanners"
	"github.com/publira/publira/server/internal/campaignprices"
	"github.com/publira/publira/server/internal/dayroll"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/freeafter"
	"github.com/publira/publira/server/internal/freewindows"
	"github.com/publira/publira/server/internal/pinnedannouncements"
	"github.com/publira/publira/server/internal/publishepisodes"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/seriespublications"
	"github.com/publira/publira/server/internal/tenantday"
	"github.com/publira/publira/server/internal/testutil"
)

// publira_ticker is the one application role the baseline seed grants table by
// table instead of handing it the whole schema, so nothing but a test that runs
// the real jobs on that connection says whether the list is still complete. The
// jobs log their failures and return nothing, which is why each case asserts on
// the rows the run was supposed to write: a missing grant leaves them behind.

func TestDBTickerRoleRunsPublishEpisodes(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT01", "ticker.example.com", "Ticker Tenant")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TICKADMIN001", "ticker-admin@example.com", "Ticker Admin")
	follower := pg.SeedEndUser(t, tenant.ID, "TICKREADER01", "ticker-reader@example.com", "Ticker Reader")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES01", Title: "Ticker Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "TICKEPISODE1",
		Title:       "Ticker Episode",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(-time.Minute),
	})
	pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	if _, err := pg.DB.ExecContext(ctx,
		"INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)",
		tenant.ID, follower.ID, series.ID,
	); err != nil {
		t.Fatalf("insert series follow: %v", err)
	}

	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://cms.example.com/publira', 'sealed', 'whsec_••••', ARRAY['episode.published'])
	`, uuid.Must(uuid.NewV7()), tenant.ID); err != nil {
		t.Fatalf("insert webhook endpoint: %v", err)
	}

	ticker := pg.OpenTickerDB(t)
	publishepisodes.New(ticker, dbmodels.New(ticker), (*revalidate.Requester)(nil), discardLogger(), 0).RunOnce(ctx)

	var status string
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT status FROM episode_listings WHERE episode_id = $1", episode.ID,
	).Scan(&status); err != nil {
		t.Fatalf("read listing status: %v", err)
	}
	if status != "published" {
		t.Fatalf("listing status = %q, want published", status)
	}

	for _, recipient := range []struct {
		name   string
		userID uuid.UUID
	}{
		{name: "follower", userID: follower.ID},
		{name: "tenant admin", userID: admin.ID},
	} {
		var notifications int
		if err := pg.DB.QueryRowContext(ctx,
			"SELECT count(*) FROM notifications WHERE user_id = $1 AND subject_key = $2",
			recipient.userID, "episode:"+episode.PublicID,
		).Scan(&notifications); err != nil {
			t.Fatalf("count %s notifications: %v", recipient.name, err)
		}
		if notifications != 1 {
			t.Fatalf("%s notifications = %d, want 1", recipient.name, notifications)
		}
	}

	var events int
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT count(*) FROM outbox_events WHERE event_type = 'member_push_notification'",
	).Scan(&events); err != nil {
		t.Fatalf("count outbox events: %v", err)
	}
	if events != 1 {
		t.Fatalf("member push outbox events = %d, want 1", events)
	}

	// The tenant's endpoint is owed the publication, with the outbox event
	// that sends it.
	var (
		episodePublicID, seriesPublicID, title, publishedAt string
		publishedAtStored                                   time.Time
	)
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT d.payload->'data'->>'episode_public_id', d.payload->'data'->>'series_public_id',
			d.payload->'data'->>'title', d.payload->'data'->>'published_at', el.published_at
		FROM webhook_deliveries d
			JOIN outbox_events o ON o.idempotency_key = 'webhook_delivery:' || d.id::text
			JOIN episode_listings el ON el.episode_id = $2
		WHERE d.tenant_id = $1 AND d.event_type = 'episode.published'
	`, tenant.ID, episode.ID).Scan(&episodePublicID, &seriesPublicID, &title, &publishedAt, &publishedAtStored); err != nil {
		t.Fatalf("read the episode.published delivery: %v", err)
	}
	if episodePublicID != episode.PublicID || seriesPublicID != series.PublicID || title != "Ticker Episode" || publishedAt != publishedAtStored.UTC().Format(time.RFC3339) {
		t.Fatalf("delivery data = %s, %s, %q, %s; want the episode, its series, its title, and %s",
			episodePublicID, seriesPublicID, title, publishedAt, publishedAtStored.UTC().Format(time.RFC3339))
	}
}

// A member of staff who follows the series and keeps its episodes out of their
// inbox already holds the follower's row by the time the publication tells the
// staff. The staff copy lists that row rather than leaving the notice out of
// their console, and keeps its category, so the push still answers to their
// preferences as a reader.
func TestDBTickerRoleListsTheStaffCopyOfAFollowedEpisode(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT09", "ticker-staff.example.com", "Ticker Staff Tenant")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TICKADMIN009", "ticker-staff-admin@example.com", "Ticker Staff Admin")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES09", Title: "Ticker Staff Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "TICKEPISODE9",
		Title:       "Ticker Staff Episode",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(-time.Minute),
	})
	pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	if _, err := pg.DB.ExecContext(ctx,
		"INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)",
		tenant.ID, admin.ID, series.ID,
	); err != nil {
		t.Fatalf("insert series follow: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx,
		"INSERT INTO user_notification_settings (tenant_id, user_id, followed_episodes_inbox_enabled) VALUES ($1, $2, false)",
		tenant.ID, admin.ID,
	); err != nil {
		t.Fatalf("insert notification settings: %v", err)
	}

	ticker := pg.OpenTickerDB(t)
	publishepisodes.New(ticker, dbmodels.New(ticker), (*revalidate.Requester)(nil), discardLogger(), 0).RunOnce(ctx)

	var (
		category string
		inInbox  bool
	)
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT category, in_inbox FROM notifications WHERE user_id = $1 AND subject_key = $2",
		admin.ID, "episode:"+episode.PublicID,
	).Scan(&category, &inInbox); err != nil {
		t.Fatalf("read the admin's notification: %v", err)
	}
	if !inInbox {
		t.Fatal("in_inbox = false, want the staff copy to list the row")
	}
	if category != "followed_episodes" {
		t.Fatalf("category = %q, want the follower's followed_episodes kept", category)
	}
}

func TestDBTickerRoleRunsApplyFreeWindows(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT02", "windows.example.com", "Window Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES02", Title: "Window Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "TICKEPISODE2",
		Title:    "Window Episode",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	windowID := pg.SeedEpisodeFreeWindow(t, tenant.ID, episode.ID, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	ticker := pg.OpenTickerDB(t)
	freewindows.New(dbmodels.New(ticker), (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx)

	var startApplied sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT start_revalidated_at FROM episode_free_windows WHERE id = $1", windowID,
	).Scan(&startApplied); err != nil {
		t.Fatalf("read free window: %v", err)
	}
	if !startApplied.Valid {
		t.Fatal("start_revalidated_at is still null, want the passed boundary recorded")
	}
}

func TestDBTickerRoleRunsApplySeriesPublications(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT06", "series.example.com", "Series Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "TICKSERIES06",
		Title:       "Scheduled Series",
		Published:   true,
		PublishedAt: time.Now().Add(-time.Minute),
	})

	ticker := pg.OpenTickerDB(t)
	seriespublications.New(ticker, (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx)

	var applied sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT publication_revalidated_at FROM series WHERE id = $1", series.ID,
	).Scan(&applied); err != nil {
		t.Fatalf("read series: %v", err)
	}
	if !applied.Valid {
		t.Fatal("publication_revalidated_at is still null, want the passed publication recorded")
	}
}

// A series carries the tenant's own catalog, and this role bypasses RLS, so the
// grant names the one column the job writes rather than the table.
func TestDBTickerRoleCannotRewriteASeries(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT07", "catalog.example.com", "Catalog Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES07", Title: "Catalog Series", Published: true})

	ticker := pg.OpenTickerDB(t)
	_, err := ticker.ExecContext(ctx,
		"UPDATE series_translations SET title = 'rewritten' WHERE series_id = $1", series.ID)
	if err == nil {
		t.Fatal("rewriting a series' title as the ticker role succeeded, want a permission denied error")
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeCode {
		t.Fatalf("update series title error = %v, want SQLSTATE %s", err, insufficientPrivilegeCode)
	}
}

func TestDBTickerRoleRunsApplyCampaignBanners(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT08", "banners.example.com", "Banner Tenant")
	banner := pg.SeedCampaignBanner(t, tenant.ID, testutil.CampaignBannerSeed{
		StartsAt:  time.Now().Add(-2 * time.Hour),
		EndsAt:    time.Now().Add(-time.Hour),
		Published: true,
	})

	ticker := pg.OpenTickerDB(t)
	campaignbanners.New(dbmodels.New(ticker), (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx)

	var startApplied, endApplied sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT start_revalidated_at, end_revalidated_at FROM campaign_banners WHERE id = $1", banner.ID,
	).Scan(&startApplied, &endApplied); err != nil {
		t.Fatalf("read campaign banner: %v", err)
	}
	if !startApplied.Valid || !endApplied.Valid {
		t.Fatalf("start_revalidated_at = %v, end_revalidated_at = %v, want both passed boundaries recorded", startApplied, endApplied)
	}
}

// A banner carries the tenant's own link and schedule, and this role bypasses
// RLS, so the grant names the two columns the job writes rather than the table.
func TestDBTickerRoleCannotRewriteACampaignBanner(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT09", "banner-links.example.com", "Banner Link Tenant")
	banner := pg.SeedCampaignBanner(t, tenant.ID, testutil.CampaignBannerSeed{Published: true})

	ticker := pg.OpenTickerDB(t)
	_, err := ticker.ExecContext(ctx,
		"UPDATE campaign_banners SET link_url = 'https://attacker.example' WHERE id = $1", banner.ID)
	if err == nil {
		t.Fatal("rewriting a campaign banner's link as the ticker role succeeded, want a permission denied error")
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeCode {
		t.Fatalf("update campaign banner link error = %v, want SQLSTATE %s", err, insufficientPrivilegeCode)
	}
}

func TestDBTickerRoleRunsApplyCampaignPrices(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT10", "campaign-prices.example.com", "Campaign Price Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES10", Title: "Campaign Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "TICKEPISOD10",
		Title:    "Campaign Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	campaignID := pg.SeedEpisodeCampaignPrice(t, tenant.ID, episode.ID, 300, time.Now().Add(-2*time.Hour), time.Now().Add(-time.Hour))

	ticker := pg.OpenTickerDB(t)
	campaignprices.New(dbmodels.New(ticker), (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx)

	var startApplied, endApplied sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT start_revalidated_at, end_revalidated_at FROM episode_campaign_prices WHERE id = $1", campaignID,
	).Scan(&startApplied, &endApplied); err != nil {
		t.Fatalf("read campaign price: %v", err)
	}
	if !startApplied.Valid || !endApplied.Valid {
		t.Fatalf("start_revalidated_at = %v, end_revalidated_at = %v, want both passed boundaries recorded", startApplied, endApplied)
	}
}

// A campaign carries the price a tenant sells at, and this role bypasses RLS,
// so the grant names the two columns the job writes rather than the table.
func TestDBTickerRoleCannotRepriceACampaign(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT11", "campaign-reprice.example.com", "Campaign Reprice Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES11", Title: "Reprice Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "TICKEPISOD11",
		Title:    "Reprice Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	campaignID := pg.SeedEpisodeCampaignPrice(t, tenant.ID, episode.ID, 300, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	ticker := pg.OpenTickerDB(t)
	_, err := ticker.ExecContext(ctx, "UPDATE episode_campaign_prices SET price = 1 WHERE id = $1", campaignID)
	if err == nil {
		t.Fatal("repricing a campaign as the ticker role succeeded, want a permission denied error")
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeCode {
		t.Fatalf("update campaign price error = %v, want SQLSTATE %s", err, insufficientPrivilegeCode)
	}
}

func TestDBTickerRoleRunsApplyFreeAfterRules(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT12", "free-after.example.com", "Free After Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TICKSERIES12", Title: "Free After Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "TICKEPISOD12",
		Title:       "Free After Episode",
		Status:      testutil.EpisodeStatusPublished,
		Price:       500,
		PublishedAt: time.Now().Add(-40 * 24 * time.Hour),
	})
	if _, err := pg.DB.ExecContext(ctx,
		"INSERT INTO series_free_after_settings (tenant_id, series_id, enabled, days_after_publication) VALUES ($1, $2, true, 30)",
		tenant.ID, series.ID,
	); err != nil {
		t.Fatalf("insert free-after rule: %v", err)
	}

	ticker := pg.OpenTickerDB(t)
	freeafter.New(ticker, dbmodels.New(ticker), nil, discardLogger()).RunOnce(ctx)

	var windowID uuid.UUID
	var startApplied sql.NullTime
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT id, start_revalidated_at FROM episode_free_windows WHERE episode_id = $1 AND rule_series_id = $2", episode.ID, series.ID,
	).Scan(&windowID, &startApplied); err != nil {
		t.Fatalf("read the rule's window: %v", err)
	}
	if !startApplied.Valid {
		t.Fatal("start_revalidated_at is null, want the open window's start written off by the pass that wrote it")
	}

	// Keeping the episode back takes its window away on the next pass.
	if _, err := pg.DB.ExecContext(ctx,
		"UPDATE series_free_after_settings SET excluded_latest_count = 1 WHERE series_id = $1", series.ID,
	); err != nil {
		t.Fatalf("keep the episode back: %v", err)
	}
	freeafter.New(ticker, dbmodels.New(ticker), nil, discardLogger()).RunOnce(ctx)
	var left int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM episode_free_windows WHERE id = $1", windowID).Scan(&left); err != nil {
		t.Fatalf("read the rule's window: %v", err)
	}
	if left != 0 {
		t.Fatal("the rule's window is still there after the pass, want it removed with the episode kept back")
	}
}

func TestDBTickerRoleRunsRollTenantDay(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT03", "dayroll.example.com", "Day Tenant")

	ticker := pg.OpenTickerDB(t)
	lister := func(ctx context.Context) ([]tenantday.Tenant, error) {
		return tenantday.List(ctx, ticker)
	}

	tenants, err := lister(ctx)
	if err != nil {
		t.Fatalf("list tenants as the ticker role: %v", err)
	}
	found := false
	for _, listed := range tenants {
		if listed.ID == tenant.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("listed tenants = %v, want the seeded tenant %s", tenants, tenant.ID)
	}

	// The drop itself needs no grant — it is an HTTP call to the web apps — so
	// the listing above is the whole of this job's database access.
	dayroll.New(lister, (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx, time.Now())
}

// TestDBTickerRoleWritesPublishFailureNotifications covers the grants of the path
// a successful run never takes: the operator fan-out publish-episodes files when
// an episode fails on its last attempt.
func TestDBTickerRoleWritesPublishFailureNotifications(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	operator := pg.SeedPlatformOperator(t, "TICKOPERAT01", "ticker-operator@example.com", "Ticker Operator")

	ticker := pg.OpenTickerDB(t)
	queries := dbmodels.New(ticker)

	operators, err := queries.ListPlatformOperatorIDs(ctx)
	if err != nil {
		t.Fatalf("ListPlatformOperatorIDs as the ticker role: %v", err)
	}
	if len(operators) != 1 || operators[0] != operator.ID {
		t.Fatalf("operator ids = %v, want [%s]", operators, operator.ID)
	}

	if _, err := queries.CreatePlatformNotification(ctx, dbmodels.CreatePlatformNotificationParams{
		ID:               uuid.Must(uuid.NewV7()),
		PlatformUserID:   operator.ID,
		NotificationType: "episode_publish_failed",
		SubjectKey:       "episode:TICKEPISODE3",
		Payload:          json.RawMessage(`{"episode_id":"TICKEPISODE3"}`),
	}); err != nil {
		t.Fatalf("CreatePlatformNotification as the ticker role: %v", err)
	}
}

// An operator's row carries their address and password hash, and this role
// reaches every tenant, so the grants name the columns that say who the
// operators are and nothing else. A database an earlier release set up had
// the tables granted whole, which the seed takes back when it runs again.
func TestDBTickerRoleReadsOnlyWhoTheOperatorsAre(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Cleanup(func() { pg.Reset(t) })

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	operator := pg.SeedPlatformOperator(t, "TICKOPERAT02", "ticker-columns@example.com", "Ticker Columns")
	if _, err := pg.DB.ExecContext(ctx,
		"GRANT SELECT ON platform_users, platform_user_roles TO publira_ticker",
	); err != nil {
		t.Fatalf("grant the operator tables whole: %v", err)
	}
	pg.ApplyRoles(t)

	ticker := pg.OpenTickerDB(t)
	operators, err := dbmodels.New(ticker).ListPlatformOperatorIDs(ctx)
	if err != nil {
		t.Fatalf("ListPlatformOperatorIDs as the ticker role: %v", err)
	}
	if len(operators) != 1 || operators[0] != operator.ID {
		t.Fatalf("operator ids = %v, want [%s]", operators, operator.ID)
	}

	for _, statement := range []string{
		"SELECT email FROM platform_users",
		"SELECT password_hash FROM platform_users",
		"SELECT * FROM platform_users",
		"SELECT * FROM platform_user_roles",
	} {
		rows, err := ticker.QueryContext(ctx, statement)
		if err == nil {
			_ = rows.Close()
			t.Fatalf("%q as the ticker role succeeded, want a permission denied error", statement)
		}
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeCode {
			t.Fatalf("%q error = %v, want SQLSTATE %s", statement, err, insufficientPrivilegeCode)
		}
	}
}

func TestDBTickerRoleRunsExpirePinnedAnnouncements(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT04", "pinned.example.com", "Pinned Tenant")
	now := time.Now().UTC()
	announcementID := mustInsertPinnedAnnouncement(t, ctx, pg.DB, tenant.ID, now, now,
		sql.NullTime{Time: now.Add(-time.Minute), Valid: true})

	ticker := pg.OpenTickerDB(t)
	pinnedannouncements.New(ticker, (*revalidate.Requester)(nil), discardLogger()).RunOnce(ctx)

	var pinned bool
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT pinned FROM announcements WHERE id = $1", announcementID,
	).Scan(&pinned); err != nil {
		t.Fatalf("read announcement: %v", err)
	}
	if pinned {
		t.Fatal("pinned is still true, want the closed window taken down")
	}
}

// An announcement carries the tenant's own words, and this role bypasses RLS,
// so the grant names the one column the job writes rather than the table.
func TestDBTickerRoleCannotRewriteAnAnnouncement(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TICKTENANT05", "words.example.com", "Words Tenant")
	now := time.Now().UTC()
	announcementID := mustInsertPinnedAnnouncement(t, ctx, pg.DB, tenant.ID, now, now, sql.NullTime{})

	ticker := pg.OpenTickerDB(t)
	for name, statement := range map[string]string{
		"link":  "UPDATE announcements SET link_url = '/rewritten' WHERE id = $1",
		"title": "UPDATE announcement_translations SET title = 'rewritten' WHERE announcement_id = $1",
	} {
		_, err := ticker.ExecContext(ctx, statement, announcementID)
		if err == nil {
			t.Fatalf("rewriting an announcement's %s as the ticker role succeeded, want a permission denied error", name)
		}
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeCode {
			t.Fatalf("rewrite announcement %s error = %v, want SQLSTATE %s", name, err, insufficientPrivilegeCode)
		}
	}
}

// tickerTableGrants are the privileges the baseline seed grants publira_ticker
// on a whole relation, by relation.
var tickerTableGrants = map[string][]string{
	"announcements":              {"SELECT"},
	"campaign_banners":           {"SELECT"},
	"coin_grants":                {"SELECT"},
	"coin_transactions":          {"INSERT", "SELECT"},
	"creator_follows":            {"SELECT"},
	"episode_campaign_prices":    {"SELECT"},
	"episode_creators":           {"SELECT"},
	"episode_follows":            {"SELECT"},
	"episode_free_windows":       {"DELETE", "INSERT", "SELECT", "UPDATE"},
	"episode_image_variants":     {"SELECT"},
	"episode_images":             {"SELECT"},
	"episode_listings":           {"SELECT", "UPDATE"},
	"episode_surfaces":           {"SELECT"},
	"episode_translations":       {"SELECT"},
	"episodes":                   {"SELECT"},
	"notifications":              {"INSERT", "SELECT"},
	"outbox_events":              {"INSERT", "SELECT"},
	"platform_config":            {"SELECT"},
	"platform_notifications":     {"INSERT", "SELECT"},
	"published_episode_surfaces": {"SELECT"},
	"series":                     {"SELECT"},
	"series_follows":             {"SELECT"},
	"series_free_after_episodes": {"SELECT"},
	"series_free_after_settings": {"SELECT"},
	"series_surfaces":            {"SELECT"},
	"series_translations":        {"SELECT"},
	"tenant_config":              {"SELECT"},
	"tenant_user_roles":          {"SELECT"},
	"tenants":                    {"SELECT"},
	"user_notification_settings": {"SELECT"},
	"webhook_deliveries":         {"INSERT"},
}

// tickerColumnGrants are the privileges the baseline seed grants publira_ticker
// on columns of a relation it holds no table-wide grant of that kind on, by
// relation and privilege.
var tickerColumnGrants = map[string]map[string][]string{
	"announcements":            {"UPDATE": {"delivered_at", "pinned"}},
	"campaign_banners":         {"UPDATE": {"end_revalidated_at", "start_revalidated_at"}},
	"coin_grants":              {"UPDATE": {"remaining_coins", "updated_at"}},
	"episode_campaign_prices":  {"UPDATE": {"end_revalidated_at", "start_revalidated_at"}},
	"notifications":            {"UPDATE": {"in_inbox"}},
	"platform_user_roles":      {"SELECT": {"platform_user_id"}},
	"platform_users":           {"SELECT": {"id"}},
	"series":                   {"UPDATE": {"publication_revalidated_at"}},
	"tenant_webhook_endpoints": {"SELECT": {"created_at", "enabled", "event_types", "id", "tenant_id"}},
	"users":                    {"SELECT": {"id", "status", "tenant_id"}},
	"webhook_deliveries":       {"SELECT": {"endpoint_id", "event_id", "id", "tenant_id"}},
}

// TestDBTickerRoleHoldsOnlyTheGrantsTheSeedNames is the other half of the
// per-table grants: the role holds on every relation of the schema exactly
// what the seed names for it, so the list in the seed is a boundary rather
// than a formality. It walks the catalog rather than a list of its own, so a
// relation a later migration adds is covered the day it is created, and it
// asks as the ticker login, so a privilege reached through a role it is a
// member of, or granted to PUBLIC, counts too.
func TestDBTickerRoleHoldsOnlyTheGrantsTheSeedNames(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	ticker := pg.OpenTickerDB(t)

	want := map[string]bool{}
	for relation, privileges := range tickerTableGrants {
		for _, privilege := range privileges {
			want[relation+" "+privilege] = true
		}
	}
	for relation, byPrivilege := range tickerColumnGrants {
		for privilege, columns := range byPrivilege {
			for _, column := range columns {
				want[relation+"."+column+" "+privilege] = true
			}
		}
	}

	// A column privilege the role holds on the whole relation is the table
	// grant's, so the second query lists only the ones granted column by column.
	got := map[string]bool{}
	for _, query := range []string{`
		SELECT c.relname || ' ' || p.privilege
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS p(privilege)
		WHERE n.nspname = 'public'
			AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
			AND has_table_privilege(c.oid, p.privilege)
	`, `
		SELECT c.relname || '.' || a.attname || ' ' || p.privilege
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
		CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p(privilege)
		WHERE n.nspname = 'public'
			AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
			AND has_column_privilege(c.oid, a.attnum, p.privilege)
			AND NOT has_table_privilege(c.oid, p.privilege)
	`} {
		rows, err := ticker.QueryContext(ctx, query)
		if err != nil {
			t.Fatalf("list the privileges of the ticker role: %v", err)
		}
		for rows.Next() {
			var grant string
			if err := rows.Scan(&grant); err != nil {
				t.Fatalf("scan a privilege of the ticker role: %v", err)
			}
			got[grant] = true
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("read the privileges of the ticker role: %v", err)
		}
		_ = rows.Close()
	}

	for _, grant := range slices.Sorted(maps.Keys(got)) {
		if !want[grant] {
			t.Errorf("the ticker role holds %s, which the seed does not grant it", grant)
		}
	}
	for _, grant := range slices.Sorted(maps.Keys(want)) {
		if !got[grant] {
			t.Errorf("the ticker role does not hold %s, which the seed grants it", grant)
		}
	}
}

// insufficientPrivilegeCode is the SQLSTATE PostgreSQL reports for a relation
// the connected role holds no privilege on.
const insufficientPrivilegeCode = "42501"

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
