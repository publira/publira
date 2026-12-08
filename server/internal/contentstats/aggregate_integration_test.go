package contentstats

import (
	"context"
	"database/sql"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/retention"
	"github.com/publira/publira/server/internal/testutil"
)

func TestRunRebuildsDailyStatsPerTenant(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSTENANT1", "stats.example.com", "Stats Tenant")
	otherTenant := pg.SeedTenant(t, "STATSTENANT2", "other-stats.example.com", "Other Stats Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "STATSERIES01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "STATSEP001"})
	secondEpisode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "STATSEP002"})
	otherSeries := pg.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "OTHERSTATS01"})
	otherEpisode := pg.SeedEpisode(t, otherTenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "OTHEREP001"})
	firstViewer := pg.SeedEndUser(t, tenant.ID, "STATSVIEW001", "viewer1@stats.example.com", "Viewer One")
	secondViewer := pg.SeedEndUser(t, tenant.ID, "STATSVIEW002", "viewer2@stats.example.com", "Viewer Two")
	otherViewer := pg.SeedEndUser(t, otherTenant.ID, "OTHERVIEWER1", "viewer@other-stats.example.com", "Other Viewer")

	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_view", userID: firstViewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_view", userID: firstViewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 2, occurredAt: statDate.Add(2 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_view", userID: secondViewer.ID, seriesID: series.ID, episodeID: episode.ID, debounceBucket: 3, occurredAt: statDate.Add(3 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_view", userID: firstViewer.ID, seriesID: series.ID, episodeID: secondEpisode.ID, debounceBucket: 4, occurredAt: statDate.Add(4 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "series_view", userID: firstViewer.ID, seriesID: series.ID, debounceBucket: 5, occurredAt: statDate.Add(5 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "rating", userID: firstViewer.ID, seriesID: series.ID, ratingScore: 5, occurredAt: statDate.Add(6 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "rating", userID: firstViewer.ID, seriesID: series.ID, episodeID: episode.ID, ratingScore: 2, occurredAt: statDate.Add(7 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "rating", userID: secondViewer.ID, seriesID: series.ID, episodeID: episode.ID, ratingScore: 3, occurredAt: statDate.Add(8 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "favorite", userID: secondViewer.ID, seriesID: series.ID, occurredAt: statDate.Add(9 * time.Hour)})
	// An anonymous read of the same episode: it counts as a view, but it can
	// never become a completion, so it must stay out of member_view_count.
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_view", anonymousID: uuid.Must(uuid.NewV7()), seriesID: series.ID, episodeID: episode.ID, debounceBucket: 6, occurredAt: statDate.Add(9*time.Hour + 30*time.Minute)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_complete", userID: firstViewer.ID, seriesID: series.ID, episodeID: episode.ID, occurredAt: statDate.Add(9*time.Hour + 40*time.Minute)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_complete", userID: secondViewer.ID, seriesID: series.ID, episodeID: episode.ID, occurredAt: statDate.Add(9*time.Hour + 50*time.Minute)})
	insertEvent(t, pg.DB, eventSeed{tenantID: tenant.ID, eventType: "episode_complete", userID: firstViewer.ID, seriesID: series.ID, episodeID: secondEpisode.ID, occurredAt: statDate.Add(9*time.Hour + 55*time.Minute)})
	insertPurchase(t, pg.DB, tenant.ID, firstViewer.ID, episode.ID, statDate.Add(10*time.Hour))
	insertPurchase(t, pg.DB, tenant.ID, secondViewer.ID, episode.ID, statDate.Add(11*time.Hour))
	// Comments are counted from episode_comments rather than from the events,
	// so only the ones that are still public when the rebuild runs count: a
	// comment waiting for approval, one staff removed, and one its author
	// withdrew all leave the day at the value they never contributed to.
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: firstViewer.ID, episodeID: episode.ID,
		publicID: "STATSCMT0001", status: "published", publishedAt: statDate.Add(12 * time.Hour)})
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: secondViewer.ID, episodeID: episode.ID,
		publicID: "STATSCMT0002", status: "published", publishedAt: statDate.Add(13 * time.Hour)})
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: firstViewer.ID, episodeID: secondEpisode.ID,
		publicID: "STATSCMT0003", status: "published", publishedAt: statDate.Add(14 * time.Hour)})
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: firstViewer.ID, episodeID: episode.ID,
		publicID: "STATSCMT0004", status: "pending"})
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: secondViewer.ID, episodeID: episode.ID,
		publicID: "STATSCMT0005", status: "hidden", publishedAt: statDate.Add(15 * time.Hour)})
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: firstViewer.ID, episodeID: episode.ID,
		publicID: "STATSCMT0006", status: "withdrawn", publishedAt: statDate.Add(16 * time.Hour),
		withdrawnAt: statDate.Add(17 * time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: otherTenant.ID, eventType: "episode_view", userID: otherViewer.ID, seriesID: otherSeries.ID, episodeID: otherEpisode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})

	aggregator := newAggregator(pg.OpenContentStatsDB(t))
	result, err := aggregator.Run(context.Background(), Options{StatDate: statDate})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (Result{TenantCount: 2, RowCount: 8}); !reflect.DeepEqual(result, want) {
		t.Fatalf("result = %+v, want %+v", result, want)
	}

	stats := loadStats(t, pg.DB, statDate)
	assertStat(t, stats, tenant.ID, "episode", episode.ID, stat{viewCount: 4, uniqueViewerCount: 3, memberViewCount: 3, purchaseCount: 2, completeCount: 2, ratingCount: 2, ratingSum: 5, commentCount: 2})
	assertStat(t, stats, tenant.ID, "episode", secondEpisode.ID, stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1, completeCount: 1, commentCount: 1})
	// The same reader viewed the series and two episodes, so the series rollup
	// must union actors rather than summing the per-episode distinct counts.
	// member_view_count rolls up the episode views only: a series_view is not
	// a view of anything a member could finish, so putting it in the
	// denominator would make the series read-through rate lower than the
	// episodes it is made of.
	assertStat(t, stats, tenant.ID, "series", series.ID, stat{viewCount: 6, uniqueViewerCount: 3, memberViewCount: 4, purchaseCount: 2, completeCount: 3, ratingCount: 3, ratingSum: 10, favoriteCount: 1, commentCount: 3})
	assertStat(t, stats, otherTenant.ID, "episode", otherEpisode.ID, stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1})
	assertStat(t, stats, otherTenant.ID, "series", otherSeries.ID, stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1})

	// A second full rebuild must replace, not duplicate, the same day's rows.
	result, err = aggregator.Run(context.Background(), Options{StatDate: statDate})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (Result{TenantCount: 2, RowCount: 8}); !reflect.DeepEqual(result, want) {
		t.Fatalf("second result = %+v, want %+v", result, want)
	}
	if got := len(loadStats(t, pg.DB, statDate)); got != 5 {
		t.Fatalf("daily stats rows after rebuild = %d, want 5", got)
	}
}

