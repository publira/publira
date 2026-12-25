package maintenancejobs

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/riverqueue/river"

	"github.com/publira/publira/server/internal/maintenance"
	"github.com/publira/publira/server/internal/storage"
)

// ProjectEpisodeReadsArgs files the missing episode_complete events for stored
// episode reads, and starts the daily rebuild chain.
type ProjectEpisodeReadsArgs struct{}

func (ProjectEpisodeReadsArgs) Kind() string { return kindProjectEpisodeReads }

func (ProjectEpisodeReadsArgs) InsertOpts() river.InsertOpts { return insertOpts() }

// AggregateContentStatsArgs rebuilds every calendar day of content_daily_stats
// each tenant is owed.
type AggregateContentStatsArgs struct{}

func (AggregateContentStatsArgs) Kind() string { return kindAggregateContentStats }

func (AggregateContentStatsArgs) InsertOpts() river.InsertOpts { return insertOpts() }

// AggregateRankingsArgs rebuilds the daily and weekly ranking snapshots of
// every day each tenant is owed.
type AggregateRankingsArgs struct{}

func (AggregateRankingsArgs) Kind() string { return kindAggregateRankings }

func (AggregateRankingsArgs) InsertOpts() river.InsertOpts { return insertOpts() }

// BuildRecommendFeaturesArgs rebuilds the user and item feature snapshots of
// every tenant whose rankings have moved past them.
type BuildRecommendFeaturesArgs struct{}

func (BuildRecommendFeaturesArgs) Kind() string { return kindBuildRecommendFeatures }

func (BuildRecommendFeaturesArgs) InsertOpts() river.InsertOpts { return insertOpts() }

// PurgeContentEventsArgs deletes content_events rows past their retention
// window.
type PurgeContentEventsArgs struct{}

func (PurgeContentEventsArgs) Kind() string { return kindPurgeContentEvents }

func (PurgeContentEventsArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(contentEventPurgeInterval)
}

// PurgeRankingSnapshotsArgs deletes content_ranking_snapshots rows past their
// retention window.
type PurgeRankingSnapshotsArgs struct{}

func (PurgeRankingSnapshotsArgs) Kind() string { return kindPurgeRankingSnapshots }

func (PurgeRankingSnapshotsArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(rankingSnapshotPurgeInterval)
}

// PurgeMfaChallengesArgs deletes the spent MFA challenges of the tenant and
// platform users alike, the passkey ceremonies left unfinished, and the
// signed-out sessions, and the email verification, password reset, and email
// change links, once each has expired.
type PurgeMfaChallengesArgs struct{}

func (PurgeMfaChallengesArgs) Kind() string { return kindPurgeMfaChallenges }

func (PurgeMfaChallengesArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(mfaChallengePurgeInterval)
}

// PurgeWithdrawnCommentsArgs deletes the comments their authors withdrew past
// the retention window.
type PurgeWithdrawnCommentsArgs struct{}

func (PurgeWithdrawnCommentsArgs) Kind() string { return kindPurgeWithdrawnComments }

func (PurgeWithdrawnCommentsArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(withdrawnCommentPurgeInterval)
}

// PurgeOrphanImagesArgs deletes the image rows and storage objects nothing
// references.
type PurgeOrphanImagesArgs struct{}

func (PurgeOrphanImagesArgs) Kind() string { return kindPurgeOrphanImages }

func (PurgeOrphanImagesArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(orphanImagePurgeInterval)
}

// PurgeWebhookDeliveriesArgs deletes the webhook deliveries settled longer ago
// than the retention window.
type PurgeWebhookDeliveriesArgs struct{}

func (PurgeWebhookDeliveriesArgs) Kind() string { return kindPurgeWebhookDeliveries }

func (PurgeWebhookDeliveriesArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(webhookDeliveryPurgeInterval)
}

// PurgeNotificationEmailDeliveriesArgs deletes the deliveries of notification mail
// sent longer ago than the retention window.
type PurgeNotificationEmailDeliveriesArgs struct{}

func (PurgeNotificationEmailDeliveriesArgs) Kind() string {
	return kindPurgeNotificationEmailDeliveries
}

func (PurgeNotificationEmailDeliveriesArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(notificationEmailDeliveryPurgeInterval)
}

// PurgeOutboxEventsArgs deletes the outbox events finished longer ago than the
// retention window.
type PurgeOutboxEventsArgs struct{}

func (PurgeOutboxEventsArgs) Kind() string { return kindPurgeOutboxEvents }

func (PurgeOutboxEventsArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(outboxEventPurgeInterval)
}

// CloseRoyaltyStatementsArgs closes the royalty statement of every month a
// tenant that chose automatic closing is owed. Like the rebuild chain it keeps
// no completed run as a reason to skip one: a pass closes only what is owed,
// so one that finds nothing to close is the answer rather than a waste.
type CloseRoyaltyStatementsArgs struct{}

