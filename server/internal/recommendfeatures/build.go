// Package recommendfeatures builds the daily user and item feature snapshots
// that online recommendation reads. Both tables are snapshots, not ledgers:
// every run replaces one tenant's rows with what the trailing window says
// today, so a subject that stopped producing signal loses its row instead of
// keeping a stale one.
package recommendfeatures

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/readreplica"
	"github.com/publira/publira/server/internal/tenantday"
	"github.com/publira/publira/server/internal/tenantlock"
)

const (
	// DefaultWindowDays is the trailing window, in days, that both feature
	// sets summarise. Four weeks keeps weekly reading rhythms intact.
	// retention.MinContentEventDays keeps every content-event period long
	// enough that the purge never takes an event this window still reads.
	DefaultWindowDays = 28

	// DefaultTopSeriesLimit bounds the per-user affinity list. That list is
	// what online inference reads to pick candidates, so it is capped to keep
	// one user's features small enough to fetch on a request path.
	DefaultTopSeriesLimit = 10

	// FeatureVersion stamps every row this package writes. Bump it whenever
	// the shape or the meaning of a field changes, so a reader can tell a
	// freshly built row from one an older build left behind.
	FeatureVersion = 2
)

// Builder rebuilds user_recommend_features and item_recommend_features. Its
// database connection must use a role that reaches every tenant, because one
// run spans every tenant: [dbroles.RequireEveryTenant] refuses any other.
type Builder struct {
	db *sql.DB
	// pools reads the events the user snapshot is built from on its replica
	// once it has caught up, and on db when it has none or it has not.
	pools readreplica.Pools
}

// Options describes one build run.
type Options struct {
	// ReferenceDate is the last calendar day the window covers, read as each
	// tenant's own local date. Zero means every tenant's own yesterday.
	ReferenceDate time.Time
	// WindowDays is the length of the trailing window, ending on
	// ReferenceDate and including it. Zero means DefaultWindowDays.
	WindowDays int32
	// TopSeriesLimit bounds the per-user affinity list. Zero means
	// DefaultTopSeriesLimit.
	TopSeriesLimit int32
}

// Result describes one build run. Every count covers the tenants the run
// actually finished: each tenant commits on its own, so on an error the counts
// describe the work that survived rather than the work that was planned.
type Result struct {
	TenantCount  int
	UserRowCount int64
	ItemRowCount int64
}

func New(db *sql.DB) *Builder {
	return NewReplicated(readreplica.Pools{Primary: db})
}

// NewReplicated constructs a Builder that writes on pools.Primary and reads
// each tenant's window of content_events on pools.Replica, once the replica has
// replayed everything the primary had committed when that tenant's build began
// ([readreplica.Pools.CaughtUp]). The item snapshot is read from
// content_daily_stats, which the chain wrote on the primary moments before and
// which holds a row per title and day rather than one per view, so it is read
// in the build's own transaction either way.
func NewReplicated(pools readreplica.Pools) *Builder {
	return &Builder{db: pools.Primary, pools: pools}
}

// Run replaces both feature snapshots for every tenant. Each tenant is its own
// transaction, so a failure part-way through leaves the tenants already built
// with a complete snapshot rather than a half-written one.
//
// One tenant's failure does not stop the others: a lock timeout on one tenant
// is no reason to leave every tenant after it serving a snapshot a day older.
// The run finishes what it can and returns every failure together, so the exit
// status still reports the build as failed.
//
// A cancelled context is the one failure that does stop the run: every tenant
// left would fail for that same reason, so the loop ends at the tenant that
// hit it rather than working through the rest.
func (b *Builder) Run(ctx context.Context, opts Options) (Result, error) {
	if b == nil || b.db == nil {
		return Result{}, errors.New("recommend feature build requires a database")
	}
	windowDays := opts.WindowDays
	if windowDays <= 0 {
		windowDays = DefaultWindowDays
	}
	topSeriesLimit := opts.TopSeriesLimit
	if topSeriesLimit <= 0 {
		topSeriesLimit = DefaultTopSeriesLimit
	}
	if err := dbroles.RequireEveryTenant(ctx, b.db, "recommend feature build"); err != nil {
		return Result{}, err
	}

	tenants, err := tenantday.List(ctx, b.db)
	if err != nil {
		return Result{}, fmt.Errorf("list tenants: %w", err)
	}
	now := time.Now()

	var result Result
	var failures []error
	for _, tenant := range tenants {
		date, err := tenant.Date(opts.ReferenceDate, now)
		if err != nil {
			failures = append(failures, fmt.Errorf("resolve the day of tenant %s: %w", tenant.ID, err))
			continue
		}
		userRows, itemRows, err := b.buildTenant(ctx, tenant, date, windowDays, topSeriesLimit)
		if err != nil {
			failures = append(failures, fmt.Errorf("build features for tenant %s at %s: %w", tenant.ID, date.Format(time.DateOnly), err))
			// A cancelled context fails every remaining tenant the same way,
			// so there is nothing left to salvage by carrying on.
			if ctx.Err() != nil {
				break
			}
			continue
		}
		result.TenantCount++
		result.UserRowCount += userRows
		result.ItemRowCount += itemRows
	}
	return result, errors.Join(failures...)
}