func TestRunMintsUUIDv7Keys(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSUUID001", "uuid-stats.example.com", "UUID Stats Tenant")
	seedViewedEpisode(t, pg, tenant.ID, "UUID", statDate)

	if _, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run: %v", err)
	}

	var rows, v7 int
	if err := pg.DB.QueryRow(`
		SELECT count(*), count(*) FILTER (WHERE uuid_extract_version(id) = 7)
		FROM content_daily_stats
	`).Scan(&rows, &v7); err != nil {
		t.Fatalf("count daily stats ids: %v", err)
	}
	if rows == 0 || v7 != rows {
		t.Fatalf("UUIDv7 ids = %d of %d daily stats rows, want all of at least one", v7, rows)
	}
}

func TestRunCountsTheDayInEachTenantsTimeZone(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	// One instant, two tenants. 2026-08-28T20:00Z is already the 29th in Seoul
	// and still the 28th in Los Angeles, so the same view belongs to a
	// different calendar day for each of them — and to neither tenant's day
	// the way a UTC boundary would have filed it.
	occurredAt := time.Date(2026, time.August, 28, 20, 0, 0, 0, time.UTC)
	seoul := pg.SeedTenant(t, "STATSSEOUL01", "seoul-stats.example.com", "Seoul Stats Tenant")
	losAngeles := pg.SeedTenant(t, "STATSLOSAN01", "losangeles-stats.example.com", "Los Angeles Stats Tenant")
	setTenantTimeZone(t, pg.DB, seoul.ID, "Asia/Seoul")
	setTenantTimeZone(t, pg.DB, losAngeles.ID, "America/Los_Angeles")

	seoulSeries := pg.SeedSeries(t, seoul.ID, testutil.SeriesSeed{PublicID: "STATSSELSER1"})
	seoulEpisode := pg.SeedEpisode(t, seoul.ID, seoulSeries.ID, testutil.EpisodeSeed{PublicID: "STATSSELEP01"})
	seoulViewer := pg.SeedEndUser(t, seoul.ID, "STATSSELVWR1", "viewer@seoul-stats.example.com", "Seoul Viewer")
	losAngelesSeries := pg.SeedSeries(t, losAngeles.ID, testutil.SeriesSeed{PublicID: "STATSLAXSER1"})
	losAngelesEpisode := pg.SeedEpisode(t, losAngeles.ID, losAngelesSeries.ID, testutil.EpisodeSeed{PublicID: "STATSLAXEP01"})
	losAngelesViewer := pg.SeedEndUser(t, losAngeles.ID, "STATSLAXVWR1", "viewer@losangeles-stats.example.com", "Los Angeles Viewer")

	insertEvent(t, pg.DB, eventSeed{tenantID: seoul.ID, eventType: "episode_view", userID: seoulViewer.ID,
		seriesID: seoulSeries.ID, episodeID: seoulEpisode.ID, debounceBucket: 1, occurredAt: occurredAt})
	insertEvent(t, pg.DB, eventSeed{tenantID: losAngeles.ID, eventType: "episode_view", userID: losAngelesViewer.ID,
		seriesID: losAngelesSeries.ID, episodeID: losAngelesEpisode.ID, debounceBucket: 1, occurredAt: occurredAt})

	aggregator := newAggregator(pg.OpenContentStatsDB(t))
	viewed := stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1}

	// The 29th: the Seoul tenant's day holds the view, and the Los Angeles
	// tenant's has not started yet.
	if _, err := aggregator.Run(context.Background(), Options{StatDate: time.Date(2026, time.August, 29, 0, 0, 0, 0, time.UTC)}); err != nil {
		t.Fatalf("Run for the 29th: %v", err)
	}
	stats := loadStats(t, pg.DB, time.Date(2026, time.August, 29, 0, 0, 0, 0, time.UTC))
	assertStat(t, stats, seoul.ID, "episode", seoulEpisode.ID, viewed)
	assertNoStat(t, stats, losAngeles.ID, "episode", losAngelesEpisode.ID)

	// The 28th: the other way round.
	if _, err := aggregator.Run(context.Background(), Options{StatDate: time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)}); err != nil {
		t.Fatalf("Run for the 28th: %v", err)
	}
	stats = loadStats(t, pg.DB, time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC))
	assertStat(t, stats, losAngeles.ID, "episode", losAngelesEpisode.ID, viewed)
	assertNoStat(t, stats, seoul.ID, "episode", seoulEpisode.ID)
}

