// Package boundaries applies the starts and ends of scheduled periods to what
// holds a copy of the catalog, for each kind of period a [Definition]
// describes.
//
// The database answers for a period on its own, by comparing NOW() against the
// stored instants. A site's caches do not, so each boundary is recorded as
// applied once the drop it owes is recorded, and a run that was down over one
// catches up on its next pass.
package boundaries

import (
	"context"
	"database/sql"
	"log/slog"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

// Revalidator records Next.js cache tags as owed. *revalidate.Requester
// satisfies it, and a nil requester of that type is a no-op, so a deployment
// with revalidation turned off still records the boundaries it passed instead
// of collecting them.
type Revalidator interface {
	RevalidateTags(ctx context.Context, tenantID uuid.UUID, tags []string) error
}

// Boundary is what the runner reads of one listed row.
type Boundary struct {
	ID       uuid.UUID
	TenantID uuid.UUID
	StartDue sql.NullBool
	EndDue   sql.NullBool
	// LogAttrs identifies the row in the logs, as slog key-value pairs: an
	// internal ID under a key ending in _id, a public ID under one ending in
	// _public_id.
	LogAttrs []any
}

// Definition is what sets one kind of scheduled period apart from the others.
type Definition[Row any] struct {
	// Name is the period in the singular, as the log messages spell it.
	Name string
	// Package is the name of the package under server/internal that defines
	// the period, which its tracer and its spans are named after.
	Package string
	// DueAttribute is the span attribute that counts the rows of a pass.
	DueAttribute string

	// List returns every row with a boundary that has passed and is not
	// marked, across tenants.
	List func(ctx context.Context) ([]Row, error)
	// Boundary reads one listed row.
	Boundary func(row Row) Boundary
	// Tags names what the tenant's site caches the period under.
	Tags func(tenantID uuid.UUID) []string
	// SyncSearch queues the search index syncs one tenant's rows owe. It is
	// nil for a period no search document depends on.
	SyncSearch func(ctx context.Context, tenantID uuid.UUID, rows []Row) error
	// MarkStart and MarkEnd record one side of a period as applied.
	MarkStart func(ctx context.Context, tenantID, id uuid.UUID) error
	MarkEnd   func(ctx context.Context, tenantID, id uuid.UUID) error
}

// Runner applies every boundary of one kind of period that has passed.
type Runner[Row any] struct {
	def    Definition[Row]
	reval  Revalidator
	logger *slog.Logger
	tracer trace.Tracer
}

// New constructs a runner of def. reval is never a nil interface: with
// revalidation turned off it is a nil *revalidate.Requester, which records
// nothing.
func New[Row any](def Definition[Row], reval Revalidator, logger *slog.Logger) *Runner[Row] {
	if logger == nil {
		logger = slog.Default()
	}
	return &Runner[Row]{
		def:    def,
		reval:  reval,
		logger: logger,
		tracer: otel.Tracer("github.com/publira/publira/server/internal/" + def.Package),
	}
}

// RunOnce applies every boundary that has passed, one tenant at a time.
//
// The cycle runs under one span so the queries it issues hang off a single
// trace instead of arriving as one root span per statement.
func (r *Runner[Row]) RunOnce(ctx context.Context) {
	ctx, span := r.tracer.Start(ctx, r.def.Package+".RunOnce")
	defer span.End()

	rows, err := r.def.List(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list due "+r.def.Name+" boundaries", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}

	span.SetAttributes(attribute.Int(r.def.DueAttribute, len(rows)))
	r.logger.InfoContext(ctx, "found "+r.def.Name+" boundaries to apply", "count", len(rows))

	byTenant := make(map[uuid.UUID][]Row)
	tenants := make([]uuid.UUID, 0)
	for _, row := range rows {
		tenantID := r.def.Boundary(row).TenantID
		if _, seen := byTenant[tenantID]; !seen {
			tenants = append(tenants, tenantID)
		}
		byTenant[tenantID] = append(byTenant[tenantID], row)
	}

	for _, tenantID := range tenants {
		if ctx.Err() != nil {
			return
		}
		r.applyTenant(ctx, tenantID, byTenant[tenantID])
	}
}

// applyTenant records what one tenant's boundaries owe and then marks them.
// The order matters: a boundary marked before its drop and its sync are owed
// would never be retried, and the site and the search would keep serving the
// side of the boundary they have already left.
func (r *Runner[Row]) applyTenant(ctx context.Context, tenantID uuid.UUID, rows []Row) {
	logger := r.logger.With("tenant_id", tenantID.String())

	if err := r.reval.RevalidateTags(ctx, tenantID, r.def.Tags(tenantID)); err != nil {
		logger.WarnContext(ctx, "failed to record a revalidation after a "+r.def.Name+" boundary",
			"boundaries", len(rows),
			"error", err,
		)
		return
	}
	if r.def.SyncSearch != nil {
		if err := r.def.SyncSearch(ctx, tenantID, rows); err != nil {
			logger.WarnContext(ctx, "failed to queue a search index sync after a "+r.def.Name+" boundary",
				"boundaries", len(rows),
				"error", err,
			)
			return
		}
	}

	for _, row := range rows {
		boundary := r.def.Boundary(row)
		logger := logger.With(boundary.LogAttrs...)

		if boundary.StartDue.Valid && boundary.StartDue.Bool {
			if err := r.def.MarkStart(ctx, tenantID, boundary.ID); err != nil {
				logger.ErrorContext(ctx, "failed to mark "+r.def.Name+" start applied", "error", err)
				continue
			}
		}
		if boundary.EndDue.Valid && boundary.EndDue.Bool {
			if err := r.def.MarkEnd(ctx, tenantID, boundary.ID); err != nil {
				logger.ErrorContext(ctx, "failed to mark "+r.def.Name+" end applied", "error", err)
				continue
			}
		}
		logger.InfoContext(ctx, "applied "+r.def.Name+" boundary",
			"start_applied", boundary.StartDue.Bool,
			"end_applied", boundary.EndDue.Bool,
		)
	}
}
