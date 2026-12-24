package adminapi

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/episodeimages"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// seedEpisodeOnePageShort creates an episode with room for one more page.
func (e *adminDBEnv) seedEpisodeOnePageShort(t *testing.T, tenant adminDBTenant) string {
	t.Helper()

	seriesPublicID := createDBSeries(t, e.seriesClient(), tenant, "Page Limit Host Series")
	episodeID := e.episodeID(t, createDBEpisodeWithPages(t, e, tenant, seriesPublicID, 0))
	if _, err := e.PG.DB.ExecContext(context.Background(), `
		WITH pages AS (
			INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
			SELECT uuidv7(), $1, $2, n
			FROM generate_series(1, $3::int) AS n
			RETURNING id
		)
		INSERT INTO episode_image_variants (
			id, tenant_id, episode_image_id, label, storage_provider, object_key,
			content_type, file_size_bytes, width, height
		)
		SELECT uuidv7(), $1, id, 'original', 'local', 'episodes/' || id, 'image/webp', 1024, 1200, 1800
		FROM pages
	`, tenant.Tenant.ID, episodeID, episodeimages.MaxPagesPerEpisode-1); err != nil {
		t.Fatalf("seed episode pages: %v", err)
	}
	return episodeID
}

func (e *adminDBEnv) uploadPages(tenant adminDBTenant, episodeID string, count int) error {
	images := make([]*publiraadminv1.EpisodeImageUpload, 0, count)
	for range count {
		images = append(images, &publiraadminv1.EpisodeImageUpload{Filename: "page.png", ContentType: "image/png", Data: oneByOnePNG})
	}
	_, err := e.seriesClient().UploadEpisodeImages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    tenant.tenantContext(),
		EpisodeId: episodeID,
		Images:    images,
	})
	return err
}

func TestDBUploadEpisodeImagesRefusesPagesPastTheBound(t *testing.T) {
	t.Parallel()

	store := &recordingStorageProvider{}
	env := newAdminDBEnvWithStorage(t, store)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	episodeID := env.seedEpisodeOnePageShort(t, tenant)
	assertRefused := func(err error) {
		t.Helper()
		if reason := errorInfoReason(t, err); connect.CodeOf(err) != connect.CodeFailedPrecondition || reason != rpcerrors.ReasonEpisodePageLimit {
			t.Fatalf("UploadEpisodeImages past the bound = %v (reason %q), want failed_precondition %s", err, reason, rpcerrors.ReasonEpisodePageLimit)
		}
	}

	// The upload is refused whole, not cut off at the page that does not fit.
	assertRefused(env.uploadPages(tenant, episodeID, 2))
	if uploads := store.recorded(); len(uploads) != 0 {
		t.Fatalf("objects stored by the refused upload = %d, want 0", len(uploads))
	}
	if err := env.uploadPages(tenant, episodeID, 1); err != nil {
		t.Fatalf("UploadEpisodeImages up to the bound: %v", err)
	}
	assertRefused(env.uploadPages(tenant, episodeID, 1))
	if count := env.countRows(t, "SELECT count(*) FROM episode_images WHERE episode_id = $1", episodeID); count != episodeimages.MaxPagesPerEpisode {
		t.Fatalf("pages = %d, want %d", count, episodeimages.MaxPagesPerEpisode)
	}
}

func TestDBConcurrentUploadsStopAtThePageBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithStorage(t, &recordingStorageProvider{})
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	episodeID := env.seedEpisodeOnePageShort(t, tenant)

	errs := make([]error, 4)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Go(func() {
			errs[i] = env.uploadPages(tenant, episodeID, 1)
		})
	}
	wg.Wait()

	stored := 0
	for _, err := range errs {
		if err == nil {
			stored++
			continue
		}
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("concurrent UploadEpisodeImages error = %v, want failed_precondition", err)
		}
	}
	if stored != 1 {
		t.Fatalf("concurrent uploads stored = %d, want the 1 the bound had room for", stored)
	}
}
