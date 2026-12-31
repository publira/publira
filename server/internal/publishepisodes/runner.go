// Package publishepisodes publishes scheduled episodes and writes follower
// notifications and the tenant's episode.published webhook on success,
// tenant staff notifications for the result, and operator notifications when
// the final attempt fails.
//
// A suspended tenant's episodes are published on schedule all the same, as the
// rest of its schedule is carried out. The followers' notifications are filed
// in the transaction that publishes the episode, so they are in the inboxes
// once the tenant is resumed, and only the push and the mail queued beside
// them are dropped, as every message to a suspended tenant is.
package publishepisodes

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/cenkalti/backoff/v7"
	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"

	"github.com/publira/publira/server/internal/catalogindex"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

const (
	defaultRetryBaseDelay  = 2 * time.Second
	defaultRetryMultiplier = 2
)

// errNoLongerDue reports an episode that stopped being due between the job
// listing it and publishing it: the console published it, took it back to a
// draft, or moved it later. There is nothing to publish or announce, and a
// retry would find the same.
var errNoLongerDue = errors.New("episode is no longer scheduled for a time that has passed")

var tracer = otel.Tracer("github.com/publira/publira/server/internal/publishepisodes")

// Runner lists due scheduled episodes and publishes them with retries.
type Runner struct {
	db         *sql.DB
	queries    *dbmodels.Queries
	reval      revalidate.Recorder
	logger     *slog.Logger
	maxRetries int
	// followerPageSize bounds one recipient query. New sets it to
	// outbox.DefaultFanOutPageSize; a test lowers it to walk several pages without
	// seeding a page's worth of readers.
	followerPageSize int32
	// newBackOff builds the retry schedule of one episode. New sets it to
	// newPublishBackOff; a test replaces it to retry without waiting.
	newBackOff func() backoff.BackOff
	// publish, when set, replaces publishEpisode so tests can force a final failure.
	publish func(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error
	// notify, when set, replaces notifyFollowersOfPublish so tests can force a
	// failure after the listing is marked published and before commit.
	notify func(ctx context.Context, q *dbmodels.Queries, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error
}

type episodePublishFailedPayload struct {
	EpisodeID    string `json:"episode_id"`
	EpisodeTitle string `json:"episode_title"`
	SeriesID     string `json:"series_id"`
	SeriesTitle  string `json:"series_title"`
	TenantID     string `json:"tenant_id"`
	TenantName   string `json:"tenant_name"`
}

// RevalidateTags names what a tenant's public site caches the answers a
// publication changes under, and taking an episode down or moving it to
// another surface changes the same answers. Every cached read of an episode or
// of the series it belongs to carries the series detail tag. Every cached
// series list carries the series list tag, and the lists answer with the
// episode too: the order by latest update sorts on the newest published
// episode, and the free-episode count on each card, and the "Free to read"
// module that selects on it, count the published ones. Neither tag names a
// series, so one pair per tenant answers for every episode published there.
func RevalidateTags(tenantID uuid.UUID) []string {
	return []string{
		fmt.Sprintf("tenant:%s:series:detail", tenantID.String()),
		fmt.Sprintf("tenant:%s:series:list", tenantID.String()),
	}
}

// New constructs a runner over db, and over queries, the querier of db. reval
// is never a nil interface: with revalidation turned off it is a nil
// *revalidate.Requester, which records nothing.
func New(db *sql.DB, queries *dbmodels.Queries, reval revalidate.Recorder, logger *slog.Logger, maxRetries int) *Runner {
	if logger == nil {
		logger = slog.Default()
	}
	if queries == nil {
		queries = dbmodels.New(db)
	}
	if maxRetries < 0 {
		// WithMaxTries takes a uint, where 0 means "keep retrying forever".
		// Clamp here so a negative budget stays a single attempt.
		maxRetries = 0
	}
	return &Runner{
		db:               db,
		queries:          queries,
		reval:            reval,
		logger:           logger,
		maxRetries:       maxRetries,
		followerPageSize: outbox.DefaultFanOutPageSize,
		newBackOff:       newPublishBackOff,
	}
}

// RunOnce publishes every episode that is due now.
//
// The cycle runs under one span so the queries it issues hang off a
// single trace instead of arriving as one root span per statement.
func (r *Runner) RunOnce(ctx context.Context) {
	ctx, span := tracer.Start(ctx, "publishepisodes.RunOnce")
	defer span.End()

	rows, err := r.queries.ListEpisodesReadyToPublishWithTenantInfoAcrossTenants(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list episodes ready to publish", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}

	span.SetAttributes(attribute.Int("publira.episodes.due", len(rows)))
	r.logger.InfoContext(ctx, "found episodes ready to publish", "count", len(rows))

	for _, row := range rows {
		if ctx.Err() != nil {
			return
		}
		r.publishEpisodeWithRetry(ctx, row)
	}
}

func (r *Runner) publishEpisodeWithRetry(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) {
	attempt := 0
	_, err := backoff.Retry(
		ctx,
		func() (struct{}, error) {
			attempt++
			return struct{}{}, r.publishOne(ctx, row)
		},
		backoff.WithBackOff(r.newBackOff()),
		backoff.WithMaxTries(uint(r.maxRetries)+1),
		backoff.WithNotify(func(err error, delay time.Duration) {
			r.logger.WarnContext(ctx, "failed to publish episode",
				"episode_id", row.EpisodeID,
				"tenant_id", row.TenantID.String(),
				"attempt", attempt,
				"error", err,
			)
			r.logger.InfoContext(ctx, "retrying publish",
				"episode_id", row.EpisodeID,
				"attempt", attempt,
				"delay", delay,
			)
		}),
	)
	if errors.Is(err, errNoLongerDue) {
		r.logger.InfoContext(ctx, "episode is no longer due; left as it is",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
		)
		return
	}
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		r.logger.ErrorContext(ctx, "episode publish failed after all retries",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"max_retries", r.maxRetries,
			"error", err,
		)
		r.notifyTenantStaff(ctx, row, outbox.NotificationTypeEpisodePublishFailed)
		r.notifyOperatorsOfPublishFailure(ctx, row)
		return
	}

	r.logger.InfoContext(ctx, "episode published successfully",
		"episode_id", row.EpisodeID,
		"tenant_id", row.TenantID.String(),
	)
	r.notifyTenantStaff(ctx, row, outbox.NotificationTypeEpisodePublished)
}

// newPublishBackOff builds the retry schedule: defaultRetryBaseDelay doubling on
// every further attempt. The library's randomization, interval ceiling, and total
// elapsed limit are left at their defaults.
func newPublishBackOff() backoff.BackOff {
	bo := backoff.NewExponentialBackOff()
	bo.InitialInterval = defaultRetryBaseDelay
	bo.Multiplier = defaultRetryMultiplier
	return bo
}

func (r *Runner) publishOne(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
	if r.publish != nil {
		return r.publish(ctx, row)
	}
	return r.publishEpisode(ctx, row)
}

func (r *Runner) notifyFollowers(ctx context.Context, q *dbmodels.Queries, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
	if r.notify != nil {
		return r.notify(ctx, q, row)
	}
	return r.notifyFollowersOfPublish(ctx, q, row)
}

// notifyFollowersOfPublish tells the followers of the episode inside the
// publishing transaction, so a failure half way leaves neither the
// notifications nor the published listing behind.
func (r *Runner) notifyFollowersOfPublish(ctx context.Context, q *dbmodels.Queries, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
	return outbox.NotifyEpisodeFollowers(ctx, q, outbox.EpisodePublication{
		TenantID:        row.TenantID,
		EpisodeID:       row.EpisodeID,
		EpisodePublicID: row.EpisodePublicID,
		EpisodeTitle:    row.EpisodeTitle,
		SeriesPublicID:  row.SeriesPublicID,
		SeriesTitle:     row.SeriesTitle,
	}, r.followerPageSize)
}

func (r *Runner) notifyTenantStaff(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow, notificationType string) {
	staff, err := r.queries.ListActiveTenantStaffIDs(ctx, row.TenantID)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list tenant staff for publish notification",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"notification_type", notificationType,
			"error", err,
		)
		return
	}

	payload, err := json.Marshal(outbox.EpisodePublishedNotificationBody{
		EpisodeID:    row.EpisodePublicID,
		EpisodeTitle: row.EpisodeTitle,
		SeriesID:     row.SeriesPublicID,
		SeriesTitle:  row.SeriesTitle,
	})
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to encode publish notification payload",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"notification_type", notificationType,
			"error", err,
		)
		return
	}

	category, err := outbox.NotificationCategoryFor(notificationType, outbox.NotificationCategoryStaff)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to file publish notification",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"notification_type", notificationType,
			"error", err,
		)
		return
	}

	subjectKey := outbox.EpisodeSubjectKey(row.EpisodePublicID)
	// Filed while the episode is held, so an episode deleted since the
	// publication is told about to nobody, and one deleted meanwhile waits for
	// these rows and takes them with it.
	held, err := outbox.HoldEpisode(ctx, r.db, row.TenantID, row.EpisodePublicID, func(q *dbmodels.Queries) error {
		for _, staffID := range staff {
			notificationID, err := uuid.NewV7()
			if err != nil {
				r.logger.ErrorContext(ctx, "failed to allocate publish notification id",
					"episode_id", row.EpisodeID,
					"user_id", staffID,
					"notification_type", notificationType,
					"error", err,
				)
				continue
			}
			// A failed insert aborts the transaction, so the rest of the staff
			// could not be filed for either.
			if err := q.CreateStaffNotification(ctx, dbmodels.CreateStaffNotificationParams{
				ID:               notificationID,
				TenantID:         row.TenantID,
				UserID:           staffID,
				NotificationType: notificationType,
				SubjectKey:       subjectKey,
				Payload:          payload,
				Category:         category,
			}); err != nil {
				return fmt.Errorf("insert publish notification for %s: %w", staffID, err)
			}
		}
		return nil
	})
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to insert publish notification",
			"episode_id", row.EpisodeID,
			"notification_type", notificationType,
			"error", err,
		)
		return
	}
	if !held {
		r.logger.InfoContext(ctx, "episode was deleted; staff are not notified",
			"episode_id", row.EpisodeID,
			"notification_type", notificationType,
		)
	}
}