// RunTenant replaces both feature snapshots of one tenant with the window
// ending on referenceDate, one of that tenant's calendar days. It is how a
// caller that tracks each tenant's progress on its own builds one tenant
// without touching the others.
func (b *Builder) RunTenant(ctx context.Context, tenant tenantday.Tenant, referenceDate time.Time, windowDays int32) (userRows, itemRows int64, err error) {
	if b == nil || b.db == nil {
		return 0, 0, errors.New("recommend feature build requires a database")
	}
	if windowDays <= 0 {
		windowDays = DefaultWindowDays
	}
	if err := dbroles.RequireEveryTenant(ctx, b.db, "recommend feature build"); err != nil {
		return 0, 0, err
	}
	return b.buildTenant(ctx, tenant, referenceDate, windowDays, DefaultTopSeriesLimit)
}

func (b *Builder) buildTenant(
	ctx context.Context,
	tenant tenantday.Tenant,
	referenceDate time.Time,
	windowDays, topSeriesLimit int32,
) (userRows, itemRows int64, err error) {
	tenantID := tenant.ID
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback() //nolint:errcheck

	// This lock belongs inside the transaction: it protects the delete/insert
	// replacement from a concurrent run for the same tenant. Its
	// bounded wait turns an overlapping run into a failed run rather than one
	// that waits out the day holding a transaction open.
	if err := tenantlock.Take(ctx, tx, tenantID.String()+":recommend-features"); err != nil {
		return 0, 0, err
	}

	// The replica's connection is taken after the lock, so its position is no
	// earlier than the one a build on the primary would read from. The
	// position is read in tx, which borrows no further primary connection.
	replica, err := b.pools.CaughtUp(ctx, tx)
	if err != nil {
		return 0, 0, err
	}
	q := dbmodels.New(tx)
	reads := q
	if replica != nil {
		defer replica.Close() //nolint:errcheck
		reads = dbmodels.New(replica)
	}

	sources, err := reads.CountRecommendFeatureSources(ctx, dbmodels.CountRecommendFeatureSourcesParams{
		TenantID:      tenantID,
		ReferenceDate: referenceDate,
		WindowDays:    windowDays,
		TimeZone:      tenant.TimeZone,
	})
	if err != nil {
		return 0, 0, fmt.Errorf("count feature sources: %w", err)
	}

	if err := q.DeleteItemRecommendFeatures(ctx, tenantID); err != nil {
		return 0, 0, fmt.Errorf("rebuild item features: delete previous snapshot: %w", err)
	}
	itemRows, err = q.RebuildItemRecommendFeatures(ctx, dbmodels.RebuildItemRecommendFeaturesParams{
		TenantID:       tenantID,
		ReferenceDate:  referenceDate,
		WindowDays:     windowDays,
		FeatureVersion: FeatureVersion,
	})
	if err != nil {
		return 0, 0, fmt.Errorf("rebuild item features: insert rebuilt snapshot: %w", err)
	}
	if err := q.DeleteUserRecommendFeatures(ctx, tenantID); err != nil {
		return 0, 0, fmt.Errorf("rebuild user features: delete previous snapshot: %w", err)
	}
	userRows, err = writeUserSnapshot(ctx, q, replica, tenant, referenceDate, windowDays, topSeriesLimit)
	if err != nil {
		return 0, 0, fmt.Errorf("rebuild user features: insert rebuilt snapshot: %w", err)
	}

	// A source row must yield at least one feature row. This catches an
	// accidental empty read before the transaction commits the deletion of a
	// good prior snapshot.
	if sources.DailyStats > 0 && itemRows == 0 {
		return 0, 0, fmt.Errorf("item features produced no rows from %d daily stats rows", sources.DailyStats)
	}
	if sources.IdentifiedEvents > 0 && userRows == 0 {
		return 0, 0, fmt.Errorf("user features produced no rows from %d identified events", sources.IdentifiedEvents)
	}

	if err := tx.Commit(); err != nil {
		return 0, 0, err
	}
	return userRows, itemRows, nil
}

// writeUserSnapshot writes one tenant's user snapshot through q. Without a
// replica it is read and written by one statement; with one, it is read on the
// replica and copied. That read goes through [readreplica.Copy] rather than the
// query's own method, which would hold every reader's features in memory at
// once.
func writeUserSnapshot(
	ctx context.Context,
	q *dbmodels.Queries,
	replica *sql.Conn,
	tenant tenantday.Tenant,
	referenceDate time.Time,
	windowDays, topSeriesLimit int32,
) (int64, error) {
	if replica == nil {
		return q.RebuildUserRecommendFeatures(ctx, dbmodels.RebuildUserRecommendFeaturesParams{
			TenantID:       tenant.ID,
			ReferenceDate:  referenceDate,
			WindowDays:     windowDays,
			TopSeriesLimit: topSeriesLimit,
			TimeZone:       tenant.TimeZone,
			FeatureVersion: FeatureVersion,
		})
	}
	rows, err := replica.QueryContext(ctx, dbmodels.ReadRebuiltUserRecommendFeatures,
		referenceDate, windowDays, tenant.ID, tenant.TimeZone, topSeriesLimit)
	if err != nil {
		return 0, fmt.Errorf("read on the replica: %w", err)
	}
	return readreplica.Copy(rows, func(batch json.RawMessage) (int64, error) {
		return q.InsertCopiedUserRecommendFeatures(ctx, dbmodels.InsertCopiedUserRecommendFeaturesParams{
			TenantID:       tenant.ID,
			FeatureVersion: FeatureVersion,
			Rows:           batch,
		})
	})
}
