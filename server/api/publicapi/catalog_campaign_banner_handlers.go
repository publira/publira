package publicapi

import (
	"context"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

func (s *apiServer) ListCampaignBanners(
	ctx context.Context,
	req *publirav1.ListCampaignBannersRequest,
) (*publirav1.ListCampaignBannersResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}

	rows, err := s.queriesFor(ctx).ListShowingCampaignBannersForTenant(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list showing campaign banners", err, "tenant_id", tenant.ID.String())
	}

	imageIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		imageIDs = append(imageIDs, row.ImageID.UUID)
	}
	variants, err := s.ownerImageVariants(ctx, campaignBannerImages, images, tenant.ID, imageIDs)
	if err != nil {
		return nil, err
	}

	banners := make([]*publirav1.CampaignBanner, 0, len(rows))
	for _, row := range rows {
		banners = append(banners, &publirav1.CampaignBanner{
			PublicId:       row.PublicID,
			LinkUrl:        row.LinkUrl,
			AltText:        row.AltText,
			ImageUpdatedAt: apitime.Format(row.ImageUpdatedAt),
			ImageVariants:  variants[row.ImageID.UUID],
		})
	}
	return &publirav1.ListCampaignBannersResponse{Banners: banners}, nil
}
