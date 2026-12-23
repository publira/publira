package publicapi

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func publishedEpisodeIDs(items []*publirav1.PublishedEpisode) []string {
	ids := make([]string, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.GetEpisode().GetPublicId())
	}
	return ids
}

// listPublishedEpisodes reads one page and fails the test when the read does.
func listPublishedEpisodes(t *testing.T, env *publicDBEnv, req *publirav1.ListPublishedEpisodesRequest) *publirav1.ListPublishedEpisodesResponse {
	t.Helper()
	res, err := env.catalogClient().ListPublishedEpisodes(context.Background(), req)
	if err != nil {
		t.Fatalf("ListPublishedEpisodes: %v", err)
	}
	return res
}

func assertPublishedEpisodes(t *testing.T, page string, res *publirav1.ListPublishedEpisodesResponse, want ...string) {
	t.Helper()
	if got := publishedEpisodeIDs(res.Episodes); !slices.Equal(got, want) {
		t.Fatalf("%s = %v, want %v", page, got, want)
	}
}

func TestDBListPublishedEpisodesListsTheNewestOfTheWholeCatalogue(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	other := env.seedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	now := time.Now()
	published := testutil.EpisodeStatusPublished

	seedSeriesWithEpisodes(t, env, tenant,
		testutil.SeriesSeed{PublicID: "SERIESFIRST1", Title: "First Series", Published: true},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR01", Title: "Oldest", Status: published, PublishedAt: now.Add(-5 * time.Hour)},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR02", Title: "Second", Status: published, PublishedAt: now.Add(-2 * time.Hour)},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR03", Title: "Newest", Status: published, PublishedAt: now.Add(-time.Hour)},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR04", Title: "Draft"},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR05", Title: "Scheduled", Status: testutil.EpisodeStatusScheduled, ScheduledAt: now.Add(-time.Minute)},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR06", Title: "Not out yet", Status: published, PublishedAt: now.Add(time.Hour)},
		testutil.EpisodeSeed{PublicID: "EPISODEFIR07", Title: "App only", Status: published, PublishedAt: now.Add(-30 * time.Minute), Availability: "app"},
	)
	seedSeriesWithEpisodes(t, env, tenant,
		testutil.SeriesSeed{PublicID: "SERIESSECON1", Title: "Second Series", Published: true},
		testutil.EpisodeSeed{PublicID: "EPISODESEC01", Title: "Between", Status: published, PublishedAt: now.Add(-3 * time.Hour)},
	)
	seedSeriesWithEpisodes(t, env, tenant,
		testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Draft Series"},
		testutil.EpisodeSeed{PublicID: "EPISODEDRA01", Title: "Of a draft series", Status: published, PublishedAt: now.Add(-10 * time.Minute)},
	)
	seedSeriesWithEpisodes(t, env, other,
		testutil.SeriesSeed{PublicID: "SERIESOTHER1", Title: "Other Series", Published: true},
		testutil.EpisodeSeed{PublicID: "EPISODEOTH01", Title: "Of another tenant", Status: published, PublishedAt: now.Add(-10 * time.Minute)},
	)

	all := listPublishedEpisodes(t, env, &publirav1.ListPublishedEpisodesRequest{Tenant: tenantContext(tenant)})
	assertPublishedEpisodes(t, "every episode", all, "EPISODEFIR03", "EPISODEFIR02", "EPISODESEC01", "EPISODEFIR01")
	if got := all.Episodes[2].GetSeries(); got.GetPublicId() != "SERIESSECON1" || got.GetTitle() != "Second Series" {
		t.Errorf("series of EPISODESEC01 = %q %q, want its own", got.GetPublicId(), got.GetTitle())
	}

	latest := listPublishedEpisodes(t, env, &publirav1.ListPublishedEpisodesRequest{Tenant: tenantContext(tenant), LatestPerSeries: true})
	assertPublishedEpisodes(t, "the latest of each series", latest, "EPISODEFIR03", "EPISODESEC01")

	// The app shows the episode the web may not, so another one is the latest
	// of its series there.
	app := listPublishedEpisodes(t, env, &publirav1.ListPublishedEpisodesRequest{
		Tenant:          tenantContext(tenant),
		LatestPerSeries: true,
		Surface:         publirattypesv1.ClientSurface_CLIENT_SURFACE_APP,
	})
	assertPublishedEpisodes(t, "the latest of each series in the app", app, "EPISODEFIR07", "EPISODESEC01")
}

