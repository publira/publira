package imageserver

import (
	"context"
	"net/http"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// previewedTokenQuery is the query string an image URL carries on an answer
// given under a preview grant. A nil user is a guest.
func previewedTokenQuery(t *testing.T, tenantID, episodeID uuid.UUID, user *testutil.TenantUser) string {
	t.Helper()

	subject, credentialsVersion := auth.FreeEpisodeMediaSubject, int32(0)
	if user != nil {
		subject, credentialsVersion = user.PublicID, user.CredentialsVersion
	}
	token, _, err := testutil.TokenManager().IssuePreviewedMediaToken(subject, tenantID.String(), episodeID.String(), credentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("IssuePreviewedMediaToken: %v", err)
	}
	return "?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
}

// A previewed token opens of its own unpublished episode what a guest will be
// able to open once it is public, out of every shared cache, and nothing of
// another.
func TestDBEpisodeImageServesAnUnpublishedEpisodeToAPreviewedToken(t *testing.T) {
	t.Parallel()

	env := newPreviewDBEnv(t)
	series := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Unpublished"})
	free := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPFREEDRAFT1", Title: "Free"})
	otherFree := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPFREEDRAFT2", Title: "Other"})
	paid := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPPAIDDRAFT1", Title: "Paid", Price: 500, PreviewPageCount: 1})
	freePage, otherPage := env.seedPage(t, free.ID, 1), env.seedPage(t, otherFree.ID, 1)
	paidPage, paidNext := env.seedPage(t, paid.ID, 1), env.seedPage(t, paid.ID, 2)
	onFree := previewedTokenQuery(t, env.tenant.ID, free.ID, nil)
	onPaid := previewedTokenQuery(t, env.tenant.ID, paid.ID, nil)

	for name, tc := range map[string]struct {
		path string
		want int
	}{
		"a free draft's page":                      {"/images/episodes/" + freePage.String() + onFree, http.StatusOK},
		"the same page on an ordinary token":       {"/images/episodes/" + freePage.String() + freeEpisodeTokenQuery(t, env.tenant.ID, free.ID), http.StatusForbidden},
		"the same page on no token":                {"/images/episodes/" + freePage.String(), http.StatusForbidden},
		"another draft's page":                     {"/images/episodes/" + otherPage.String() + onFree, http.StatusForbidden},
		"the page a priced draft opens":            {"/images/episodes/" + paidPage.String() + onPaid, http.StatusOK},
		"the page after it":                        {"/images/episodes/" + paidNext.String() + onPaid, http.StatusForbidden},
		"the blurred preview of a priced draft":    {"/images/episodes/" + paidNext.String() + "/preview" + onPaid, http.StatusOK},
		"the blurred preview on no token":          {"/images/episodes/" + paidNext.String() + "/preview", http.StatusForbidden},
		"the blurred preview on another's token":   {"/images/episodes/" + paidNext.String() + "/preview" + onFree, http.StatusForbidden},
		"the blurred preview on an ordinary token": {"/images/episodes/" + paidNext.String() + "/preview" + freeEpisodeTokenQuery(t, env.tenant.ID, paid.ID), http.StatusForbidden},
	} {
		t.Run(name, func(t *testing.T) {
			rec := env.get(t, tc.path)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body = %q)", rec.Code, tc.want, rec.Body.String())
			}
			if got := rec.Header().Get("Cache-Control"); tc.want == http.StatusOK && got != privateImageCacheControl {
				t.Fatalf("Cache-Control = %q, want %q", got, privateImageCacheControl)
			}
		})
	}
}

