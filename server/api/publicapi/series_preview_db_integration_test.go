package publicapi

import (
	"context"
	"database/sql"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func previewGrant(t *testing.T, tenantID, seriesID uuid.UUID, issuedAt time.Time) string {
	t.Helper()

	grant, _, err := testutil.TokenManager().IssueSeriesPreviewGrant("STAFFPUBLIC1", tenantID, seriesID, issuedAt)
	if err != nil {
		t.Fatalf("IssueSeriesPreviewGrant: %v", err)
	}
	return grant
}

// previewEnv is an unpublished series with a free draft, a priced draft that
// opens its first page, and a scheduled episode, in that order.
type previewEnv struct {
	*publicDBEnv
	tenant                      testutil.Tenant
	series                      testutil.Series
	freeDraft, paidDraft, later testutil.Episode
}

func newPreviewEnv(t *testing.T) *previewEnv {
	t.Helper()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Unpublished"})
	episode := func(seed testutil.EpisodeSeed) testutil.Episode {
		seeded := env.PG.SeedEpisode(t, tenant.ID, series.ID, seed)
		env.PG.SeedEpisodeImage(t, tenant.ID, seeded.ID, 1)
		env.PG.SeedEpisodeImage(t, tenant.ID, seeded.ID, 2)
		return seeded
	}
	return &previewEnv{
		publicDBEnv: env,
		tenant:      tenant,
		series:      series,
		freeDraft:   episode(testutil.EpisodeSeed{PublicID: "EPFREEDRAFT1", Title: "Free draft"}),
		paidDraft:   episode(testutil.EpisodeSeed{PublicID: "EPPAIDDRAFT1", Title: "Paid draft", Price: 500, PreviewPageCount: 1}),
		later:       episode(testutil.EpisodeSeed{PublicID: "EPSCHEDULED1", Title: "Scheduled", Price: 300, Status: testutil.EpisodeStatusScheduled, ScheduledAt: time.Now().Add(48 * time.Hour)}),
	}
}

func (e *previewEnv) seriesDetail(ctx context.Context, grant string) (*publirav1.GetSeriesDetailResponse, error) {
	return e.catalogClient().GetSeriesDetail(ctx, &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(e.tenant), PublicId: e.series.PublicID, PreviewGrant: grant})
}

func (e *previewEnv) episodeDetail(ctx context.Context, publicID, grant string) (*publirav1.GetEpisodeDetailResponse, error) {
	return e.catalogClient().GetEpisodeDetail(ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(e.tenant), PublicId: publicID, PreviewGrant: grant})
}

func (e *previewEnv) episodeAccess(ctx context.Context, grant string) (*publirav1.GetSeriesEpisodeAccessResponse, error) {
	return e.catalogClient().GetSeriesEpisodeAccess(ctx, &publirav1.GetSeriesEpisodeAccessRequest{Tenant: tenantContext(e.tenant), SeriesId: e.series.ID.String(), PreviewGrant: grant})
}

// assertPreviewedImages fails unless every image URL carries a previewed media
// token of the episode, naming subject.
func assertPreviewedImages(t *testing.T, images []*publiratypesv1.EpisodeImage, want int, episodeID uuid.UUID, subject string) {
	t.Helper()

	if len(images) != want {
		t.Fatalf("images = %d, want %d", len(images), want)
	}
	for _, image := range images {
		_, rawQuery, _ := strings.Cut(image.ImageUrl, "?")
		query, err := url.ParseQuery(rawQuery)
		if err != nil {
			t.Fatalf("parse %q: %v", image.ImageUrl, err)
		}
		claims, err := testutil.TokenManager().Verify(query.Get(auth.MediaTokenQueryParam), auth.AudienceMedia)
		if err != nil {
			t.Fatalf("verify the token of %q: %v", image.ImageUrl, err)
		}
		if !claims.Previewed || claims.EpisodeID != episodeID.String() || claims.Subject != subject {
			t.Fatalf("token claims = %+v, want a previewed token of %s naming %s", claims, episodeID, subject)
		}
	}
}