func TestRunAggregatesTheRemainingTenantsAfterOneFails(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	// Tenant ids are UUIDv7 and Run walks them in id order, so the tenant
	// seeded first is the one that fails first: anything the second tenant
	// ends up with was written after that failure.
	broken := pg.SeedTenant(t, "STATSBROKEN1", "broken-stats.example.com", "Broken Stats Tenant")
	healthy := pg.SeedTenant(t, "STATSHEALTH1", "healthy-stats.example.com", "Healthy Stats Tenant")
	brokenSeries := pg.SeedSeries(t, broken.ID, testutil.SeriesSeed{PublicID: "STATSBROKSER"})
	brokenEpisode := pg.SeedEpisode(t, broken.ID, brokenSeries.ID, testutil.EpisodeSeed{PublicID: "STATSBROKEP1"})
	healthySeries := pg.SeedSeries(t, healthy.ID, testutil.SeriesSeed{PublicID: "STATSHEALSER"})
	healthyEpisode := pg.SeedEpisode(t, healthy.ID, healthySeries.ID, testutil.EpisodeSeed{PublicID: "STATSHEALEP1"})
	brokenViewer := pg.SeedEndUser(t, broken.ID, "STATSBROKVWR", "viewer@broken-stats.example.com", "Broken Viewer")
	healthyViewer := pg.SeedEndUser(t, healthy.ID, "STATSHEALVWR", "viewer@healthy-stats.example.com", "Healthy Viewer")

	insertEvent(t, pg.DB, eventSeed{tenantID: broken.ID, eventType: "episode_view", userID: brokenViewer.ID, seriesID: brokenSeries.ID, episodeID: brokenEpisode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})
	insertEvent(t, pg.DB, eventSeed{tenantID: healthy.ID, eventType: "episode_view", userID: healthyViewer.ID, seriesID: healthySeries.ID, episodeID: healthyEpisode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})

	// The failing tenant already has a row for this day, which its transaction
	// deletes before the rejected insert. Finding it unchanged afterwards is
	// what proves the failure rolled the deletion back rather than leaving the
	// tenant with nothing at all.
	insertStaleStat(t, pg.DB, broken.ID, statDate, "episode", brokenEpisode.ID)

	rejectDailyStatsForTenants(t, pg.DB, broken.ID)

	result, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate})
	if err == nil || !strings.Contains(err.Error(), broken.ID.String()) {
		t.Fatalf("Run error = %v, want a failure naming tenant %s", err, broken.ID)
	}
	if want := (Result{TenantCount: 1, RowCount: 3}); !reflect.DeepEqual(result, want) {
		t.Fatalf("result = %+v, want %+v", result, want)
	}

	stats := loadStats(t, pg.DB, statDate)
	assertStat(t, stats, broken.ID, "episode", brokenEpisode.ID, stat{viewCount: staleViewCount})
	if _, ok := stats[statKey{tenantID: broken.ID, entityType: "series", entityID: brokenSeries.ID}]; ok {
		t.Fatal("the failing tenant committed stats")
	}
	assertStat(t, stats, healthy.ID, "episode", healthyEpisode.ID, stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1})
	assertStat(t, stats, healthy.ID, "series", healthySeries.ID, stat{viewCount: 1, uniqueViewerCount: 1, memberViewCount: 1})
}

func TestRunReportsEveryFailedTenant(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	firstBroken := pg.SeedTenant(t, "STATSBROKEN2", "broken2-stats.example.com", "First Broken Stats Tenant")
	secondBroken := pg.SeedTenant(t, "STATSBROKEN3", "broken3-stats.example.com", "Second Broken Stats Tenant")
	healthy := pg.SeedTenant(t, "STATSHEALTH2", "healthy2-stats.example.com", "Healthy Stats Tenant")
	seedViewedEpisode(t, pg, firstBroken.ID, "BRK2", statDate)
	seedViewedEpisode(t, pg, secondBroken.ID, "BRK3", statDate)
	seedViewedEpisode(t, pg, healthy.ID, "HLT2", statDate)

	rejectDailyStatsForTenants(t, pg.DB, firstBroken.ID, secondBroken.ID)

	result, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate})
	if err == nil {
		t.Fatal("Run error = nil, want failures for both broken tenants")
	}
	// Both ids have to be in the joined error: an operator reading the log
	// decides which tenants to rebuild from it, and a run that named only the
	// first would hide the second.
	for _, tenantID := range []uuid.UUID{firstBroken.ID, secondBroken.ID} {
		if !strings.Contains(err.Error(), tenantID.String()) {
			t.Errorf("Run error = %v, want it to name tenant %s", err, tenantID)
		}
	}
	if want := (Result{TenantCount: 1, RowCount: 3}); !reflect.DeepEqual(result, want) {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if got := len(loadStats(t, pg.DB, statDate)); got != 2 {
		t.Fatalf("daily stats rows = %d, want the healthy tenant's 2", got)
	}
}

