package publicapi

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// readerRowsFixture is a tenant with one reader, who follows each series it
// seeds and has a saved position in its one episode, so that both lists hold a
// row for every episode.
type readerRowsFixture struct {
	env    *publicDBEnv
	tenant testutil.Tenant
	reader testutil.TenantUser
	token  string
}

func newReaderRowsFixture(t *testing.T, env *publicDBEnv, tenant testutil.Tenant) readerRowsFixture {
	t.Helper()

	reader := env.PG.SeedProvenEndUser(t, tenant.ID, "READ"+tenant.PublicID, "reader@"+tenant.Domain, "Reader")
	return readerRowsFixture{env: env, tenant: tenant, reader: reader, token: tokenFor(t, tenant, reader)}
}

func (f readerRowsFixture) seed(t *testing.T, publicID string, price int32, ageRating string) (testutil.Series, testutil.Episode) {
	t.Helper()

	series := f.env.PG.SeedSeries(t, f.tenant.ID, testutil.SeriesSeed{PublicID: "SERIES" + publicID, Title: publicID, Published: true, AgeRating: ageRating})
	episode := f.env.PG.SeedEpisode(t, f.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE" + publicID, Title: publicID, Status: testutil.EpisodeStatusPublished, Price: price})
	execSQL(t, f.env, `INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)`, f.tenant.ID, f.reader.ID, series.ID)
	execSQL(t, f.env, `INSERT INTO episode_reading_positions (tenant_id, user_id, episode_id, page_index, page_count) VALUES ($1, $2, $3, 1, 10)`, f.tenant.ID, f.reader.ID, episode.ID)
	return series, episode
}

func (f readerRowsFixture) recentByEpisode(t *testing.T) map[string]*publirav1.RecentSeries {
	t.Helper()

	response, err := f.env.episodeReadClient().ListMyRecentSeries(testutil.WithBearer(context.Background(), f.token), recentSeriesRequest(f.tenant, 0, ""))
	if err != nil {
		t.Fatalf("ListMyRecentSeries: %v", err)
	}
	rows := make(map[string]*publirav1.RecentSeries, len(response.Series))
	for _, row := range response.Series {
		rows[row.GetEpisode().GetPublicId()] = row
	}
	return rows
}

func (f readerRowsFixture) updatesByEpisode(t *testing.T) map[string]*publirav1.FollowUpdate {
	t.Helper()

	response, err := f.env.followClient().ListMyFollowUpdates(testutil.WithBearer(context.Background(), f.token), followUpdateRequest(f.tenant, 0, ""))
	if err != nil {
		t.Fatalf("ListMyFollowUpdates: %v", err)
	}
	rows := make(map[string]*publirav1.FollowUpdate, len(response.Updates))
	for _, row := range response.Updates {
		rows[row.GetEpisode().GetPublicId()] = row
	}
	return rows
}

func TestDBReaderListsReportTheAccessGetEpisodeDetailDecides(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	f := newReaderRowsFixture(t, env, tenant)
	past, future := time.Now().Add(-time.Hour), time.Now().Add(time.Hour)

	_, free := f.seed(t, "FREE1", 0, "")
	_, window := f.seed(t, "WINDW", 500, "")
	env.PG.SeedEpisodeFreeWindow(t, tenant.ID, window.ID, past, future)
	_, locked := f.seed(t, "LCKED", 500, "")
	_, bought := f.seed(t, "BUGHT", 500, "")
	env.PG.SeedPurchase(t, tenant.ID, f.reader.ID, bought.ID, 500)
	planSeries, subscribed := f.seed(t, "PLAN1", 500, "")
	plan := env.PG.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{Scope: "series", SeriesIDs: []uuid.UUID{planSeries.ID}, Published: true})
	env.PG.SeedSubscription(t, tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{})
	_, ticketed := f.seed(t, "TICKT", 500, "")
	seedAccessTicket(t, env, tenant.ID, "TICKETROW001", ticketed.ID, f.reader.ID, &future, nil)
	_, expiredTicket := f.seed(t, "XTCKT", 500, "")
	seedAccessTicket(t, env, tenant.ID, "TICKETROW002", expiredTicket.ID, f.reader.ID, &past, nil)
	_, ratedFree := f.seed(t, "RATEF", 0, ageverification.RatingR18)
	_, ratedBought := f.seed(t, "RATEB", 500, ageverification.RatingR18)
	env.PG.SeedPurchase(t, tenant.ID, f.reader.ID, ratedBought.ID, 500)
	_, ratedBelowRule := f.seed(t, "RATE5", 0, ageverification.RatingR15)

	want := map[string]publirav1.EpisodeAccess{
		free.PublicID:           publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		window.PublicID:         publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		locked.PublicID:         publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
		bought.PublicID:         publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
		subscribed.PublicID:     publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
		ticketed.PublicID:       publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
		expiredTicket.PublicID:  publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
		ratedFree.PublicID:      publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		ratedBought.PublicID:    publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		ratedBelowRule.PublicID: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
	}
	assertRows := func(t *testing.T) {
		t.Helper()

		recent, updates := f.recentByEpisode(t), f.updatesByEpisode(t)
		if len(recent) != len(want) || len(updates) != len(want) {
			t.Fatalf("rows = %d recent and %d new, want %d of each", len(recent), len(updates), len(want))
		}
		for publicID, access := range want {
			detail, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), f.token), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: publicID})
			if err != nil {
				t.Fatalf("GetEpisodeDetail %s: %v", publicID, err)
			}
			if detail.Access != access {
				t.Errorf("%s: GetEpisodeDetail access = %v, want %v", publicID, detail.Access, access)
			}
			if got := recent[publicID].GetAccess(); got != access {
				t.Errorf("%s: ListMyRecentSeries access = %v, want %v", publicID, got, access)
			}
			if got := updates[publicID].GetAccess(); got != access {
				t.Errorf("%s: ListMyFollowUpdates access = %v, want %v", publicID, got, access)
			}
		}
	}
	assertRows(t)

	// Once the reader has proven the age, the rule gives way to the price and
	// the purchase.
	setBirthDate(t, env, f.reader.ID, time.Now().AddDate(-30, 0, 0))
	want[ratedFree.PublicID] = publirav1.EpisodeAccess_EPISODE_ACCESS_FREE
	want[ratedBought.PublicID] = publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED
	assertRows(t)
}