func TestDBPreviewGrantAnswersAnUnpublishedSeries(t *testing.T) {
	t.Parallel()

	env := newPreviewEnv(t)
	grant := previewGrant(t, env.tenant.ID, env.series.ID, time.Now())

	respCtx, respCall := testutil.NewClientContext(context.Background())
	detail, err := env.seriesDetail(respCtx, grant)
	if err != nil {
		t.Fatalf("GetSeriesDetail: %v", err)
	}
	if got := respCall.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
		t.Errorf("Cache-Control = %q, want private, no-store", got)
	}
	if !detail.Previewed {
		t.Error("GetSeriesDetail previewed = false, want true")
	}
	var listed []string
	for _, episode := range detail.Episodes {
		listed = append(listed, episode.PublicId)
	}
	if want := []string{env.freeDraft.PublicID, env.paidDraft.PublicID, env.later.PublicID}; !slices.Equal(listed, want) {
		t.Fatalf("episodes = %v, want %v", listed, want)
	}
	if detail.Episodes[1].Price != 500 || detail.Series.FreeEpisodeCount != 1 {
		t.Fatalf("price = %d and free_episode_count = %d, want 500 and 1", detail.Episodes[1].Price, detail.Series.FreeEpisodeCount)
	}

	free, err := env.episodeDetail(context.Background(), env.freeDraft.PublicID, grant)
	if err != nil {
		t.Fatalf("GetEpisodeDetail of a free draft: %v", err)
	}
	if free.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE || !free.Previewed {
		t.Fatalf("access = %v and previewed = %v, want free and true", free.Access, free.Previewed)
	}
	assertPreviewedImages(t, free.Images, 2, env.freeDraft.ID, auth.FreeEpisodeMediaSubject)
	if got := free.NextEpisode.GetPublicId(); got != env.paidDraft.PublicID {
		t.Fatalf("next episode = %q, want the priced draft", got)
	}

	paid, err := env.episodeDetail(context.Background(), env.paidDraft.PublicID, grant)
	if err != nil {
		t.Fatalf("GetEpisodeDetail of a priced draft: %v", err)
	}
	if paid.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED || len(paid.Images) != 0 {
		t.Fatalf("access = %v with %d images, want the paywall", paid.Access, len(paid.Images))
	}
	assertPreviewedImages(t, paid.PreviewPages, 1, env.paidDraft.ID, auth.FreeEpisodeMediaSubject)
	assertPreviewedImages(t, paid.PreviewImages, 2, env.paidDraft.ID, auth.FreeEpisodeMediaSubject)
	if got := paid.PreviousEpisode.GetPublicId(); got != env.freeDraft.PublicID {
		t.Fatalf("previous episode = %q, want the free draft", got)
	}

	if _, err := env.episodeDetail(context.Background(), env.later.PublicID, grant); err != nil {
		t.Fatalf("GetEpisodeDetail of a scheduled episode: %v", err)
	}

	access, err := env.episodeAccess(context.Background(), grant)
	if err != nil {
		t.Fatalf("GetSeriesEpisodeAccess: %v", err)
	}
	want := []publirav1.EpisodeAccess{publirav1.EpisodeAccess_EPISODE_ACCESS_FREE, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED}
	var got []publirav1.EpisodeAccess
	for _, episode := range access.Episodes {
		got = append(got, episode.Access)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("episode access = %v, want %v", got, want)
	}
	if access.Remainder.GetEpisodeCount() != 2 || access.Remainder.GetListPrice() != 800 {
		t.Fatalf("remainder = %v, want the two priced episodes at 800", access.Remainder)
	}
}

// Staff signed in to the site hold the staff grant there, and the token on the
// pages names them, since image-server reads the grant again.
func TestDBPreviewGrantBesideAStaffSession(t *testing.T) {
	t.Parallel()

	env := newPreviewEnv(t)
	staff := env.PG.SeedTenantUser(t, env.tenant.ID, "STAFFUSER001", "staff@tenant-a.example.com", "Staff", auth.RoleTenantEditor)
	resp, err := env.episodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, env.tenant, staff)), env.paidDraft.PublicID, previewGrant(t, env.tenant.ID, env.series.ID, time.Now()))
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
		t.Fatalf("access = %v, want entitled", resp.Access)
	}
	assertPreviewedImages(t, resp.Images, 2, env.paidDraft.ID, staff.PublicID)
}

