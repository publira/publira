// Package freewindows applies the boundaries of scheduled episode free windows
// to what holds a copy of the catalog: the public site caches and the search
// index.
//
// Nothing in the database has to change when a window opens or closes: the
// access predicates compare NOW() against the stored period, so the API answers
// correctly the moment a boundary passes. What does not change on its own is
// what was copied out of it — an episode page held under a series tag keeps
// showing the price, or the free body, and a series list keeps its count of
// free episodes, until something drops the tags they are cached under, and the
// series' search document keeps saying whether a free episode is open until it
// is read again. Asking for both is this runner's whole job, and it is why each
// boundary is recorded as applied: a run that was down over one still catches
// up on its next pass.
package freewindows

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/boundaries"
	"github.com/publira/publira/server/internal/catalogindex"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outboxevent"
)

// Queries is the part of the generated querier this runner uses. The
// connection behind it is checked by tickerjobs.New with
// dbroles.RequireEveryTenant because the listing spans every tenant.
type Queries interface {
	outboxevent.Inserter
	ListEpisodeFreeWindowBoundariesDueAcrossTenants(ctx context.Context) ([]dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow, error)
	MarkEpisodeFreeWindowStartRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeFreeWindowStartRevalidatedParams) error
	MarkEpisodeFreeWindowEndRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeFreeWindowEndRevalidatedParams) error
}

// Runner applies every free window boundary that has passed.
type Runner struct {
	*boundaries.Runner[dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow]
}

// New constructs a runner over queries. reval is never a nil interface: with
// revalidation turned off it is a nil *revalidate.Requester, which records
// nothing.
func New(queries Queries, reval boundaries.Revalidator, logger *slog.Logger) *Runner {
	return &Runner{boundaries.New(boundaries.Definition[dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow]{
		Name:         "free window",
		Package:      "freewindows",
		DueAttribute: "publira.free_windows.due",
		List:         queries.ListEpisodeFreeWindowBoundariesDueAcrossTenants,
		Boundary: func(row dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow) boundaries.Boundary {
			return boundaries.Boundary{
				ID:       row.ID,
				TenantID: row.TenantID,
				StartDue: row.StartDue,
				EndDue:   row.EndDue,
				LogAttrs: []any{
					"free_window_id", row.ID.String(),
					"episode_public_id", row.EpisodePublicID,
					"episode_title", row.EpisodeTitle,
					"series_id", row.SeriesID.String(),
					"series_public_id", row.SeriesPublicID,
				},
			}
		},
		Tags: RevalidateTags,
		SyncSearch: func(ctx context.Context, tenantID uuid.UUID, rows []dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow) error {
			series := make([]catalogindex.Ref, 0, len(rows))
			for _, row := range rows {
				series = append(series, catalogindex.SeriesRef(row.SeriesID))
			}
			return catalogindex.Queue(ctx, queries, tenantID, series...)
		},
		MarkStart: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkEpisodeFreeWindowStartRevalidated(ctx, dbmodels.MarkEpisodeFreeWindowStartRevalidatedParams{TenantID: tenantID, ID: id})
		},
		MarkEnd: func(ctx context.Context, tenantID, id uuid.UUID) error {
			return queries.MarkEpisodeFreeWindowEndRevalidated(ctx, dbmodels.MarkEpisodeFreeWindowEndRevalidatedParams{TenantID: tenantID, ID: id})
		},
	}, reval, logger)}
}

// RevalidateTags names what a tenant's public site caches the answers a free
// window changes under. Every cached read of an episode or of the series it
// belongs to carries the series detail tag, and every cached series list — the
// free-episode count on each card, and the "Free to read" module that selects
// on it — carries the series list tag. Neither names a series, so one pair per
// tenant answers for every window that tenant crossed.
func RevalidateTags(tenantID uuid.UUID) []string {
	return []string{
		fmt.Sprintf("tenant:%s:series:detail", tenantID.String()),
		fmt.Sprintf("tenant:%s:series:list", tenantID.String()),
	}
}
