package publicapi

import (
	"context"
	"errors"
	"net/url"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The catalog is the one place where "unpublished" has to hold against a real
// database: every list and detail query filters on is_published, on a
// published_at that may still be in the future, and on the listing status of
// each episode. The sqlmock tests hand those queries their answers, so only
// these cases show that the SQL itself keeps unpublished work out of sight.

func seriesPublicIDs(items []*publiratypesv1.Series) []string {
	ids := make([]string, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.PublicId)
	}
	return ids
}

func episodePublicIDs(items []*publiratypesv1.Episode) []string {
	ids := make([]string, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.PublicId)
	}
	return ids
}

func TestDBListPublishedSeriesReturnsOnlyPublishedSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESOLD001",
		Title:       "Published Long Ago",
		Synopsis:    "The older of the two visible series.",
		Published:   true,
		PublishedAt: time.Now().Add(-48 * time.Hour),
	})
	env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESNEW001",
		Title:       "Published Recently",
		Published:   true,
		PublishedAt: time.Now().Add(-2 * time.Hour),
	})
	env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID: "SERIESDRAFT1",
		Title:    "Still A Draft",
	})
	// is_published alone is not enough: a series whose publication time has not
	// arrived yet must stay out of the list.
	env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESFUTUR1",
		Title:       "Published Tomorrow",
		Published:   true,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})

	resp, err := env.catalogClient().ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}

	got := seriesPublicIDs(resp.Series)
	want := []string{"SERIESNEW001", "SERIESOLD001"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("series = %v, want %v (newest first, drafts and future publications excluded)", got, want)
	}
	if resp.Series[1].Synopsis != "The older of the two visible series." {
		t.Fatalf("synopsis = %q, want the seeded listing text", resp.Series[1].Synopsis)
	}
}

func TestDBListPublishedSeriesExcludesAnotherTenantsSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Tenant A Series", Published: true})
	env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true})

	client := env.catalogClient()
	mine, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(first),
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries for tenant A: %v", err)
	}
	if got := seriesPublicIDs(mine.Series); len(got) != 1 || got[0] != "SERIESA00001" {
		t.Fatalf("tenant A series = %v, want only SERIESA00001", got)
	}

	// The detail lookup is a different query and has to draw the same line.
	_, err = client.GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(first),
		PublicId: "SERIESB00001",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetSeriesDetail across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

// The keyset queries only exist in SQL, so paging is meaningless to assert
// against canned rows: this walks a real index forward and back again.
func TestDBListPublishedSeriesPagesForwardAndBack(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	for _, seed := range []testutil.SeriesSeed{
		{PublicID: "SERIESPAGE01", Title: "Page One", Published: true, PublishedAt: time.Now().Add(-72 * time.Hour)},
		{PublicID: "SERIESPAGE02", Title: "Page Two", Published: true, PublishedAt: time.Now().Add(-48 * time.Hour)},
		{PublicID: "SERIESPAGE03", Title: "Page Three", Published: true, PublishedAt: time.Now().Add(-24 * time.Hour)},
	} {
		env.PG.SeedSeries(t, tenant.ID, seed)
	}

	client := env.catalogClient()
	firstPage, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries page 1: %v", err)
	}
	if got := seriesPublicIDs(firstPage.Series); len(got) != 2 || got[0] != "SERIESPAGE03" || got[1] != "SERIESPAGE02" {
		t.Fatalf("page 1 = %v, want the two newest series", got)
	}
	if firstPage.NextToken == "" {
		t.Fatal("page 1 next_token is empty, want a token for the remaining series")
	}
	if firstPage.PreviousToken != "" {
		t.Fatalf("page 1 previous_token = %q, want empty on the first page", firstPage.PreviousToken)
	}

	secondPage, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Limit:  2,
		Token:  firstPage.NextToken,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries page 2: %v", err)
	}
	if got := seriesPublicIDs(secondPage.Series); len(got) != 1 || got[0] != "SERIESPAGE01" {
		t.Fatalf("page 2 = %v, want the oldest series alone", got)
	}
	if secondPage.NextToken != "" {
		t.Fatalf("page 2 next_token = %q, want empty at the end of the list", secondPage.NextToken)
	}
	// Without this the request below would be a plain first-page request, and the
	// assertion on it would hold whether or not paging backwards works.
	if secondPage.PreviousToken == "" {
		t.Fatal("page 2 previous_token is empty, want a token back to the first page")
	}

	backAgain, err := client.ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Limit:  2,
		Token:  secondPage.PreviousToken,
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries back to page 1: %v", err)
	}
	if got := seriesPublicIDs(backAgain.Series); len(got) != 2 || got[0] != "SERIESPAGE03" || got[1] != "SERIESPAGE02" {
		t.Fatalf("page 1 revisited = %v, want the two newest series again", got)
	}
}

