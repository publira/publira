// Package contentranking turns the daily engagement aggregates into the
// ranking snapshots the public site and the app read, tenant-wide, per age
// rating, and per genre. It owns the score formula for this repository: which signals count,
// how much each is worth, and how quickly an older day fades. Every run
// recomputes a whole period from content_daily_stats, so re-running a day
// replaces its snapshot instead of adding to it. It also owns the retention
// side of the same table: snapshots accumulate one period at a time and are
// dropped on a deadline.
package contentranking

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/tenantday"
	"github.com/publira/publira/server/internal/tenantlock"
)

const (
	// AlgorithmVersion stamps every snapshot this package writes. Bump it
	// whenever the score formula changes — the weights, the recency decay, or
	// the shape of an item — so a reader can tell a snapshot built by this
	// build from one an older build left behind. It is part of the snapshot's
	// unique key, so a bumped version writes alongside the old rows rather
	// than overwriting them.
	AlgorithmVersion = 3

	// DailyRankingKey ranks a single day, WeeklyRankingKey the seven days
	// ending on it. The days are the tenant's own, because the daily stats
	// they are recomputed from are; the weekly ranking therefore never depends
	// on a previous weekly run.
	DailyRankingKey  = "daily"
	WeeklyRankingKey = "weekly"

	// weeklyWindowDays is the length of the weekly window, including its last
	// day. It is fixed rather than configurable because period_start and
	// period_end identify the snapshot: a ten-day window filed under the key
	// "weekly" would describe itself incorrectly.
	weeklyWindowDays = 7

	// DefaultItemLimit bounds how many entities one snapshot carries. The
	// items array is fetched whole by whoever renders the ranking, so the
	// snapshot holds a leaderboard rather than the entire catalogue.
	DefaultItemLimit = 50
)

// The score weights. They are constants rather than settings: a snapshot
// records AlgorithmVersion, not the weights, so two runs that disagreed about
// them would file incomparable rankings under the same version. Changing any
// of these means bumping AlgorithmVersion.
//
// Each content_daily_stats row in a window contributes
//
//	viewWeight × view_count + uniqueViewerWeight × unique_viewer_count
//	+ purchaseWeight × purchase_count + commentWeight × comment_count
//	+ favoriteWeight × favorite_count + ratingWeight × rating_sum
//
// faded by 0.5 ^ (days before the window's last day / recencyHalfLifeDays),
// and an entity's score is the sum over its rows. view_count is soft PV: a
// reader opening a series or episode detail page, reported through
// RecordContentView.
//
// The ordering behind the numbers: paying for an episode is the strongest
// statement a reader makes, writing about it the next strongest, following a
// series after that, and a view the weakest. A distinct viewer counts for more
// than a repeat view, so a title read once by many outranks one refreshed by a
// few. A comment sits above a rating because it costs the reader sentences
// rather than a tap, and below a purchase because it costs them no money.
//
// ratingWeight is per point, because a rating is 1 to 5 with no neutral: it is
// how far a reader took their reaction, not a judgement with a bad end. Nothing
// is subtracted from rating_sum for that reason. A whole rating is therefore
// worth ratingWeight * maxRatingScore, the same 8 as a follow, which places
// both between a comment and a distinct viewer.
const (
	viewWeight          = 1
	uniqueViewerWeight  = 2
	purchaseWeight      = 20
	commentWeight       = 10
	favoriteWeight      = 8
	ratingWeight        = 1.6
	maxRatingScore      = 5
	recencyHalfLifeDays = 3
)

// Aggregator rebuilds content_ranking_snapshots from content_daily_stats. Its
// database connection must use a role that reaches every tenant, because one
// run spans every tenant: [dbroles.RequireEveryTenant] refuses any other.
type Aggregator struct {
	db *sql.DB
}

// Options describes one ranking run.
type Options struct {
	// ReferenceDate is the last calendar day every window covers, read as each
	// tenant's own local date. Zero means every tenant's own yesterday.
	ReferenceDate time.Time
	// ItemLimit bounds the items array of each snapshot. Zero means
	// DefaultItemLimit.
	ItemLimit int32
}

// Result describes one ranking run. Every count covers the tenants the run
// actually finished: each tenant commits on its own, so on an error the counts
// describe the tenants that succeeded rather than the ones that were tried.
type Result struct {
	TenantCount   int
	SnapshotCount int
	ItemCount     int
}

func New(db *sql.DB) *Aggregator {
	return &Aggregator{db: db}
}

// window is one period a run ranks, named by the key it is filed under.
type window struct {
	key  string
	days int
}

// windows, entityTypes, surfaces, and ageRatings together decide how many
// snapshots one tenant gets: each combination is its own row, because a reader
// asks for one period and one kind of entity at a time, and each of the
// tenant's genres adds a series snapshot per window and surface. Every combination is written on
// every run, the empty ones included — an empty leaderboard is the answer that
// a run happened and found nothing, which a missing row cannot say — so a
// silent tenant costs the same rows a busy one does, and purge.go is what
// takes the old periods away again.
var (
	windows     = []window{{key: DailyRankingKey, days: 1}, {key: WeeklyRankingKey, days: weeklyWindowDays}}
	entityTypes = []string{"series", "episode"}
)