func (CloseRoyaltyStatementsArgs) Kind() string { return kindCloseRoyaltyStatements }

func (CloseRoyaltyStatementsArgs) InsertOpts() river.InsertOpts { return insertOpts() }

// SyncGooglePlayVoidedPurchasesArgs takes back the purchases Google Play
// refunded. Every pass rereads the whole window the API keeps, so it is kept
// to one run per interval as a purge is, and a restart is not a pass of its
// own.
type SyncGooglePlayVoidedPurchasesArgs struct{}

func (SyncGooglePlayVoidedPurchasesArgs) Kind() string { return kindSyncGooglePlayVoidedPurchases }

func (SyncGooglePlayVoidedPurchasesArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(googlePlayVoidedPurchaseInterval)
}

type projectEpisodeReadsWorker struct {
	river.WorkerDefaults[ProjectEpisodeReadsArgs]
	jobs *Jobs
}

func (w *projectEpisodeReadsWorker) Timeout(*river.Job[ProjectEpisodeReadsArgs]) time.Duration {
	return jobTimeout
}

func (w *projectEpisodeReadsWorker) Work(ctx context.Context, job *river.Job[ProjectEpisodeReadsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameProjectEpisodeReads, func(ctx context.Context, deps maintenance.Deps) error {
		return enqueueNext(ctx, w.jobs.episodeReads.CatchUp(ctx, deps), AggregateContentStatsArgs{})
	})
}

type aggregateContentStatsWorker struct {
	river.WorkerDefaults[AggregateContentStatsArgs]
	jobs *Jobs
}

func (w *aggregateContentStatsWorker) Timeout(*river.Job[AggregateContentStatsArgs]) time.Duration {
	return jobTimeout
}

func (w *aggregateContentStatsWorker) Work(ctx context.Context, job *river.Job[AggregateContentStatsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameAggregateContentStats, func(ctx context.Context, deps maintenance.Deps) error {
		return enqueueNext(ctx, w.jobs.contentStats.CatchUp(ctx, deps), AggregateRankingsArgs{})
	})
}

type aggregateRankingsWorker struct {
	river.WorkerDefaults[AggregateRankingsArgs]
	jobs *Jobs
}

func (w *aggregateRankingsWorker) Timeout(*river.Job[AggregateRankingsArgs]) time.Duration {
	return jobTimeout
}

func (w *aggregateRankingsWorker) Work(ctx context.Context, job *river.Job[AggregateRankingsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameAggregateRankings, func(ctx context.Context, deps maintenance.Deps) error {
		return enqueueNext(ctx, w.jobs.rankings.CatchUp(ctx, deps), BuildRecommendFeaturesArgs{})
	})
}

type buildRecommendFeaturesWorker struct {
	river.WorkerDefaults[BuildRecommendFeaturesArgs]
	jobs *Jobs
}

func (w *buildRecommendFeaturesWorker) Timeout(*river.Job[BuildRecommendFeaturesArgs]) time.Duration {
	return jobTimeout
}

func (w *buildRecommendFeaturesWorker) Work(ctx context.Context, job *river.Job[BuildRecommendFeaturesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameBuildRecommendFeatures, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.recommendFeatures.CatchUp(ctx, deps)
	})
}

type purgeContentEventsWorker struct {
	river.WorkerDefaults[PurgeContentEventsArgs]
	jobs *Jobs
}

func (w *purgeContentEventsWorker) Timeout(*river.Job[PurgeContentEventsArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeContentEventsWorker) Work(ctx context.Context, job *river.Job[PurgeContentEventsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeContentEvents, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.contentEvents.Run(ctx, deps)
	})
}

type purgeRankingSnapshotsWorker struct {
	river.WorkerDefaults[PurgeRankingSnapshotsArgs]
	jobs *Jobs
}

func (w *purgeRankingSnapshotsWorker) Timeout(*river.Job[PurgeRankingSnapshotsArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeRankingSnapshotsWorker) Work(ctx context.Context, job *river.Job[PurgeRankingSnapshotsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeRankingSnapshots, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.rankingSnapshots.Run(ctx, deps)
	})
}

type purgeMfaChallengesWorker struct {
	river.WorkerDefaults[PurgeMfaChallengesArgs]
	jobs *Jobs
}

func (w *purgeMfaChallengesWorker) Timeout(*river.Job[PurgeMfaChallengesArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeMfaChallengesWorker) Work(ctx context.Context, job *river.Job[PurgeMfaChallengesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeMfaChallenges, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.mfaChallenges.Run(ctx, deps)
	})
}

