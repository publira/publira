package adminapi

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// episodeTermsChange is one RPC that changes what readers are charged for an
// episode of the series, by way of a free reading period or a campaign price.
type episodeTermsChange struct {
	name string
	// call makes the change as the caller. A delete removes a period a Tenant
	// admin scheduled before the episode was approved or published.
	call func(ctx context.Context, tenant adminDBTenant, seriesID, episodeID string, scheduled scheduledTerms) error
}

// scheduledTerms are the periods already on the episode when it is changed.
type scheduledTerms struct {
	freeWindowID    string
	campaignPriceID string
}

// termsPeriod is a period ahead of now, in days, clear of the other periods a
// test schedules on the same episode.
func termsPeriod(from, to int) (startsAt, endsAt string) {
	at := func(days int) string {
		return time.Now().AddDate(0, 0, days).UTC().Format(time.RFC3339)
	}
	return at(from), at(to)
}

func (e *adminDBEnv) episodeTermsChanges() []episodeTermsChange {
	series := e.seriesClient()
	startsAt, endsAt := termsPeriod(20, 25)
	return []episodeTermsChange{
		{name: "CreateEpisodeFreeWindow", call: func(ctx context.Context, tenant adminDBTenant, _, episodeID string, _ scheduledTerms) error {
			_, err := series.CreateEpisodeFreeWindow(ctx, &publiraadminv1.CreateEpisodeFreeWindowRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID, StartsAt: startsAt, EndsAt: endsAt})
			return err
		}},
		{name: "CreateSeriesFreeWindows", call: func(ctx context.Context, tenant adminDBTenant, seriesID, _ string, _ scheduledTerms) error {
			_, err := series.CreateSeriesFreeWindows(ctx, &publiraadminv1.CreateSeriesFreeWindowsRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID, StartsAt: startsAt, EndsAt: endsAt})
			return err
		}},
		{name: "DeleteEpisodeFreeWindow", call: func(ctx context.Context, tenant adminDBTenant, _, _ string, scheduled scheduledTerms) error {
			_, err := series.DeleteEpisodeFreeWindow(ctx, &publiraadminv1.DeleteEpisodeFreeWindowRequest{Tenant: tenant.tenantContext(), FreeWindowId: scheduled.freeWindowID})
			return err
		}},
		{name: "CreateEpisodeCampaignPrice", call: func(ctx context.Context, tenant adminDBTenant, _, episodeID string, _ scheduledTerms) error {
			_, err := series.CreateEpisodeCampaignPrice(ctx, &publiraadminv1.CreateEpisodeCampaignPriceRequest{Tenant: tenant.tenantContext(), EpisodeId: episodeID, Price: 1, StartsAt: startsAt, EndsAt: endsAt})
			return err
		}},
		{name: "CreateSeriesCampaignPrices", call: func(ctx context.Context, tenant adminDBTenant, seriesID, episodeID string, _ scheduledTerms) error {
			_, err := series.CreateSeriesCampaignPrices(ctx, &publiraadminv1.CreateSeriesCampaignPricesRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID, EpisodeIds: []string{episodeID}, Price: 1, StartsAt: startsAt, EndsAt: endsAt})
			return err
		}},
		{name: "DeleteEpisodeCampaignPrice", call: func(ctx context.Context, tenant adminDBTenant, _, _ string, scheduled scheduledTerms) error {
			_, err := series.DeleteEpisodeCampaignPrice(ctx, &publiraadminv1.DeleteEpisodeCampaignPriceRequest{Tenant: tenant.tenantContext(), CampaignPriceId: scheduled.campaignPriceID})
			return err
		}},
	}
}

// scheduleTerms prices the episode and schedules a free reading period and a
// campaign price on it, as the Tenant admin.
func (e *adminDBEnv) scheduleTerms(t *testing.T, f episodeReviewFixture) scheduledTerms {
	t.Helper()
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	series := e.seriesClient()
	startsAt, endsAt := termsPeriod(10, 15)
	if _, err := series.UpdateEpisodePricing(ctx, &publiraadminv1.UpdateEpisodePricingRequest{Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Price: 300}); err != nil {
		t.Fatalf("UpdateEpisodePricing: %v", err)
	}
	window, err := series.CreateEpisodeFreeWindow(ctx, &publiraadminv1.CreateEpisodeFreeWindowRequest{Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, StartsAt: startsAt, EndsAt: endsAt})
	if err != nil {
		t.Fatalf("CreateEpisodeFreeWindow: %v", err)
	}
	campaign, err := series.CreateEpisodeCampaignPrice(ctx, &publiraadminv1.CreateEpisodeCampaignPriceRequest{Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, Price: 200, StartsAt: startsAt, EndsAt: endsAt})
	if err != nil {
		t.Fatalf("CreateEpisodeCampaignPrice: %v", err)
	}
	return scheduledTerms{freeWindowID: window.FreeWindow.Id, campaignPriceID: campaign.CampaignPrice.Id}
}

