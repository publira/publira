package mailsuppression

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
)

// DeliveryRetention is how long a notification mail's delivery is kept after
// the mail was sent. Reports arrive within days, and past it one that names
// the mail does nothing.
const DeliveryRetention = 30 * 24 * time.Hour

// DefaultPurgeChunkSize bounds one DELETE statement. Every chunk is its own
// transaction, so the value trades how long a single statement holds locks and
// how much WAL it writes against how many round trips a full purge costs.
const DefaultPurgeChunkSize = 5000

// purgeQuerier is the generated set of queries one purge run needs.
type purgeQuerier interface {
	CountNotificationEmailDeliveriesSentBeforeAcrossTenants(ctx context.Context, cutoff time.Time) (int64, error)
	DeleteNotificationEmailDeliveriesSentBeforeAcrossTenants(ctx context.Context, arg dbmodels.DeleteNotificationEmailDeliveriesSentBeforeAcrossTenantsParams) (int64, error)
}

// Purger deletes the deliveries of notification mail sent longer ago than
// [DeliveryRetention]. What a report did to a reader stays on the reader.
//
// Its database connection must use a role that reaches every tenant, because
// one run spans every tenant: [dbroles.RequireEveryTenant] refuses any other.
type Purger struct {
	db      *sql.DB
	queries purgeQuerier
}

// PurgeOptions describes one purge run.
type PurgeOptions struct {
	// Now is the instant the cutoff is counted back from. A mail sent
	// before Now minus [DeliveryRetention] is deleted.
	Now time.Time
	// ChunkSize is the row limit of a single DELETE. Zero means
	// DefaultPurgeChunkSize. It is int32 because it becomes a PostgreSQL
	// LIMIT: a wider type would let a caller wrap into a negative limit that
	// the database rejects.
	ChunkSize int32
	// DryRun counts the deliveries past the cutoff and deletes nothing.
	DryRun bool
}

// PurgeResult describes what one purge run did.
type PurgeResult struct {
	// Cutoff is the exclusive bound the run deleted below.
	Cutoff time.Time
	// RowCount is the number of deliveries deleted, or — in a dry run — the
	// number that would have been.
	RowCount int64
	// ChunkCount is how many DELETE statements ran. Outside a dry run it is at
	// least one, because a run always probes for expired deliveries.
	ChunkCount int
	// DryRun repeats PurgeOptions.DryRun so callers can log a single struct.
	DryRun bool
}

func NewPurger(db *sql.DB) *Purger {
	return &Purger{db: db, queries: dbmodels.New(db)}
}

// Run deletes every delivery sent before opts.Now minus
// [DeliveryRetention], in chunks of opts.ChunkSize. Each chunk commits on its
// own: a cancelled or timed-out run keeps the chunks it already finished, and
// the next run resumes from there.
func (p *Purger) Run(ctx context.Context, opts PurgeOptions) (PurgeResult, error) {
	if p == nil || p.db == nil {
		return PurgeResult{}, errors.New("notification email delivery purge requires a database")
	}
	if opts.Now.IsZero() {
		return PurgeResult{}, errors.New("notification email delivery purge requires a current time")
	}
	chunkSize := opts.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultPurgeChunkSize
	}
	if err := dbroles.RequireEveryTenant(ctx, p.db, "notification email delivery purge"); err != nil {
		return PurgeResult{}, err
	}

	result := PurgeResult{Cutoff: opts.Now.UTC().Add(-DeliveryRetention), DryRun: opts.DryRun}
	if opts.DryRun {
		count, err := p.queries.CountNotificationEmailDeliveriesSentBeforeAcrossTenants(ctx, result.Cutoff)
		if err != nil {
			return PurgeResult{}, fmt.Errorf("count expired notification email deliveries: %w", err)
		}
		result.RowCount = count
		return result, nil
	}
	for {
		deleted, err := p.queries.DeleteNotificationEmailDeliveriesSentBeforeAcrossTenants(ctx, dbmodels.DeleteNotificationEmailDeliveriesSentBeforeAcrossTenantsParams{
			Cutoff:    result.Cutoff,
			ChunkSize: chunkSize,
		})
		if err != nil {
			return result, fmt.Errorf("delete expired notification email deliveries: %w", err)
		}
		result.RowCount += deleted
		result.ChunkCount++
		// A short chunk means the scan reached the end of what is past the
		// cutoff, or skipped deliveries a report had locked. Either way the
		// run is done; anything left over belongs to the next one.
		if deleted < int64(chunkSize) {
			return result, nil
		}
		if err := ctx.Err(); err != nil {
			return result, err
		}
	}
}
