// Package campaignbanners applies the boundaries of scheduled campaign banners
// to what a tenant's site cached of them.
//
// Nothing in the database has to change when a banner's window opens or
// closes: the public read compares NOW() against the stored instants, so the
// API answers correctly the moment a boundary passes. What does not follow on
// its own is the band a site cached — it keeps showing the banners of the
// window it was read in until something drops the tag it is held under. Each
// boundary is recorded as applied once that drop is owed, so a run that was
// down over one still catches up on its next pass.
package campaignbanners

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/boundaries"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// Queries is the part of the generated querier this runner uses. The
// connection behind it is checked by tickerjobs.New with
// dbroles.RequireEveryTenant because the listing spans every tenant.
type Queries interface {
	ListCampaignBannerBoundariesDueAcrossTenants(ctx context.Context) ([]dbmodels.ListCampaignBannerBoundariesDueAcrossTenantsRow, error)
	MarkCampaignBannerStartRevalidated(ctx context.Context, arg dbmodels.MarkCampaignBannerStartRevalidatedParams) error
	MarkCampaignBannerEndRevalidated(ctx context.Context, arg dbmodels.MarkCampaignBannerEndRevalidatedParams) error
}

// Runner applies every campaign banner boundary that has passed.
type Runner struct {
	*boundaries.Runner[dbmodels.ListCampaignBannerBoundariesDueAcrossTenantsRow]
}

// New constructs a runner over queries. reval is never a nil interface: with
// revalidation turned off it is a nil *revalidate.Requester, which records
// nothing.
func New(queries Queries, reval boundaries.Revalidator, logger *slog.Logger) *Runner {
	return &Runner{boundaries.New(boundaries.Definition[dbmodels.ListCampaignBannerBoundariesDueAcrossTenantsRow]{
		Name:         "campaign banner",
		Package:      "campaignbanners",
		DueAttribute: "publira.campaign_banners.due",
		List:         queries.ListCampaignBannerBoundariesDueAcrossTenants,
		Boundary: func(row dbmodels.ListCampaignBannerBoundariesDueAcrossTenantsRow) boundaries.Boundary {
			return boundaries.Boundary{
				ID:       row.ID,
				TenantID: row.TenantID,
				StartDue: row.StartDue,
				EndDue:   row.EndDue,
				LogAttrs: []any{
					"campaign_banner_id", row.ID.String(),
					"campaign_banner_public_id", row.PublicID,
				},
			}
		},
		Tags: RevalidateTags,
		MarkStart: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkCampaignBannerStartRevalidated(ctx, dbmodels.MarkCampaignBannerStartRevalidatedParams{TenantID: tenantID, ID: id})
		},
		MarkEnd: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkCampaignBannerEndRevalidated(ctx, dbmodels.MarkCampaignBannerEndRevalidatedParams{TenantID: tenantID, ID: id})
		},
	}, reval, logger)}
}

// RevalidateTags names what a tenant's site caches its campaign banners under.
// It is a tag of its own because the band goes stale on its own schedule, and
// a boundary passing says nothing about the catalog sections around it. The
// console drops the same tag whenever it changes a banner a reader may see.
func RevalidateTags(tenantID uuid.UUID) []string {
	return []string{fmt.Sprintf("tenant:%s:campaign-banners", tenantID.String())}
}
