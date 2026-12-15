package outbox

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
)

// EventRetention is how long an event is kept once it is finished: done, or
// given up. A dead one can be requeued for as long, which is time for an
// operator alerted to it to fix what failed it. A done one is kept for
// diagnosis only, and what its payload says about a reader — the address a
// mail went to, what they wrote — is not the outbox's to keep past that.
//
// Deleting a finished event frees its idempotency key, so a producer that
// queues the same key again afterwards queues a second event. A key that
// repeats a payment provider's notification is queued again only when the
// provider redelivers it, within days of the first; the keys that can come
// back at any later time are those outbox_kept_after_finish keeps.
const EventRetention = 30 * 24 * time.Hour

// DefaultPurgeChunkSize bounds one DELETE statement. Every chunk is its own
// transaction, so the value trades how long a single statement holds locks and
// how much WAL it writes against how many round trips a full purge costs.
const DefaultPurgeChunkSize = 1000

// purgeQuerier is the generated set of queries one purge run needs.
type purgeQuerier interface {
	CountFinishedOutboxEventsAcrossTenants(ctx context.Context, cutoff time.Time) (int64, error)
	DeleteFinishedOutboxEventsAcrossTenants(ctx context.Context, arg dbmodels.DeleteFinishedOutboxEventsAcrossTenantsParams) (int64, error)
}

// Purger deletes the events finished longer ago than [EventRetention]. An
// event still owed — pending, or processing — is not its business, whatever
// its age: the worker is still sending it.
//
// Its database connection must use a role that reaches every tenant, because
// one run spans every tenant: [dbroles.RequireEveryTenant] refuses any other.
type Purger struct {
	db      *sql.DB
	queries purgeQuerier
}

// PurgeOptions describes one purge run.
type PurgeOptions struct {
	// Now is the instant the cutoff is counted back from. An event finished
	// before Now minus [EventRetention] is deleted.
	Now time.Time
	// ChunkSize is the row limit of a single DELETE. Zero means
	// DefaultPurgeChunkSize. It is int32 because it becomes a PostgreSQL
	// LIMIT: a wider type would let a caller wrap into a negative limit that
	// the database rejects.
	ChunkSize int32
	// DryRun counts the events past the cutoff and deletes nothing.
	DryRun bool
}

// PurgeResult describes what one purge run did.
type PurgeResult struct {
	// Cutoff is the exclusive bound the run deleted below.
	Cutoff time.Time
	// RowCount is the number of events deleted, or — in a dry run — the
	// number that would have been.
	RowCount int64
	// ChunkCount is how many DELETE statements ran. Outside a dry run it is at
	// least one, because a run always probes for finished events.
	ChunkCount int
	// DryRun repeats PurgeOptions.DryRun so callers can log a single struct.
	DryRun bool
}

// NewPurger constructs a Purger backed by db.
func NewPurger(db *sql.DB) *Purger {
	return &Purger{db: db, queries: dbmodels.New(db)}
}

// Run deletes every event finished before opts.Now minus [EventRetention], in
// chunks of opts.ChunkSize. Each chunk commits on its own: a cancelled or
// timed-out run keeps the chunks it already finished, and the next run resumes
// from there.
func (p *Purger) Run(ctx context.Context, opts PurgeOptions) (PurgeResult, error) {
	if p == nil || p.db == nil {
		return PurgeResult{}, errors.New("outbox event purge requires a database")
	}
	if opts.Now.IsZero() {
		return PurgeResult{}, errors.New("outbox event purge requires a current time")
	}
	chunkSize := opts.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultPurgeChunkSize
	}
	if err := dbroles.RequireEveryTenant(ctx, p.db, "outbox event purge"); err != nil {
		return PurgeResult{}, err
	}

	result := PurgeResult{Cutoff: opts.Now.UTC().Add(-EventRetention), DryRun: opts.DryRun}
	if opts.DryRun {
		count, err := p.queries.CountFinishedOutboxEventsAcrossTenants(ctx, result.Cutoff)
		if err != nil {
			return PurgeResult{}, fmt.Errorf("count finished outbox events: %w", err)
		}
		result.RowCount = count
		return result, nil
	}
	for {
		deleted, err := p.queries.DeleteFinishedOutboxEventsAcrossTenants(ctx, dbmodels.DeleteFinishedOutboxEventsAcrossTenantsParams{
			Cutoff:    result.Cutoff,
			ChunkSize: chunkSize,
		})
		if err != nil {
			return result, fmt.Errorf("delete finished outbox events: %w", err)
		}
		result.RowCount += deleted
		result.ChunkCount++
		// A short chunk means the scan reached the end of what is past the
		// cutoff, or skipped events a requeue had locked. Either way the run
		// is done; anything left over belongs to the next one.
		if deleted < int64(chunkSize) {
			return result, nil
		}
		if err := ctx.Err(); err != nil {
			return result, err
		}
	}
}