func TestDBGetSeriesDetailListsOnlyPublishedEpisodes(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
	})

	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEPUB01",
		Title:    "Chapter One",
		Status:   testutil.EpisodeStatusPublished,
		Price:    0,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEPUB02",
		Title:    "Chapter Two",
		Status:   testutil.EpisodeStatusPublished,
		Price:    300,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEDRF01",
		Title:    "Chapter Three (draft)",
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODESCH01",
		Title:       "Chapter Four (scheduled)",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(24 * time.Hour),
	})
	// Published, but not until tomorrow: the listing row exists and still must
	// not appear.
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODEFUT01",
		Title:       "Chapter Five (embargoed)",
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})

	resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: series.PublicID,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	got := episodePublicIDs(resp.Episodes)
	if len(got) != 2 || got[0] != "EPISODEPUB01" || got[1] != "EPISODEPUB02" {
		t.Fatalf("episodes = %v, want only the two published ones in order", got)
	}
	if resp.Episodes[1].Price != 300 {
		t.Fatalf("second episode price = %d, want 300", resp.Episodes[1].Price)
	}
}

// The list and the detail describe a series the same way. They are separate
// queries, so a field added to one and not the other leaves a storefront card
// saying "ongoing, all ages" about a series the detail page reports as ended
// and rated.
func TestDBPublishedSeriesListAndDetailAgreeOnTheListingMetadata(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:         "SERIESA00001",
		Title:            "Serialized Story",
		Published:        true,
		Status:           "completed",
		ScheduleWeekdays: []int32{2, 6},
		AgeRating:        "r15",
	})

	listed, err := env.catalogClient().ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
	})
	if err != nil {
		t.Fatalf("ListPublishedSeries: %v", err)
	}
	if len(listed.Series) != 1 || listed.Series[0].PublicId != series.PublicID {
		t.Fatalf("series = %v, want the single seeded %s", seriesPublicIDs(listed.Series), series.PublicID)
	}
	if listed.Series[0].Status != publiratypesv1.SeriesStatus_SERIES_STATUS_COMPLETED {
		t.Fatalf("listed status = %s, want COMPLETED", listed.Series[0].Status)
	}
	if want := []int32{2, 6}; !slices.Equal(listed.Series[0].ScheduleWeekdays, want) {
		t.Fatalf("listed schedule_weekdays = %v, want %v", listed.Series[0].ScheduleWeekdays, want)
	}
	if listed.Series[0].AgeRating != publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15 {
		t.Fatalf("listed age_rating = %s, want R15", listed.Series[0].AgeRating)
	}

	detail, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: series.PublicID,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	if detail.Series.Status != listed.Series[0].Status {
		t.Fatalf("detail status = %s, list says %s", detail.Series.Status, listed.Series[0].Status)
	}
	if !slices.Equal(detail.Series.ScheduleWeekdays, listed.Series[0].ScheduleWeekdays) {
		t.Fatalf("detail schedule_weekdays = %v, list says %v", detail.Series.ScheduleWeekdays, listed.Series[0].ScheduleWeekdays)
	}
	if detail.Series.AgeRating != listed.Series[0].AgeRating {
		t.Fatalf("detail age_rating = %s, list says %s", detail.Series.AgeRating, listed.Series[0].AgeRating)
	}
}

