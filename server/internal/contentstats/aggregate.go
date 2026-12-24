// Package contentstats rebuilds the daily engagement aggregates used by
// rankings and the console's reports. It deliberately reads every source of
// truth for one day and replaces that tenant's snapshot in a single
// transaction.
package contentstats

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/contentevents"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/readreplica"
	"github.com/publira/publira/server/internal/tenantday"
	"github.com/publira/publira/server/internal/tenantlock"
)

// Aggregator rebuilds content_daily_stats from content_events, purchases and
// episode_comments, reader_daily_activity from content_events, and
// episode_page_reach_stats from episode_reading_positions. Its database
// connection must use a role that reaches every tenant, because each run reads
// and writes every tenant: [dbroles.RequireEveryTenant] refuses any other.
type Aggregator struct {
	db *sql.DB
	// pools reads a day's sources on its replica once it has caught up, and
	// on db when it has none or it has not.
	pools readreplica.Pools
	now   func() time.Time
}

// Result describes one aggregate run. Every count covers the tenants the run
// actually finished: each tenant commits on its own, so on an error the counts
// describe the tenants that succeeded rather than the ones that were tried.
type Result struct {
	TenantCount int
	// RowCount is the rows written to content_daily_stats,
	// reader_daily_activity, and episode_page_reach_stats together.
	RowCount int64
	// Skipped are the tenants whose day the run left alone because their
	// content events for it may be gone. They count in neither total.
	Skipped []Skipped
}

// Skipped is one tenant a run left alone, and the day it would have rebuilt.
type Skipped struct {
	TenantID uuid.UUID
	StatDate time.Time
}

func New(db *sql.DB) *Aggregator {
	return NewReplicated(readreplica.Pools{Primary: db})
}

// NewReplicated constructs an Aggregator that writes on pools.Primary and reads
// each tenant's day on pools.Replica, once the replica has replayed everything
// the primary had committed when that tenant's rebuild began
// ([readreplica.Pools.CaughtUp]). A day is not closed to writes when it ends —
// a late projection files an episode read on the day the member finished it,
// and staff hide a comment of any day — so a replica that answered from before
// them would rebuild the day without them.
func NewReplicated(pools readreplica.Pools) *Aggregator {
	return &Aggregator{db: pools.Primary, pools: pools, now: time.Now}
}

// Options describes one aggregate run.
type Options struct {
	// StatDate pins the calendar day to rebuild, read as each tenant's own
	// local date. Zero means every tenant's own yesterday, which is a
	// different day for tenants whose zones sit on either side of the run.
	StatDate time.Time
}

// Run replaces the stats for one calendar day for every tenant. A day is the
// tenant's own: content_daily_stats.stat_date covers the instants from that
// tenant's local midnight to the next, the same day the console's date filters
// mean. Each tenant is its own transaction, so a failure part-way through
// leaves the tenants already rebuilt with a complete day rather than a
// half-written one.
//
// One tenant's failure does not stop the others: a lock timeout on one tenant
// is no reason to leave every tenant after it without the day. The run
// finishes what it can and returns every failure together, so the exit status
// still reports the day as failed.
//
// A cancelled context is the one failure that does stop the run: every tenant
// left would fail for that same reason, so the loop ends at the tenant that
// hit it rather than working through the rest.
//
// A tenant whose day is EventsGone is left alone and reported in
// Result.Skipped rather than rebuilt, the way the worker's catch-up passes
// over it. Naming an old date is how such a day gets asked for, and the rows
// already stored for it are the only copy of its views, completed reads,
// ratings, favourites, and active readers left.
func (a *Aggregator) Run(ctx context.Context, opts Options) (Result, error) {
	if a == nil || a.db == nil {
		return Result{}, errors.New("content stats aggregator requires a database")
	}
	if err := dbroles.RequireEveryTenant(ctx, a.db, "content stats aggregation"); err != nil {
		return Result{}, err
	}

	cutoffs, err := contentevents.LoadCutoffs(ctx, dbmodels.New(a.db))
	if err != nil {
		return Result{}, err
	}
	tenants, err := tenantday.List(ctx, a.db)
	if err != nil {
		return Result{}, fmt.Errorf("list tenants: %w", err)
	}
	now := a.now()

	var result Result
	var failures []error
	for _, tenant := range tenants {
		statDate, err := tenant.Date(opts.StatDate, now)
		if err != nil {
			failures = append(failures, fmt.Errorf("resolve the day of tenant %s: %w", tenant.ID, err))
			continue
		}
		lost, err := EventsGone(tenant, statDate, cutoffs.For(tenant.ID, now))
		if err != nil {
			failures = append(failures, fmt.Errorf("resolve the event cutoff of tenant %s: %w", tenant.ID, err))
			continue
		}
		if lost {
			result.Skipped = append(result.Skipped, Skipped{TenantID: tenant.ID, StatDate: statDate})
			continue
		}
		date := statDate.Format(time.DateOnly)
		rows, err := a.aggregateTenant(ctx, tenant, statDate)
		if err != nil {
			failures = append(failures, fmt.Errorf("aggregate tenant %s for %s: %w", tenant.ID, date, err))
			// A cancelled context fails every remaining tenant the same way,
			// so there is nothing left to salvage by carrying on.
			if ctx.Err() != nil {
				break
			}
			continue
		}
		result.TenantCount++
		result.RowCount += rows
	}
	return result, errors.Join(failures...)
}