func TestRunStopsAtACancelledContext(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	// The first tenant blocks on the advisory lock a concurrent run is holding
	// until the context deadline cancels the wait. The second must then be left
	// alone rather than tried and failed for the same expired context.
	blocked := pg.SeedTenant(t, "STATSBLOCK01", "blocked-stats.example.com", "Blocked Stats Tenant")
	untried := pg.SeedTenant(t, "STATSUNTRIED", "untried-stats.example.com", "Untried Stats Tenant")
	untriedSeries := pg.SeedSeries(t, untried.ID, testutil.SeriesSeed{PublicID: "STATSUNTRSER"})
	untriedEpisode := pg.SeedEpisode(t, untried.ID, untriedSeries.ID, testutil.EpisodeSeed{PublicID: "STATSUNTREPI"})
	untriedViewer := pg.SeedEndUser(t, untried.ID, "STATSUNTRVWR", "viewer@untried-stats.example.com", "Untried Viewer")
	insertEvent(t, pg.DB, eventSeed{tenantID: untried.ID, eventType: "episode_view", userID: untriedViewer.ID, seriesID: untriedSeries.ID, episodeID: untriedEpisode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})

	holdTenantLock(t, pg.DB, blocked.ID.String()+":"+statDate.Format(time.DateOnly))

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	result, err := newAggregator(pg.OpenContentStatsDB(t)).Run(ctx, Options{StatDate: statDate})
	if err == nil || !strings.Contains(err.Error(), blocked.ID.String()) {
		t.Fatalf("Run error = %v, want a failure naming tenant %s", err, blocked.ID)
	}
	if strings.Contains(err.Error(), untried.ID.String()) {
		t.Fatalf("Run error = %v, want the tenants after the cancellation left untried", err)
	}
	if want := (Result{}); !reflect.DeepEqual(result, want) {
		t.Fatalf("result = %+v, want %+v", result, want)
	}
	if got := len(loadStats(t, pg.DB, statDate)); got != 0 {
		t.Fatalf("daily stats rows = %d, want none", got)
	}
}

// The purge has taken the events of a day past a tenant's content event
// retention, so the rows already stored for it are the only copy of its views
// left. A run naming that day leaves them alone and reports the tenant as
// skipped, although the purchase that survives in its own table would have let
// a rebuild write rows, and still rebuilds the day for a tenant that keeps its
// events longer. A tenant whose period was lengthened after a purge took the
// day is skipped too: the period covers the day again, but its events are gone.
func TestRunLeavesADayPastATenantsRetentionAlone(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	year, month, day := testNow.Date()
	statDate := time.Date(year, month, day, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -retention.MinContentEventDays-5)
	purged := pg.SeedTenant(t, "STATSPURGED1", "purged-stats.example.com", "Purged Stats Tenant")
	kept := pg.SeedTenant(t, "STATSKEPT001", "kept-stats.example.com", "Kept Stats Tenant")
	lengthened := pg.SeedTenant(t, "STATSLONGER1", "lengthened-stats.example.com", "Lengthened Stats Tenant")
	if _, err := pg.DB.Exec(
		"INSERT INTO tenant_retention_settings (tenant_id, content_event_days) VALUES ($1, $2)", purged.ID, retention.MinContentEventDays,
	); err != nil {
		t.Fatalf("set tenant retention: %v", err)
	}
	if _, err := pg.DB.Exec(
		"INSERT INTO content_event_purges (tenant_id, purged_before) VALUES ($1, $2)", lengthened.ID, testNow.AddDate(0, 0, -retention.MinContentEventDays),
	); err != nil {
		t.Fatalf("record an earlier purge: %v", err)
	}
	purgedSeries := pg.SeedSeries(t, purged.ID, testutil.SeriesSeed{PublicID: "STATSPRGSER1"})
	purgedEpisode := pg.SeedEpisode(t, purged.ID, purgedSeries.ID, testutil.EpisodeSeed{PublicID: "STATSPRGEP01"})
	buyer := pg.SeedEndUser(t, purged.ID, "STATSPRGBUY1", "buyer@purged-stats.example.com", "Purged Buyer")
	insertStaleStat(t, pg.DB, purged.ID, statDate, "episode", purgedEpisode.ID)
	insertPurchase(t, pg.DB, purged.ID, buyer.ID, purgedEpisode.ID, statDate.Add(time.Hour))
	seedViewedEpisode(t, pg, kept.ID, "KEPT", statDate)
	lengthenedSeries := pg.SeedSeries(t, lengthened.ID, testutil.SeriesSeed{PublicID: "STATSLNGSER1"})
	lengthenedEpisode := pg.SeedEpisode(t, lengthened.ID, lengthenedSeries.ID, testutil.EpisodeSeed{PublicID: "STATSLNGEP01"})
	insertStaleStat(t, pg.DB, lengthened.ID, statDate, "episode", lengthenedEpisode.ID)

	result, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	want := Result{TenantCount: 1, RowCount: 3, Skipped: []Skipped{
		{TenantID: purged.ID, StatDate: statDate},
		{TenantID: lengthened.ID, StatDate: statDate},
	}}
	slices.SortFunc(want.Skipped, func(a, b Skipped) int { return strings.Compare(a.TenantID.String(), b.TenantID.String()) })
	if !reflect.DeepEqual(result, want) {
		t.Fatalf("result = %+v, want %+v", result, want)
	}

	stats := loadStats(t, pg.DB, statDate)
	assertStat(t, stats, purged.ID, "episode", purgedEpisode.ID, stat{viewCount: staleViewCount})
	assertNoStat(t, stats, purged.ID, "series", purgedSeries.ID)
	assertStat(t, stats, lengthened.ID, "episode", lengthenedEpisode.ID, stat{viewCount: staleViewCount})
	if got := countTenantStats(stats, kept.ID); got != 2 {
		t.Fatalf("stats rows of the tenant that keeps its events = %d, want 2", got)
	}
}

func countTenantStats(stats map[statKey]stat, tenantID uuid.UUID) int {
	n := 0
	for key := range stats {
		if key.tenantID == tenantID {
			n++
		}
	}
	return n
}