// What a tenant states about a series reaches the storefront through the same
// read the episodes come from, weekday schedule included.
func TestDBGetSeriesDetailCarriesTheListingMetadata(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:         "SERIESA00001",
		Title:            "Serialized Story",
		Published:        true,
		Status:           "hiatus",
		ScheduleWeekdays: []int32{1, 4},
		AgeRating:        "r18",
	})

	resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: series.PublicID,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	if resp.Series.Status != publiratypesv1.SeriesStatus_SERIES_STATUS_HIATUS {
		t.Fatalf("status = %s, want HIATUS", resp.Series.Status)
	}
	if want := []int32{1, 4}; !slices.Equal(resp.Series.ScheduleWeekdays, want) {
		t.Fatalf("schedule_weekdays = %v, want %v", resp.Series.ScheduleWeekdays, want)
	}
	if resp.Series.AgeRating != publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_R18 {
		t.Fatalf("age_rating = %s, want R18", resp.Series.AgeRating)
	}
}

// The series detail answers with the mode its comments are published under, so
// a storefront decides whether to offer a comment section from the series read
// it already makes.
func TestDBGetSeriesDetailCarriesTheEffectiveCommentMode(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	following := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Open Story",
		Published: true,
	})
	overriding := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESA00002",
		Title:       "Quiet Story",
		Published:   true,
		CommentMode: "disabled",
	})
	env.setCommentMode(t, tenant.ID, "immediate")

	seriesCommentMode := func(publicID string) publiratypesv1.CommentMode {
		t.Helper()
		resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		if err != nil {
			t.Fatalf("GetSeriesDetail %s: %v", publicID, err)
		}
		return resp.CommentMode
	}

	if got := seriesCommentMode(following.PublicID); got != publiratypesv1.CommentMode_COMMENT_MODE_IMMEDIATE {
		t.Fatalf("comment_mode of a series that states none = %s, want the tenant's IMMEDIATE", got)
	}
	if got := seriesCommentMode(overriding.PublicID); got != publiratypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("comment_mode of a series that turned commenting off = %s, want DISABLED", got)
	}

	// A tenant that has saved nothing has no config row, and the series that
	// states nothing follows it there too.
	quiet := env.seedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	quietSeries := env.PG.SeedSeries(t, quiet.ID, testutil.SeriesSeed{
		PublicID:  "SERIESB00001",
		Title:     "Unconfigured Story",
		Published: true,
	})
	resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(quiet),
		PublicId: quietSeries.PublicID,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail on a tenant with no config row: %v", err)
	}
	if resp.CommentMode != publiratypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("comment_mode of a tenant that has saved nothing = %s, want DISABLED", resp.CommentMode)
	}
}

// The episode detail answers with the rating of the series it belongs to, so a
// reader is asked to confirm before the body rather than after it.
func TestDBGetEpisodeDetailCarriesTheSeriesAgeRating(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.None)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
		AgeRating: "r15",
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEPUB01",
		Title:    "Chapter One",
		Status:   testutil.EpisodeStatusPublished,
		Price:    0,
	})

	resp, err := env.catalogClient().GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: "EPISODEPUB01",
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if resp.Series.AgeRating != publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15 {
		t.Fatalf("age_rating = %s, want R15", resp.Series.AgeRating)
	}
	// On a tenant whose rule asks for nothing, the rating is carried and the
	// free body stays open.
	if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE {
		t.Fatalf("access = %s, want FREE", resp.Access)
	}
}

func TestDBGetSeriesDetailAnswersUnpublishedSeriesAsMissing(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	draft := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Still A Draft"})
	embargoed := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESFUTUR1",
		Title:       "Published Tomorrow",
		Published:   true,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})

	client := env.catalogClient()
	getDetail := func(publicID string) *connect.Error {
		t.Helper()
		_, err := client.GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		var connectErr *connect.Error
		if !errors.As(err, &connectErr) {
			t.Fatalf("GetSeriesDetail %s err = %v, want a connect error", publicID, err)
		}
		return connectErr
	}

	// A series nobody may read yet answers exactly as a public id that names
	// nothing, so the answer says nothing about which of the two it was.
	missing := getDetail("SERIESNONE01")
	if missing.Code() != connect.CodeNotFound {
		t.Fatalf("GetSeriesDetail of a missing series code = %v, want not_found", missing.Code())
	}
	for _, publicID := range []string{draft.PublicID, embargoed.PublicID} {
		got := getDetail(publicID)
		if got.Code() != missing.Code() || got.Message() != missing.Message() {
			t.Fatalf("GetSeriesDetail %s = %v %q, want %v %q as for a missing series", publicID, got.Code(), got.Message(), missing.Code(), missing.Message())
		}
	}
}

