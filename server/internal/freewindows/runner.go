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
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/publira/publira/server/internal/catalogindex"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

var tracer = otel.Tracer("github.com/publira/publira/server/internal/freewindows")

// Queries is the part of the generated querier this runner uses. The
// connection behind it is checked by tickerjobs.New with
// dbroles.RequireEveryTenant because the listing spans every tenant.
type Queries interface {
	catalogindex.OutboxInserter
	ListEpisodeFreeWindowBoundariesDueAcrossTenants(ctx context.Context) ([]dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow, error)
	MarkEpisodeFreeWindowStartRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeFreeWindowStartRevalidatedParams) error
	MarkEpisodeFreeWindowEndRevalidated(ctx context.Context, arg dbmodels.MarkEpisodeFreeWindowEndRevalidatedParams) error
}

// Revalidator records Next.js cache tags as owed. *revalidate.Requester
// satisfies it, and a nil requester of that type is a no-op, so a deployment
// with revalidation turned off still records the boundaries it passed instead
// of collecting them.
type Revalidator interface {
	RevalidateTags(ctx context.Context, tenantID uuid.UUID, tags []string) error
}

// Runner applies every free window boundary that has passed.
type Runner struct {
	queries Queries
	reval   Revalidator
	logger  *slog.Logger
}

// New constructs a runner over queries. reval may be nil.
func New(queries Queries, reval Revalidator, logger *slog.Logger) *Runner {
	if logger == nil {
		logger = slog.Default()
	}
	return &Runner{queries: queries, reval: reval, logger: logger}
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

// RunOnce applies every boundary that has passed, one tenant at a time.
//
// The cycle runs under one span so the queries it issues hang off a single
// trace instead of arriving as one root span per statement.
func (r *Runner) RunOnce(ctx context.Context) {
	ctx, span := tracer.Start(ctx, "freewindows.RunOnce")
	defer span.End()

	rows, err := r.queries.ListEpisodeFreeWindowBoundariesDueAcrossTenants(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list due free window boundaries", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}

	span.SetAttributes(attribute.Int("publira.free_windows.due", len(rows)))
	r.logger.InfoContext(ctx, "found free window boundaries to apply", "count", len(rows))

	byTenant := make(map[uuid.UUID][]dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow)
	tenants := make([]uuid.UUID, 0)
	for _, row := range rows {
		if _, seen := byTenant[row.TenantID]; !seen {
			tenants = append(tenants, row.TenantID)
		}
		byTenant[row.TenantID] = append(byTenant[row.TenantID], row)
	}

	for _, tenantID := range tenants {
		if ctx.Err() != nil {
			return
		}
		r.applyTenant(ctx, tenantID, byTenant[tenantID])
	}
}

// applyTenant records one tenant's drop and the search index syncs of the
// series its windows belong to, and then marks the boundaries they answer for.
// The order matters: a boundary marked before both are owed would never be
// retried, and the site and the search would keep serving the side of the
// window it has already left.
func (r *Runner) applyTenant(ctx context.Context, tenantID uuid.UUID, rows []dbmodels.ListEpisodeFreeWindowBoundariesDueAcrossTenantsRow) {
	if r.reval != nil {
		if err := r.reval.RevalidateTags(ctx, tenantID, RevalidateTags(tenantID)); err != nil {
			r.logger.WarnContext(ctx, "failed to record a revalidation after a free window boundary",
				"tenant_id", tenantID.String(),
				"boundaries", len(rows),
				"error", err,
			)
			return
		}
	}
	series := make([]catalogindex.Ref, 0, len(rows))
	for _, row := range rows {
		series = append(series, catalogindex.SeriesRef(row.SeriesID))
	}
	if err := catalogindex.Queue(ctx, r.queries, tenantID, series...); err != nil {
		r.logger.WarnContext(ctx, "failed to queue a search index sync after a free window boundary",
			"tenant_id", tenantID.String(),
			"boundaries", len(rows),
			"error", err,
		)
		return
	}

	for _, row := range rows {
		if row.StartDue.Valid && row.StartDue.Bool {
			if err := r.queries.MarkEpisodeFreeWindowStartRevalidated(ctx, dbmodels.MarkEpisodeFreeWindowStartRevalidatedParams{TenantID: tenantID, ID: row.ID}); err != nil {
				r.logger.ErrorContext(ctx, "failed to mark free window start applied",
					"tenant_id", tenantID.String(),
					"free_window_id", row.ID.String(),
					"error", err,
				)
				continue
			}
		}
		if row.EndDue.Valid && row.EndDue.Bool {
			if err := r.queries.MarkEpisodeFreeWindowEndRevalidated(ctx, dbmodels.MarkEpisodeFreeWindowEndRevalidatedParams{TenantID: tenantID, ID: row.ID}); err != nil {
				r.logger.ErrorContext(ctx, "failed to mark free window end applied",
					"tenant_id", tenantID.String(),
					"free_window_id", row.ID.String(),
					"error", err,
				)
				continue
			}
		}
		r.logger.InfoContext(ctx, "applied free window boundary",
			"tenant_id", tenantID.String(),
			"episode_id", row.EpisodePublicID,
			"episode_title", row.EpisodeTitle,
			"series_id", row.SeriesPublicID,
			"start_applied", row.StartDue.Bool,
			"end_applied", row.EndDue.Bool,
		)
	}
}
