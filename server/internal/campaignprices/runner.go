// Package campaignprices applies the boundaries of scheduled episode campaign
// prices to what a tenant's site cached of them.
//
// Nothing in the database has to change when a campaign starts or ends: the
// checkout and the public reads compare NOW() against the stored period, so
// the price charged is right the moment a boundary passes. What does not
// follow on its own is the price a site cached — an episode page or a series'
// episode list held under the series detail tag keeps quoting the price of the
// side of the boundary it was read on until something drops that tag. Each
// boundary is recorded as applied once that drop is owed, so a run that was
// down over one still catches up on its next pass.
package campaignprices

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
	ListEpisodeCampaignPriceBoundariesDueAcrossTenants(ctx context.Context) ([]dbmodels.ListEpisodeCampaignPriceBoundariesDueAcrossTenantsRow, error)
	MarkEpisodeCampaignPriceStartRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeCampaignPriceStartRevalidatedParams) error
	MarkEpisodeCampaignPriceEndRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeCampaignPriceEndRevalidatedParams) error
}

// Runner applies every campaign price boundary that has passed.
type Runner struct {
	*boundaries.Runner[dbmodels.ListEpisodeCampaignPriceBoundariesDueAcrossTenantsRow]
}

// New constructs a runner over queries. reval is never a nil interface: with
// revalidation turned off it is a nil *revalidate.Requester, which records
// nothing.
func New(queries Queries, reval boundaries.Revalidator, logger *slog.Logger) *Runner {
	return &Runner{boundaries.New(boundaries.Definition[dbmodels.ListEpisodeCampaignPriceBoundariesDueAcrossTenantsRow]{
		Name:         "campaign price",
		Package:      "campaignprices",
		DueAttribute: "publira.campaign_prices.due",
		List:         queries.ListEpisodeCampaignPriceBoundariesDueAcrossTenants,
		Boundary: func(row dbmodels.ListEpisodeCampaignPriceBoundariesDueAcrossTenantsRow) boundaries.Boundary {
			return boundaries.Boundary{
				ID:       row.ID,
				TenantID: row.TenantID,
				StartDue: row.StartDue,
				EndDue:   row.EndDue,
				LogAttrs: []any{
					"campaign_price_id", row.ID.String(),
					"episode_public_id", row.EpisodePublicID,
				},
			}
		},
		Tags: RevalidateTags,
		MarkStart: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkEpisodeCampaignPriceStartRevalidated(ctx, dbmodels.MarkEpisodeCampaignPriceStartRevalidatedParams{TenantID: tenantID, ID: id})
		},
		MarkEnd: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkEpisodeCampaignPriceEndRevalidated(ctx, dbmodels.MarkEpisodeCampaignPriceEndRevalidatedParams{TenantID: tenantID, ID: id})
		},
	}, reval, logger)}
}

// RevalidateTags names what a tenant's public site caches an episode's price
// under. Every cached read of an episode or of the series it belongs to
// carries the series detail tag, which names no series, so one tag per tenant
// answers for every campaign that tenant crossed. A series list quotes no
// episode's price, so its tag is left alone.
func RevalidateTags(tenantID uuid.UUID) []string {
	return []string{fmt.Sprintf("tenant:%s:series:detail", tenantID.String())}
}
