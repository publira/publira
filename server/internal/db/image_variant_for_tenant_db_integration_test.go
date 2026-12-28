package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// The image routes look a variant up with the tenant they resolved from the
// request's host, and the query's own tenant condition is what keeps an image
// ID from another tenant from being served under that host. This connection is
// not subject to row-level security, so the condition is the only thing that
// can refuse the read here. The eye-catch reads are covered beside their ratio
// tests.
func TestDBImageVariantReadsForTenantRefuseAnotherTenantsImage(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := pg.DB
	q := dbmodels.New(db)

	owner := pg.SeedTenant(t, "TENANTOWNER1", "owner.example.com", "Owner Tenant")
	other := pg.SeedTenant(t, "TENANTOTHER1", "other.example.com", "Other Tenant")

	label := pg.SeedLabel(t, owner.ID, testutil.LabelSeed{})
	labelImageID := mustUUID(t)
	mustExec(t, ctx, db, `INSERT INTO label_images (id, tenant_id, label_id) VALUES ($1, $2, $3)`,
		labelImageID, owner.ID, label.ID)
	mustExec(t, ctx, db, `
		INSERT INTO label_image_variants (
			id, tenant_id, label_image_id, label, variant_type,
			storage_provider, object_key, content_type, file_size_bytes, width, height
		)
		VALUES ($1, $2, $3, 'landscape', 'landscape', 's3', $4, 'image/jpeg', 4096, 800, 450)
	`, mustUUID(t), owner.ID, labelImageID, objectKeyFor("landscape", 800))

	// The seed stores the banner's image with its landscape variant 800 wide.
	banner := pg.SeedCampaignBanner(t, owner.ID, testutil.CampaignBannerSeed{Published: true})

	series := pg.SeedSeries(t, owner.ID, testutil.SeriesSeed{})
	volume := pg.SeedVolume(t, owner.ID, series.ID, testutil.VolumeSeed{})
	volumeCoverImageID := mustUUID(t)
	mustExec(t, ctx, db, `INSERT INTO volume_cover_images (id, tenant_id, volume_id) VALUES ($1, $2, $3)`,
		volumeCoverImageID, owner.ID, volume.ID)
	mustExec(t, ctx, db, `
		INSERT INTO volume_cover_image_variants (
			id, tenant_id, volume_cover_image_id, label, variant_type,
			storage_provider, object_key, content_type, file_size_bytes, width, height
		)
		VALUES ($1, $2, $3, 'landscape', 'landscape', 's3', $4, 'image/jpeg', 4096, 800, 450)
	`, mustUUID(t), owner.ID, volumeCoverImageID, objectKeyFor("landscape", 800))

	reads := []struct {
		name string
		read func(tenantID uuid.UUID) error
	}{
		{
			name: "label",
			read: func(tenantID uuid.UUID) error {
				_, err := q.GetLabelImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams{
					LabelImageID: labelImageID,
					TenantID:     tenantID,
					VariantType:  "landscape",
					Width:        800,
				})
				return err
			},
		},
		{
			name: "campaign banner",
			read: func(tenantID uuid.UUID) error {
				_, err := q.GetCampaignBannerImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantParams{
					CampaignBannerImageID: banner.ImageID,
					TenantID:              tenantID,
					VariantType:           "landscape",
					Width:                 800,
				})
				return err
			},
		},
		{
			name: "volume cover",
			read: func(tenantID uuid.UUID) error {
				_, err := q.GetVolumeCoverImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantParams{
					VolumeCoverImageID: volumeCoverImageID,
					TenantID:           tenantID,
					VariantType:        "landscape",
					Width:              800,
				})
				return err
			},
		},
	}
	for _, tc := range reads {
		t.Run(tc.name, func(t *testing.T) {
			if err := tc.read(owner.ID); err != nil {
				t.Fatalf("read with the owning tenant: %v", err)
			}
			if err := tc.read(other.ID); !errors.Is(err, sql.ErrNoRows) {
				t.Fatalf("read with another tenant: err = %v, want sql.ErrNoRows", err)
			}
		})
	}
}
