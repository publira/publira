package publicapi

import (
	"context"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/ownerimages"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// Each aggregate a public RPC draws an image of is an ownerimages.Owner that
// only lists: the admin API is what stores them.

var seriesImages = ownerimages.Owner[Querier]{
	Collection: "series",
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListSeriesImageVariantsByImageIDs(ctx, dbmodels.ListSeriesImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapVariantRows(rows, func(row dbmodels.ListSeriesImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.SeriesImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

var labelImages = ownerimages.Owner[Querier]{
	Collection: "labels",
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListLabelImageVariantsByImageIDs(ctx, dbmodels.ListLabelImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapVariantRows(rows, func(row dbmodels.ListLabelImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.LabelImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

var genreImages = ownerimages.Owner[Querier]{
	Collection: "genres",
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListGenreImageVariantsByImageIDs(ctx, dbmodels.ListGenreImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapVariantRows(rows, func(row dbmodels.ListGenreImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.GenreImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

var campaignBannerImages = ownerimages.Owner[Querier]{
	Collection: "campaign-banners",
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListCampaignBannerImageVariantsByImageIDs(ctx, dbmodels.ListCampaignBannerImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapVariantRows(rows, func(row dbmodels.ListCampaignBannerImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.CampaignBannerImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

var volumeCoverImages = ownerimages.Owner[Querier]{
	Collection: protomapper.VolumeCoverCollection,
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListVolumeCoverImageVariantsByImageIDs(ctx, dbmodels.ListVolumeCoverImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapVariantRows(rows, func(row dbmodels.ListVolumeCoverImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.VolumeCoverImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

func mapVariantRows[Row any](rows []Row, variant func(Row) ownerimages.Variant) []ownerimages.Variant {
	variants := make([]ownerimages.Variant, 0, len(rows))
	for _, row := range rows {
		variants = append(variants, variant(row))
	}
	return variants
}

// ownerImageVariants reads the variants of every image in imageIDs, grouped by
// image, as the messages a response carries.
//
// Its error is the RPC's, never an answer without the images: web-storefront
// caches what the catalog answers, so a read that failed once would leave
// cards without their covers until the cache is revalidated.
func (s *apiServer) ownerImageVariants(
	ctx context.Context,
	owner ownerimages.Owner[Querier],
	images protomapper.ImageOrigin,
	tenantID uuid.UUID,
	imageIDs []uuid.UUID,
) (map[uuid.UUID][]*publirattypesv1.SeriesEyeCatchVariant, error) {
	variants, err := ownerimages.Load(ctx, s.queriesFor(ctx), owner, tenantID, imageIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list "+owner.Collection+" image variants", err, "tenant_id", tenantID.String(), "image_count", len(imageIDs))
	}
	return protomapper.EyeCatchVariants(images, owner.Collection, variants), nil
}
