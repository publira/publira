package publicapi

import (
	"context"
	"slices"
	"testing"
	"time"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBSearchPublishedSeriesMatchesTitleAndSynopsis(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESTITLE1",
		Title:     "Moonlight Chronicle",
		Synopsis:  "A quiet town",
		Published: true,
	})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESSYN01",
		Title:     "Daybreak",
		Synopsis:  "The moonlight returns",
		Published: true,
	})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESMISS01",
		Title:     "Unrelated",
		Synopsis:  "Nothing to see",
		Published: true,
	})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID: "SERIESDRAFT1",
		Title:    "Moonlight Draft",
		Synopsis: "Moonlight but unpublished",
	})

	resp, err := env.catalogClient().SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Query:  "moonlight",
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries: %v", err)
	}
	got := seriesPublicIDs(resp.Series)
	if len(got) != 2 || got[0] != "SERIESSYN01" || got[1] != "SERIESTITLE1" {
		t.Fatalf("series = %v, want Daybreak then Moonlight Chronicle (title asc)", got)
	}
}

// A series is found by the name of a creator it credits in every order, once
// however many roles the creator is credited in, and not by the name of a
// creator only another series credits.
func TestDBSearchPublishedSeriesMatchesCreditedCreators(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	now := time.Now().UTC()

	first := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESCRED01", Title: "Alpha", Published: true, PublishedAt: now.Add(-2 * time.Hour)})
	second := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESCRED02", Title: "Beta", Published: true, PublishedAt: now.Add(-time.Hour)})
	unrelated := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESCRED03", Title: "Gamma", Published: true, PublishedAt: now.Add(-time.Hour)})
	foreign := env.PG.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "SERIESCRED04", Title: "Delta", Published: true, PublishedAt: now.Add(-time.Hour)})

	creator := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{Name: "Ada Lindqvist"})
	env.PG.SeedSeriesCreator(t, tenant.ID, first.ID, creator.ID, "")
	env.PG.SeedSeriesCreatorWithoutRole(t, tenant.ID, first.ID, creator.ID)
	env.PG.SeedSeriesCreator(t, tenant.ID, second.ID, creator.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, unrelated.ID, env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{Name: "Mio Harbor"}).ID, "")
	env.PG.SeedSeriesCreator(t, otherTenant.ID, foreign.ID, env.PG.SeedCreator(t, otherTenant.ID, testutil.CreatorSeed{Name: "Ada Lindqvist"}).ID, "")

	client := env.catalogClient()
	for _, tt := range []struct {
		order publirav1.SeriesOrder
		want  []string
	}{
		{publirav1.SeriesOrder_SERIES_ORDER_UNSPECIFIED, []string{"SERIESCRED01", "SERIESCRED02"}},
		{publirav1.SeriesOrder_SERIES_ORDER_TITLE_ASC, []string{"SERIESCRED01", "SERIESCRED02"}},
		{publirav1.SeriesOrder_SERIES_ORDER_TITLE_DESC, []string{"SERIESCRED02", "SERIESCRED01"}},
		{publirav1.SeriesOrder_SERIES_ORDER_PUBLISHED_AT_ASC, []string{"SERIESCRED01", "SERIESCRED02"}},
		{publirav1.SeriesOrder_SERIES_ORDER_PUBLISHED_AT_DESC, []string{"SERIESCRED02", "SERIESCRED01"}},
		{publirav1.SeriesOrder_SERIES_ORDER_LATEST_EPISODE_AT_DESC, []string{"SERIESCRED02", "SERIESCRED01"}},
	} {
		for _, query := range []string{"Ada Lindqvist", "lindq"} {
			resp, err := client.SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
				Tenant: tenantContext(tenant),
				Query:  query,
				Order:  tt.order,
			})
			if err != nil {
				t.Fatalf("SearchPublishedSeries(%q, %s): %v", query, tt.order, err)
			}
			if got := seriesPublicIDs(resp.Series); !slices.Equal(got, tt.want) {
				t.Errorf("search %q in %s = %v, want %v", query, tt.order, got, tt.want)
			}
		}
	}
}