type purgeWithdrawnCommentsWorker struct {
	river.WorkerDefaults[PurgeWithdrawnCommentsArgs]
	jobs *Jobs
}

func (w *purgeWithdrawnCommentsWorker) Timeout(*river.Job[PurgeWithdrawnCommentsArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeWithdrawnCommentsWorker) Work(ctx context.Context, job *river.Job[PurgeWithdrawnCommentsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeWithdrawnComments, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.withdrawnComments.Run(ctx, deps)
	})
}

type purgeWebhookDeliveriesWorker struct {
	river.WorkerDefaults[PurgeWebhookDeliveriesArgs]
	jobs *Jobs
}

func (w *purgeWebhookDeliveriesWorker) Timeout(*river.Job[PurgeWebhookDeliveriesArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeWebhookDeliveriesWorker) Work(ctx context.Context, job *river.Job[PurgeWebhookDeliveriesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeWebhookDeliveries, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.webhookDeliveries.Run(ctx, deps)
	})
}

type purgeNotificationEmailDeliveriesWorker struct {
	river.WorkerDefaults[PurgeNotificationEmailDeliveriesArgs]
	jobs *Jobs
}

func (w *purgeNotificationEmailDeliveriesWorker) Timeout(*river.Job[PurgeNotificationEmailDeliveriesArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeNotificationEmailDeliveriesWorker) Work(ctx context.Context, job *river.Job[PurgeNotificationEmailDeliveriesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeNotificationEmailDeliveries, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.emailDeliveries.Run(ctx, deps)
	})
}

type purgeOutboxEventsWorker struct {
	river.WorkerDefaults[PurgeOutboxEventsArgs]
	jobs *Jobs
}

func (w *purgeOutboxEventsWorker) Timeout(*river.Job[PurgeOutboxEventsArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeOutboxEventsWorker) Work(ctx context.Context, job *river.Job[PurgeOutboxEventsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeOutboxEvents, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.outboxEvents.Run(ctx, deps)
	})
}

type purgeOrphanImagesWorker struct {
	river.WorkerDefaults[PurgeOrphanImagesArgs]
	jobs *Jobs
}

func (w *purgeOrphanImagesWorker) Timeout(*river.Job[PurgeOrphanImagesArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeOrphanImagesWorker) Work(ctx context.Context, job *river.Job[PurgeOrphanImagesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeOrphanImages, func(ctx context.Context, deps maintenance.Deps) error {
		err := w.jobs.orphanImages.Run(ctx, deps)
		// No retry saves a platform with no object store configured, so the run
		// is cancelled with that error rather than retried until it is discarded.
		if errors.Is(err, storage.ErrNotConfigured) {
			return river.JobCancel(err)
		}
		return err
	})
}

type closeRoyaltyStatementsWorker struct {
	river.WorkerDefaults[CloseRoyaltyStatementsArgs]
	jobs *Jobs
}

func (w *closeRoyaltyStatementsWorker) Timeout(*river.Job[CloseRoyaltyStatementsArgs]) time.Duration {
	return jobTimeout
}

func (w *closeRoyaltyStatementsWorker) Work(ctx context.Context, job *river.Job[CloseRoyaltyStatementsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameCloseRoyaltyStatements, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.royaltyStatements.Run(ctx, deps)
	})
}

// enqueueNext enqueues the next link of the daily rebuild chain, even after a
// failed pass: the failure held back only the tenants it hit, and the next link
// never reads past what a tenant has finished.
func enqueueNext(ctx context.Context, passErr error, next river.JobArgs) error {
	if ctx.Err() != nil {
		return passErr
	}
	client, err := river.ClientFromContextSafely[*sql.Tx](ctx)
	if err != nil {
		return errors.Join(passErr, fmt.Errorf("enqueue %s: %w", next.Kind(), err))
	}
	if _, err := client.Insert(ctx, next, nil); err != nil {
		return errors.Join(passErr, fmt.Errorf("enqueue %s: %w", next.Kind(), err))
	}
	return passErr
}

type syncGooglePlayVoidedPurchasesWorker struct {
	river.WorkerDefaults[SyncGooglePlayVoidedPurchasesArgs]
	jobs *Jobs
}

func (w *syncGooglePlayVoidedPurchasesWorker) Timeout(*river.Job[SyncGooglePlayVoidedPurchasesArgs]) time.Duration {
	return jobTimeout
}

func (w *syncGooglePlayVoidedPurchasesWorker) Work(ctx context.Context, job *river.Job[SyncGooglePlayVoidedPurchasesArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameSyncGooglePlayVoidedPurchases, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.googlePlayVoidedPurchases.Run(ctx, deps)
	})
}

// BuildSearchIndexArgs builds the catalog index on the search engine the
// platform saved, when the search does not answer from it yet.
type BuildSearchIndexArgs struct{}