// A day is rebuilt from its sources every time it is recomputed, so a buyer who
// closes their account afterwards must not change what that day earned. The
// purchase survives the delete without them and keeps counting.
func TestRunCountsAPurchaseWhoseBuyerWasDeleted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSGONE001", "gone-stats.example.com", "Gone Stats")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "GONESERIES01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "GONEEP001"})
	leaving := pg.SeedEndUser(t, tenant.ID, "GONEBUYER001", "leaving@gone-stats.example.com", "Leaving Buyer")
	staying := pg.SeedEndUser(t, tenant.ID, "GONEBUYER002", "staying@gone-stats.example.com", "Staying Buyer")
	insertPurchase(t, pg.DB, tenant.ID, leaving.ID, episode.ID, statDate.Add(10*time.Hour))
	insertPurchase(t, pg.DB, tenant.ID, staying.ID, episode.ID, statDate.Add(11*time.Hour))

	aggregator := newAggregator(pg.OpenContentStatsDB(t))
	if _, err := aggregator.Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run before the delete: %v", err)
	}
	before := loadStats(t, pg.DB, statDate)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, "DELETE FROM users WHERE id = $1", leaving.ID); err != nil {
		t.Fatalf("delete the buyer: %v", err)
	}

	if _, err := aggregator.Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run after the delete: %v", err)
	}
	after := loadStats(t, pg.DB, statDate)

	key := statKey{tenantID: tenant.ID, entityType: "episode", entityID: episode.ID}
	if before[key].purchaseCount != 2 {
		t.Fatalf("purchase_count before the delete = %d, want 2", before[key].purchaseCount)
	}
	if after[key].purchaseCount != before[key].purchaseCount {
		t.Fatalf("purchase_count after the delete = %d, want %d", after[key].purchaseCount, before[key].purchaseCount)
	}
}

// A store's test purchase opens the episode but paid nobody, so the day it was
// made in counts only the purchase someone paid for.
func TestRunLeavesAStoreTestPurchaseUncounted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSTEST001", "test-stats.example.com", "Test Stats")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TESTSERIES01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "TESTEP001"})
	paying := pg.SeedEndUser(t, tenant.ID, "TESTBUYER001", "paying@test-stats.example.com", "Paying Buyer")
	reviewer := pg.SeedEndUser(t, tenant.ID, "TESTBUYER002", "reviewer@test-stats.example.com", "App Reviewer")
	insertPurchase(t, pg.DB, tenant.ID, paying.ID, episode.ID, statDate.Add(10*time.Hour))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, store, store_transaction_id, is_test, currency)
		VALUES ($1, $2, $3, $4, 300, $5, 'app_store', '2000000000000001', true, 'JPY')
	`, uuid.New(), tenant.ID, reviewer.ID, episode.ID, statDate.Add(11*time.Hour)); err != nil {
		t.Fatalf("insert test purchase: %v", err)
	}

	if _, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run: %v", err)
	}
	key := statKey{tenantID: tenant.ID, entityType: "episode", entityID: episode.ID}
	if got := loadStats(t, pg.DB, statDate)[key].purchaseCount; got != 1 {
		t.Fatalf("purchase_count = %d, want 1", got)
	}
}

// A tip to the Authors of an episode buys none of it, so the day it was given
// in counts only the episode's purchase.
func TestRunLeavesATipUncounted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 29, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSTIP0001", "tip-stats.example.com", "Tip Stats")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TIPSERIES001"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "TIPEP0001"})
	reader := pg.SeedEndUser(t, tenant.ID, "TIPBUYER0001", "reader@tip-stats.example.com", "Reader")
	insertPurchase(t, pg.DB, tenant.ID, reader.ID, episode.ID, statDate.Add(10*time.Hour))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, kind, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, 'tip', 300, $5, 'JPY')
	`, uuid.New(), tenant.ID, reader.ID, episode.ID, statDate.Add(11*time.Hour)); err != nil {
		t.Fatalf("insert tip: %v", err)
	}

	if _, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run: %v", err)
	}
	key := statKey{tenantID: tenant.ID, entityType: "episode", entityID: episode.ID}
	if got := loadStats(t, pg.DB, statDate)[key].purchaseCount; got != 1 {
		t.Fatalf("purchase_count = %d, want the purchase alone", got)
	}
}

// A coin pack is bought for no episode, so a day whose only activity is one
// has nothing to aggregate, and finishes as an empty day rather than failing.
func TestRunFinishesADayWhoseOnlyPurchaseIsACoinPack(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	statDate := time.Date(2026, time.August, 29, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSPACK001", "pack-stats.example.com", "Pack Stats")
	pack := pg.SeedCoinPack(t, tenant.ID, testutil.CoinPackSeed{})
	reader := pg.SeedEndUser(t, tenant.ID, "PACKBUYER001", "reader@pack-stats.example.com", "Reader")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, coin_pack_id, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, 100, $5, 'JPY')
	`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, pack.ID, statDate.Add(10*time.Hour)); err != nil {
		t.Fatalf("insert coin pack purchase: %v", err)
	}

	assertEmptyDay(t, pg, statDate)
}

// A tip names an episode but buys none of it, so a day whose only activity is
// one has nothing to aggregate, and finishes as an empty day rather than
// failing.
func TestRunFinishesADayWhoseOnlyPurchaseIsATip(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	statDate := time.Date(2026, time.August, 29, 0, 0, 0, 0, time.UTC)
	tenant := pg.SeedTenant(t, "STATSTIP0002", "tip-only-stats.example.com", "Tip Only Stats")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "TIPSERIES002"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "TIPEP0002"})
	reader := pg.SeedEndUser(t, tenant.ID, "TIPBUYER0002", "reader@tip-only-stats.example.com", "Reader")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, kind, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, 'tip', 300, $5, 'JPY')
	`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, episode.ID, statDate.Add(10*time.Hour)); err != nil {
		t.Fatalf("insert tip: %v", err)
	}

	assertEmptyDay(t, pg, statDate)
}

