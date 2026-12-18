package publicapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seedCreatorIcon gives the creator an icon of two variants, a small one and
// a wide one, and returns the wide one's size.
func seedCreatorIcon(t *testing.T, env *publicDBEnv, tenantID uuid.UUID, creator testutil.Creator) int64 {
	t.Helper()

	ctx := context.Background()
	imageID := uuid.Must(uuid.NewV7())
	if _, err := env.PG.DB.ExecContext(ctx, `INSERT INTO creator_images (id, tenant_id, creator_id) VALUES ($1, $2, $3)`,
		imageID, tenantID, creator.ID); err != nil {
		t.Fatalf("seed creator icon: %v", err)
	}
	for _, variant := range []struct {
		label string
		size  int64
		width int
	}{
		{"avatar-80", 512, 80},
		{"avatar-160", 2048, 160},
	} {
		if _, err := env.PG.DB.ExecContext(ctx, `INSERT INTO creator_image_variants
			(id, tenant_id, creator_image_id, label, storage_provider, object_key, content_type, file_size_bytes, width, height)
			VALUES ($1, $2, $3, $4, 'local', $5, 'image/webp', $6, $7, $7)`,
			uuid.Must(uuid.NewV7()), tenantID, imageID, variant.label, "tenants/TENANTA/creators/"+variant.label, variant.size, variant.width); err != nil {
			t.Fatalf("seed creator icon variant %s: %v", variant.label, err)
		}
	}
	if _, err := env.PG.DB.ExecContext(ctx, `UPDATE creators SET icon_image_id = $1 WHERE id = $2`, imageID, creator.ID); err != nil {
		t.Fatalf("point the creator at its icon: %v", err)
	}
	return 2048
}

// The public series reads answer when the series' eye-catch last changed and
// how large each credited Author's icon is, and leave both empty for a series
// and an Author without an image.
func TestDBPublicSeriesReadsCarryTheEyeCatchTimeAndTheIconSize(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	illustrated := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESILLUS1", Title: "Illustrated", Published: true})
	plain := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPLAIN1", Title: "Plain", Published: true})
	seedSeriesEyeCatch(t, env, tenant.ID, illustrated)
	withIcon := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORICON1", Name: "With Icon"})
	withoutIcon := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORPLAN1", Name: "Without Icon"})
	iconSize := seedCreatorIcon(t, env, tenant.ID, withIcon)
	env.PG.SeedSeriesCreator(t, tenant.ID, illustrated.ID, withIcon.ID, "")
	env.PG.SeedSeriesCreator(t, tenant.ID, plain.ID, withoutIcon.ID, "")

	assertImages := func(t *testing.T, series *publirattypesv1.Series) {
		t.Helper()
		if len(series.Creators) != 1 {
			t.Fatalf("%s credits = %v, want one", series.PublicId, series.Creators)
		}
		creator := series.Creators[0]
		switch series.PublicId {
		case illustrated.PublicID:
			if series.EyeCatchImageUpdatedAt == "" {
				t.Errorf("%s eye_catch_image_updated_at is empty", series.PublicId)
			}
			if creator.IconImageFileSizeBytes != iconSize || creator.IconImageUpdatedAt == "" {
				t.Errorf("%s credit icon = %d bytes at %q, want %d bytes at its update time", series.PublicId, creator.IconImageFileSizeBytes, creator.IconImageUpdatedAt, iconSize)
			}
		case plain.PublicID:
			if series.EyeCatchImageUpdatedAt != "" {
				t.Errorf("%s eye_catch_image_updated_at = %q, want empty", series.PublicId, series.EyeCatchImageUpdatedAt)
			}
			if creator.IconImageFileSizeBytes != 0 || creator.IconImageUpdatedAt != "" {
				t.Errorf("%s credit icon = %d bytes at %q, want none", series.PublicId, creator.IconImageFileSizeBytes, creator.IconImageUpdatedAt)
			}
		default:
			t.Fatalf("unexpected series %s", series.PublicId)
		}
	}

	t.Run("ListPublishedSeries", func(t *testing.T) {
		t.Parallel()
		resp, err := env.catalogClient().ListPublishedSeries(context.Background(), &publirav1.ListPublishedSeriesRequest{Tenant: tenantContext(tenant)})
		if err != nil {
			t.Fatalf("ListPublishedSeries: %v", err)
		}
		if len(resp.Series) != 2 {
			t.Fatalf("series = %v, want both", seriesPublicIDs(resp.Series))
		}
		for _, series := range resp.Series {
			assertImages(t, series)
		}
	})

	t.Run("GetSeriesDetail", func(t *testing.T) {
		t.Parallel()
		for _, publicID := range []string{illustrated.PublicID, plain.PublicID} {
			resp, err := env.catalogClient().GetSeriesDetail(context.Background(), &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(tenant), PublicId: publicID})
			if err != nil {
				t.Fatalf("GetSeriesDetail(%s): %v", publicID, err)
			}
			assertImages(t, resp.Series)
		}
	})
}