// surfaces are the clients a series ranking is cut for, named as series_surfaces
// names them. Each gets its own leaderboard rather than a share of a mixed one:
// cutting a mixed ranking to the item limit first would hand one surface's
// places to series only the other may show. Episode rankings are not read by
// surface and are written once.
var surfaces = []string{"web", "app"}

// ageRatings are the ratings a tenant-wide series ranking is cut for, for the
// same reason as surfaces: filtering a mixed leaderboard at read time would
// leave a rating's page with gaps and a handful of entries. The mixed ranking
// is still written beside them, because the recommendation order ranks the
// whole catalogue. A genre's ranking is all-ages alone.
var ageRatings = []string{ageverification.RatingAll, ageverification.RatingR15, ageverification.RatingR18}

// Run rebuilds every ranking snapshot ending on the reference date, for every
// tenant. Each tenant is its own transaction, so a failure part-way through
// leaves the tenants already ranked with a complete set of snapshots rather
// than a half-written one.
//
// One tenant's failure does not stop the others: a lock timeout on one tenant
// is no reason to leave every tenant after it without the day's snapshots. The
// run finishes what it can and returns every failure together, so the exit
// status still reports the day as failed.
func (a *Aggregator) Run(ctx context.Context, opts Options) (Result, error) {
	if a == nil || a.db == nil {
		return Result{}, errors.New("ranking aggregation requires a database")
	}
	itemLimit := opts.ItemLimit
	if itemLimit <= 0 {
		itemLimit = DefaultItemLimit
	}
	if err := dbroles.RequireEveryTenant(ctx, a.db, "ranking aggregation"); err != nil {
		return Result{}, err
	}

	tenants, err := tenantday.List(ctx, a.db)
	if err != nil {
		return Result{}, fmt.Errorf("list tenants: %w", err)
	}
	now := time.Now()

	var result Result
	var failures []error
	for _, tenant := range tenants {
		referenceDate, err := tenant.Date(opts.ReferenceDate, now)
		if err != nil {
			failures = append(failures, fmt.Errorf("resolve the day of tenant %s: %w", tenant.ID, err))
			continue
		}
		snapshots, items, err := a.rankTenant(ctx, tenant.ID, referenceDate, itemLimit)
		if err != nil {
			failures = append(failures, fmt.Errorf("rank tenant %s at %s: %w", tenant.ID, referenceDate.Format(time.DateOnly), err))
			// A cancelled context fails every remaining tenant the same way,
			// so there is nothing left to salvage by carrying on.
			if ctx.Err() != nil {
				break
			}
			continue
		}
		result.TenantCount++
		result.SnapshotCount += snapshots
		result.ItemCount += items
	}
	return result, errors.Join(failures...)
}

// RunTenant rebuilds every snapshot of one tenant ending on referenceDate, one
// of that tenant's calendar days. It is how a caller that tracks each tenant's
// progress on its own ranks the days one tenant is missing without touching
// the others.
func (a *Aggregator) RunTenant(ctx context.Context, tenantID uuid.UUID, referenceDate time.Time, itemLimit int32) (snapshotCount, itemCount int, err error) {
	if a == nil || a.db == nil {
		return 0, 0, errors.New("ranking aggregation requires a database")
	}
	if itemLimit <= 0 {
		itemLimit = DefaultItemLimit
	}
	if err := dbroles.RequireEveryTenant(ctx, a.db, "ranking aggregation"); err != nil {
		return 0, 0, err
	}
	return a.rankTenant(ctx, tenantID, referenceDate, itemLimit)
}