func TestDBSearchPublishedSeriesEscapesIlikeMetacharacters(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	// Each other title is the one an unescaped query would match.
	tests := []struct {
		name    string
		query   string
		literal testutil.SeriesSeed
		other   testutil.SeriesSeed
	}{
		{
			name:    "percent sign",
			query:   "100%",
			literal: testutil.SeriesSeed{PublicID: "SERIESPCT001", Title: "100% Magical", Published: true},
			other:   testutil.SeriesSeed{PublicID: "SERIESPCT002", Title: "100 Magical", Published: true},
		},
		{
			name:    "underscore",
			query:   "snow_fall",
			literal: testutil.SeriesSeed{PublicID: "SERIESUND001", Title: "Snow_fall Diary", Published: true},
			other:   testutil.SeriesSeed{PublicID: "SERIESUND002", Title: "Snow-fall Diary", Published: true},
		},
		{
			name:    "escape character",
			query:   "run! now",
			literal: testutil.SeriesSeed{PublicID: "SERIESESC001", Title: "Run! Now", Published: true},
			other:   testutil.SeriesSeed{PublicID: "SERIESESC002", Title: "Run Now", Published: true},
		},
	}
	for _, tt := range tests {
		_ = env.PG.SeedSeries(t, tenant.ID, tt.literal)
		_ = env.PG.SeedSeries(t, tenant.ID, tt.other)
	}

	client := env.catalogClient()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := client.SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
				Tenant: tenantContext(tenant),
				Query:  tt.query,
			})
			if err != nil {
				t.Fatalf("SearchPublishedSeries: %v", err)
			}
			got := seriesPublicIDs(resp.Series)
			if len(got) != 1 || got[0] != tt.literal.PublicID {
				t.Fatalf("series = %v, want only the literal %q title", got, tt.query)
			}
		})
	}
}

func TestDBSearchPublishedSeriesExcludesAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	_ = env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Shared Keyword Story", Published: true})
	_ = env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Shared Keyword Tale", Published: true})

	resp, err := env.catalogClient().SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(first),
		Query:  "Shared Keyword",
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries: %v", err)
	}
	got := seriesPublicIDs(resp.Series)
	if len(got) != 1 || got[0] != "SERIESA00001" {
		t.Fatalf("series = %v, want only tenant A's hit", got)
	}
}

func TestDBSearchPublishedSeriesPagesForwardAndBack(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESALPHA1", Title: "Alpha Seed", Published: true})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESBETA01", Title: "Beta Seed", Published: true})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESZETA01", Title: "Zeta Seed", Published: true})

	client := env.catalogClient()
	firstPage, err := client.SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Query:  "Seed",
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries page 1: %v", err)
	}
	if got := seriesPublicIDs(firstPage.Series); len(got) != 2 || got[0] != "SERIESALPHA1" || got[1] != "SERIESBETA01" {
		t.Fatalf("page 1 = %v, want Alpha then Beta", got)
	}

	secondPage, err := client.SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Query:  "Seed",
		Limit:  2,
		Token:  firstPage.NextToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries page 2: %v", err)
	}
	if got := seriesPublicIDs(secondPage.Series); len(got) != 1 || got[0] != "SERIESZETA01" {
		t.Fatalf("page 2 = %v, want Zeta alone", got)
	}

	backAgain, err := client.SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Query:  "Seed",
		Limit:  2,
		Token:  secondPage.PreviousToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries back to page 1: %v", err)
	}
	if got := seriesPublicIDs(backAgain.Series); len(got) != 2 || got[0] != "SERIESALPHA1" || got[1] != "SERIESBETA01" {
		t.Fatalf("page 1 revisited = %v, want Alpha then Beta again", got)
	}
}

func TestDBSearchPublishedSeriesHidesFuturePublication(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESFUTUR1",
		Title:       "Moonlight Tomorrow",
		Published:   true,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})

	resp, err := env.catalogClient().SearchPublishedSeries(context.Background(), &publirav1.SearchPublishedSeriesRequest{
		Tenant: tenantContext(tenant),
		Query:  "Moonlight",
	})
	if err != nil {
		t.Fatalf("SearchPublishedSeries: %v", err)
	}
	if got := seriesPublicIDs(resp.Series); len(got) != 0 {
		t.Fatalf("series = %v, want none (future publication)", got)
	}
}

