package imageserver

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/testutil"
)

// The storefront's login reads the setting of the tenant the page belongs to, and
// follows it from the next request on.
func TestDBEpisodePagesArePuzzlesByTheSettingOfTheirTenant(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	h, store := newProcessingHandler(puzzling(answeredPuzzle()).start(t), &syncBuffer{})
	publicDB := pg.OpenPublicDB(t)
	h.public.Resolver = dbmodels.New(publicDB)
	h.public.Tenants = NewDBTenantScopedFactory(publicDB, nil)
	h.admin = h.public
	h.tokens = testutil.TokenManager()
	h.reads = readguard.NewDefault()

	type site struct {
		tenant testutil.Tenant
		page   uuid.UUID
	}
	seed := func(letter, domain string) site {
		tenant := pg.SeedTenant(t, "TENANT"+letter, domain, "Tenant "+letter)
		series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIES" + letter, Title: "Series", Published: true})
		episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE" + letter, Title: "Free", Status: testutil.EpisodeStatusPublished})
		page := pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
		store.objects["episodes/"+episode.ID.String()+"/"+page.String()] = storedObject{data: testJPEG(), contentType: formatJPEG}
		return site{tenant, page}
	}
	first, second := seed("A", "tenant-a.example.com"), seed("B", "tenant-b.example.com")
	set := func(of site, shuffled bool) {
		t.Helper()
		if _, err := pg.DB.ExecContext(t.Context(), `
			INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled) VALUES ($1, $2)
			ON CONFLICT (tenant_id) DO UPDATE SET pages_shuffled = EXCLUDED.pages_shuffled
		`, of.tenant.ID, shuffled); err != nil {
			t.Fatalf("save tenant_episode_image_settings: %v", err)
		}
	}
	assertDelivered := func(of site, puzzle bool) {
		t.Helper()
		for _, query := range []string{"", "?puzzle=1"} {
			req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+of.page.String()+query, nil)
			req.SetPathValue("media_id", of.page.String())
			req.Host = of.tenant.Domain
			req.Header.Set("Accept", browserAccept)
			rec := httptest.NewRecorder()
			h.handleGetEpisodeImage(rec, req)
			if rec.Code != http.StatusOK || (rec.Header().Get(imagePuzzleHeader) != "") != puzzle {
				t.Fatalf("%s%s: status = %d, puzzle = %q, want one: %v", of.tenant.PublicID, query, rec.Code, rec.Header().Get(imagePuzzleHeader), puzzle)
			}
			cacheControl := publicImageCacheControl
			if (query != "") != puzzle {
				cacheControl = noStore
			}
			if got := rec.Header().Get("Cache-Control"); got != cacheControl {
				t.Fatalf("%s%s: Cache-Control = %q, want %q", of.tenant.PublicID, query, got, cacheControl)
			}
		}
	}

	assertDelivered(first, false)
	set(first, true)
	assertDelivered(first, true)
	assertDelivered(second, false)
	set(first, false)
	set(second, true)
	assertDelivered(first, false)
	assertDelivered(second, true)
}