func TestDBGetEpisodeDetailHidesEpisodesThatAreNotPubliclyReadable(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	published := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Published Series", Published: true})
	draftSeries := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Draft Series"})

	draftEpisode := env.PG.SeedEpisode(t, tenant.ID, published.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEDRF01",
		Title:    "Unpublished Chapter",
	})
	scheduledEpisode := env.PG.SeedEpisode(t, tenant.ID, published.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODESCH01",
		Title:       "Scheduled Chapter",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(24 * time.Hour),
	})
	embargoedEpisode := env.PG.SeedEpisode(t, tenant.ID, published.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODEFUT01",
		Title:       "Chapter Published Tomorrow",
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})
	// A published episode is still unreachable while its series is not public.
	hiddenBySeries := env.PG.SeedEpisode(t, tenant.ID, draftSeries.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEHID01",
		Title:    "Published Chapter Of A Draft Series",
		Status:   testutil.EpisodeStatusPublished,
	})

	client := env.catalogClient()
	for _, publicID := range []string{draftEpisode.PublicID, scheduledEpisode.PublicID, embargoedEpisode.PublicID, hiddenBySeries.PublicID} {
		_, err := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("GetEpisodeDetail %s code = %v, want not_found (err=%v)", publicID, connect.CodeOf(err), err)
		}
	}
}

func TestDBGetEpisodeDetailOfAnotherTenantReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)
	series := env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true})
	theirs := env.PG.SeedEpisode(t, second.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEB0001",
		Title:    "Tenant B Chapter",
		Status:   testutil.EpisodeStatusPublished,
	})

	client := env.catalogClient()
	// Its own tenant reads the episode, so the refusal below is the tenant's.
	if _, err := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(second),
		PublicId: theirs.PublicID,
	}); err != nil {
		t.Fatalf("GetEpisodeDetail for tenant B: %v", err)
	}

	_, err := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(first),
		PublicId: theirs.PublicID,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEpisodeDetail across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBGetEpisodeDetailServesFreeEpisodeImages(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Free Series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEFRE01",
		Title:    "Free Chapter",
		Status:   testutil.EpisodeStatusPublished,
		Price:    0,
	})
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 2)

	resp, err := env.catalogClient().GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: episode.PublicID,
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE {
		t.Fatalf("access = %v, want free", resp.Access)
	}
	if len(resp.Images) != 2 {
		t.Fatalf("images = %d, want both pages of a free episode", len(resp.Images))
	}
	if resp.Series.PublicId != series.PublicID {
		t.Fatalf("series public_id = %q, want %q", resp.Series.PublicId, series.PublicID)
	}

	// The reader of a free body may hold no credential at all, so the key
	// material for its pages travels in the URL. Both pages carry the same one:
	// it is scoped to the episode, not to the reader or the page.
	tokens := make([]string, 0, len(resp.Images))
	for _, image := range resp.Images {
		parsed, parseErr := url.Parse(image.ImageUrl)
		if parseErr != nil {
			t.Fatalf("image url %q: %v", image.ImageUrl, parseErr)
		}
		token := parsed.Query().Get(auth.MediaTokenQueryParam)
		if token == "" {
			t.Fatalf("image url %q carries no key material", image.ImageUrl)
		}
		claims, verifyErr := testutil.TokenManager().Verify(token, auth.AudienceMedia)
		if verifyErr != nil {
			t.Fatalf("Verify free episode media token: %v", verifyErr)
		}
		if claims.Subject != auth.FreeEpisodeMediaSubject {
			t.Errorf("subject = %q, want the synthetic %q", claims.Subject, auth.FreeEpisodeMediaSubject)
		}
		if claims.TenantID != tenant.ID.String() {
			t.Errorf("tenant = %q, want %q", claims.TenantID, tenant.ID)
		}
		if claims.EpisodeID != episode.ID.String() {
			t.Errorf("episode = %q, want %q", claims.EpisodeID, episode.ID)
		}
		tokens = append(tokens, token)
	}
	if tokens[0] != tokens[1] {
		t.Errorf("the two pages carry different key material:\n%s\n%s", tokens[0], tokens[1])
	}
}