func TestDBSearchPublishedCreatorsMatchesPartOfTheName(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	matching := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{
		PublicID: "CREATORMATCH",
		Name:     "Aoi Sakura",
	})
	// The name search must not answer with a creator whose biography happens
	// to mention the one being looked for.
	profileOnly := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{
		PublicID:    "CREATORPROF1",
		Name:        "Kenji Mori",
		ProfileText: "Assisted by Aoi Sakura on an earlier work",
	})
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, matching.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, profileOnly.ID, "Artist")

	resp, err := env.catalogClient().SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "saku",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators: %v", err)
	}
	if got := creatorPublicIDs(resp.Creators); len(got) != 1 || got[0] != "CREATORMATCH" {
		t.Fatalf("creators = %v, want only the name match", got)
	}
}

func TestDBSearchPublishedCreatorsMatchesNonASCIINameCaseInsensitively(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	// The query and the stored name are compared by PostgreSQL's ILIKE, so
	// this is the case where a multibyte name and an ASCII case change have to
	// survive the same '%q%' pattern.
	japanese := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORJP001", Name: "夏目 漱石"})
	recased := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORUP001", Name: "NATSUME Soseki"})
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, japanese.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, recased.ID, "")

	client := env.catalogClient()
	japaneseHit, err := client.SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "漱石",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators for a Japanese name: %v", err)
	}
	if got := creatorPublicIDs(japaneseHit.Creators); len(got) != 1 || got[0] != "CREATORJP001" {
		t.Fatalf("creators = %v, want the Japanese name found by part of it", got)
	}

	recasedHit, err := client.SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "natsume",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators for a recased name: %v", err)
	}
	if got := creatorPublicIDs(recasedHit.Creators); len(got) != 1 || got[0] != "CREATORUP001" {
		t.Fatalf("creators = %v, want the uppercase name found by a lowercase query", got)
	}
}

func TestDBSearchPublishedCreatorsRequiresAPublishedSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	published := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORPUB01", Name: "Sakura Published"})
	onlyDraft := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORDRAFT", Name: "Sakura Draft"})
	onlyFuture := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFUTUR", Name: "Sakura Tomorrow"})
	_ = env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORNONE1", Name: "Sakura Uncredited"})

	visible := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true})
	draft := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Still A Draft"})
	future := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESFUTUR1",
		Title:       "Published Tomorrow",
		Published:   true,
		PublishedAt: time.Now().Add(24 * time.Hour),
	})
	env.PG.SeedSeriesCreator(t, tenant.ID, visible.ID, published.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, draft.ID, onlyDraft.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, future.ID, onlyFuture.ID, "")

	resp, err := env.catalogClient().SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Sakura",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators: %v", err)
	}
	if got := creatorPublicIDs(resp.Creators); len(got) != 1 || got[0] != "CREATORPUB01" {
		t.Fatalf("creators = %v, want only the creator of a currently published series", got)
	}
}

func TestDBSearchPublishedCreatorsEscapesIlikeMetacharacters(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	literal := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORPCT01", Name: "100% Studio"})
	other := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATOROTH01", Name: "100 Studio"})
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, literal.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, other.ID, "Artist")

	resp, err := env.catalogClient().SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "100%",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators: %v", err)
	}
	if got := creatorPublicIDs(resp.Creators); len(got) != 1 || got[0] != "CREATORPCT01" {
		t.Fatalf("creators = %v, want only the literal 100%% name", got)
	}
}

func TestDBSearchPublishedCreatorsExcludesAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	mine := env.PG.SeedCreator(t, first.ID, testutil.CreatorSeed{PublicID: "CREATORA0001", Name: "Shared Name Writer"})
	theirs := env.PG.SeedCreator(t, second.ID, testutil.CreatorSeed{PublicID: "CREATORB0001", Name: "Shared Name Artist"})
	mineSeries := env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Tenant A Series", Published: true})
	theirSeries := env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true})
	env.PG.SeedSeriesCreator(t, first.ID, mineSeries.ID, mine.ID, "")
	env.PG.SeedSeriesCreator(t, second.ID, theirSeries.ID, theirs.ID, "")

	resp, err := env.catalogClient().SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(first),
		Query:  "Shared Name",
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators: %v", err)
	}
	if got := creatorPublicIDs(resp.Creators); len(got) != 1 || got[0] != "CREATORA0001" {
		t.Fatalf("creators = %v, want only tenant A's hit", got)
	}
}

