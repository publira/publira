package contentranking

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/retention"
)

// DefaultPurgeChunkSize bounds one DELETE statement. Every chunk is its own
// transaction, so the value trades how long a single statement holds locks and
// how much WAL it writes against how many round trips a full purge costs. It
// is an order of magnitude below the content_events chunk because a snapshot
// row carries a whole leaderboard in its items array rather than one event.
const DefaultPurgeChunkSize = 1000

// Purger deletes ranking snapshots whose period has fallen out of its tenant's
// retention period. Its database connection must use a role that reaches every
// tenant, because one run spans every tenant: [dbroles.RequireEveryTenant]
// refuses any other.
type Purger struct {
	db      *sql.DB
	queries *dbmodels.Queries
}

// PurgeOptions describes one purge run.
type PurgeOptions struct {
	// Now is the instant each tenant's cutoffs are counted back from.
	Now time.Time
	// Retention answers each tenant's periods.
	Retention retention.Table
	// ChunkSize is the row limit of a single DELETE. Zero means
	// DefaultPurgeChunkSize.
	ChunkSize int
	// DryRun counts the expired snapshots and deletes nothing.
	DryRun bool
}

// retentionCutoffs is the oldest period_end that survives, per ranking key.
// The comparison is exclusive: a snapshot has expired when its period_end is
// before the cutoff of its ranking_key.
//
// period_end rather than computed_at, because re-running an old period is a
// repair and must not buy that period another full period of life. For the
// same reason an AlgorithmVersion bump needs nothing special here: the new
// version starts writing the periods the old one no longer does, so the old
// rows stop being anyone's newest period and age out normally.
//
// A ranking_key that has no entry here is never deleted. Retention is a
// decision about a particular kind of leaderboard, so a key this build does
// not know about is left for the build that does.
func retentionCutoffs(periods retention.Periods, now time.Time) map[string]time.Time {
	return map[string]time.Time{
		DailyRankingKey:  periods.DailyRankingSnapshotCutoff(now),
		WeeklyRankingKey: periods.WeeklyRankingSnapshotCutoff(now),
	}
}

// PurgeResult describes what one purge run did. Every count covers the tenants
// the run actually finished: each chunk commits on its own, so on an error the
// counts describe the work that survived rather than the work that was tried.
type PurgeResult struct {
	// TenantCount is the number of tenants the run drained.
	TenantCount int
	// RowCount is the number of snapshots deleted, or — in a dry run — the
	// number that would have been deleted.
	RowCount int64
	// ChunkCount is how many DELETE statements ran. Outside a dry run it is
	// at least one per tenant, because every tenant is probed for expired
	// snapshots.
	ChunkCount int
	// DryRun repeats PurgeOptions.DryRun so callers can log a single struct.
	DryRun bool
}

func NewPurger(db *sql.DB) *Purger {
	if db == nil {
		return &Purger{}
	}
	return &Purger{db: db, queries: dbmodels.New(db)}
}

// Run deletes every expired ranking snapshot, one tenant at a time, in chunks
// of opts.ChunkSize. Each chunk commits on its own: a cancelled or timed-out
// run keeps the chunks it already finished, and the next run resumes from
// there. Deleting is idempotent — a second run at the same time finds nothing
// left.
//
// The newest period a tenant has for a ranking key, entity type, genre,
// surface, and age rating always survives, whatever the cutoff says. That row is what the
// public site reads, and a tenant whose rebuilds have stopped for longer than
// its retention period would otherwise lose its ranking entirely rather than
// serve a stale one.
//
// One tenant's failure does not stop the others; the run finishes what it can
// and returns every failure together, so the exit status still reports it.
func (p *Purger) Run(ctx context.Context, opts PurgeOptions) (PurgeResult, error) {
	if p == nil || p.db == nil {
		return PurgeResult{}, errors.New("ranking snapshot purge requires a database")
	}
	if opts.Now.IsZero() {
		return PurgeResult{}, errors.New("ranking snapshot purge requires a current time")
	}
	chunkSize := opts.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultPurgeChunkSize
	}
	if err := dbroles.RequireEveryTenant(ctx, p.db, "ranking snapshot purge"); err != nil {
		return PurgeResult{}, err
	}

	tenantIDs, err := p.queries.ListTenantIDs(ctx)
	if err != nil {
		return PurgeResult{}, fmt.Errorf("list tenants: %w", err)
	}

	result := PurgeResult{DryRun: opts.DryRun}
	var failures []error
	for _, tenantID := range tenantIDs {
		rankingKeys, cutoffs := flattenCutoffs(retentionCutoffs(opts.Retention.For(tenantID), opts.Now))
		rows, chunks, err := p.purgeTenant(ctx, tenantID, rankingKeys, cutoffs, chunkSize, opts.DryRun)
		result.RowCount += rows
		result.ChunkCount += chunks
		if err != nil {
			failures = append(failures, fmt.Errorf("purge ranking snapshots of tenant %s: %w", tenantID, err))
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
	rankingKeys []string,
	cutoffs []time.Time,
	chunkSize int,
	dryRun bool,
) (rowCount int64, chunkCount int, err error) {
	if dryRun {
		candidates, err := p.queries.CountExpiredContentRankingSnapshots(ctx, dbmodels.CountExpiredContentRankingSnapshotsParams{
			TenantID:    tenantID,
			RankingKeys: rankingKeys,
			Cutoffs:     cutoffs,
		})
		if err != nil {
			return 0, 0, fmt.Errorf("count expired snapshots: %w", err)
		}
		return candidates, 0, nil
	}

	for {
		deleted, err := p.queries.DeleteExpiredContentRankingSnapshots(ctx, dbmodels.DeleteExpiredContentRankingSnapshotsParams{
			TenantID:    tenantID,
			RankingKeys: rankingKeys,
			Cutoffs:     cutoffs,
			ChunkSize:   int64(chunkSize),
		})
		if err != nil {
			return rowCount, chunkCount, fmt.Errorf("delete expired snapshots: %w", err)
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

// flattenCutoffs turns the per-key retention into the two parallel arrays the
// statement unnests. Sorting by ranking key keeps one run's parameters in the
// same order on every chunk, so a plan cached for the first chunk fits the
// rest.
func flattenCutoffs(cutoffs map[string]time.Time) (rankingKeys []string, dates []time.Time) {
	rankingKeys = slices.Sorted(maps.Keys(cutoffs))
	dates = make([]time.Time, 0, len(rankingKeys))
	for _, rankingKey := range rankingKeys {
		dates = append(dates, cutoffs[rankingKey].UTC().Truncate(24*time.Hour))
	}
	return rankingKeys, dates
}