// assertEmptyDay runs the aggregate for statDate over the one tenant seeded in pg
// and requires it to finish that tenant with no rows written.
func assertEmptyDay(t *testing.T, pg *testutil.PostgresEnv, statDate time.Time) {
	t.Helper()
	result, err := newAggregator(pg.OpenContentStatsDB(t)).Run(context.Background(), Options{StatDate: statDate})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (Result{TenantCount: 1, RowCount: 0}); !reflect.DeepEqual(result, want) {
		t.Fatalf("Run result = %+v, want %+v", result, want)
	}
	if stats := loadStats(t, pg.DB, statDate); len(stats) != 0 {
		t.Fatalf("stats = %+v, want none", stats)
	}
}

func TestRunRejectsTenantScopedRole(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	pg.SeedTenant(t, "STATSRLS001", "rls-stats.example.com", "RLS Stats")

	_, err := newAggregator(pg.OpenAdminDB(t)).Run(context.Background(), Options{StatDate: time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)})
	if err == nil || !strings.Contains(err.Error(), "reaches every tenant") {
		t.Fatalf("Run error = %v, want the every-tenant requirement", err)
	}
}

func TestSourceQueriesHaveEligibleIndexes(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	tenant := pg.SeedTenant(t, "STATSPLAN001", "plan-stats.example.com", "Plan Stats")
	statDate := "2026-08-28"

	assertPlanUsesIndex(t, pg.DB, `
		SELECT *
		FROM content_events
		WHERE tenant_id = $1
			AND occurred_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
			AND occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'UTC')
			AND event_type IN ('episode_view', 'series_view', 'episode_complete', 'rating', 'favorite')
	`, tenant.ID, statDate, "idx_content_events_tenant_type_occurred_at")

	assertPlanUsesIndex(t, pg.DB, `
		SELECT episode_id, page_index, count(*)
		FROM episode_reading_positions
		WHERE tenant_id = $1
			AND updated_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
			AND updated_at < (($2::date + 1)::timestamp AT TIME ZONE 'UTC')
		GROUP BY episode_id, page_index
	`, tenant.ID, statDate, "idx_episode_reading_positions_tenant_updated_at")

	// Every index on purchases that leads with tenant_id costs the same on an
	// empty, never analyzed table, so which one the planner picks there is a
	// tie-break that any new index can tip. A tenant with purchases spread over
	// many days, analyzed, is what makes the day's range the cheaper cut.
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PLANSERIES01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PLANEP001"})
	buyer := pg.SeedEndUser(t, tenant.ID, "PLANBUYER001", "buyer@plan-stats.example.com", "Buyer")
	firstDay := time.Date(2026, time.June, 1, 12, 0, 0, 0, time.UTC)
	for day := range 200 {
		insertPurchase(t, pg.DB, tenant.ID, buyer.ID, episode.ID, firstDay.AddDate(0, 0, day))
	}
	analyzeCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(analyzeCtx, "ANALYZE purchases"); err != nil {
		t.Fatalf("analyze purchases: %v", err)
	}
	assertPlanUsesIndex(t, pg.DB, `
		SELECT episode_id, count(*)
		FROM purchases
		WHERE tenant_id = $1
			AND purchased_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
			AND purchased_at < (($2::date + 1)::timestamp AT TIME ZONE 'UTC')
			AND kind <> 'tip'
		GROUP BY episode_id
	`, tenant.ID, statDate, "idx_purchases_tenant_purchased_at_id_sales_tax")
}

func assertPlanUsesIndex(t *testing.T, db *sql.DB, query string, tenantID uuid.UUID, statDate, index string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin explain transaction: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable sequential scans: %v", err)
	}
	rows, err := tx.QueryContext(ctx, "EXPLAIN (COSTS OFF) "+query, tenantID, statDate)
	if err != nil {
		t.Fatalf("explain query: %v", err)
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
	if !strings.Contains(plan.String(), index) {
		t.Fatalf("plan does not use %s:\n%s", index, plan.String())
	}
}

// testNow is the instant the tests run the aggregator at: a week after the
// fixed dates they rebuild, so those dates stay inside every content event
// retention period however long after them the suite runs.
var testNow = time.Date(2026, time.September, 5, 12, 0, 0, 0, time.UTC)

func newAggregator(db *sql.DB) *Aggregator {
	aggregator := New(db)
	aggregator.now = func() time.Time { return testNow }
	return aggregator
}

// staleViewCount marks a stats row a test seeded before the run, so an
// assertion can tell the row the run left alone from one it rebuilt.
const staleViewCount = 999

// seedViewedEpisode gives one tenant a single member's episode view on
// statDate, which aggregates to exactly two stats rows, the episode and the
// series holding it, and one active reader: three rows in all.
func seedViewedEpisode(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, prefix string, statDate time.Time) {
	t.Helper()
	series := pg.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "STATSSER" + prefix})
	episode := pg.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "STATSEPI" + prefix})
	viewer := pg.SeedEndUser(t, tenantID, "STATSVWR"+prefix, "viewer-"+prefix+"@stats.example.com", "Viewer "+prefix)
	insertEvent(t, pg.DB, eventSeed{tenantID: tenantID, eventType: "episode_view", userID: viewer.ID,
		seriesID: series.ID, episodeID: episode.ID, debounceBucket: 1, occurredAt: statDate.Add(time.Hour)})
}

// setTenantTimeZone moves a seeded tenant to another zone. SeedTenant writes
// the platform default, and a day boundary only differs between tenants whose
// zones do.
func setTenantTimeZone(t *testing.T, db *sql.DB, tenantID uuid.UUID, timeZone string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := db.ExecContext(ctx, "UPDATE tenants SET timezone = $2 WHERE id = $1", tenantID, timeZone); err != nil {
		t.Fatalf("set tenant time zone: %v", err)
	}
}