func TestDBSearchPublishedCreatorsPagesForwardAndBack(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true})
	akira := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORAKIRA", Name: "Akira Ink"})
	mika := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORMIKA0", Name: "Mika Ink"})
	yuki := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORYUKI0", Name: "Yuki Ink"})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, akira.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, mika.ID, "Artist")
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, yuki.ID, "")

	client := env.catalogClient()
	firstPage, err := client.SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Ink",
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators page 1: %v", err)
	}
	if got := creatorPublicIDs(firstPage.Creators); len(got) != 2 || got[0] != "CREATORAKIRA" || got[1] != "CREATORMIKA0" {
		t.Fatalf("page 1 = %v, want Akira then Mika", got)
	}
	if firstPage.NextToken == "" {
		t.Fatal("page 1 next_token is empty, want a token for the remaining creator")
	}

	secondPage, err := client.SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Ink",
		Limit:  2,
		Token:  firstPage.NextToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators page 2: %v", err)
	}
	if got := creatorPublicIDs(secondPage.Creators); len(got) != 1 || got[0] != "CREATORYUKI0" {
		t.Fatalf("page 2 = %v, want Yuki alone", got)
	}

	backAgain, err := client.SearchPublishedCreators(context.Background(), &publirav1.SearchPublishedCreatorsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Ink",
		Limit:  2,
		Token:  secondPage.PreviousToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedCreators back to page 1: %v", err)
	}
	if got := creatorPublicIDs(backAgain.Creators); len(got) != 2 || got[0] != "CREATORAKIRA" || got[1] != "CREATORMIKA0" {
		t.Fatalf("page 1 revisited = %v, want Akira then Mika again", got)
	}
}

func TestDBSearchPublishedLabelsMatchesPartOfTheName(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	matching := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELMATCH1", Name: "Moonlight Comics"})
	other := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELOTHER1", Name: "Daybreak Comics"})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESMOON01", Title: "Moon Story", Published: true, LabelID: matching.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDAY001", Title: "Day Story", Published: true, LabelID: other.ID})

	resp, err := env.catalogClient().SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "moonl",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels: %v", err)
	}
	if got := labelPublicIDs(resp.Labels); len(got) != 1 || got[0] != "LABELMATCH1" {
		t.Fatalf("labels = %v, want only the name match", got)
	}
}

func TestDBSearchPublishedLabelsMatchesNonASCIINameCaseInsensitively(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	// A multibyte label name and an ASCII case change have to survive the same
	// '%q%' ILIKE pattern, as they do for the creator search.
	japanese := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELJP0001", Name: "月刊コミック"})
	recased := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELUP0001", Name: "MONTHLY COMICS"})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESJP0001", Title: "Japanese Label Story", Published: true, LabelID: japanese.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESUP0001", Title: "Recased Label Story", Published: true, LabelID: recased.ID})

	client := env.catalogClient()
	japaneseHit, err := client.SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "コミック",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels for a Japanese name: %v", err)
	}
	if got := labelPublicIDs(japaneseHit.Labels); len(got) != 1 || got[0] != "LABELJP0001" {
		t.Fatalf("labels = %v, want the Japanese name found by part of it", got)
	}

	recasedHit, err := client.SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "monthly",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels for a recased name: %v", err)
	}
	if got := labelPublicIDs(recasedHit.Labels); len(got) != 1 || got[0] != "LABELUP0001" {
		t.Fatalf("labels = %v, want the uppercase name found by a lowercase query", got)
	}
}