// A grant that opens nothing here is answered as no grant: not found for what
// is unpublished, and the ordinary answer for what is public.
func TestDBPreviewGrantThatDoesNotApplyChangesNothing(t *testing.T) {
	t.Parallel()

	env := newPreviewEnv(t)
	published := env.PG.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Title: "Public", Published: true})
	publishedEpisode := env.PG.SeedEpisode(t, env.tenant.ID, published.ID, testutil.EpisodeSeed{PublicID: "EPPUBLIC0001", Title: "Public", Status: testutil.EpisodeStatusPublished})
	env.PG.SeedEpisodeImage(t, env.tenant.ID, publishedEpisode.ID, 1)
	env.PG.SeedEpisode(t, env.tenant.ID, published.ID, testutil.EpisodeSeed{PublicID: "EPPUBDRAFT01", Title: "Draft of a public series"})
	otherTenant := env.seedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	now := time.Now()

	publicDetail := func(grant string) *publirav1.GetSeriesDetailResponse {
		t.Helper()
		resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(env.tenant), PublicId: published.PublicID, PreviewGrant: grant})
		if err != nil {
			t.Fatalf("GetSeriesDetail of the public series: %v", err)
		}
		return resp
	}
	publicEpisode := func(grant string) *publirav1.GetEpisodeDetailResponse {
		t.Helper()
		resp, err := env.episodeDetail(context.Background(), publishedEpisode.PublicID, grant)
		if err != nil {
			t.Fatalf("GetEpisodeDetail of the public episode: %v", err)
		}
		return resp
	}
	wantDetail, wantEpisode := publicDetail(""), publicEpisode("")
	if len(wantDetail.Episodes) != 1 {
		t.Fatalf("public series lists %d episodes, want its published one", len(wantDetail.Episodes))
	}

	for name, grant := range map[string]string{
		"no grant":              "",
		"a malformed one":       "not-a-grant",
		"an expired one":        previewGrant(t, env.tenant.ID, env.series.ID, now.Add(-auth.SeriesPreviewGrantTTL-time.Minute)),
		"another series' one":   previewGrant(t, env.tenant.ID, uuid.New(), now),
		"another tenant's one":  previewGrant(t, otherTenant.ID, env.series.ID, now),
		"a session in its seat": tokenFor(t, env.tenant, env.PG.SeedTenantUser(t, env.tenant.ID, "STAFFUSER001", "staff@tenant-a.example.com", "Staff", auth.RoleTenantAdmin)),
	} {
		t.Run(name, func(t *testing.T) {
			for procedure, call := range map[string]func() error{
				"GetSeriesDetail":        func() error { _, err := env.seriesDetail(context.Background(), grant); return err },
				"GetSeriesEpisodeAccess": func() error { _, err := env.episodeAccess(context.Background(), grant); return err },
				"GetEpisodeDetail of a draft": func() error {
					_, err := env.episodeDetail(context.Background(), env.freeDraft.PublicID, grant)
					return err
				},
				"GetEpisodeDetail of a scheduled episode": func() error {
					_, err := env.episodeDetail(context.Background(), env.later.PublicID, grant)
					return err
				},
			} {
				if got := connect.CodeOf(call()); got != connect.CodeNotFound {
					t.Errorf("%s code = %v, want not_found", procedure, got)
				}
			}
			if got := publicDetail(grant); !proto.Equal(got, wantDetail) {
				t.Errorf("GetSeriesDetail of a public series = %v, want the answer without a grant", got)
			}
			if got := publicEpisode(grant); !proto.Equal(got, wantEpisode) {
				t.Errorf("GetEpisodeDetail of a public episode = %v, want the answer without a grant", got)
			}
		})
	}

	// The unpublished series' own grant leaves the public one as it is too.
	grant := previewGrant(t, env.tenant.ID, env.series.ID, now)
	if got := publicDetail(grant); !proto.Equal(got, wantDetail) {
		t.Errorf("GetSeriesDetail of another series = %v, want the answer without a grant", got)
	}
	if got := publicEpisode(grant); !proto.Equal(got, wantEpisode) {
		t.Errorf("GetEpisodeDetail of another series' episode = %v, want the answer without a grant", got)
	}
}