// A previewed token naming a reader is held to that reader's grants and age,
// as their own media token is on a published episode.
func TestDBEpisodeImageHoldsAPreviewedTokenToItsReader(t *testing.T) {
	t.Parallel()

	env := newPreviewDBEnv(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, age_verification)
		VALUES ($1, $2)
		ON CONFLICT (tenant_id) DO UPDATE SET age_verification = EXCLUDED.age_verification
	`, env.tenant.ID, ageverification.R18); err != nil {
		t.Fatalf("set age_verification: %v", err)
	}
	series := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Rated", AgeRating: ageverification.RatingR18})
	free := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPFREEDRAFT1", Title: "Free"})
	paid := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPPAIDDRAFT1", Title: "Paid", Price: 500})
	freePage, paidPage := env.seedPage(t, free.ID, 1), env.seedPage(t, paid.ID, 1)

	user := func(publicID, role string, age int) *testutil.TenantUser {
		seeded := env.pg.SeedEndUser(t, env.tenant.ID, publicID, publicID+"@tenant-a.example.com", publicID)
		if role != "" {
			env.pg.SeedTenantUserRole(t, env.tenant.ID, seeded.ID, role)
		}
		if _, err := env.pg.DB.ExecContext(ctx, "UPDATE users SET birth_date = $2 WHERE id = $1", seeded.ID, time.Now().AddDate(-age, 0, 0)); err != nil {
			t.Fatalf("set birth_date: %v", err)
		}
		return &seeded
	}
	staff := user("STAFFADULT01", auth.RoleTenantEditor, 30)
	minor := user("STAFFMINOR01", auth.RoleTenantEditor, 15)
	reader := user("READERADULT1", "", 30)

	for name, tc := range map[string]struct {
		page, episodeID uuid.UUID
		user            *testutil.TenantUser
		want            int
	}{
		"a guest on a rated free draft":   {freePage, free.ID, nil, http.StatusForbidden},
		"a minor on a rated free draft":   {freePage, free.ID, minor, http.StatusForbidden},
		"an adult on a rated free draft":  {freePage, free.ID, reader, http.StatusOK},
		"a reader with no grant":          {paidPage, paid.ID, reader, http.StatusForbidden},
		"staff, who hold the staff grant": {paidPage, paid.ID, staff, http.StatusOK},
	} {
		t.Run(name, func(t *testing.T) {
			rec := env.get(t, "/images/episodes/"+tc.page.String()+previewedTokenQuery(t, env.tenant.ID, tc.episodeID, tc.user))
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body = %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A previewed page is open on the terms its episode will have once it is
// public, as the API says of it, and not on those of today: an episode already
// published inside a series still to come has a free window of its own running.
func TestDBEpisodeImageJudgesAPreviewedTokenAtTheOpening(t *testing.T) {
	t.Parallel()

	env := newPreviewDBEnv(t)
	now := time.Now()
	opensAt := now.Add(7 * 24 * time.Hour)
	series := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Upcoming", Published: true, PublishedAt: opensAt})
	episode := func(publicID string, freeFrom, freeUntil time.Time) uuid.UUID {
		seeded := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: publicID, Title: publicID, Price: 500, Status: testutil.EpisodeStatusPublished})
		env.pg.SeedEpisodeFreeWindow(t, env.tenant.ID, seeded.ID, freeFrom, freeUntil)
		return seeded.ID
	}
	freeNow := episode("EPFREENOW001", now.Add(-time.Hour), now.Add(time.Hour))
	freeThen := episode("EPFREETHEN01", opensAt.Add(-time.Hour), opensAt.Add(time.Hour))
	freeNowPage, freeThenPage := env.seedPage(t, freeNow, 1), env.seedPage(t, freeThen, 1)
	reader := env.pg.SeedEndUser(t, env.tenant.ID, "READERA00001", "reader@tenant-a.example.com", "Reader")

	for name, tc := range map[string]struct {
		page, episodeID uuid.UUID
		user            *testutil.TenantUser
		want            int
	}{
		"a guest, free only until it opens":  {freeNowPage, freeNow, nil, http.StatusForbidden},
		"a reader, free only until it opens": {freeNowPage, freeNow, &reader, http.StatusForbidden},
		"a guest, free when it opens":        {freeThenPage, freeThen, nil, http.StatusOK},
		"a reader, free when it opens":       {freeThenPage, freeThen, &reader, http.StatusOK},
	} {
		t.Run(name, func(t *testing.T) {
			rec := env.get(t, "/images/episodes/"+tc.page.String()+previewedTokenQuery(t, env.tenant.ID, tc.episodeID, tc.user))
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body = %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// countingFactory counts the requests its queries were opened for.
type countingFactory struct {
	TenantScopedQuerierFactory
	opened atomic.Int32
}

func (f *countingFactory) ForTenant(ctx context.Context, tenantID uuid.UUID) (TenantScopedQuerier, func(), error) {
	f.opened.Add(1)
	return f.TenantScopedQuerierFactory.ForTenant(ctx, tenantID)
}

// The blurred preview may be answered on the replica, except under a previewed
// token: staff preview what they have just saved.
func TestDBEpisodePreviewReadsAPreviewedTokenOnThePrimary(t *testing.T) {
	t.Parallel()

	env := newPreviewDBEnv(t)
	series := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Published", Published: true})
	episode := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEPAY01", Title: "Paid", Status: testutil.EpisodeStatusPublished, Price: 500})
	page := env.seedPage(t, episode.ID, 1)

	publicDB := env.pg.OpenPublicDB(t)
	primary := &countingFactory{TenantScopedQuerierFactory: NewDBTenantScopedFactory(publicDB, nil)}
	replica := &countingFactory{TenantScopedQuerierFactory: NewDBTenantScopedFactory(publicDB, nil)}
	site := SiteDB{Pool: publicDB, Tenants: primary, Reads: replica}
	env.srv = newParallelTestServer(dbmodels.New(publicDB), site, env.store)

	for _, tc := range []struct {
		name             string
		query            string
		primary, replica int32
	}{
		{"no token", "", 0, 1},
		{"an ordinary token", freeEpisodeTokenQuery(t, env.tenant.ID, episode.ID), 0, 1},
		{"a previewed token", previewedTokenQuery(t, env.tenant.ID, episode.ID, nil), 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			primary.opened.Store(0)
			replica.opened.Store(0)
			if rec := env.get(t, "/images/episodes/"+page.String()+"/preview"+tc.query); rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body = %q)", rec.Code, rec.Body.String())
			}
			if p, r := primary.opened.Load(), replica.opened.Load(); p != tc.primary || r != tc.replica {
				t.Fatalf("opened the primary %d and the replica %d times, want %d and %d", p, r, tc.primary, tc.replica)
			}
		})
	}
}
