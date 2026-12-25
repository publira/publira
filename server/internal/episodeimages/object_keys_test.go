package episodeimages

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/png"
	"regexp"
	"strings"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/storagetest"
)

// s3KeyBytes is the longest object key S3 accepts.
const s3KeyBytes = 1024

// keyBoundStore refuses a key longer than S3 accepts, as S3 does.
type keyBoundStore struct {
	*storagetest.Memory
}

func (s keyBoundStore) Upload(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	if len(req.ObjectKey) > s3KeyBytes {
		return storage.UploadResult{}, fmt.Errorf("object key of %d bytes is longer than %d", len(req.ObjectKey), s3KeyBytes)
	}
	return s.Memory.Upload(ctx, req)
}

type pageQuerier struct {
	episode dbmodels.GetEpisodeSeriesByIDForTenantRow
}

func (q pageQuerier) CountEpisodeImagesByEpisodeID(context.Context, dbmodels.CountEpisodeImagesByEpisodeIDParams) (int32, error) {
	return 0, nil
}

func (q pageQuerier) CreateEpisodeImage(_ context.Context, arg dbmodels.CreateEpisodeImageParams) (dbmodels.EpisodeImage, error) {
	return dbmodels.EpisodeImage{ID: arg.ID, TenantID: arg.TenantID, EpisodeID: arg.EpisodeID, DisplayOrder: arg.DisplayOrder}, nil
}

func (q pageQuerier) CreateEpisodeImageVariant(_ context.Context, arg dbmodels.CreateEpisodeImageVariantParams) (dbmodels.EpisodeImageVariant, error) {
	return dbmodels.EpisodeImageVariant{ID: arg.ID, TenantID: arg.TenantID, EpisodeImageID: arg.EpisodeImageID, Label: arg.Label, StorageProvider: arg.StorageProvider, ObjectKey: arg.ObjectKey}, nil
}

func (q pageQuerier) GetEpisodeSeriesByIDForTenant(context.Context, dbmodels.GetEpisodeSeriesByIDForTenantParams) (dbmodels.GetEpisodeSeriesByIDForTenantRow, error) {
	return q.episode, nil
}

func (q pageQuerier) GetMaxEpisodeImageDisplayOrderByEpisodeID(context.Context, dbmodels.GetMaxEpisodeImageDisplayOrderByEpisodeIDParams) (int32, error) {
	return 0, nil
}

func pageImage(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, 8, 12))); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

// pageKey is the shape of a page rendition's key: the tenant, the episode, the
// id the page's renditions share, and the rendition's label.
func pageKey(tenantPublicID, episodePublicID string) *regexp.Regexp {
	return regexp.MustCompile(`^tenants/` + regexp.QuoteMeta(tenantPublicID) + `/episodes/` + regexp.QuoteMeta(episodePublicID) + `/[0-9a-f-]{36}-[a-z0-9]+\.[a-z]+$`)
}

// A page is stored whatever its file is called, under a key named from ids
// and the rendition's label alone.
func TestUploadNamesPageObjectsByIDsAlone(t *testing.T) {
	tenant := dbmodels.Tenant{ID: uuid.New(), PublicID: "tenant-public-id"}
	episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "episode-public-id", SeriesID: uuid.New()}
	bucket := storagetest.NewMemory()
	filename := strings.Repeat("Long Page Name ", 134)[:1996] + ".png"

	images, _, err := Service{Queries: pageQuerier{episode: episode}, Storage: keyBoundStore{bucket}}.Upload(context.Background(), UploadRequest{
		Tenant:    tenant,
		EpisodeID: episode.ID,
		Images:    []*publiraadminv1.EpisodeImageUpload{{Filename: filename, ContentType: "image/png", Data: pageImage(t)}},
	})
	if err != nil {
		t.Fatalf("Upload of a page named %d characters: %v", len(filename), err)
	}
	if len(images) != 1 {
		t.Fatalf("Upload stored %d pages, want 1", len(images))
	}
	assertPageKeys(t, bucket.Keys(), tenant.PublicID, episode.PublicID)
}

// A replacing page is named the same way.
func TestStageNamesPageObjectsByIDsAlone(t *testing.T) {
	tenant := dbmodels.Tenant{ID: uuid.New(), PublicID: "tenant-public-id"}
	bucket := storagetest.NewMemory()

	staged, err := Service{Storage: keyBoundStore{bucket}}.Stage(context.Background(), tenant, "episode-public-id", "image/png", pageImage(t))
	if err != nil {
		t.Fatalf("Stage: %v", err)
	}
	if len(staged.variants) == 0 {
		t.Fatal("Stage stored no rendition")
	}
	assertPageKeys(t, bucket.Keys(), tenant.PublicID, "episode-public-id")
}

func assertPageKeys(t *testing.T, keys []string, tenantPublicID, episodePublicID string) {
	t.Helper()
	if len(keys) == 0 {
		t.Fatal("no object was stored")
	}
	shape := pageKey(tenantPublicID, episodePublicID)
	for _, key := range keys {
		if !shape.MatchString(key) {
			t.Errorf("key %q is not named from ids and the rendition's label alone", key)
		}
	}
}