// insertStaleStat plants the row a previous run would have left behind, so a
// test can tell a rolled-back rebuild from one that deleted and never replaced.
func insertStaleStat(t *testing.T, db *sql.DB, tenantID uuid.UUID, statDate time.Time, entityType string, entityID uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO content_daily_stats (id, tenant_id, stat_date, entity_type, entity_id, view_count)
		VALUES ($1, $2, $3::date, $4, $5, $6)
	`, uuid.Must(uuid.NewV7()), tenantID, statDate.Format(time.DateOnly), entityType, entityID, staleViewCount); err != nil {
		t.Fatalf("insert stale stat: %v", err)
	}
}

// holdTenantLock takes one batch's advisory lock on a connection of its own and
// keeps it for the rest of the test, standing in for a run that overlaps this
// one. A batch that asks for the same key waits until its context gives up.
func holdTenantLock(t *testing.T, db *sql.DB, key string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("open lock holder connection: %v", err)
	}
	// Session scoped rather than transaction scoped: nothing here commits, and
	// the lock has to outlive this call.
	if _, err := conn.ExecContext(ctx, "SELECT pg_advisory_lock(hashtextextended($1::text, 0))", key); err != nil {
		t.Fatalf("take advisory lock: %v", err)
	}

	t.Cleanup(func() {
		cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancelCleanup()
		if _, err := conn.ExecContext(cleanupCtx, "SELECT pg_advisory_unlock(hashtextextended($1::text, 0))", key); err != nil {
			t.Errorf("release advisory lock: %v", err)
		}
		if err := conn.Close(); err != nil {
			t.Errorf("close lock holder connection: %v", err)
		}
	})
}

// rejectDailyStatsForTenants makes every stats insert for the named tenants
// fail, so a test can watch what the run does with the tenants around them.
func rejectDailyStatsForTenants(t *testing.T, db *sql.DB, tenantIDs ...uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if _, err := db.ExecContext(ctx, `
		CREATE FUNCTION reject_daily_stat() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'daily stat rejected by test trigger';
		END;
		$$
	`); err != nil {
		t.Fatalf("create rejection function: %v", err)
	}
	quoted := make([]string, 0, len(tenantIDs))
	for _, tenantID := range tenantIDs {
		quoted = append(quoted, fmt.Sprintf("'%s'::uuid", tenantID))
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		CREATE TRIGGER reject_daily_stat
		BEFORE INSERT ON content_daily_stats
		FOR EACH ROW WHEN (NEW.tenant_id IN (%s))
		EXECUTE FUNCTION reject_daily_stat()
	`, strings.Join(quoted, ", "))); err != nil {
		t.Fatalf("create rejection trigger: %v", err)
	}

	t.Cleanup(func() {
		cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancelCleanup()
		if _, err := db.ExecContext(cleanupCtx, "DROP TRIGGER IF EXISTS reject_daily_stat ON content_daily_stats"); err != nil {
			t.Errorf("drop rejection trigger: %v", err)
		}
		if _, err := db.ExecContext(cleanupCtx, "DROP FUNCTION IF EXISTS reject_daily_stat()"); err != nil {
			t.Errorf("drop rejection function: %v", err)
		}
	})
}

type eventSeed struct {
	tenantID  uuid.UUID
	eventType string
	// Exactly one of userID / anonymousID identifies the actor, the way
	// content_events' own actor check requires.
	userID         uuid.UUID
	anonymousID    uuid.UUID
	seriesID       uuid.UUID
	episodeID      uuid.UUID
	debounceBucket int64
	ratingScore    int16
	occurredAt     time.Time
}

func insertEvent(t *testing.T, db *sql.DB, seed eventSeed) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var episodeID any
	if seed.episodeID != uuid.Nil {
		episodeID = seed.episodeID
	}
	var userID any
	if seed.userID != uuid.Nil {
		userID = seed.userID
	}
	var anonymousID any
	if seed.anonymousID != uuid.Nil {
		anonymousID = seed.anonymousID
	}
	var debounceBucket any
	if seed.debounceBucket != 0 {
		debounceBucket = seed.debounceBucket
	}
	var ratingScore any
	if seed.ratingScore != 0 {
		ratingScore = seed.ratingScore
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO content_events (
			id, tenant_id, event_type, user_id, anonymous_id, series_id, episode_id,
			debounce_bucket, rating_score, occurred_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, uuid.Must(uuid.NewV7()), seed.tenantID, seed.eventType, userID, anonymousID, seed.seriesID, episodeID, debounceBucket, ratingScore, seed.occurredAt); err != nil {
		t.Fatalf("insert %s event: %v", seed.eventType, err)
	}
}

func insertPurchase(t *testing.T, db *sql.DB, tenantID, userID, episodeID uuid.UUID, purchasedAt time.Time) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, purchased_at, currency)
		VALUES ($1, $2, $3, $4, 100, $5, 'JPY')
	`, uuid.Must(uuid.NewV7()), tenantID, userID, episodeID, purchasedAt); err != nil {
		t.Fatalf("insert purchase: %v", err)
	}
}

// commentSeed is one episode_comments row in whichever state the caller names.
// The state is the point: only a 'published' row counts, and published_at is
// the instant the aggregate files it under rather than created_at.
type commentSeed struct {
	tenantID    uuid.UUID
	userID      uuid.UUID
	episodeID   uuid.UUID
	publicID    string
	status      string
	publishedAt time.Time
	withdrawnAt time.Time
}

func insertComment(t *testing.T, db *sql.DB, seed commentSeed) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var publishedAt any
	if !seed.publishedAt.IsZero() {
		publishedAt = seed.publishedAt
	}
	var hiddenAt any
	var hiddenReason any
	if seed.status == "hidden" {
		hiddenAt = seed.publishedAt
		hiddenReason = "staff"
	}
	var withdrawnAt any
	if !seed.withdrawnAt.IsZero() {
		withdrawnAt = seed.withdrawnAt
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO episode_comments (
			id, tenant_id, public_id, episode_id, user_id, body, status,
			published_at, hidden_at, hidden_reason, withdrawn_at
		) VALUES ($1, $2, $3, $4, $5, 'A comment about this episode.', $6, $7, $8, $9, $10)
	`, uuid.Must(uuid.NewV7()), seed.tenantID, seed.publicID, seed.episodeID, seed.userID,
		seed.status, publishedAt, hiddenAt, hiddenReason, withdrawnAt); err != nil {
		t.Fatalf("insert %s comment: %v", seed.status, err)
	}
}