// The series published first is behind twelve others in every order of the
// series list but the one of their latest episode, and its new episode still
// comes first.
func TestDBListPublishedEpisodesFindsANewEpisodeOfTheOldestSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	now := time.Now()

	for i := range 13 {
		seedSeriesWithEpisodes(t, env, tenant,
			testutil.SeriesSeed{PublicID: fmt.Sprintf("SERIESNO%04d", i), Title: fmt.Sprintf("Series %d", i), Published: true, PublishedAt: now.Add(time.Duration(i-100) * time.Hour)},
			testutil.EpisodeSeed{PublicID: fmt.Sprintf("EPISODENO%03d", i), Title: "Opening", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(time.Duration(i-100) * time.Hour)},
		)
	}
	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE episode_listings SET published_at = $1 WHERE episode_id = (SELECT id FROM episodes WHERE public_id = 'EPISODENO000')", now.Add(-time.Minute)); err != nil {
		t.Fatalf("publish the oldest series' episode anew: %v", err)
	}

	for _, latestPerSeries := range []bool{false, true} {
		res := listPublishedEpisodes(t, env, &publirav1.ListPublishedEpisodesRequest{Tenant: tenantContext(tenant), Limit: 2, LatestPerSeries: latestPerSeries})
		assertPublishedEpisodes(t, fmt.Sprintf("latest_per_series=%t", latestPerSeries), res, "EPISODENO000", "EPISODENO012")
	}
}

