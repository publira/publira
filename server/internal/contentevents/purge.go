package contentevents

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/retention"
)

// DefaultChunkSize bounds one DELETE statement. Every chunk is its own
// transaction, so the value trades how long a single statement holds locks and
// how much WAL it writes against how many round trips a full purge costs.
const DefaultChunkSize = 10000

// Purger deletes content_events rows that fell out of their tenant's retention
// period. Its database connection must use a role that reaches every tenant,
// because one run spans every tenant: [dbroles.RequireEveryTenant] refuses any
// other.
type Purger struct {
	db      *sql.DB
	queries *dbmodels.Queries
}

// Options describes one purge run.
type Options struct {
	// Now is the instant each tenant's cutoff is counted back from. Rows with
	// occurred_at before their tenant's cutoff are expired.
	Now time.Time
	// Retention answers each tenant's period.
	Retention retention.Table
	// ChunkSize is the row limit of a single DELETE. Zero means DefaultChunkSize.
	ChunkSize int
	// DryRun counts the expired rows and deletes nothing.
	DryRun bool
}

// Result describes what one purge run did. Every count covers the tenants the
// run actually finished: each chunk commits on its own, so on an error the
// counts describe the work that survived rather than the work that was tried.
type Result struct {
	// TenantCount is the number of tenants the run drained.
	TenantCount int
	// RowCount is the number of rows deleted, or — in a dry run — the number
	// of rows that would have been deleted.
	RowCount int64
	// ChunkCount is how many DELETE statements ran. Outside a dry run it is
	// at least one per tenant, because every tenant is probed for expired rows.
	ChunkCount int
	// DryRun repeats Options.DryRun so callers can log a single struct.
	DryRun bool
}

func New(db *sql.DB) *Purger {
	if db == nil {
		return &Purger{}
	}
	return &Purger{db: db, queries: dbmodels.New(db)}
}

// Run deletes every content_events row older than its tenant's cutoff, one
// tenant at a time, in chunks of opts.ChunkSize. Each tenant's cutoff is
// recorded in content_event_purges first, which is what LoadCutoffs reads. Each chunk commits on its
// own: a cancelled or timed-out run keeps the chunks it already finished, and
// the next run resumes from there.
//
// One tenant's failure does not stop the others; the run finishes what it can
// and returns every failure together, so the exit status still reports it.
func (p *Purger) Run(ctx context.Context, opts Options) (Result, error) {
	if p == nil || p.db == nil {
		return Result{}, errors.New("content events purge requires a database")
	}
	if opts.Now.IsZero() {
		return Result{}, errors.New("content events purge requires a current time")
	}
	chunkSize := opts.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}
	if err := dbroles.RequireEveryTenant(ctx, p.db, "content events purge"); err != nil {
		return Result{}, err
	}

	tenantIDs, err := p.queries.ListTenantIDs(ctx)
	if err != nil {
		return Result{}, fmt.Errorf("list tenants: %w", err)
	}

	result := Result{DryRun: opts.DryRun}
	var failures []error
	for _, tenantID := range tenantIDs {
		cutoff := opts.Retention.For(tenantID).ContentEventCutoff(opts.Now)
		rows, chunks, err := p.purgeTenant(ctx, tenantID, cutoff, chunkSize, opts.DryRun)
		result.RowCount += rows
		result.ChunkCount += chunks
		if err != nil {
			failures = append(failures, fmt.Errorf("purge content events of tenant %s: %w", tenantID, err))
			// A cancelled context fails every remaining tenant the same way.
			if ctx.Err() != nil {
				break
			}
			continue
		}
		result.TenantCount++
	}
	return result, errors.Join(failures...)
}

// purgeTenant drains one tenant, returning what it managed to delete even when
// a chunk fails: the chunks before it are already committed.
func (p *Purger) purgeTenant(
	ctx context.Context,
	tenantID uuid.UUID,
	cutoff time.Time,
	chunkSize int,
	dryRun bool,
) (rowCount int64, chunkCount int, err error) {
	if dryRun {
		candidates, err := p.queries.CountExpiredContentEvents(ctx, dbmodels.CountExpiredContentEventsParams{
			TenantID: tenantID,
			Cutoff:   cutoff,
		})
		if err != nil {
			return 0, 0, fmt.Errorf("count expired events: %w", err)
		}
		return candidates, 0, nil
	}

	// The mark goes down before the first row does, so no event is ever gone
	// without it saying so. A run that fails part-way leaves a mark that may
	// claim more than it deleted, which costs a rebuild a day it could have
	// read, never one it could not.
	if err := p.queries.RecordContentEventPurge(ctx, dbmodels.RecordContentEventPurgeParams{
		TenantID:     tenantID,
		PurgedBefore: cutoff,
	}); err != nil {
		return 0, 0, fmt.Errorf("record the purge: %w", err)
	}
	for {
		deleted, err := p.queries.DeleteExpiredContentEvents(ctx, dbmodels.DeleteExpiredContentEventsParams{
			TenantID:  tenantID,
			Cutoff:    cutoff,
			ChunkSize: int64(chunkSize),
		})
		if err != nil {
			return rowCount, chunkCount, fmt.Errorf("delete expired events: %w", err)
		}
		rowCount += deleted
		chunkCount++
		// A short chunk means the scan hit the end of the expired range, or
		// skipped rows a concurrent run had locked. Either way this tenant is
		// done; anything left over belongs to the next run.
		if deleted < int64(chunkSize) {
			return rowCount, chunkCount, nil
		}
		if err := ctx.Err(); err != nil {
			return rowCount, chunkCount, err
		}
	}
}