// Paid pages are the asset the public API must not hand out by accident, so the
// locked and entitled shapes are checked against the real entitlement tables.
func TestDBGetEpisodeDetailWithholdsPaidPagesUntilEntitled(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Paid Series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEPAY01",
		Title:    "Paid Chapter",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)

	buyer := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERBUY01", "buyer@tenant-a.example.com", "Buyer")
	browser := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERBRW01", "browser@tenant-a.example.com", "Browser")

	client := env.catalogClient()
	request := func() *publirav1.GetEpisodeDetailRequest {
		return &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID}
	}

	anonymous, err := client.GetEpisodeDetail(context.Background(), request())
	if err != nil {
		t.Fatalf("GetEpisodeDetail anonymous: %v", err)
	}
	if anonymous.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED {
		t.Fatalf("anonymous access = %v, want locked", anonymous.Access)
	}
	if len(anonymous.Images) != 0 {
		t.Fatalf("anonymous images = %d, want none", len(anonymous.Images))
	}

	signedIn, err := client.GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, browser)), request())
	if err != nil {
		t.Fatalf("GetEpisodeDetail as a signed-in non-buyer: %v", err)
	}
	if signedIn.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED {
		t.Fatalf("non-buyer access = %v, want locked", signedIn.Access)
	}
	if len(signedIn.Images) != 0 {
		t.Fatalf("non-buyer images = %d, want none", len(signedIn.Images))
	}

	env.PG.SeedPurchase(t, tenant.ID, buyer.ID, episode.ID, episode.Price)

	entitled, err := client.GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, buyer)), request())
	if err != nil {
		t.Fatalf("GetEpisodeDetail as the buyer: %v", err)
	}
	if entitled.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
		t.Fatalf("buyer access = %v, want entitled", entitled.Access)
	}
	if entitled.EntitlementSource != publirav1.EpisodeEntitlementSource_EPISODE_ENTITLEMENT_SOURCE_PURCHASE {
		t.Fatalf("buyer entitlement source = %v, want purchase", entitled.EntitlementSource)
	}
	if len(entitled.Images) != 1 {
		t.Fatalf("buyer images = %d, want the page they paid for", len(entitled.Images))
	}
}