func TestDBSearchPublishedLabelsRequireAPublishedSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	published := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELPUB001", Name: "Comics Published"})
	onlyDraft := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELDRAFT1", Name: "Comics Draft"})
	onlyFuture := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELFUTUR1", Name: "Comics Tomorrow"})
	_ = env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELEMPTY1", Name: "Comics Empty"})

	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Published Story", Published: true, LabelID: published.ID})
	// A draft beside a published series leaves the label a hit, and out of
	// its count.
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUBDR1", Title: "Published Label Draft", LabelID: published.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Still A Draft", LabelID: onlyDraft.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:    "SERIESFUTUR1",
		Title:       "Published Tomorrow",
		Published:   true,
		PublishedAt: time.Now().Add(24 * time.Hour),
		LabelID:     onlyFuture.ID,
	})

	resp, err := env.catalogClient().SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Comics",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels: %v", err)
	}
	if got := labelPublicIDs(resp.Labels); len(got) != 1 || got[0] != "LABELPUB001" {
		t.Fatalf("labels = %v, want only the label holding a currently published series", got)
	}
	if got := resp.Labels[0].GetPublishedSeriesCount(); got != 1 {
		t.Fatalf("published_series_count = %d, want 1", got)
	}
}

func TestDBSearchPublishedLabelsEscapesIlikeMetacharacters(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	literal := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELPCT001", Name: "100% Comics"})
	other := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELOTH001", Name: "100 Comics"})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPCT001", Title: "Literal Story", Published: true, LabelID: literal.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESOTH001", Title: "Other Story", Published: true, LabelID: other.ID})

	resp, err := env.catalogClient().SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "100%",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels: %v", err)
	}
	if got := labelPublicIDs(resp.Labels); len(got) != 1 || got[0] != "LABELPCT001" {
		t.Fatalf("labels = %v, want only the literal 100%% name", got)
	}
}

func TestDBSearchPublishedLabelsExcludesAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	mine := env.PG.SeedLabel(t, first.ID, testutil.LabelSeed{PublicID: "LABELA00001", Name: "Shared Name Comics"})
	theirs := env.PG.SeedLabel(t, second.ID, testutil.LabelSeed{PublicID: "LABELB00001", Name: "Shared Name Books"})
	_ = env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Tenant A Series", Published: true, LabelID: mine.ID})
	_ = env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true, LabelID: theirs.ID})

	resp, err := env.catalogClient().SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(first),
		Query:  "Shared Name",
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels: %v", err)
	}
	if got := labelPublicIDs(resp.Labels); len(got) != 1 || got[0] != "LABELA00001" {
		t.Fatalf("labels = %v, want only tenant A's hit", got)
	}
}

func TestDBSearchPublishedLabelsPagesForwardAndBack(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	alpha := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELALPHA1", Name: "Alpha Comics"})
	beta := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELBETA01", Name: "Beta Comics"})
	zeta := env.PG.SeedLabel(t, tenant.ID, testutil.LabelSeed{PublicID: "LABELZETA01", Name: "Zeta Comics"})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESALPHA1", Title: "Alpha Story", Published: true, LabelID: alpha.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESBETA01", Title: "Beta Story", Published: true, LabelID: beta.ID})
	_ = env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESZETA01", Title: "Zeta Story", Published: true, LabelID: zeta.ID})

	client := env.catalogClient()
	firstPage, err := client.SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Comics",
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels page 1: %v", err)
	}
	if got := labelPublicIDs(firstPage.Labels); len(got) != 2 || got[0] != "LABELALPHA1" || got[1] != "LABELBETA01" {
		t.Fatalf("page 1 = %v, want Alpha then Beta", got)
	}
	if firstPage.NextToken == "" {
		t.Fatal("page 1 next_token is empty, want a token for the remaining label")
	}

	secondPage, err := client.SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Comics",
		Limit:  2,
		Token:  firstPage.NextToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels page 2: %v", err)
	}
	if got := labelPublicIDs(secondPage.Labels); len(got) != 1 || got[0] != "LABELZETA01" {
		t.Fatalf("page 2 = %v, want Zeta alone", got)
	}

	backAgain, err := client.SearchPublishedLabels(context.Background(), &publirav1.SearchPublishedLabelsRequest{
		Tenant: tenantContext(tenant),
		Query:  "Comics",
		Limit:  2,
		Token:  secondPage.PreviousToken,
	})
	if err != nil {
		t.Fatalf("SearchPublishedLabels back to page 1: %v", err)
	}
	if got := labelPublicIDs(backAgain.Labels); len(got) != 2 || got[0] != "LABELALPHA1" || got[1] != "LABELBETA01" {
		t.Fatalf("page 1 revisited = %v, want Alpha then Beta again", got)
	}
}
