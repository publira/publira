package publicapi

import (
	"database/sql"
	"net/url"
	"testing"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/ownerimages"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The URLs of the pages change with the tenant's setting, so that what a cache
// kept of a page from before does not answer for it after. The preview of a
// withheld page is no page, and keeps its URL.
func TestDBGetEpisodeDetailNamesThePagesByTheSetting(t *testing.T) {
	t.Parallel()

	for name, processorURL := range map[string]string{"with the service": "http://image-processor.invalid", "without the service": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			env := newPublicDBEnvConfigured(t, openReaderGuards(), openMailGuard(), func(api *apiServer, _ *sql.DB) {
				api.imageProcessor = ownerimages.NewProcessor(processorURL)
			})
			first, second := env.seedTwoTenants(t)
			set := func(tenant testutil.Tenant, shuffled bool) {
				t.Helper()
				if _, err := env.PG.DB.ExecContext(t.Context(), `
					INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled) VALUES ($1, $2)
					ON CONFLICT (tenant_id) DO UPDATE SET pages_shuffled = EXCLUDED.pages_shuffled
				`, tenant.ID, shuffled); err != nil {
					t.Fatalf("save tenant_episode_image_settings of %s: %v", tenant.PublicID, err)
				}
			}
			assertPages := func(pages []*publiratypesv1.EpisodeImage, puzzle bool) {
				t.Helper()
				if len(pages) != 1 {
					t.Fatalf("pages = %d, want 1", len(pages))
				}
				parsed, err := url.Parse(pages[0].ImageUrl)
				if err != nil {
					t.Fatal(err)
				}
				q := parsed.Query()
				if parsed.Path != "/images/episodes/"+pages[0].Id || q.Get(auth.MediaTokenQueryParam) == "" || q.Has("puzzle") != puzzle || (puzzle && q.Get("puzzle") != "1") {
					t.Fatalf("image_url = %q, want one with puzzle=1: %v", pages[0].ImageUrl, puzzle)
				}
			}
			episodes := map[string][2]string{}
			for _, tenant := range []testutil.Tenant{first, second} {
				series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SRS" + tenant.PublicID, Title: "Series", Published: true})
				free := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "FREE" + tenant.PublicID, Title: "Free", Status: testutil.EpisodeStatusPublished})
				paid := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PAID" + tenant.PublicID, Title: "Paid", Status: testutil.EpisodeStatusPublished, Price: 500, PreviewPageCount: 1})
				env.PG.SeedEpisodeImage(t, tenant.ID, free.ID, 1)
				env.PG.SeedEpisodeImage(t, tenant.ID, paid.ID, 1)
				episodes[tenant.PublicID] = [2]string{free.PublicID, paid.PublicID}
			}
			assertTenant := func(tenant testutil.Tenant, puzzle bool) {
				t.Helper()
				detail := func(publicID string) *publirav1.GetEpisodeDetailResponse {
					t.Helper()
					resp, err := env.catalogClient().GetEpisodeDetail(t.Context(), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: publicID})
					if err != nil {
						t.Fatalf("GetEpisodeDetail: %v", err)
					}
					return resp
				}
				assertPages(detail(episodes[tenant.PublicID][0]).Images, puzzle)
				locked := detail(episodes[tenant.PublicID][1])
				assertPages(locked.PreviewPages, puzzle)
				if len(locked.PreviewImages) != 1 || locked.PreviewImages[0].ImageUrl != "/images/episodes/"+locked.PreviewImages[0].Id+"/preview" {
					t.Fatalf("preview images = %v, want the URL of the preview alone", locked.PreviewImages)
				}
			}

			assertTenant(first, false)
			set(first, true)
			assertTenant(first, processorURL != "")
			assertTenant(second, false)
			set(first, false)
			assertTenant(first, false)
		})
	}
}