// A reader walks a series one episode at a time, so the detail names the
// published episodes either side of the one they opened. Draft and scheduled
// episodes are not among them, and the ends of the series have none.
func TestDBGetEpisodeDetailNamesThePublishedEpisodesEitherSide(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODEONE01",
		Title:      "Chapter One",
		OrderIndex: 1,
		Status:     testutil.EpisodeStatusPublished,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODEDRF02",
		Title:      "Chapter Two",
		OrderIndex: 2,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODETRE03",
		Title:      "Chapter Three",
		OrderIndex: 3,
		Status:     testutil.EpisodeStatusPublished,
		Price:      300,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODESCH04",
		Title:       "Chapter Four",
		OrderIndex:  4,
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(24 * time.Hour),
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODEFIV05",
		Title:      "Chapter Five",
		OrderIndex: 5,
		Status:     testutil.EpisodeStatusPublished,
	})

	client := env.catalogClient()
	detailOf := func(t *testing.T, publicID string) *publirav1.GetEpisodeDetailResponse {
		t.Helper()
		resp, err := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		if err != nil {
			t.Fatalf("GetEpisodeDetail %s: %v", publicID, err)
		}
		return resp
	}

	// The paid episode in the middle: the draft before it and the scheduled one
	// after it are passed over for the published episodes further out.
	middle := detailOf(t, "EPISODETRE03")
	if middle.PreviousEpisode.GetPublicId() != "EPISODEONE01" {
		t.Fatalf("previous_episode = %q, want EPISODEONE01", middle.PreviousEpisode.GetPublicId())
	}
	if middle.NextEpisode.GetPublicId() != "EPISODEFIV05" {
		t.Fatalf("next_episode = %q, want EPISODEFIV05", middle.NextEpisode.GetPublicId())
	}
	if middle.PreviousEpisode.GetTitle() != "Chapter One" || middle.PreviousEpisode.GetOrderIndex() != 1 {
		t.Fatalf("previous_episode = %+v, want Chapter One at order 1", middle.PreviousEpisode)
	}
	if !middle.PreviousEpisode.GetIsFree() || middle.PreviousEpisode.GetPrice() != 0 {
		t.Fatalf("previous_episode price = %d, is_free = %t, want a free neighbour", middle.PreviousEpisode.GetPrice(), middle.PreviousEpisode.GetIsFree())
	}

	// The first published episode has nothing before it and the last nothing
	// after it. The reader here holds no credential at all, and still gets both
	// links: what they may do with the neighbour's body is decided when they
	// open it.
	first := detailOf(t, "EPISODEONE01")
	if first.PreviousEpisode != nil {
		t.Fatalf("previous_episode = %+v, want none before the first episode", first.PreviousEpisode)
	}
	if first.NextEpisode.GetPublicId() != "EPISODETRE03" {
		t.Fatalf("next_episode = %q, want EPISODETRE03", first.NextEpisode.GetPublicId())
	}
	if first.NextEpisode.GetIsFree() || first.NextEpisode.GetPrice() != 300 {
		t.Fatalf("next_episode price = %d, is_free = %t, want the paid neighbour", first.NextEpisode.GetPrice(), first.NextEpisode.GetIsFree())
	}

	last := detailOf(t, "EPISODEFIV05")
	if last.PreviousEpisode.GetPublicId() != "EPISODETRE03" {
		t.Fatalf("previous_episode = %q, want EPISODETRE03", last.PreviousEpisode.GetPublicId())
	}
	if last.NextEpisode != nil {
		t.Fatalf("next_episode = %+v, want none after the last episode", last.NextEpisode)
	}
}

// A free window makes a priced episode public while it lasts, so a link to that
// episode has to say so. The price stays what the episode costs again once the
// window closes.
func TestDBGetEpisodeDetailMarksANeighborInAFreeWindowAsFree(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODEONE01",
		Title:      "Chapter One",
		OrderIndex: 1,
		Status:     testutil.EpisodeStatusPublished,
	})
	openWindow := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODETWO02",
		Title:      "Chapter Two",
		OrderIndex: 2,
		Status:     testutil.EpisodeStatusPublished,
		Price:      400,
	})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPISODETRE03",
		Title:      "Chapter Three",
		OrderIndex: 3,
		Status:     testutil.EpisodeStatusPublished,
		Price:      400,
	})
	env.PG.SeedEpisodeFreeWindow(t, tenant.ID, openWindow.ID, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	resp, err := env.catalogClient().GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: "EPISODEONE01",
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	next := resp.NextEpisode
	if next.GetPublicId() != "EPISODETWO02" {
		t.Fatalf("next_episode = %q, want EPISODETWO02", next.GetPublicId())
	}
	if !next.GetIsFree() {
		t.Fatalf("next_episode is_free = %t, want the open free window to make it free", next.GetIsFree())
	}
	if next.GetPrice() != 400 {
		t.Fatalf("next_episode price = %d, want the price it costs once the window closes", next.GetPrice())
	}

	// The identically priced episode outside the window is the control: without
	// one, a link to it stays paid.
	fromTheOtherSide, err := env.catalogClient().GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: "EPISODETWO02",
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if fromTheOtherSide.NextEpisode.GetIsFree() {
		t.Fatalf("next_episode is_free = %t, want a priced episode with no window to stay paid", fromTheOtherSide.NextEpisode.GetIsFree())
	}
}