// RunTenant rebuilds one of tenant's calendar days, statDate, and reports the
// rows it wrote. It is how a caller that tracks each tenant's progress on its
// own rebuilds the days one tenant is missing without touching the others.
// Unlike Run it rebuilds whatever day it is given: that caller already decides
// which days are EventsGone, since it has to record them as passed over.
func (a *Aggregator) RunTenant(ctx context.Context, tenant tenantday.Tenant, statDate time.Time) (int64, error) {
	if a == nil || a.db == nil {
		return 0, errors.New("content stats aggregator requires a database")
	}
	if err := dbroles.RequireEveryTenant(ctx, a.db, "content stats aggregation"); err != nil {
		return 0, err
	}
	return a.aggregateTenant(ctx, tenant, statDate)
}

// EventsGone reports whether statDate, one of tenant's calendar days, began
// before cutoff, the tenant's contentevents.Cutoffs answer. The purge has
// taken, or may take at any moment, the events of the day up to that cutoff,
// so a rebuild would read part of the day or none of it. Purchases and
// comments come from tables of their own and would survive, which is also why
// the rebuild's check that a non-empty source produced rows cannot catch this.
func EventsGone(tenant tenantday.Tenant, statDate, cutoff time.Time) (bool, error) {
	location, err := time.LoadLocation(tenant.TimeZone)
	if err != nil {
		return false, fmt.Errorf("load time zone %q: %w", tenant.TimeZone, err)
	}
	start := time.Date(statDate.Year(), statDate.Month(), statDate.Day(), 0, 0, 0, 0, location)
	return start.Before(cutoff), nil
}