type stat struct {
	viewCount         int64
	uniqueViewerCount int64
	memberViewCount   int64
	purchaseCount     int64
	completeCount     int64
	ratingCount       int64
	ratingSum         int64
	favoriteCount     int64
	commentCount      int64
}

type statKey struct {
	tenantID   uuid.UUID
	entityType string
	entityID   uuid.UUID
}

func loadStats(t *testing.T, db *sql.DB, statDate time.Time) map[statKey]stat {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	rows, err := db.QueryContext(ctx, `
		SELECT tenant_id, entity_type, entity_id, view_count, unique_viewer_count,
			member_view_count, purchase_count, complete_count, rating_count,
			rating_sum, favorite_count, comment_count
		FROM content_daily_stats
		WHERE stat_date = $1
	`, statDate.Format(time.DateOnly))
	if err != nil {
		t.Fatalf("list stats: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	stats := make(map[statKey]stat)
	for rows.Next() {
		var key statKey
		var value stat
		if err := rows.Scan(&key.tenantID, &key.entityType, &key.entityID,
			&value.viewCount, &value.uniqueViewerCount, &value.memberViewCount,
			&value.purchaseCount, &value.completeCount, &value.ratingCount,
			&value.ratingSum, &value.favoriteCount, &value.commentCount); err != nil {
			t.Fatalf("scan stat: %v", err)
		}
		stats[key] = value
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate stats: %v", err)
	}
	return stats
}

func assertNoStat(t *testing.T, stats map[statKey]stat, tenantID uuid.UUID, entityType string, entityID uuid.UUID) {
	t.Helper()
	key := statKey{tenantID: tenantID, entityType: entityType, entityID: entityID}
	if got, ok := stats[key]; ok {
		t.Fatalf("stat for tenant=%s type=%s entity=%s = %+v, want no row on this day", tenantID, entityType, entityID, got)
	}
}

func assertStat(t *testing.T, stats map[statKey]stat, tenantID uuid.UUID, entityType string, entityID uuid.UUID, want stat) {
	t.Helper()
	key := statKey{tenantID: tenantID, entityType: entityType, entityID: entityID}
	if got, ok := stats[key]; !ok {
		t.Fatalf("missing stat for tenant=%s type=%s entity=%s", tenantID, entityType, entityID)
	} else if got != want {
		t.Fatalf("stat for tenant=%s type=%s entity=%s = %+v, want %+v", tenantID, entityType, entityID, got, want)
	}
}

func TestRunCountsOnlyTheCommentsStillPublishedWhenItRebuildsTheDay(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	nextDate := statDate.AddDate(0, 0, 1)
	tenant := pg.SeedTenant(t, "CMTSTATTNT01", "comment-stats.example.com", "Comment Stats Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "CMTSTATSER01"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "CMTSTATEP001"})
	reader := pg.SeedEndUser(t, tenant.ID, "CMTSTATRDR01", "reader@comment-stats.example.com", "Comment Reader")

	// A comment on its own is enough to give the day a row, so the count is
	// observable without any other signal standing in for it.
	insertComment(t, pg.DB, commentSeed{tenantID: tenant.ID, userID: reader.ID, episodeID: episode.ID,
		publicID: "CMTSTATCMT01", status: "published", publishedAt: statDate.Add(9 * time.Hour)})

	aggregator := newAggregator(pg.OpenContentStatsDB(t))
	if _, err := aggregator.Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("Run for the day of the comment: %v", err)
	}
	stats := loadStats(t, pg.DB, statDate)
	assertStat(t, stats, tenant.ID, "episode", episode.ID, stat{commentCount: 1})
	assertStat(t, stats, tenant.ID, "series", series.ID, stat{commentCount: 1})

	hideComment(t, pg.DB, tenant.ID, "CMTSTATCMT01")

	// The next day's run does not touch the day the comment was published on,
	// so what that day already recorded is what it keeps.
	if _, err := aggregator.Run(context.Background(), Options{StatDate: nextDate}); err != nil {
		t.Fatalf("Run for the day after: %v", err)
	}
	stats = loadStats(t, pg.DB, statDate)
	assertStat(t, stats, tenant.ID, "episode", episode.ID, stat{commentCount: 1})

	// Rebuilding that day is what drops the removed comment. Nothing else
	// happened, so the entities leave the day entirely.
	if _, err := aggregator.Run(context.Background(), Options{StatDate: statDate}); err != nil {
		t.Fatalf("second Run for the day of the comment: %v", err)
	}
	stats = loadStats(t, pg.DB, statDate)
	assertNoStat(t, stats, tenant.ID, "episode", episode.ID)
	assertNoStat(t, stats, tenant.ID, "series", series.ID)
}

func hideComment(t *testing.T, db *sql.DB, tenantID uuid.UUID, publicID string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := db.ExecContext(ctx, `
		UPDATE episode_comments
		SET status = 'hidden', hidden_at = NOW(), hidden_reason = 'staff'
		WHERE tenant_id = $1 AND public_id = $2
	`, tenantID, publicID); err != nil {
		t.Fatalf("hide comment %s: %v", publicID, err)
	}
}
