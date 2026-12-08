// Package contentstats rebuilds the daily engagement aggregates used by
// rankings and the console's reports. It deliberately reads every source of
// truth for one day and replaces that tenant's snapshot in a single
// transaction.
package contentstats

import (
	"context"
	"database/sql"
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

// New constructs an Aggregator backed by db.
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
		rows, err := a.aggregateTenant(ctx, tenant, date)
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
	return a.aggregateTenant(ctx, tenant, statDate.Format(time.DateOnly))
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

func (a *Aggregator) aggregateTenant(ctx context.Context, tenant tenantday.Tenant, statDate string) (int64, error) {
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
	if err := tenantlock.Take(ctx, tx, tenantID.String()+":"+statDate); err != nil {
		return 0, err
	}

	// The replica's connection is taken after the lock, so its position is no
	// earlier than the one a rebuild on the primary would read from. The
	// position is read in tx, which borrows no further primary connection.
	replica, err := a.pools.CaughtUp(ctx, tx)
	if err != nil {
		return 0, err
	}
	var reads querier = tx
	if replica != nil {
		defer replica.Close() //nolint:errcheck
		reads = replica
	}

	sources, err := countSources(ctx, reads, tenantID, statDate, tenant.TimeZone)
	if err != nil {
		return 0, fmt.Errorf("count aggregate sources: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		DELETE FROM content_daily_stats
		WHERE tenant_id = $1 AND stat_date = $2::date
	`, tenantID, statDate); err != nil {
		return 0, fmt.Errorf("delete previous stats: %w", err)
	}

	rowCount, err := insertRebuilt(ctx, tx, replica, dailyStatsStatements, tenantID, statDate, tenant.TimeZone)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt stats: %w", err)
	}
	// A source row must yield at least one non-zero aggregate row. This catches
	// accidental empty reads before the transaction deletes good prior stats.
	if sources.total() > 0 && rowCount == 0 {
		return 0, fmt.Errorf("aggregate produced no rows from %d source rows", sources.total())
	}

	if _, err := tx.ExecContext(ctx, upsertRatingTotalsSQL, tenantID); err != nil {
		return 0, fmt.Errorf("store rebuilt rating totals: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		DELETE FROM reader_daily_activity
		WHERE tenant_id = $1 AND stat_date = $2::date
	`, tenantID, statDate); err != nil {
		return 0, fmt.Errorf("delete previous reader activity: %w", err)
	}
	activityCount, err := insertRebuilt(ctx, tx, replica, readerActivityStatements, tenantID, statDate, tenant.TimeZone)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt reader activity: %w", err)
	}
	// Every member's view, completed read, or purchase names a series, so the
	// same check holds here on its own.
	if sources.memberActivity > 0 && activityCount == 0 {
		return 0, fmt.Errorf("reader activity produced no rows from %d member events", sources.memberActivity)
	}

	if _, err := tx.ExecContext(ctx, `
		DELETE FROM episode_page_reach_stats
		WHERE tenant_id = $1 AND stat_date = $2::date
	`, tenantID, statDate); err != nil {
		return 0, fmt.Errorf("delete previous page reach: %w", err)
	}
	reachCount, err := insertRebuilt(ctx, tx, replica, pageReachStatements, tenantID, statDate, tenant.TimeZone)
	if err != nil {
		return 0, fmt.Errorf("insert rebuilt page reach: %w", err)
	}
	// Every position moved during the day reaches at least its episode's
	// first page, so the same check holds here on its own.
	if sources.positions > 0 && reachCount == 0 {
		return 0, fmt.Errorf("page reach produced no rows from %d reading positions", sources.positions)
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return rowCount + activityCount + reachCount, nil
}

// querier is where a day's sources are read: the rebuild's own transaction, or
// a connection on the replica.
type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// rebuildStatements are the three forms of one table's rebuild of a tenant
// day: read and written in one statement on the primary, read on the replica
// one JSON object per row, and that read written as one batch.
type rebuildStatements struct {
	insert       string
	selectRows   string
	insertCopied string
}

var (
	dailyStatsStatements     = rebuildStatements{insert: insertStatsSQL, selectRows: selectStatsSQL, insertCopied: insertCopiedStatsSQL}
	readerActivityStatements = rebuildStatements{insert: insertActivitySQL, selectRows: selectActivitySQL, insertCopied: insertCopiedActivitySQL}
	pageReachStatements      = rebuildStatements{insert: insertPageReachSQL, selectRows: selectPageReachSQL, insertCopied: insertCopiedPageReachSQL}
)

// insertRebuilt writes the rebuilt rows of one tenant's day in tx. Without a
// replica they are read and written by one statement; with one, they are read
// on the replica and copied into tx.
func insertRebuilt(ctx context.Context, tx *sql.Tx, replica *sql.Conn, statements rebuildStatements, tenantID uuid.UUID, statDate, timeZone string) (int64, error) {
	if replica == nil {
		inserted, err := tx.ExecContext(ctx, statements.insert, tenantID, statDate, timeZone)
		if err != nil {
			return 0, err
		}
		return inserted.RowsAffected()
	}
	rows, err := replica.QueryContext(ctx, statements.selectRows, tenantID, statDate, timeZone)
	if err != nil {
		return 0, fmt.Errorf("read on the replica: %w", err)
	}
	return readreplica.Copy(rows, func(batch string) (int64, error) {
		inserted, err := tx.ExecContext(ctx, statements.insertCopied, tenantID, statDate, batch)
		if err != nil {
			return 0, err
		}
		return inserted.RowsAffected()
	})
}

type sourceCounts struct {
	events    int64
	purchases int64
	comments  int64
	// memberActivity and positions feed reader_daily_activity and
	// episode_page_reach_stats alone, so total leaves them out.
	memberActivity int64
	positions      int64
}

func (s sourceCounts) total() int64 {
	return s.events + s.purchases + s.comments
}

// countSources counts a day's source rows under the conditions the rebuild
// reads them by. A purchase counts only where rebuiltStatsSQL's
// purchases_by_episode reads it: a coin pack, a volume, a series bundle, or a
// tip yields no stats row, so a day holding nothing else would otherwise fail
// the check that a non-empty source produced rows, and stop the tenant's
// catch-up at that day.
func countSources(ctx context.Context, reads querier, tenantID uuid.UUID, statDate, timeZone string) (sourceCounts, error) {
	var counts sourceCounts
	err := reads.QueryRowContext(ctx, `
		SELECT
			(SELECT count(*)
			 FROM content_events
			 WHERE tenant_id = $1
			   AND occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
			   AND occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
			   AND event_type IN ('episode_view', 'series_view', 'episode_complete', 'rating', 'favorite')),
			(SELECT count(*)
			 FROM purchases p
			 JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
			 WHERE p.tenant_id = $1
			   AND p.purchased_at >= ($2::date::timestamp AT TIME ZONE $3::text)
			   AND p.purchased_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
			   AND NOT p.is_test
			   AND p.kind <> 'tip'),
			(SELECT count(*)
			 FROM episode_comments
			 WHERE tenant_id = $1
			   AND status = 'published'
			   AND published_at >= ($2::date::timestamp AT TIME ZONE $3::text)
			   AND published_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)),
			(SELECT count(*)
			 FROM content_events
			 WHERE tenant_id = $1
			   AND occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
			   AND occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
			   AND event_type IN ('episode_view', 'episode_complete', 'purchase')
			   AND user_id IS NOT NULL),
			(SELECT count(*)
			 FROM episode_reading_positions
			 WHERE tenant_id = $1
			   AND updated_at >= ($2::date::timestamp AT TIME ZONE $3::text)
			   AND updated_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text))
	`, tenantID, statDate, timeZone).Scan(&counts.events, &counts.purchases, &counts.comments, &counts.memberActivity, &counts.positions)
	return counts, err
}

// rebuiltStatsSQL reads one tenant's rows for one of its own calendar days
// into kept_stats: $2 is that local date and $3 the zone it is read in, so the
// window is the instants between two local midnights and stays 24 hours only
// where the zone has no offset change that day.
//
// purchase_count comes from the purchases table alone. A purchase is also
// projected into content_events, so counting both sources would double every
// sale; purchases is the one that owns the fact. A test purchase, from a
// store's sandbox or a payment provider's test mode, is left out, since no
// reader paid for it.
//
// comment_count comes from episode_comments for the same reason and one more:
// content_events records that a comment was published and never that it was
// taken down again, so a count built from the events would keep counting a
// comment staff removed. Reading the comment rows instead means a hidden or
// withdrawn comment is gone from the next rebuild of its day, while the row
// this batch already wrote for a past day keeps the day as it stood.
const rebuiltStatsSQL = `
WITH episode_events AS (
	SELECT
		ce.episode_id AS entity_id,
		count(*) FILTER (WHERE ce.event_type = 'episode_view') AS view_count,
		count(DISTINCT ce.actor_key) FILTER (WHERE ce.event_type = 'episode_view') AS unique_viewer_count,
		count(*) FILTER (WHERE ce.event_type = 'episode_view' AND ce.user_id IS NOT NULL) AS member_view_count,
		count(*) FILTER (WHERE ce.event_type = 'episode_complete') AS complete_count,
		count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
		COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum
	FROM content_events ce
	JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
	WHERE ce.tenant_id = $1
		AND ce.occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND ce.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND ce.event_type IN ('episode_view', 'episode_complete', 'rating')
		AND ce.episode_id IS NOT NULL
	GROUP BY ce.episode_id
), purchases_by_episode AS (
	-- A tip names its episode but buys none of it, so it is no purchase here,
	-- and it reaches no ranking through one.
	SELECT p.episode_id AS entity_id, count(*) AS purchase_count
	FROM purchases p
	JOIN episodes e ON e.tenant_id = p.tenant_id AND e.id = p.episode_id
	WHERE p.tenant_id = $1
		AND p.purchased_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND p.purchased_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND NOT p.is_test
		AND p.kind <> 'tip'
	GROUP BY p.episode_id
), published_comments AS (
	SELECT c.episode_id AS entity_id, count(*) AS comment_count
	FROM episode_comments c
	WHERE c.tenant_id = $1
		AND c.status = 'published'
		AND c.published_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND c.published_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
	GROUP BY c.episode_id
), episode_entities AS (
	SELECT entity_id FROM episode_events
	UNION
	SELECT entity_id FROM purchases_by_episode
	UNION
	SELECT entity_id FROM published_comments
), episode_stats AS (
	SELECT
		ep.entity_id,
		COALESCE(ee.view_count, 0) AS view_count,
		COALESCE(ee.unique_viewer_count, 0) AS unique_viewer_count,
		COALESCE(ee.member_view_count, 0) AS member_view_count,
		COALESCE(pe.purchase_count, 0) AS purchase_count,
		COALESCE(ee.complete_count, 0) AS complete_count,
		COALESCE(ee.rating_count, 0) AS rating_count,
		COALESCE(ee.rating_sum, 0) AS rating_sum,
		COALESCE(pc.comment_count, 0) AS comment_count
	FROM episode_entities ep
	LEFT JOIN episode_events ee ON ee.entity_id = ep.entity_id
	LEFT JOIN purchases_by_episode pe ON pe.entity_id = ep.entity_id
	LEFT JOIN published_comments pc ON pc.entity_id = ep.entity_id
), series_direct_stats AS (
	SELECT
		ce.series_id AS entity_id,
		count(*) FILTER (WHERE ce.event_type = 'series_view') AS view_count,
		count(*) FILTER (WHERE ce.event_type = 'rating') AS rating_count,
		COALESCE(sum(ce.rating_score) FILTER (WHERE ce.event_type = 'rating'), 0) AS rating_sum,
		count(*) FILTER (WHERE ce.event_type = 'favorite') AS favorite_count
	FROM content_events ce
	WHERE ce.tenant_id = $1
		AND ce.occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND ce.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND (
			ce.event_type IN ('series_view', 'favorite')
			OR (ce.event_type = 'rating' AND ce.episode_id IS NULL)
		)
	GROUP BY ce.series_id
), series_episode_rollup AS (
	SELECT
		e.series_id AS entity_id,
		sum(es.view_count) AS view_count,
		sum(es.member_view_count) AS member_view_count,
		sum(es.purchase_count) AS purchase_count,
		sum(es.complete_count) AS complete_count,
		sum(es.rating_count) AS rating_count,
		sum(es.rating_sum) AS rating_sum,
		sum(es.comment_count) AS comment_count
	FROM episode_stats es
	JOIN episodes e ON e.id = es.entity_id AND e.tenant_id = $1
	GROUP BY e.series_id
), series_viewers AS (
	SELECT e.series_id AS entity_id, ce.actor_key
	FROM content_events ce
	JOIN episodes e ON e.tenant_id = ce.tenant_id AND e.id = ce.episode_id
	WHERE ce.tenant_id = $1
		AND ce.occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND ce.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND ce.event_type = 'episode_view'
	UNION
	SELECT ce.series_id AS entity_id, ce.actor_key
	FROM content_events ce
	WHERE ce.tenant_id = $1
		AND ce.occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND ce.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND ce.event_type = 'series_view'
), series_viewer_counts AS (
	SELECT entity_id, count(*) AS unique_viewer_count
	FROM series_viewers
	GROUP BY entity_id
), series_entities AS (
	SELECT entity_id FROM series_direct_stats
	UNION
	SELECT entity_id FROM series_episode_rollup
	UNION
	SELECT entity_id FROM series_viewer_counts
), rebuilt_stats AS (
	SELECT
		'episode'::text AS entity_type,
		entity_id,
		view_count,
		unique_viewer_count,
		member_view_count,
		purchase_count,
		complete_count,
		rating_count,
		rating_sum,
		0::bigint AS favorite_count,
		comment_count
	FROM episode_stats
	UNION ALL
	SELECT
		'series'::text AS entity_type,
		se.entity_id,
		COALESCE(sd.view_count, 0) + COALESCE(sr.view_count, 0) AS view_count,
		COALESCE(sv.unique_viewer_count, 0) AS unique_viewer_count,
		COALESCE(sr.member_view_count, 0) AS member_view_count,
		COALESCE(sr.purchase_count, 0) AS purchase_count,
		COALESCE(sr.complete_count, 0) AS complete_count,
		COALESCE(sd.rating_count, 0) + COALESCE(sr.rating_count, 0) AS rating_count,
		COALESCE(sd.rating_sum, 0) + COALESCE(sr.rating_sum, 0) AS rating_sum,
		COALESCE(sd.favorite_count, 0) AS favorite_count,
		COALESCE(sr.comment_count, 0) AS comment_count
	FROM series_entities se
	LEFT JOIN series_direct_stats sd ON sd.entity_id = se.entity_id
	LEFT JOIN series_episode_rollup sr ON sr.entity_id = se.entity_id
	LEFT JOIN series_viewer_counts sv ON sv.entity_id = se.entity_id
), kept_stats AS (
	SELECT *
	FROM rebuilt_stats
	WHERE view_count > 0
		OR unique_viewer_count > 0
		OR member_view_count > 0
		OR purchase_count > 0
		OR complete_count > 0
		OR rating_count > 0
		OR rating_sum > 0
		OR favorite_count > 0
		OR comment_count > 0
)
`

// insertStatsSQL reads and writes one tenant's day in one statement, on the
// primary.
const insertStatsSQL = rebuiltStatsSQL + `
INSERT INTO content_daily_stats (
	id, tenant_id, stat_date, entity_type, entity_id,
	view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
	rating_count, rating_sum, favorite_count, comment_count
)
SELECT
	uuidv7(), $1, $2::date, entity_type, entity_id,
	view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
	rating_count, rating_sum, favorite_count, comment_count
FROM kept_stats
`

// selectStatsSQL reads one tenant's day on the replica, one JSON object per
// row, for insertCopiedStatsSQL to write on the primary.
const selectStatsSQL = rebuiltStatsSQL + `
SELECT to_jsonb(kept_stats) FROM kept_stats
`

// insertCopiedStatsSQL writes a batch selectStatsSQL read, $3, as one tenant's
// rows for its day $2.
const insertCopiedStatsSQL = `
INSERT INTO content_daily_stats (
	id, tenant_id, stat_date, entity_type, entity_id,
	view_count, unique_viewer_count, member_view_count, purchase_count, complete_count,
	rating_count, rating_sum, favorite_count, comment_count
)
SELECT
	uuidv7(), $1, $2::date, r.entity_type, r.entity_id,
	r.view_count, r.unique_viewer_count, r.member_view_count, r.purchase_count, r.complete_count,
	r.rating_count, r.rating_sum, r.favorite_count, r.comment_count
FROM jsonb_to_recordset($3::jsonb) AS r(
	entity_type text,
	entity_id uuid,
	view_count bigint,
	unique_viewer_count bigint,
	member_view_count bigint,
	purchase_count bigint,
	complete_count bigint,
	rating_count bigint,
	rating_sum bigint,
	favorite_count bigint,
	comment_count bigint
)
`

// rebuiltActivitySQL reads into activity the members active during one tenant
// day, with $2 and $3 the day and its zone as in rebuiltStatsSQL: one row for
// each member and series of which they viewed, finished, or bought an episode.
// The day's content events are purged after the tenant's retention period and
// these rows are not, so they are what a cohort is followed by after that.
//
// A purchase is read from its event rather than from purchases, because the
// event names the series, and a purchase without one is never projected.
const rebuiltActivitySQL = `
WITH activity AS (
	SELECT DISTINCT ce.user_id, ce.series_id
	FROM content_events ce
	WHERE ce.tenant_id = $1
		AND ce.occurred_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND ce.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
		AND ce.event_type IN ('episode_view', 'episode_complete', 'purchase')
		AND ce.user_id IS NOT NULL
)
`

// insertActivitySQL reads and writes one tenant's day in one statement, on the
// primary.
const insertActivitySQL = rebuiltActivitySQL + `
INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id)
SELECT $1, $2::date, user_id, series_id
FROM activity
`

// selectActivitySQL reads one tenant's day on the replica, one JSON object per
// row, for insertCopiedActivitySQL to write on the primary.
const selectActivitySQL = rebuiltActivitySQL + `
SELECT to_jsonb(activity) FROM activity
`

// insertCopiedActivitySQL writes a batch selectActivitySQL read, $3, as one
// tenant's rows for its day $2. A member whose account was deleted after the
// replica's read has no user row left to name, so their rows are dropped here
// rather than failing the tenant's day on the foreign key.
const insertCopiedActivitySQL = `
INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id)
SELECT $1, $2::date, r.user_id, r.series_id
FROM jsonb_to_recordset($3::jsonb) AS r(
	user_id uuid,
	series_id uuid
)
WHERE EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = $1 AND u.id = r.user_id)
`

// rebuiltPageReachSQL reads into page_reach how far into each episode the
// readers of one tenant day got, with $2 and $3 the day and its zone as in
// rebuiltStatsSQL. A reader of the day is one whose position was last moved
// during it: the position is rewritten in place and keeps no history, so the
// page it holds is the one the reader stopped at, and a reader who has moved
// again since the day ended is counted on the later day instead.
//
// A reader reached every page up to their position, so a page's reader_count
// is the readers stopped at it or after it. The stops are counted first and
// summed from the furthest page down, rather than every reader being spread
// over every page they passed.
const rebuiltPageReachSQL = `
WITH stops AS (
	SELECT rp.episode_id, rp.page_index, count(*) AS reader_count
	FROM episode_reading_positions rp
	WHERE rp.tenant_id = $1
		AND rp.updated_at >= ($2::date::timestamp AT TIME ZONE $3::text)
		AND rp.updated_at < (($2::date + 1)::timestamp AT TIME ZONE $3::text)
	GROUP BY rp.episode_id, rp.page_index
), furthest AS (
	SELECT episode_id, max(page_index) AS page_index
	FROM stops
	GROUP BY episode_id
), page_reach AS (
	SELECT
		f.episode_id,
		p.page_index,
		(sum(COALESCE(s.reader_count, 0)) OVER (
			PARTITION BY f.episode_id
			ORDER BY p.page_index DESC
		))::bigint AS reader_count
	FROM furthest f
	CROSS JOIN LATERAL generate_series(0, f.page_index) AS p(page_index)
	LEFT JOIN stops s ON s.episode_id = f.episode_id AND s.page_index = p.page_index
)
`

// insertPageReachSQL reads and writes one tenant's day in one statement, on
// the primary.
const insertPageReachSQL = rebuiltPageReachSQL + `
INSERT INTO episode_page_reach_stats (tenant_id, stat_date, episode_id, page_index, reader_count)
SELECT $1, $2::date, episode_id, page_index, reader_count
FROM page_reach
`

// selectPageReachSQL reads one tenant's day on the replica, one JSON object
// per row, for insertCopiedPageReachSQL to write on the primary.
const selectPageReachSQL = rebuiltPageReachSQL + `
SELECT to_jsonb(page_reach) FROM page_reach
`

// insertCopiedPageReachSQL writes a batch selectPageReachSQL read, $3, as one
// tenant's rows for its day $2.
const insertCopiedPageReachSQL = `
INSERT INTO episode_page_reach_stats (tenant_id, stat_date, episode_id, page_index, reader_count)
SELECT $1, $2::date, r.episode_id, r.page_index, r.reader_count
FROM jsonb_to_recordset($3::jsonb) AS r(
	episode_id uuid,
	page_index integer,
	reader_count bigint
)
`

// upsertRatingTotalsSQL restates one tenant's all-time reaction points and
// completed reads, which is the mean a series with few finished reads is rated
// against.
//
// It runs in the same transaction as the day it follows, so the totals never
// describe a day that was rolled back. It re-sums rather than adding the day's
// difference because the day it replaced is already gone by this point, and a
// full sum is also what repairs a total that drifted for any other reason.
//
// The series rows alone: the episode rows hold the same reactions, and the
// series rows are the rollup of them, so counting both would double every
// point and every completed read.
const upsertRatingTotalsSQL = `
INSERT INTO tenant_rating_totals (tenant_id, points, completed_reads, updated_at)
SELECT
	$1,
	COALESCE(sum(cds.rating_sum), 0),
	COALESCE(sum(cds.complete_count), 0),
	now()
FROM content_daily_stats cds
WHERE cds.tenant_id = $1
	AND cds.entity_type = 'series'
ON CONFLICT (tenant_id) DO UPDATE
SET points = EXCLUDED.points,
	completed_reads = EXCLUDED.completed_reads,
	updated_at = EXCLUDED.updated_at
`