func (r *Runner) notifyOperatorsOfPublishFailure(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) {
	operators, err := r.queries.ListPlatformOperatorIDs(ctx)
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to list operators for publish-failed notification",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"error", err,
		)
		return
	}

	payload, err := json.Marshal(episodePublishFailedPayload{
		EpisodeID:    row.EpisodePublicID,
		EpisodeTitle: row.EpisodeTitle,
		SeriesID:     row.SeriesPublicID,
		SeriesTitle:  row.SeriesTitle,
		TenantID:     row.TenantPublicID,
		TenantName:   row.TenantName,
	})
	if err != nil {
		r.logger.ErrorContext(ctx, "failed to encode publish-failed notification payload",
			"episode_id", row.EpisodeID,
			"tenant_id", row.TenantID.String(),
			"error", err,
		)
		return
	}

	subjectKey := outbox.EpisodeSubjectKey(row.EpisodePublicID)
	for _, operatorID := range operators {
		notificationID, err := uuid.NewV7()
		if err != nil {
			r.logger.ErrorContext(ctx, "failed to allocate publish-failed notification id",
				"episode_id", row.EpisodeID,
				"platform_user_id", operatorID,
				"error", err,
			)
			continue
		}
		_, err = r.queries.CreatePlatformNotification(ctx, dbmodels.CreatePlatformNotificationParams{
			ID:               notificationID,
			PlatformUserID:   operatorID,
			NotificationType: outbox.NotificationTypeEpisodePublishFailed,
			SubjectKey:       subjectKey,
			Payload:          payload,
		})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			r.logger.ErrorContext(ctx, "failed to insert publish-failed notification",
				"episode_id", row.EpisodeID,
				"platform_user_id", operatorID,
				"error", err,
			)
		}
	}
}