// rankTenant writes every window, entity type, genre, surface, and age rating
// for one tenant in a single transaction, so a reader never sees the daily ranking of
// this run beside the weekly ranking of the last one, or a genre's ranking of
// this run beside the tenant-wide ranking of the last one.
//
// The window scans behind those snapshots are bounded by the daily rows
// the tenant produced — at most one per entity per day, capped by the size of
// the catalogue — rather than by raw event volume, so they stay small next to
// the aggregate-content-stats run that feeds them. The budget is the day,
// shared with the links of the rebuild chain before and after it; judge one
// run from the elapsed time in its completion log. If a run stops fitting, the
// fix is upstream of the scan — fewer tenants per invocation, or a
// materialised per-entity window rollup — because the item limit bounds only
// what is written, not what is read.
func (a *Aggregator) rankTenant(
	ctx context.Context,
	tenantID uuid.UUID,
	referenceDate time.Time,
	itemLimit int32,
) (snapshotCount, itemCount int, err error) {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback() //nolint:errcheck

	// This lock belongs inside the transaction: it keeps a concurrent run — a
	// manual batch beside the worker's — from rewriting the same tenant's
	// snapshots underneath this one. Its bounded wait turns an overlapping run
	// into a failed run rather than one that waits out the day holding a
	// transaction open.
	if err := tenantlock.Take(ctx, tx, tenantID.String()+":content-ranking"); err != nil {
		return 0, 0, err
	}

	q := dbmodels.New(tx)
	genreIDs, err := q.ListGenreIDsForTenant(ctx, tenantID)
	if err != nil {
		return 0, 0, fmt.Errorf("list genres: %w", err)
	}

	for _, w := range windows {
		periodEnd := referenceDate
		periodStart := periodEnd.AddDate(0, 0, -(w.days - 1))
		requests := make([]snapshotRequest, 0, (1+len(ageRatings)+len(genreIDs))*len(surfaces)+1)
		for _, entityType := range entityTypes {
			if entityType != "series" {
				requests = append(requests, snapshotRequest{entityType: entityType})
				continue
			}
			for _, surface := range surfaces {
				requests = append(requests, snapshotRequest{entityType: entityType, surface: sql.NullString{String: surface, Valid: true}})
				for _, ageRating := range ageRatings {
					requests = append(requests, snapshotRequest{
						entityType: entityType,
						surface:    sql.NullString{String: surface, Valid: true},
						ageRating:  sql.NullString{String: ageRating, Valid: true},
					})
				}
			}
		}
		for _, genreID := range genreIDs {
			for _, surface := range surfaces {
				requests = append(requests, snapshotRequest{
					entityType: "series",
					genreID:    uuid.NullUUID{UUID: genreID, Valid: true},
					surface:    sql.NullString{String: surface, Valid: true},
					ageRating:  sql.NullString{String: ageverification.RatingAll, Valid: true},
				})
			}
		}
		for _, req := range requests {
			req.tenantID = tenantID
			req.rankingKey = w.key
			req.periodStart = periodStart
			req.periodEnd = periodEnd
			req.itemLimit = itemLimit
			items, err := writeSnapshot(ctx, q, req)
			if err != nil {
				return 0, 0, fmt.Errorf("write %s: %w", req, err)
			}
			snapshotCount++
			itemCount += items
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, 0, err
	}
	return snapshotCount, itemCount, nil
}

type snapshotRequest struct {
	tenantID    uuid.UUID
	rankingKey  string
	periodStart time.Time
	periodEnd   time.Time
	entityType  string
	// genreID narrows the snapshot to one genre's series. Null is the
	// tenant-wide ranking.
	genreID uuid.NullUUID
	// surface narrows a series snapshot to the series that surface may show.
	// Null ranks every entity, which only an episode ranking does.
	surface sql.NullString
	// ageRating narrows a series snapshot to the series carrying that rating.
	// Null ranks every rating together.
	ageRating sql.NullString
	itemLimit int32
}

func (r snapshotRequest) String() string {
	name := fmt.Sprintf("%s %s snapshot", r.rankingKey, r.entityType)
	if r.ageRating.Valid {
		name = fmt.Sprintf("%s %s", r.ageRating.String, name)
	}
	if r.surface.Valid {
		name = fmt.Sprintf("%s %s", r.surface.String, name)
	}
	if r.genreID.Valid {
		name = fmt.Sprintf("%s of genre %s", name, r.genreID.UUID)
	}
	return name
}

// writeSnapshot replaces one snapshot and reports how many items it holds.
func writeSnapshot(ctx context.Context, q *dbmodels.Queries, req snapshotRequest) (int, error) {
	rankable, err := q.CountRankableContentDailyStats(ctx, dbmodels.CountRankableContentDailyStatsParams{
		TenantID:    req.tenantID,
		PeriodStart: req.periodStart,
		PeriodEnd:   req.periodEnd,
		EntityType:  req.entityType,
		GenreID:     req.genreID,
		Surface:     req.surface,
		AgeRating:   req.ageRating,
	})
	if err != nil {
		return 0, fmt.Errorf("count rankable stats: %w", err)
	}

	items, err := q.RebuildContentRankingSnapshot(ctx, dbmodels.RebuildContentRankingSnapshotParams{
		TenantID:            req.tenantID,
		RankingKey:          req.rankingKey,
		PeriodStart:         req.periodStart,
		PeriodEnd:           req.periodEnd,
		EntityType:          req.entityType,
		GenreID:             req.genreID,
		Surface:             req.surface,
		AgeRating:           req.ageRating,
		ItemLimit:           req.itemLimit,
		AlgorithmVersion:    AlgorithmVersion,
		ViewWeight:          viewWeight,
		UniqueViewerWeight:  uniqueViewerWeight,
		PurchaseWeight:      purchaseWeight,
		CommentWeight:       commentWeight,
		FavoriteWeight:      favoriteWeight,
		RatingWeight:        ratingWeight,
		RecencyHalfLifeDays: recencyHalfLifeDays,
	})
	if err != nil {
		return 0, fmt.Errorf("upsert snapshot: %w", err)
	}

	// Every rankable row scores above zero, so an empty ranking built from one
	// is a failed read rather than an unpopular period. Failing here rolls the
	// transaction back before it can replace a good snapshot with an empty one.
	if rankable > 0 && items == 0 {
		return 0, fmt.Errorf("ranking produced no items from %d rankable daily stats rows", rankable)
	}
	return int(items), nil
}