// What one tenant's reader holds, and the rule their tenant sets, say nothing
// about the rows of another tenant's reader.
func TestDBReaderListsKeepEachTenantsAccessApart(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	holder := newReaderRowsFixture(t, env, env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A"))
	setTenantAgeVerification(t, env, holder.tenant.ID, ageverification.R18)
	other := newReaderRowsFixture(t, env, env.seedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B"))

	_, held := holder.seed(t, "HELDA", 500, "")
	env.PG.SeedPurchase(t, holder.tenant.ID, holder.reader.ID, held.ID, 500)
	_, restricted := holder.seed(t, "RATEA", 0, ageverification.RatingR18)
	execSQL(t, env, `INSERT INTO episode_reads (id, tenant_id, user_id, episode_id) VALUES ($1, $2, $3, $4)`, uuid.Must(uuid.NewV7()), holder.tenant.ID, holder.reader.ID, held.ID)
	_, unheld := other.seed(t, "LCKDB", 500, "")
	_, unrestricted := other.seed(t, "RATEB", 0, ageverification.RatingR18)

	for _, tt := range []struct {
		name     string
		fixture  readerRowsFixture
		access   map[string]publirav1.EpisodeAccess
		finished string
	}{
		{name: "the tenant with the rule and the purchase", fixture: holder, finished: held.PublicID, access: map[string]publirav1.EpisodeAccess{
			held.PublicID:       publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
			restricted.PublicID: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		}},
		{name: "the tenant with neither", fixture: other, access: map[string]publirav1.EpisodeAccess{
			unheld.PublicID:       publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			unrestricted.PublicID: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			updates := tt.fixture.updatesByEpisode(t)
			if len(updates) != len(tt.access) {
				t.Fatalf("updates = %d, want the tenant's own %d", len(updates), len(tt.access))
			}
			recent := tt.fixture.recentByEpisode(t)
			for publicID, access := range tt.access {
				if got := updates[publicID].GetAccess(); got != access {
					t.Errorf("%s: ListMyFollowUpdates access = %v, want %v", publicID, got, access)
				}
				if got, want := updates[publicID].GetFinished(), publicID == tt.finished; got != want {
					t.Errorf("%s: finished = %v, want %v", publicID, got, want)
				}
				// A series whose episodes are all finished leaves the list.
				if row, listed := recent[publicID]; listed == (publicID == tt.finished) {
					t.Errorf("%s: listed by ListMyRecentSeries = %v", publicID, listed)
				} else if listed && row.GetAccess() != access {
					t.Errorf("%s: ListMyRecentSeries access = %v, want %v", publicID, row.GetAccess(), access)
				}
			}
		})
	}
}

// A locked row quotes what the episode sells for now, and a free one says until
// when, as the episode's own read does.
func TestDBReaderListsQuoteThePriceGetEpisodeDetailQuotes(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	f := newReaderRowsFixture(t, env, env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A"))
	past, future := time.Now().Add(-time.Hour), time.Now().Add(time.Hour)
	_, listed := f.seed(t, "PRICE", 500, "")
	execSQL(t, env, `UPDATE episode_listings SET reading_period_hours = 72 WHERE episode_id = $1`, listed.ID)
	_, campaign := f.seed(t, "CMPGN", 500, "")
	env.PG.SeedEpisodeCampaignPrice(t, f.tenant.ID, campaign.ID, 300, past, future)
	_, window := f.seed(t, "WINDW", 500, "")
	env.PG.SeedEpisodeFreeWindow(t, f.tenant.ID, window.ID, past, future)

	type quote struct {
		price, readingPeriodHours, campaignPrice int32
		campaignEndsAt, freeUntil                string
	}
	quoteOf := func(episode *publiratypesv1.Episode) quote {
		return quote{
			price:              episode.GetPrice(),
			readingPeriodHours: episode.GetReadingPeriodHours(),
			campaignPrice:      episode.GetCampaignPrice(),
			campaignEndsAt:     episode.GetCampaignEndsAt(),
			freeUntil:          episode.GetFreeUntil(),
		}
	}
	recent, updates := f.recentByEpisode(t), f.updatesByEpisode(t)
	for _, tt := range []struct {
		episode testutil.Episode
		shows   func(quote) bool
	}{
		{episode: listed, shows: func(q quote) bool { return q == quote{price: 500, readingPeriodHours: 72} }},
		{episode: campaign, shows: func(q quote) bool { return q.price == 500 && q.campaignPrice == 300 && q.campaignEndsAt != "" }},
		{episode: window, shows: func(q quote) bool { return q.price == 500 && q.freeUntil != "" }},
	} {
		publicID := tt.episode.PublicID
		detail, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), f.token), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(f.tenant), PublicId: publicID})
		if err != nil {
			t.Fatalf("GetEpisodeDetail %s: %v", publicID, err)
		}
		want := quoteOf(detail.Episode)
		if !tt.shows(want) {
			t.Fatalf("%s: GetEpisodeDetail quotes %+v, not what was seeded", publicID, want)
		}
		if got := quoteOf(recent[publicID].GetEpisode()); got != want {
			t.Errorf("%s: ListMyRecentSeries quotes %+v, want %+v", publicID, got, want)
		}
		if got := quoteOf(updates[publicID].GetEpisode()); got != want {
			t.Errorf("%s: ListMyFollowUpdates quotes %+v, want %+v", publicID, got, want)
		}
	}
}
