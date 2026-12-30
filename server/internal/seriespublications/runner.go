// Package seriespublications applies the publication of scheduled series to
// what holds a copy of the catalog, and to the episodes published while the
// series was not public.
//
// A series saved with a publication instant in the future needs nothing in the
// database to change for the series itself when that instant passes: the
// catalog reads compare it against NOW(), so the API lists the series from
// that moment. What does not change on its own is what was copied out of it —
// a series list, a creator's page, or the series' own page cached while the
// series was still hidden keeps leaving it out until something drops the tags
// they are cached under.
//
// Nor does an episode published while the series was hidden: it still carries
// the date of a publication no reader could open, and its followers were not
// told about it then. The runner dates it from the series' instant and queues
// its announcement, the way the console does when it publishes a series at
// once. It also owes the tenant's webhooks an episode.published for each
// episode published in the series, which a receiver that took them down when
// the series was hidden reads as their return. Each publication is recorded as
// applied in the transaction that does all of it, so a run that was down over
// one, or failed part way through it, catches up on its next pass.
//
// A suspended tenant's publications are applied when their instant passes all
// the same, as the rest of its schedule is carried out: the fan-out of each
// announcement files it in the followers' inboxes, where it is once the
// tenant is resumed, and only the push and the mail it queues are dropped, as
// every message to a suspended tenant is. [outbox.Registry.Register] says why
// the fan-out is not one of them.
//
// The search index needs no pass for the series: its document carries its
// published_at, and the search filters on it at the moment it is asked. The
// latest episode a document carries is another matter, so the runner queues
// the series' sync for the new dates.
package seriespublications

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/publira/publira/server/internal/catalogindex"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

var tracer = otel.Tracer("github.com/publira/publira/server/internal/seriespublications")

// Runner applies every series publication whose instant has passed.
type Runner struct {
	// tickerjobs.New checks db with dbroles.RequireEveryTenant before scheduling
	// this runner because the listing spans every tenant.
	db     *sql.DB
	reval  revalidate.Recorder
	logger *slog.Logger
}

// New constructs a runner over db. reval is never a nil interface: with
// revalidation turned off it is a nil *revalidate.Requester, which records
// nothing.
func New(db *sql.DB, reval revalidate.Recorder, logger *slog.Logger) *Runner {
	if logger == nil {
		logger = slog.Default()
	}
	return &Runner{db: db, reval: reval, logger: logger}
}

// RevalidateTags names what a tenant's public site caches the answers a series
// publication changes under. Every cached series list — the top page's modules,
// the series list, a label's, a genre's and a tag's, the search, and the
// sitemap — carries the series list tag; every creator page carries the
// creators tag; and the series' own page, held while the series was not found,
// carries both the series detail tag and the series' own.
func RevalidateTags(tenantID uuid.UUID, seriesPublicID string) []string {
	return []string{
		fmt.Sprintf("tenant:%s:series:list", tenantID.String()),
		fmt.Sprintf("tenant:%s:series:detail", tenantID.String()),
		fmt.Sprintf("tenant:%s:creators", tenantID.String()),
		fmt.Sprintf("tenant:%s:series:%s", tenantID.String(), seriesPublicID),
	}
}

// RunOnce applies every publication that has passed, one at a time.
//
// The cycle runs under one span so the queries it issues hang off a single
// trace instead of arriving as one root span per statement.
func (r *Runner) RunOnce(ctx context.Context) {
	ctx, span := tracer.Start(ctx, "seriespublications.RunOnce")
	defer span.End()

	rows, err := dbmodels.New(r.db).ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list due series publications", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}

	span.SetAttributes(attribute.Int("publira.series_publications.due", len(rows)))
	r.logger.InfoContext(ctx, "found series publications to apply", "count", len(rows))

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		applied, err := r.apply(ctx, row)
		if err != nil {
			// Left unmarked, so the next pass tries it again.
			r.logger.ErrorContext(ctx, "failed to apply a series publication",
				"tenant_id", row.TenantID.String(),
				"series_id", row.PublicID,
				"error", err,
			)
			continue
		}
		if !applied {
			continue
		}
		r.logger.InfoContext(ctx, "applied series publication",
			"tenant_id", row.TenantID.String(),
			"series_id", row.PublicID,
			"series_title", row.Title,
		)
	}
}

// apply marks one publication applied and does everything it owes, in one
// transaction, so none of it outlives the rest: it dates the episodes
// published while the series was not public and queues their announcements,
// then owes the webhooks of every episode published in the series, the sync of
// its search document, and the cache drop, which all read the new dates.
//
// The mark comes first because it holds the series row until the transaction
// ends. A save that hides or reschedules the series cannot land in between and
// be followed by events announcing a return that did not happen, and neither
// the series nor its tenant can be deleted under the rows queued for them.
// apply reports false for a series deleted, hidden, rescheduled, or applied by
// a save after the listing.
//
// The webhooks name the publication by its instant, as a save that takes over
// a publication not yet applied does, so the two owe nothing twice. The
// instant names it apart from any other the job applies too: the job applies
// only an instant that was still ahead when it was saved, and a series given
// the same instant again once it has passed is made public by that save
// instead.
func (r *Runner) apply(ctx context.Context, row dbmodels.ListSeriesPublicationsDueAcrossTenantsRow) (bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return false, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	marked, err := txq.MarkSeriesPublicationRevalidated(ctx, dbmodels.MarkSeriesPublicationRevalidatedParams{
		TenantID:    row.TenantID,
		ID:          row.ID,
		PublishedAt: row.PublishedAt.Time,
	})
	if err != nil {
		return false, fmt.Errorf("mark series publication applied: %w", err)
	}
	if marked == 0 {
		return false, nil
	}
	if _, err := outbox.QueueSeriesPublicationAnnouncements(ctx, txq, row.TenantID, row.ID); err != nil {
		return false, err
	}
	if err := tenantwebhooks.QueueSeriesPublished(ctx, txq, row.TenantID, row.ID, row.PublishedAt.Time); err != nil {
		return false, err
	}
	if err := catalogindex.Queue(ctx, txq, row.TenantID, catalogindex.SeriesRef(row.ID)); err != nil {
		return false, err
	}
	if _, err := r.reval.Record(ctx, txq, row.TenantID, RevalidateTags(row.TenantID, row.PublicID)); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("commit transaction: %w", err)
	}
	return true, nil
}