// publishEpisode puts the fixture's episode out, as an approval past its time
// does.
func (e *adminDBEnv) publishEpisode(t *testing.T, episodeID string) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(context.Background(),
		"UPDATE episode_listings SET status = 'published', scheduled_at = NULL, published_at = now(), review_state = NULL, review_approved_at = NULL WHERE episode_id = $1", episodeID); err != nil {
		t.Fatalf("publish the episode: %v", err)
	}
}

// storedTerms names every period on the episode, so a refused change can be
// shown to have left them as they were.
func (e *adminDBEnv) storedTerms(t *testing.T, episodeID string) string {
	t.Helper()
	var terms string
	if err := e.PG.DB.QueryRowContext(context.Background(), `
		SELECT coalesce(string_agg(id::text, ',' ORDER BY id), '')
		FROM (
			SELECT id FROM episode_free_windows WHERE episode_id = $1
			UNION ALL
			SELECT id FROM episode_campaign_prices WHERE episode_id = $1
		) periods`, episodeID).Scan(&terms); err != nil {
		t.Fatalf("read the periods of the episode: %v", err)
	}
	return terms
}

// A free reading period and a campaign price change what readers are charged
// for a published episode as its price does, so while the tenant requires
// review they are a Tenant admin's alone, and an Editor's again once it does
// not.
func TestDBOnlyATenantAdminChangesThePeriodsOfAPublishedEpisodeWhileReviewIsRequired(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	for index, change := range env.episodeTermsChanges() {
		t.Run(change.name, func(t *testing.T) {
			t.Parallel()

			ctx := context.Background()
			for _, allowed := range []struct {
				prefix         string
				reviewRequired bool
				caller         func(episodeReviewFixture) adminDBTenant
			}{
				{prefix: "TRMA", reviewRequired: true, caller: func(f episodeReviewFixture) adminDBTenant { return f.admin }},
				{prefix: "TRME", reviewRequired: false, caller: func(f episodeReviewFixture) adminDBTenant { return f.editor }},
			} {
				f := env.seedEpisodeReviewFixture(t, fmt.Sprintf("%s%d", allowed.prefix, index))
				scheduled := env.scheduleTerms(t, f)
				env.publishEpisode(t, f.episodeID)
				env.setEpisodeReviewRequired(t, f.admin, true)
				before := env.storedTerms(t, f.episodeID)

				err := change.call(testutil.WithBearer(ctx, f.editor.token()), f.editor, f.seriesID.String(), f.episodeID, scheduled)
				if connect.CodeOf(err) != connect.CodePermissionDenied {
					t.Fatalf("%s by an Editor = %v, want permission_denied", change.name, err)
				}
				if after := env.storedTerms(t, f.episodeID); after != before {
					t.Fatalf("periods after the refused change = %s, want %s", after, before)
				}

				caller := allowed.caller(f)
				env.setEpisodeReviewRequired(t, f.admin, allowed.reviewRequired)
				if err := change.call(testutil.WithBearer(ctx, caller.token()), caller, f.seriesID.String(), f.episodeID, scheduled); err != nil {
					t.Fatalf("%s by a %s with review required = %v: %v", change.name, caller.User.Role, allowed.reviewRequired, err)
				}
				if got := env.storedReviewState(t, f.episodeID); got != "" {
					t.Fatalf("review state after the change = %q, want none", got)
				}
			}
		})
	}
}

// What was approved includes the terms the episode goes out on, so a free
// reading period or a campaign price added to or taken off an approved episode
// sends it back to review. It then no longer is the series' next episode, so
// the cached series read is dropped even though no period is open yet.
func TestDBChangingThePeriodsOfAnApprovedEpisodeTakesBackTheApproval(t *testing.T) {
	t.Parallel()

	env := newReaderIconDBEnv(t)
	for index, change := range env.episodeTermsChanges() {
		t.Run(change.name, func(t *testing.T) {
			t.Parallel()

			f := env.seedEpisodeReviewFixture(t, fmt.Sprintf("TRMV%d", index))
			env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, uuid.MustParse(f.episodeID), 1)
			scheduled := env.scheduleTerms(t, f)
			env.setEpisodeReviewRequired(t, f.admin, true)
			env.approveScheduledEpisode(t, f)
			tag := fmt.Sprintf("tenant:%s:series:detail", f.admin.Tenant.ID)
			drops := func() int {
				count := 0
				for _, recorded := range env.revalidatedTags(t, f.admin.Tenant) {
					if recorded == tag {
						count++
					}
				}
				return count
			}
			before := drops()

			if err := change.call(testutil.WithBearer(context.Background(), f.editor.token()), f.editor, f.seriesID.String(), f.episodeID, scheduled); err != nil {
				t.Fatalf("%s by an Editor: %v", change.name, err)
			}
			if got := env.storedReviewState(t, f.episodeID); got != "in_review" {
				t.Fatalf("review state after the change = %q, want in_review", got)
			}
			if got := drops() - before; got != 1 {
				t.Fatalf("drops of the series read = %d, want 1", got)
			}
		})
	}
}