func (r *Runner) publishEpisode(ctx context.Context, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck

	qtx := r.queries.WithTx(tx)
	marked, err := qtx.MarkEpisodePublished(ctx, dbmodels.MarkEpisodePublishedParams{TenantID: row.TenantID, EpisodeID: row.EpisodeID})
	if err != nil {
		return fmt.Errorf("mark episode published: %w", err)
	}
	if marked == 0 {
		return backoff.Permanent(errNoLongerDue)
	}
	// An episode of a series that is not public owes the announcement the
	// fan-out below cannot make; publishing the series later makes it.
	if err := qtx.OweEpisodeAnnouncementWhileSeriesHidden(ctx, dbmodels.OweEpisodeAnnouncementWhileSeriesHiddenParams{
		TenantID:  row.TenantID,
		EpisodeID: row.EpisodeID,
	}); err != nil {
		return fmt.Errorf("record the announcement the episode owes: %w", err)
	}
	if err := r.notifyFollowers(ctx, qtx, row); err != nil {
		return fmt.Errorf("notify followers: %w", err)
	}
	if err := tenantwebhooks.QueueEpisodePublished(ctx, qtx, row.TenantID, row.EpisodeID); err != nil {
		return fmt.Errorf("queue the episode.published webhook: %w", err)
	}
	// The drop rides the transaction that promotes the listing: a run that dies
	// between the two would otherwise leave an episode published behind a cache
	// still answering with the schedule.
	if _, err := r.reval.Record(ctx, qtx, row.TenantID, RevalidateTags(row.TenantID)); err != nil {
		return fmt.Errorf("record cache invalidation: %w", err)
	}
	// So does the sync of the series' search document, whose latest episode,
	// and whether a free episode is open, may have changed with this one.
	if err := catalogindex.Queue(ctx, qtx, row.TenantID, catalogindex.SeriesRef(row.SeriesID)); err != nil {
		return fmt.Errorf("queue catalog index sync: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}

	return nil
}
