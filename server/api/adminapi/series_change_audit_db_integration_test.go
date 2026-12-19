package adminapi

import (
	"context"
	"testing"
	"time"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seriesChangeAuditFixture is a tenant with an admin and a series of one
// episode, which carries a free window and a campaign price scheduled by hand.
type seriesChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	series  testutil.Series
	episode testutil.Episode
	// window is the hand-scheduled free window, and windowPublicID the id the
	// entry of its deletion names.
	window         string
	windowPublicID string
	// windowStart is where the windows the RPCs create begin, a day apart from
	// each other and from window so none of them overlap.
	windowStart time.Time
	// campaign is the hand-scheduled campaign price, and campaignPublicID the
	// id the entry of its deletion names.
	campaign         string
	campaignPublicID string
}

func TestDBPublishingAndHidingASeriesWriteTheirPublicationActions(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), admin.token())
	client := env.seriesClient()
	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: admin.tenantContext(), Title: "Series"})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	if _, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{Tenant: admin.tenantContext(), SeriesId: created.Series.Id, Title: "Series", IsPublished: true}); err != nil {
		t.Fatalf("publish UpdateSeries: %v", err)
	}
	env.wantChangeAuditEntry(t, admin, "series_published", created.Series.PublicId)
	if _, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{Tenant: admin.tenantContext(), SeriesId: created.Series.Id, Title: "Series", IsPublished: false}); err != nil {
		t.Fatalf("hide UpdateSeries: %v", err)
	}
	env.wantChangeAuditEntry(t, admin, "series_unpublished", created.Series.PublicId)
	if got := env.changeAuditEntries(t, admin, "series_updated", created.Series.PublicId); got != 0 {
		t.Errorf("series_updated entries for publication changes = %d, want 0", got)
	}
}

func newSeriesChangeAuditFixture(t *testing.T) *seriesChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series"})
	episode := env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Title: "Episode 1", Price: 500})
	windowStart := time.Now().UTC().Add(48 * time.Hour).Truncate(time.Second)
	window := env.PG.SeedEpisodeFreeWindow(t, tenantID, episode.ID, windowStart, windowStart.Add(time.Hour))
	var windowPublicID string
	if err := env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM episode_free_windows WHERE id = $1`, window).Scan(&windowPublicID); err != nil {
		t.Fatalf("read the free window's public id: %v", err)
	}
	campaign := env.PG.SeedEpisodeCampaignPrice(t, tenantID, episode.ID, 300, windowStart, windowStart.Add(time.Hour))
	var campaignPublicID string
	if err := env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM episode_campaign_prices WHERE id = $1`, campaign).Scan(&campaignPublicID); err != nil {
		t.Fatalf("read the campaign price's public id: %v", err)
	}
	return &seriesChangeAuditFixture{
		env:              env,
		admin:            admin,
		series:           series,
		episode:          episode,
		window:           window.String(),
		windowPublicID:   windowPublicID,
		windowStart:      windowStart,
		campaign:         campaign.String(),
		campaignPublicID: campaignPublicID,
	}
}

