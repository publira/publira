package imageserver

import (
	"net/http"
	"net/http/httptest"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/testutil"
)

// The page of a real row is delivered from the master its widest rendition
// names.
func TestDBEpisodePageIsDeliveredFromItsMaster(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEFREE1", Title: "Free", Status: testutil.EpisodeStatusPublished,
	})
	page := pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	if _, err := pg.DB.ExecContext(t.Context(), `
		UPDATE episode_image_variants
		SET width = 800, height = 600, master_object_key = $2, master_content_type = 'image/jxl',
			master_x = 0, master_y = 0, master_width = 1600, master_height = 1200
		WHERE episode_image_id = $1
	`, page, masterKey); err != nil {
		t.Fatalf("name the master of the page: %v", err)
	}

	// Not a server of newTestServerWithProcessor, which sets an environment
	// variable and so keeps a test from running in parallel.
	processor := &stubProcessor{}
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	publicDB := pg.OpenPublicDB(t)
	h.public.Resolver = dbmodels.New(publicDB)
	h.public.Tenants = NewDBTenantScopedFactory(publicDB, nil)
	h.admin = h.public
	h.tokens = testutil.TokenManager()
	h.reads = readguard.NewDefault()
	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+page.String()+"?w=400&hdr=1", nil)
	req.SetPathValue("media_id", page.String())
	req.Host = tenant.Domain
	req.Header.Set("Accept", browserAccept)
	rec := httptest.NewRecorder()
	h.handleGetEpisodeImage(rec, req)

	masters := processor.receivedMasters()
	if rec.Code != http.StatusOK || len(masters) != 1 {
		t.Fatalf("status = %d, body = %q, masters converted = %d, want 1", rec.Code, rec.Body.String(), len(masters))
	}
	if got := masters[0]; got.GetPart().GetWidth() != 1600 || got.GetWidth() != 400 || got.GetHeight() != 300 {
		t.Fatalf("the service was asked for %v", got)
	}
}