func (BuildSearchIndexArgs) Kind() string { return kindBuildSearchIndex }

func (BuildSearchIndexArgs) InsertOpts() river.InsertOpts {
	opts := insertOpts()
	opts.Queue = SearchIndexQueueName
	return opts
}

type buildSearchIndexWorker struct {
	river.WorkerDefaults[BuildSearchIndexArgs]
	jobs *Jobs
}

func (w *buildSearchIndexWorker) Timeout(*river.Job[BuildSearchIndexArgs]) time.Duration {
	return jobTimeout
}

func (w *buildSearchIndexWorker) Work(ctx context.Context, job *river.Job[BuildSearchIndexArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameBuildSearchIndex, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.searchIndex.Run(ctx, deps)
	})
}

// ReconcilePaymentsArgs runs the payment reconciliations Tenant admins
// started.
type ReconcilePaymentsArgs struct{}

func (ReconcilePaymentsArgs) Kind() string { return kindReconcilePayments }

func (ReconcilePaymentsArgs) InsertOpts() river.InsertOpts {
	opts := insertOpts()
	opts.Queue = PaymentReconciliationQueueName
	return opts
}

type reconcilePaymentsWorker struct {
	river.WorkerDefaults[ReconcilePaymentsArgs]
	jobs *Jobs
}

func (w *reconcilePaymentsWorker) Timeout(*river.Job[ReconcilePaymentsArgs]) time.Duration {
	return jobTimeout
}

func (w *reconcilePaymentsWorker) Work(ctx context.Context, job *river.Job[ReconcilePaymentsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameReconcilePayments, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.paymentReconciliation.Run(ctx, deps)
	})
}

// BuildDataExportsArgs builds the archives readers asked for.
type BuildDataExportsArgs struct{}

func (BuildDataExportsArgs) Kind() string { return kindBuildDataExports }

func (BuildDataExportsArgs) InsertOpts() river.InsertOpts {
	opts := insertOpts()
	opts.Queue = DataExportQueueName
	return opts
}

type buildDataExportsWorker struct {
	river.WorkerDefaults[BuildDataExportsArgs]
	jobs *Jobs
}

func (w *buildDataExportsWorker) Timeout(*river.Job[BuildDataExportsArgs]) time.Duration {
	return jobTimeout
}

func (w *buildDataExportsWorker) Work(ctx context.Context, job *river.Job[BuildDataExportsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameBuildDataExports, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.dataExports.Run(ctx, deps)
	})
}

// PurgeDataExportsArgs deletes the readers' archives whose time is up, and
// those of deleted accounts.
type PurgeDataExportsArgs struct{}

func (PurgeDataExportsArgs) Kind() string { return kindPurgeDataExports }

func (PurgeDataExportsArgs) InsertOpts() river.InsertOpts {
	return purgeInsertOpts(dataExportPurgeInterval)
}

type purgeDataExportsWorker struct {
	river.WorkerDefaults[PurgeDataExportsArgs]
	jobs *Jobs
}

func (w *purgeDataExportsWorker) Timeout(*river.Job[PurgeDataExportsArgs]) time.Duration {
	return jobTimeout
}

func (w *purgeDataExportsWorker) Work(ctx context.Context, job *river.Job[PurgeDataExportsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNamePurgeDataExports, func(ctx context.Context, deps maintenance.Deps) error {
		err := w.jobs.dataExportPurge.Run(ctx, deps)
		// An archive is stored only while there is an object store, so a
		// platform that has none left keeps its rows until one is saved again,
		// and no retry before then deletes them.
		if errors.Is(err, storage.ErrNotConfigured) {
			return river.JobCancel(err)
		}
		return err
	})
}

// EraseTenantsArgs erases the tenants operators asked to delete.
type EraseTenantsArgs struct{}

func (EraseTenantsArgs) Kind() string { return kindEraseTenants }

func (EraseTenantsArgs) InsertOpts() river.InsertOpts {
	opts := insertOpts()
	opts.Queue = TenantErasureQueueName
	return opts
}

type eraseTenantsWorker struct {
	river.WorkerDefaults[EraseTenantsArgs]
	jobs *Jobs
}

// Timeout bounds one pass and not one erasure: a tenant whose rows outlast it
// is taken up by the next pass where this one stopped.
func (w *eraseTenantsWorker) Timeout(*river.Job[EraseTenantsArgs]) time.Duration {
	return jobTimeout
}

func (w *eraseTenantsWorker) Work(ctx context.Context, job *river.Job[EraseTenantsArgs]) error {
	return w.jobs.run(ctx, job.JobRow, ServiceNameEraseTenants, func(ctx context.Context, deps maintenance.Deps) error {
		return w.jobs.tenantErasure.Run(ctx, deps)
	})
}