// writeAll makes each of the series writes the console records and answers
// each RPC's error by its name.
func (f *seriesChangeAuditFixture) writeAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.seriesClient()
	errs := map[string]error{}
	_, errs["CreateSeries"] = client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant, Title: "Created series"})
	_, errs["UpdateSeries"] = client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{Tenant: tenant, SeriesId: f.series.ID.String(), Title: "Renamed series"})
	_, errs["UpdateSeriesFreeAfterSettings"] = client.UpdateSeriesFreeAfterSettings(ctx, &publiraadminv1.UpdateSeriesFreeAfterSettingsRequest{
		Tenant:   tenant,
		SeriesId: f.series.ID.String(),
		Settings: &publiraadminv1.SeriesFreeAfterSettings{Enabled: true, DaysAfterPublication: 7},
	})
	_, errs["UpdateSeriesWaitFreeSettings"] = client.UpdateSeriesWaitFreeSettings(ctx, &publiraadminv1.UpdateSeriesWaitFreeSettingsRequest{
		Tenant:   tenant,
		SeriesId: f.series.ID.String(),
		Settings: &publiraadminv1.SeriesWaitFreeSettings{Enabled: true, RechargeHours: 24, AccessHours: 72},
	})
	_, errs["CreateEpisodeFreeWindow"] = client.CreateEpisodeFreeWindow(ctx, &publiraadminv1.CreateEpisodeFreeWindowRequest{
		Tenant:    tenant,
		EpisodeId: f.episode.ID.String(),
		StartsAt:  rfc3339(f.windowStart.Add(24 * time.Hour)),
		EndsAt:    rfc3339(f.windowStart.Add(25 * time.Hour)),
	})
	_, errs["CreateSeriesFreeWindows"] = client.CreateSeriesFreeWindows(ctx, &publiraadminv1.CreateSeriesFreeWindowsRequest{
		Tenant:   tenant,
		SeriesId: f.series.ID.String(),
		StartsAt: rfc3339(f.windowStart.Add(48 * time.Hour)),
		EndsAt:   rfc3339(f.windowStart.Add(49 * time.Hour)),
	})
	_, errs["DeleteEpisodeFreeWindow"] = client.DeleteEpisodeFreeWindow(ctx, &publiraadminv1.DeleteEpisodeFreeWindowRequest{Tenant: tenant, FreeWindowId: f.window})
	_, errs["CreateEpisodeCampaignPrice"] = client.CreateEpisodeCampaignPrice(ctx, &publiraadminv1.CreateEpisodeCampaignPriceRequest{
		Tenant:    tenant,
		EpisodeId: f.episode.ID.String(),
		Price:     300,
		StartsAt:  rfc3339(f.windowStart.Add(24 * time.Hour)),
		EndsAt:    rfc3339(f.windowStart.Add(25 * time.Hour)),
	})
	_, errs["CreateSeriesCampaignPrices"] = client.CreateSeriesCampaignPrices(ctx, &publiraadminv1.CreateSeriesCampaignPricesRequest{
		Tenant:     tenant,
		SeriesId:   f.series.ID.String(),
		EpisodeIds: []string{f.episode.ID.String()},
		Price:      300,
		StartsAt:   rfc3339(f.windowStart.Add(48 * time.Hour)),
		EndsAt:     rfc3339(f.windowStart.Add(49 * time.Hour)),
	})
	_, errs["DeleteEpisodeCampaignPrice"] = client.DeleteEpisodeCampaignPrice(ctx, &publiraadminv1.DeleteEpisodeCampaignPriceRequest{Tenant: tenant, CampaignPriceId: f.campaign})
	return errs
}

// Every series write lands its entry with nothing from the recorder.
func TestDBSeriesWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newSeriesChangeAuditFixture(t)
	for name, err := range f.writeAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	var created string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM series WHERE tenant_id = $1 AND id <> $2`, f.admin.Tenant.ID, f.series.ID).Scan(&created); err != nil {
		t.Fatalf("read the created series: %v", err)
	}
	var episodeWindow string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM episode_free_windows WHERE episode_id = $1 AND starts_at = $2`, f.episode.ID, f.windowStart.Add(24*time.Hour)).Scan(&episodeWindow); err != nil {
		t.Fatalf("read the created free window: %v", err)
	}

	f.env.wantChangeAuditEntry(t, f.admin, "series_created", created)
	f.env.wantChangeAuditEntry(t, f.admin, "series_updated", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "series_free_after_settings_updated", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "series_wait_free_settings_updated", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_free_window_created", episodeWindow)
	f.env.wantChangeAuditEntry(t, f.admin, "series_free_windows_created", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_free_window_deleted", f.windowPublicID)
	var episodeCampaign string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM episode_campaign_prices WHERE episode_id = $1 AND starts_at = $2`, f.episode.ID, f.windowStart.Add(24*time.Hour)).Scan(&episodeCampaign); err != nil {
		t.Fatalf("read the created campaign price: %v", err)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "episode_campaign_price_created", episodeCampaign)
	f.env.wantChangeAuditEntry(t, f.admin, "series_campaign_prices_created", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_campaign_price_deleted", f.campaignPublicID)
}

// A series write whose entry cannot be written changes nothing.
func TestDBSeriesWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newSeriesChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.writeAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM series WHERE tenant_id = $1", []any{f.admin.Tenant.ID}, 1},
		{"SELECT count(*) FROM series_translations WHERE series_id = $1 AND title = 'Renamed series'", []any{f.series.ID}, 0},
		{"SELECT count(*) FROM series_free_after_settings WHERE series_id = $1", []any{f.series.ID}, 0},
		{"SELECT count(*) FROM series_wait_free_settings WHERE series_id = $1", []any{f.series.ID}, 0},
		{"SELECT count(*) FROM episode_free_windows WHERE episode_id = $1", []any{f.episode.ID}, 1},
		{"SELECT count(*) FROM episode_free_windows WHERE id = $1", []any{f.window}, 1},
		{"SELECT count(*) FROM episode_campaign_prices WHERE episode_id = $1", []any{f.episode.ID}, 1},
		{"SELECT count(*) FROM episode_campaign_prices WHERE id = $1", []any{f.campaign}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
