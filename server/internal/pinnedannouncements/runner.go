// Package pinnedannouncements takes down the banners whose pinned window has
// passed.
//
// The read behind a banner already compares NOW() against the stored instant,
// so the API answers correctly the moment a window closes. What does not follow
// on its own is what a site cached — the band stays above every page until
// something drops the tag it is held under. Clearing the flag is what makes a
// boundary stop being due, so a run that was down over one still catches up on
// its next pass instead of leaving the banner there.
package pinnedannouncements

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/revalidate"
)

var tracer = otel.Tracer("github.com/publira/publira/server/internal/pinnedannouncements")

// Runner clears every pinned window that has closed.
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

// RevalidateTags names what a tenant's site caches its banner under. It is a
// tag of its own rather than the announcements list's, because a window that
// closes says nothing about the list and would otherwise rebuild every reader's
// inbox with it. The console drops the same tag when it pins or unpins one.
func RevalidateTags(tenantID uuid.UUID) []string {
	return []string{fmt.Sprintf("tenant:%s:announcements:pinned", tenantID.String())}
}

// RunOnce clears every window that has closed, one at a time.
//
// The cycle runs under one span so the queries it issues hang off a single
// trace instead of arriving as one root span per statement.
func (r *Runner) RunOnce(ctx context.Context) {
	ctx, span := tracer.Start(ctx, "pinnedannouncements.RunOnce")
	defer span.End()

	rows, err := dbmodels.New(r.db).ListPinnedAnnouncementsDueAcrossTenants(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list pinned announcements due", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}

	span.SetAttributes(attribute.Int("publira.pinned_announcements.due", len(rows)))
	r.logger.InfoContext(ctx, "found pinned announcements to take down", "count", len(rows))

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		cleared, err := r.takeDown(ctx, row.TenantID, row.ID)
		if err != nil {
			// Left pinned, so the next pass tries it again.
			r.logger.ErrorContext(ctx, "failed to take down a pinned announcement",
				"tenant_id", row.TenantID.String(),
				"announcement_id", row.ID.String(),
				"error", err,
			)
			continue
		}
		if !cleared {
			continue
		}
		r.logger.InfoContext(ctx, "took down a pinned announcement",
			"tenant_id", row.TenantID.String(),
			"announcement_id", row.ID.String(),
		)
	}
}

// takeDown clears one announcement's pin and records the drop it owes, in one
// transaction: a pin cleared without its drop would never be retried, and the
// site would keep showing the banner, while a drop recorded without the clear
// would be recorded again on every pass. It reports false for an announcement
// the console deleted, unpinned, or gave a later end after the listing: the
// clear waits on the console's lock and then finds no closed window.
func (r *Runner) takeDown(ctx context.Context, tenantID, announcementID uuid.UUID) (bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return false, fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	cleared, err := txq.ClearAnnouncementPin(ctx, dbmodels.ClearAnnouncementPinParams{TenantID: tenantID, ID: announcementID})
	if err != nil {
		return false, fmt.Errorf("clear announcement pin: %w", err)
	}
	if cleared == 0 {
		return false, nil
	}
	if _, err := r.reval.Record(ctx, txq, tenantID, RevalidateTags(tenantID)); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("commit transaction: %w", err)
	}
	return true, nil
}