// A bulk period that covers one published episode is refused whole, so the
// unpublished episodes beside it get no period either.
func TestDBABulkPeriodHoldingAPublishedEpisodeIsRefusedWhole(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "TRMBLK")
	env.PG.SeedEpisode(t, f.admin.Tenant.ID, f.seriesID, testutil.EpisodeSeed{PublicID: "TRMBLKEP0002", Title: "Published", Status: testutil.EpisodeStatusPublished, OrderIndex: 2})
	env.setEpisodeReviewRequired(t, f.admin, true)
	ctx := testutil.WithBearer(context.Background(), f.editor.token())
	startsAt, endsAt := termsPeriod(1, 2)

	_, err := env.seriesClient().CreateSeriesFreeWindows(ctx, &publiraadminv1.CreateSeriesFreeWindowsRequest{Tenant: f.editor.tenantContext(), SeriesId: f.seriesID.String(), StartsAt: startsAt, EndsAt: endsAt})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("CreateSeriesFreeWindows over the whole series = %v, want permission_denied", err)
	}
	if got := env.storedTerms(t, f.episodeID); got != "" {
		t.Fatalf("periods on the draft after the refused call = %s, want none", got)
	}

	// The draft alone is still the Editor's to schedule.
	if _, err := env.seriesClient().CreateSeriesFreeWindows(ctx, &publiraadminv1.CreateSeriesFreeWindowsRequest{Tenant: f.editor.tenantContext(), SeriesId: f.seriesID.String(), EpisodeIds: []string{f.episodeID}, StartsAt: startsAt, EndsAt: endsAt}); err != nil {
		t.Fatalf("CreateSeriesFreeWindows on the draft: %v", err)
	}
}

// A series' free-reading rules open its published episodes without payment, so
// while the tenant requires review only a Tenant admin saves them.
func TestDBOnlyATenantAdminChangesTheFreeRulesWhileReviewIsRequired(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "TRMRUL")
	series := env.seriesClient()
	ctx := context.Background()

	for _, tc := range []struct {
		name  string
		table string
		save  func(tenant adminDBTenant) error
	}{
		{name: "UpdateSeriesWaitFreeSettings", table: "series_wait_free_settings", save: func(tenant adminDBTenant) error {
			_, err := series.UpdateSeriesWaitFreeSettings(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.UpdateSeriesWaitFreeSettingsRequest{
				Tenant: tenant.tenantContext(), SeriesId: f.seriesID.String(), Settings: &publiraadminv1.SeriesWaitFreeSettings{Enabled: true, RechargeHours: 1, AccessHours: 24},
			})
			return err
		}},
		{name: "UpdateSeriesFreeAfterSettings", table: "series_free_after_settings", save: func(tenant adminDBTenant) error {
			_, err := series.UpdateSeriesFreeAfterSettings(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.UpdateSeriesFreeAfterSettingsRequest{
				Tenant: tenant.tenantContext(), SeriesId: f.seriesID.String(), Settings: &publiraadminv1.SeriesFreeAfterSettings{Enabled: true, DaysAfterPublication: 1},
			})
			return err
		}},
	} {
		env.setEpisodeReviewRequired(t, f.admin, true)
		if err := tc.save(f.editor); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("%s by an Editor = %v, want permission_denied", tc.name, err)
		}
		if got := env.countRows(t, "SELECT count(*) FROM "+tc.table+" WHERE series_id = $1", f.seriesID); got != 0 {
			t.Fatalf("rules stored by the refused %s = %d, want 0", tc.name, got)
		}
		if err := tc.save(f.admin); err != nil {
			t.Fatalf("%s by a Tenant admin: %v", tc.name, err)
		}
		env.setEpisodeReviewRequired(t, f.admin, false)
		if err := tc.save(f.editor); err != nil {
			t.Fatalf("%s by an Editor with review off: %v", tc.name, err)
		}
	}
}