func (a *Aggregator) aggregateTenant(ctx context.Context, tenant tenantday.Tenant, statDate time.Time) (int64, error) {
	tenantID := tenant.ID
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback() //nolint:errcheck

	// This lock belongs inside the transaction: it protects the delete/insert
	// replacement from a concurrent run for the same tenant/day.
	// Its bounded wait turns an overlapping run into a failed run rather than
	// one that waits out the day holding a transaction open.
	if err := tenantlock.Take(ctx, tx, tenantID.String()+":"+statDate.Format(time.DateOnly)); err != nil {
		return 0, err
	}

	// The replica's connection is taken after the lock, so its position is no
	// earlier than the one a rebuild on the primary would read from. The
	// position is read in tx, which borrows no further primary connection.
	replica, err := a.pools.CaughtUp(ctx, tx)
	if err != nil {
		return 0, err
	}
	q := dbmodels.New(tx)
	reads := q
	if replica != nil {
		defer replica.Close() //nolint:errcheck
		reads = dbmodels.New(replica)
	}

	sources, err := reads.CountContentStatsSources(ctx, dbmodels.CountContentStatsSourcesParams{
		TenantID: tenantID,
		StatDate: statDate,
		TimeZone: tenant.TimeZone,
	})
	if err != nil {
		return 0, fmt.Errorf("count aggregate sources: %w", err)
	}

	if err := q.DeleteContentDailyStats(ctx, dbmodels.DeleteContentDailyStatsParams{
		TenantID: tenantID,
		StatDate: statDate,
	}); err != nil {
		return 0, fmt.Errorf("delete previous stats: %w", err)
	}

	rowCount, err := rebuildTable(ctx, replica, dbmodels.ReadRebuiltContentDailyStats, tenant, statDate,
		func() (int64, error) {
			return q.RebuildContentDailyStats(ctx, dbmodels.RebuildContentDailyStatsParams{TenantID: tenantID, StatDate: statDate, TimeZone: tenant.TimeZone})
		},
		func(batch json.RawMessage) (int64, error) {
			return q.InsertCopiedContentDailyStats(ctx, dbmodels.InsertCopiedContentDailyStatsParams{TenantID: tenantID, StatDate: statDate, Rows: batch})
		},
	)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt stats: %w", err)
	}
	// A source row must yield at least one non-zero aggregate row. This catches
	// accidental empty reads before the transaction deletes good prior stats.
	// Member activity and positions feed the other two tables alone.
	sourceRows := sources.Events + sources.Purchases + sources.Comments
	if sourceRows > 0 && rowCount == 0 {
		return 0, fmt.Errorf("aggregate produced no rows from %d source rows", sourceRows)
	}

	if err := q.RebuildTenantRatingTotals(ctx, tenantID); err != nil {
		return 0, fmt.Errorf("store rebuilt rating totals: %w", err)
	}

	if err := q.DeleteReaderDailyActivity(ctx, dbmodels.DeleteReaderDailyActivityParams{
		TenantID: tenantID,
		StatDate: statDate,
	}); err != nil {
		return 0, fmt.Errorf("delete previous reader activity: %w", err)
	}
	activityCount, err := rebuildTable(ctx, replica, dbmodels.ReadRebuiltReaderDailyActivity, tenant, statDate,
		func() (int64, error) {
			return q.RebuildReaderDailyActivity(ctx, dbmodels.RebuildReaderDailyActivityParams{TenantID: tenantID, StatDate: statDate, TimeZone: tenant.TimeZone})
		},
		func(batch json.RawMessage) (int64, error) {
			return q.InsertCopiedReaderDailyActivity(ctx, dbmodels.InsertCopiedReaderDailyActivityParams{TenantID: tenantID, StatDate: statDate, Rows: batch})
		},
	)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt reader activity: %w", err)
	}
	// Every member's view, completed read, or purchase names a series, so the
	// same check holds here on its own.
	if sources.MemberActivity > 0 && activityCount == 0 {
		return 0, fmt.Errorf("reader activity produced no rows from %d member events", sources.MemberActivity)
	}

	if err := q.DeleteEpisodePageReachStats(ctx, dbmodels.DeleteEpisodePageReachStatsParams{
		TenantID: tenantID,
		StatDate: statDate,
	}); err != nil {
		return 0, fmt.Errorf("delete previous page reach: %w", err)
	}
	reachCount, err := rebuildTable(ctx, replica, dbmodels.ReadRebuiltEpisodePageReachStats, tenant, statDate,
		func() (int64, error) {
			return q.RebuildEpisodePageReachStats(ctx, dbmodels.RebuildEpisodePageReachStatsParams{TenantID: tenantID, StatDate: statDate, TimeZone: tenant.TimeZone})
		},
		func(batch json.RawMessage) (int64, error) {
			return q.InsertCopiedEpisodePageReachStats(ctx, dbmodels.InsertCopiedEpisodePageReachStatsParams{TenantID: tenantID, StatDate: statDate, Rows: batch})
		},
	)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt page reach: %w", err)
	}
	// Every position moved during the day reaches at least its episode's
	// first page, so the same check holds here on its own.
	if sources.Positions > 0 && reachCount == 0 {
		return 0, fmt.Errorf("page reach produced no rows from %d reading positions", sources.Positions)
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return rowCount + activityCount + reachCount, nil
}

// rebuildTable writes one table's rebuilt rows of one tenant's day. Without a
// replica, rebuild reads and writes them in one statement on the primary. With
// one, readRebuilt, one of the ReadRebuilt queries, reads them there one JSON
// object per row, and insertCopied writes each batch of them on the primary.
// The read goes through [readreplica.Copy] rather than the query's own method,
// which would hold the whole day in memory at once.
func rebuildTable(
	ctx context.Context,
	replica *sql.Conn,
	readRebuilt string,
	tenant tenantday.Tenant,
	statDate time.Time,
	rebuild func() (int64, error),
	insertCopied func(batch json.RawMessage) (int64, error),
) (int64, error) {
	if replica == nil {
		return rebuild()
	}
	rows, err := replica.QueryContext(ctx, readRebuilt, tenant.ID, tenant.TimeZone, statDate)
	if err != nil {
		return 0, fmt.Errorf("read on the replica: %w", err)
	}
	return readreplica.Copy(rows, insertCopied)
}