// The neighbours are the series order as it stands, not as it stood when the
// episode was written: reordering the series in the admin console changes them
// on the next read.
func TestDBGetEpisodeDetailFollowsAReorderedSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
	})
	for _, seed := range []testutil.EpisodeSeed{
		{PublicID: "EPISODEONE01", Title: "Chapter One", OrderIndex: 1, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EPISODETWO02", Title: "Chapter Two", OrderIndex: 2, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EPISODETRE03", Title: "Chapter Three", OrderIndex: 3, Status: testutil.EpisodeStatusPublished},
	} {
		env.PG.SeedEpisode(t, tenant.ID, series.ID, seed)
	}

	client := env.catalogClient()
	neighborsOf := func(t *testing.T, publicID string) (string, string) {
		t.Helper()
		resp, err := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		if err != nil {
			t.Fatalf("GetEpisodeDetail %s: %v", publicID, err)
		}
		return resp.PreviousEpisode.GetPublicId(), resp.NextEpisode.GetPublicId()
	}

	previous, next := neighborsOf(t, "EPISODETWO02")
	if previous != "EPISODEONE01" || next != "EPISODETRE03" {
		t.Fatalf("neighbours = (%q, %q), want (EPISODEONE01, EPISODETRE03)", previous, next)
	}

	// The two outer episodes swap places around the one being read.
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		UPDATE episodes
		SET order_index = CASE public_id
			WHEN 'EPISODEONE01' THEN 3
			ELSE 1
		END
		WHERE series_id = $1
			AND public_id IN ('EPISODEONE01', 'EPISODETRE03')
	`, series.ID); err != nil {
		t.Fatalf("reorder the series: %v", err)
	}

	previous, next = neighborsOf(t, "EPISODETWO02")
	if previous != "EPISODETRE03" || next != "EPISODEONE01" {
		t.Fatalf("neighbours after the reorder = (%q, %q), want (EPISODETRE03, EPISODEONE01)", previous, next)
	}
}

// Nothing stops two episodes of a series from sharing an order_index, so both
// the list the reader is shown and the links they follow out of it break the
// tie on the episode id. This walks one against the other: every step the
// series detail describes has to be the step the episode detail offers, or a
// reader following "next" lands somewhere the list did not send them.
func TestDBEpisodeNeighborsAgreeWithTheSeriesDetailOrder(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Serialized Story",
		Published: true,
	})
	// The middle two share an order_index; the id decides which of them is read
	// first, and both queries have to decide it the same way.
	for _, seed := range []testutil.EpisodeSeed{
		{PublicID: "EPISODEONE01", Title: "Chapter One", OrderIndex: 1, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EPISODETWO02", Title: "Chapter Two", OrderIndex: 2, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EPISODETWO03", Title: "Chapter Two, Continued", OrderIndex: 2, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EPISODETRE04", Title: "Chapter Three", OrderIndex: 3, Status: testutil.EpisodeStatusPublished},
	} {
		env.PG.SeedEpisode(t, tenant.ID, series.ID, seed)
	}

	client := env.catalogClient()
	seriesDetail, err := client.GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{
		Tenant:   tenantContext(tenant),
		PublicId: series.PublicID,
	})
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	listed := episodePublicIDs(seriesDetail.Episodes)
	if len(listed) != 4 {
		t.Fatalf("episodes = %v, want all four published episodes", listed)
	}

	for index, publicID := range listed {
		episodeDetail, detailErr := client.GetEpisodeDetail(context.Background(), &publirav1.GetEpisodeDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: publicID,
		})
		if detailErr != nil {
			t.Fatalf("GetEpisodeDetail %s: %v", publicID, detailErr)
		}

		wantPrevious := ""
		if index > 0 {
			wantPrevious = listed[index-1]
		}
		if got := episodeDetail.PreviousEpisode.GetPublicId(); got != wantPrevious {
			t.Errorf("previous_episode of %s (position %d in %v) = %q, want %q", publicID, index, listed, got, wantPrevious)
		}

		wantNext := ""
		if index < len(listed)-1 {
			wantNext = listed[index+1]
		}
		if got := episodeDetail.NextEpisode.GetPublicId(); got != wantNext {
			t.Errorf("next_episode of %s (position %d in %v) = %q, want %q", publicID, index, listed, got, wantNext)
		}
	}
}