// The terms a preview shows are those of the instant the episode opens, so a
// free window or a campaign that starts with the publication is on the page,
// and one that is over by then is not.
func TestDBPreviewGrantShowsTheTermsAtPublication(t *testing.T) {
	t.Parallel()

	env := newPreviewEnv(t)
	now := time.Now()
	opensAt := now.Add(48 * time.Hour)
	episode := func(publicID string) testutil.Episode {
		return env.PG.SeedEpisode(t, env.tenant.ID, env.series.ID, testutil.EpisodeSeed{PublicID: publicID, Title: publicID, Price: 500, Status: testutil.EpisodeStatusScheduled, ScheduledAt: opensAt})
	}
	campaign := func(publicID string, episodeID uuid.UUID, startsAt, endsAt time.Time) {
		execSQL(t, env.publicDBEnv, `
			INSERT INTO episode_campaign_prices (id, tenant_id, public_id, episode_id, price, starts_at, ends_at)
			VALUES ($1, $2, $3, $4, 200, $5, $6)
		`, uuid.Must(uuid.NewV7()), env.tenant.ID, publicID, episodeID, startsAt, endsAt)
	}
	opensFree, wasFree := episode("EPOPENSFREE1"), episode("EPWASFREE001")
	env.PG.SeedEpisodeFreeWindow(t, env.tenant.ID, opensFree.ID, opensAt.Add(-time.Hour), opensAt.Add(24*time.Hour))
	env.PG.SeedEpisodeFreeWindow(t, env.tenant.ID, wasFree.ID, now.Add(-time.Hour), now.Add(time.Hour))
	opensOnSale, wasOnSale := episode("EPOPENSSALE1"), episode("EPWASSALE001")
	campaign("CAMPAIGN0001", opensOnSale.ID, opensAt.Add(-time.Hour), opensAt.Add(24*time.Hour))
	campaign("CAMPAIGN0002", wasOnSale.ID, now.Add(-time.Hour), now.Add(time.Hour))

	grant := previewGrant(t, env.tenant.ID, env.series.ID, now)
	for _, tc := range []struct {
		episode      testutil.Episode
		wantAccess   publirav1.EpisodeAccess
		wantCampaign int32
	}{
		{opensFree, publirav1.EpisodeAccess_EPISODE_ACCESS_FREE, 0},
		{wasFree, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, 0},
		{opensOnSale, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, 200},
		{wasOnSale, publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED, 0},
	} {
		resp, err := env.episodeDetail(context.Background(), tc.episode.PublicID, grant)
		if err != nil {
			t.Fatalf("GetEpisodeDetail of %s: %v", tc.episode.PublicID, err)
		}
		if resp.Access != tc.wantAccess || resp.Episode.CampaignPrice != tc.wantCampaign {
			t.Errorf("%s: access = %v and campaign price = %d, want %v and %d", tc.episode.PublicID, resp.Access, resp.Episode.CampaignPrice, tc.wantAccess, tc.wantCampaign)
		}
	}
}

// A request with a grant leaves no trace of the reader who made it, which the
// same request without one does: it records the locale they read in.
func TestDBPreviewGrantRecordsNothing(t *testing.T) {
	t.Parallel()

	env := newPreviewEnv(t)
	reader := env.PG.SeedEndUser(t, env.tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, env.tenant, reader))
	lastLocale := func() sql.NullString {
		t.Helper()
		var stored sql.NullString
		if err := env.PG.DB.QueryRowContext(t.Context(), `SELECT last_locale FROM users WHERE id = $1`, reader.ID).Scan(&stored); err != nil {
			t.Fatalf("read last_locale: %v", err)
		}
		return stored
	}
	read := func(grant string) {
		t.Helper()
		_, seriesErr := env.catalogClient().GetSeriesDetail(ctx, &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(env.tenant), PublicId: env.series.PublicID, Locale: "en", PreviewGrant: grant})
		_, episodeErr := env.catalogClient().GetEpisodeDetail(ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(env.tenant), PublicId: env.freeDraft.PublicID, Locale: "en", PreviewGrant: grant})
		if grant != "" && (seriesErr != nil || episodeErr != nil) {
			t.Fatalf("GetSeriesDetail: %v, GetEpisodeDetail: %v", seriesErr, episodeErr)
		}
	}

	read(previewGrant(t, env.tenant.ID, env.series.ID, time.Now()))
	if got := lastLocale(); got.Valid {
		t.Fatalf("last_locale after a preview = %q, want none", got.String)
	}
	read("")
	if got := lastLocale(); got.String != "en" {
		t.Fatalf("last_locale after the same reads without a grant = %v, want en", got)
	}
}