func TestDBListPublishedEpisodesPagesForwardAndBack(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	published := testutil.EpisodeStatusPublished
	// Two episodes published at one instant, which only the id tells apart.
	at := time.Now().Add(-3 * time.Hour).Truncate(time.Second)
	seedSeriesWithEpisodes(t, env, tenant,
		testutil.SeriesSeed{PublicID: "SERIESPAGED1", Title: "Paged Series", Published: true},
		testutil.EpisodeSeed{PublicID: "EPISODEPAG01", Title: "One", Status: published, PublishedAt: at.Add(-time.Hour)},
		testutil.EpisodeSeed{PublicID: "EPISODEPAG02", Title: "Two", Status: published, PublishedAt: at},
		testutil.EpisodeSeed{PublicID: "EPISODEPAG03", Title: "Three", Status: published, PublishedAt: at},
	)
	seedSeriesWithEpisodes(t, env, tenant,
		testutil.SeriesSeed{PublicID: "SERIESPAGED2", Title: "Other Series", Published: true},
		testutil.EpisodeSeed{PublicID: "EPISODEPAG04", Title: "Four", Status: published, PublishedAt: at.Add(-30 * time.Minute)},
	)
	request := func(latestPerSeries bool, token string) *publirav1.ListPublishedEpisodesRequest {
		return &publirav1.ListPublishedEpisodesRequest{Tenant: tenantContext(tenant), Limit: 1, LatestPerSeries: latestPerSeries, Token: token}
	}

	for _, tc := range []struct {
		name            string
		latestPerSeries bool
		want            []string
	}{
		{"every episode", false, []string{"EPISODEPAG03", "EPISODEPAG02", "EPISODEPAG04", "EPISODEPAG01"}},
		{"the latest of each series", true, []string{"EPISODEPAG03", "EPISODEPAG04"}},
	} {
		page := listPublishedEpisodes(t, env, request(tc.latestPerSeries, ""))
		if page.PreviousToken != "" {
			t.Errorf("%s: the first page has a previous_token", tc.name)
		}
		for i, want := range tc.want {
			assertPublishedEpisodes(t, fmt.Sprintf("%s, page %d", tc.name, i+1), page, want)
			if i < len(tc.want)-1 {
				page = listPublishedEpisodes(t, env, request(tc.latestPerSeries, page.NextToken))
			}
		}
		if page.NextToken != "" {
			t.Errorf("%s: the last page has a next_token", tc.name)
		}
		for i := len(tc.want) - 2; i >= 0; i-- {
			page = listPublishedEpisodes(t, env, request(tc.latestPerSeries, page.PreviousToken))
			assertPublishedEpisodes(t, fmt.Sprintf("%s, back to page %d", tc.name, i+1), page, tc.want[i])
		}
	}

	plain := listPublishedEpisodes(t, env, request(false, "")).NextToken
	narrowed := listPublishedEpisodes(t, env, request(true, "")).NextToken
	fromTheApp := request(false, plain)
	fromTheApp.Surface = publirattypesv1.ClientSurface_CLIENT_SURFACE_APP
	for name, req := range map[string]*publirav1.ListPublishedEpisodesRequest{
		"a token of every episode on the narrowed list": request(true, plain),
		"a token of the narrowed list on every episode": request(false, narrowed),
		"a token from another surface":                  fromTheApp,
		"a malformed token":                             request(false, "not-a-token"),
	} {
		if _, err := env.catalogClient().ListPublishedEpisodes(context.Background(), req); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Errorf("%s: code = %v, want invalid_argument (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	// The rest of the narrowed list leaves it: the page is empty and hands back
	// a way to where the client came from, once.
	if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE series SET is_published = false WHERE tenant_id = $1", tenant.ID); err != nil {
		t.Fatalf("unpublish the series: %v", err)
	}
	emptied := listPublishedEpisodes(t, env, request(true, narrowed))
	if len(emptied.Episodes) != 0 || emptied.PreviousToken == "" || emptied.NextToken != "" {
		t.Fatalf("emptied page = %v (%q, %q), want no episode and a previous_token alone", publishedEpisodeIDs(emptied.Episodes), emptied.PreviousToken, emptied.NextToken)
	}
	recovered := listPublishedEpisodes(t, env, request(true, emptied.PreviousToken))
	if recovered.PreviousToken != "" || recovered.NextToken != "" {
		t.Fatalf("recovery of an empty page = (%q, %q), want no token", recovered.PreviousToken, recovered.NextToken)
	}
}

func TestDBListPublishedEpisodesCarriesThePriceTheFreeWindowAndTheEyeCatch(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPRICE1", Title: "Priced Series", Published: true})
	now := time.Now()
	publishedAt := now.Add(-2 * time.Hour).Truncate(time.Second)
	open := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEPRI01", Title: "Open", Status: testutil.EpisodeStatusPublished, Price: 500, PublishedAt: publishedAt})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEPRI02", Title: "Closed", Status: testutil.EpisodeStatusPublished, Price: 300, PublishedAt: publishedAt.Add(-time.Hour)})
	endsAt := tenantMidnight(t, tenant, now, 1)
	env.PG.SeedEpisodeFreeWindow(t, tenant.ID, open.ID, tenantMidnight(t, tenant, now, 0), endsAt)
	eyeCatchID := seedEpisodeEyeCatch(t, env, tenant.ID, open)

	res := listPublishedEpisodes(t, env, &publirav1.ListPublishedEpisodesRequest{Tenant: tenantContext(tenant)})
	assertPublishedEpisodes(t, "the priced episodes", res, "EPISODEPRI01", "EPISODEPRI02")
	first, second := res.Episodes[0].GetEpisode(), res.Episodes[1].GetEpisode()
	if first.GetId() != open.ID.String() || first.GetTitle() != "Open" || first.GetPrice() != 500 {
		t.Errorf("first episode = %q %q at %d, want the open one at 500", first.GetId(), first.GetTitle(), first.GetPrice())
	}
	if got, want := first.GetPublishedAt(), publishedAt.UTC().Format(time.RFC3339); got != want {
		t.Errorf("published_at = %q, want %q", got, want)
	}
	if got, want := first.GetFreeUntil(), endsAt.UTC().Format(time.RFC3339); got != want {
		t.Errorf("free_until = %q, want %q", got, want)
	}
	if second.GetPrice() != 300 || second.GetFreeUntil() != "" {
		t.Errorf("second episode = %d, free until %q, want 300 and no window", second.GetPrice(), second.GetFreeUntil())
	}
	assertEpisodeEyeCatch(t, first, eyeCatchID)
	assertEpisodeEyeCatch(t, second, uuid.Nil)
}
