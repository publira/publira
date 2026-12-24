// Package maintenancejobs runs this repository's recurring rebuild and purge
// work — projecting episode reads, aggregating daily stats, rankings and
// recommend features, and purging what has passed its retention window — as
// River jobs on the resident worker's own client.
//
// Each kind wraps the matching job in internal/maintenance, which is the same
// implementation cmd/publiractl invokes for an explicit operator run. A pass that
// only the schedule can reach would be a second copy of the maintenance,
// diverging from the one an operator uses to recover from an incident.
package maintenancejobs

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"

	"github.com/publira/publira/server/internal/maintenance"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentreconciliation"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/tenanterasure"
	"github.com/publira/publira/server/internal/tracing"
)

// The service.name each job's runs are recorded under. They are the names the
// subcommands report, so a trace UI that was filtering on a scheduled batch
// keeps finding the same work once the worker owns it.
const (
	ServiceNameProjectEpisodeReads    = "publira-project-episode-reads"
	ServiceNameAggregateContentStats  = "publira-aggregate-content-stats"
	ServiceNameAggregateRankings      = "publira-aggregate-rankings"
	ServiceNameBuildRecommendFeatures = "publira-build-recommend-features"

	ServiceNamePurgeContentEvents               = "publira-purge-content-events"
	ServiceNamePurgeRankingSnapshots            = "publira-purge-ranking-snapshots"
	ServiceNamePurgeMfaChallenges               = "publira-purge-mfa-challenges"
	ServiceNamePurgeWithdrawnComments           = "publira-purge-withdrawn-comments"
	ServiceNamePurgeOrphanImages                = "publira-purge-orphan-images"
	ServiceNamePurgeWebhookDeliveries           = "publira-purge-webhook-deliveries"
	ServiceNamePurgeNotificationEmailDeliveries = "publira-purge-notification-email-deliveries"
	ServiceNamePurgeOutboxEvents                = "publira-purge-outbox-events"

	ServiceNameCloseRoyaltyStatements = "publira-close-royalty-statements"

	ServiceNameSyncGooglePlayVoidedPurchases = "publira-sync-google-play-voided-purchases"

	ServiceNameBuildSearchIndex = "publira-build-search-index"

	ServiceNameReconcilePayments = "publira-reconcile-payments"

	ServiceNameBuildDataExports = "publira-build-data-exports"
	ServiceNamePurgeDataExports = "publira-purge-data-exports"

	ServiceNameEraseTenants = "publira-erase-tenants"
)

// QueueName is the River queue they run on. A rebuild walks every tenant and a
// purge deletes in chunks until a table is drained, where an outbox job is
// short and constant: on the drain's own queue one of these would hold a worker
// it is counting on for as long as the rebuild takes.
const QueueName = "maintenance"

// queueMaxWorkers runs one pass at a time. These share one database with every
// request the platform is serving, and a purge that ran beside a rebuild would
// only take the rows out from under it.
//
// The bound is one River client's, and every replica of the worker hosts a
// client of its own, so it is passLockKey that keeps the whole install to one.
const queueMaxWorkers = 1

// passLockKey names the session advisory lock a pass on QueueName holds for as
// long as it runs.
const passLockKey = "maintenance_pass"

// passTurnWait is how long a pass that finds another replica's pass holding
// the lock is snoozed for before it asks again. A snooze spends none of the
// job's attempts, so waiting out an hour-long rebuild costs a pass nothing but
// the wait.
const passTurnWait = 10 * time.Second

// SearchIndexQueueName is the queue the search index build runs on. Saving a
// search engine is waiting on it, so it is kept off the maintenance queue,
// where it would wait behind an hour of daily rebuilds, and a build that fills
// a large catalog does not hold those back either. One worker, because two
// builds would fill and swap the same alias.
const SearchIndexQueueName = "search_index"

// PaymentReconciliationQueueName is the queue the payment reconciliations run
// on. A Tenant admin who started one is waiting on it, so it is kept off the
// maintenance queue for the reason the search index build is, and one run
// paging a provider's API for a long period does not hold the rebuilds back.
// One worker, so one install pages each provider once at a time.
const PaymentReconciliationQueueName = "payment_reconciliation"

// DataExportQueueName is the queue the readers' archives are built on. A
// reader who asked for one is waiting on it, so it is kept off the maintenance
// queue for the reason the search index build is. One worker, so one install
// reads one reader's every table at a time.
const DataExportQueueName = "data_export"

// TenantErasureQueueName is the queue the erasure of deleted tenants runs on.
// An operator who deleted a tenant is waiting on it, and one erasure of a
// large tenant deletes for longer than the rebuilds run, so it is kept off the
// maintenance queue for the reason the search index build is, both ways. One
// worker, so one install erases one tenant at a time.
const TenantErasureQueueName = "tenant_erasure"

const (
	kindProjectEpisodeReads    = "maintenance.project_episode_reads"
	kindAggregateContentStats  = "maintenance.aggregate_content_stats"
	kindAggregateRankings      = "maintenance.aggregate_rankings"
	kindBuildRecommendFeatures = "maintenance.build_recommend_features"

	kindPurgeContentEvents               = "maintenance.purge_content_events"
	kindPurgeRankingSnapshots            = "maintenance.purge_ranking_snapshots"
	kindPurgeMfaChallenges               = "maintenance.purge_mfa_challenges"
	kindPurgeWithdrawnComments           = "maintenance.purge_withdrawn_comments"
	kindPurgeOrphanImages                = "maintenance.purge_orphan_images"
	kindPurgeWebhookDeliveries           = "maintenance.purge_webhook_deliveries"
	kindPurgeNotificationEmailDeliveries = "maintenance.purge_notification_email_deliveries"
	kindPurgeOutboxEvents                = "maintenance.purge_outbox_events"

	kindCloseRoyaltyStatements = "maintenance.close_royalty_statements"

	kindSyncGooglePlayVoidedPurchases = "maintenance.sync_google_play_voided_purchases"

	kindBuildSearchIndex = "maintenance.build_search_index"

	kindReconcilePayments = "maintenance.reconcile_payments"

	kindBuildDataExports = "maintenance.build_data_exports"
	kindPurgeDataExports = "maintenance.purge_data_exports"

	kindEraseTenants = "maintenance.erase_tenants"
)

const (
	// maxAttempts retries a failed pass. Every job here is idempotent — a
	// rebuild restates the rows it owns and a purge deletes what is still past
	// its window — so a pass lost to a connection drop is worth running again
	// rather than leaving a gap until the next scheduled one.
	maxAttempts = 3

	// jobTimeout bounds one pass. It is far above any of their intervals
	// because a rebuild walks every tenant and a purge drains a table that may
	// have been accumulating for as long as the deployment has existed. A run
	// that reaches this has stopped making progress.
	jobTimeout = time.Hour

	// dailyRebuildInterval is how often the daily rebuild chain looks for a
	// finished day. Each tenant's midnight falls on a different hour.
	dailyRebuildInterval = time.Hour

	// royaltyCloseInterval is how often the automatic close looks for a
	// tenant whose close day has begun, for the same reason.
	royaltyCloseInterval = time.Hour

	// googlePlayVoidedPurchaseInterval is how often Google Play's refunds are
	// read, which is at most how long a refunded Play purchase keeps opening
	// its episode.
	googlePlayVoidedPurchaseInterval = time.Hour

	// searchIndexBuildInterval is how often a saved search engine is looked
	// at for an index to build, the interval every process rereads the
	// settings on.
	searchIndexBuildInterval = platformsearch.RefreshInterval

	// paymentReconciliationInterval is how often the worker looks for a
	// reconciliation a Tenant admin started, which is at most how long one
	// waits before it runs.
	paymentReconciliationInterval = 10 * time.Second

	// dataExportBuildInterval is how often the worker looks for an archive a
	// reader asked for, which is at most how long one waits before it is
	// built.
	dataExportBuildInterval = 10 * time.Second

	// tenantErasureInterval is how often the worker looks for a tenant an
	// operator asked to delete, which is at most how long one waits before
	// its erasure starts, and how soon one that failed is tried again.
	tenantErasureInterval = time.Minute
)

// How often each purge runs. A retention period is counted in days, so a daily
// pass deletes a row at most a day after it expires. The withdrawn comment
// purge runs hourly because the admin console shows staff the instant a
// comment is due to go, the MFA purge because its rows expire five minutes
// after they are written, and the data export purge because an archive of a
// deleted account is taken on its next pass.
const (
	contentEventPurgeInterval              = 24 * time.Hour
	rankingSnapshotPurgeInterval           = 24 * time.Hour
	mfaChallengePurgeInterval              = time.Hour
	withdrawnCommentPurgeInterval          = time.Hour
	orphanImagePurgeInterval               = 24 * time.Hour
	webhookDeliveryPurgeInterval           = 24 * time.Hour
	notificationEmailDeliveryPurgeInterval = 24 * time.Hour
	outboxEventPurgeInterval               = 24 * time.Hour
	dataExportPurgeInterval                = time.Hour
)

// ServiceNames lists every service.name these jobs record under, for the
// tracing.Setup call of the process that runs them.
func ServiceNames() []string {
	return []string{
		ServiceNameProjectEpisodeReads,
		ServiceNameAggregateContentStats,
		ServiceNameAggregateRankings,
		ServiceNameBuildRecommendFeatures,
		ServiceNamePurgeContentEvents,
		ServiceNamePurgeRankingSnapshots,
		ServiceNamePurgeMfaChallenges,
		ServiceNamePurgeWithdrawnComments,
		ServiceNamePurgeOrphanImages,
		ServiceNamePurgeWebhookDeliveries,
		ServiceNamePurgeNotificationEmailDeliveries,
		ServiceNamePurgeOutboxEvents,
		ServiceNameCloseRoyaltyStatements,
		ServiceNameSyncGooglePlayVoidedPurchases,
		ServiceNameBuildSearchIndex,
		ServiceNameReconcilePayments,
		ServiceNameBuildDataExports,
		ServiceNamePurgeDataExports,
		ServiceNameEraseTenants,
	}
}

// Config is the wiring one process needs to run every job.
type Config struct {
	// DB is the maintenance role's own pool. Every query runs on it, except
	// the reads maintenance.Deps.Replica makes.
	DB *sql.DB
	// Replica is a hot standby of DB's cluster signed in as the same login, or
	// nil; maintenance.Deps.Replica says which reads it makes.
	Replica *sql.DB
	// Storage resolves the bucket the orphan image sweep reclaims. A platform
	// with none configured still registers the sweep, whose runs are then
	// cancelled with storage.ErrNotConfigured.
	Storage storage.ReclaimerSource
	// DataExports and DataExportBucket store and delete the readers' archives
	// in the same bucket, as maintenance.Deps describes.
	DataExports      storage.Provider
	DataExportBucket storage.ReclaimerSource
	// TenantCache erases a deleted tenant's entries from the cache the API
	// processes share, nil for an install whose processes share none.
	TenantCache tenanterasure.CacheEraser
	// Secrets and GooglePlay are what the voided purchase sync reads each
	// tenant's Google Play refunds with. Secrets also decrypts the password
	// the search index build connects to the engine with.
	Secrets    paymentsettings.SecretManager
	GooglePlay maintenance.GooglePlayReader
	// Payments, AppStore, and AppStoreVerifier are, with Secrets and
	// GooglePlay, what the payment reconciliations read each source with.
	Payments         *paymentprovider.Registry
	AppStore         paymentreconciliation.AppStoreHistory
	AppStoreVerifier paymentreconciliation.TransactionVerifier
	Logger           *slog.Logger
}

// Jobs holds the settings each kind runs with for the life of the process.
// They are read once, in New, so a value an operator mistyped stops startup
// rather than failing every scheduled pass from then on.
//
// The dated rebuilds keep their zero date: which days a scheduled pass covers
// comes from the progress each tenant has recorded, and a date naming one run
// is the operator's to pass through cmd/publiractl.
type Jobs struct {
	deps maintenance.Deps

	episodeReads      maintenance.EpisodeReadProjection
	contentStats      maintenance.ContentStatsAggregation
	rankings          maintenance.RankingAggregation
	recommendFeatures maintenance.RecommendFeatureBuild

	contentEvents     maintenance.ContentEventPurge
	rankingSnapshots  maintenance.RankingSnapshotPurge
	mfaChallenges     maintenance.MfaChallengePurge
	withdrawnComments maintenance.WithdrawnCommentPurge
	orphanImages      maintenance.OrphanImagePurge
	webhookDeliveries maintenance.WebhookDeliveryPurge
	emailDeliveries   maintenance.NotificationEmailDeliveryPurge
	outboxEvents      maintenance.OutboxEventPurge

	royaltyStatements maintenance.RoyaltyStatementClose

	googlePlayVoidedPurchases maintenance.GooglePlayVoidedPurchaseSync

	searchIndex maintenance.SearchIndexBuild

	paymentReconciliation maintenance.PaymentReconciliation

	dataExports     maintenance.DataExportBuild
	dataExportPurge maintenance.DataExportPurge

	tenantErasure maintenance.TenantErasure

	// turnWait is passTurnWait, kept on the value so a test of two replicas
	// does not wait it out.
	turnWait time.Duration
}

// New reads every job's tunables and holds them with the pool they run on.
func New(cfg Config) (*Jobs, error) {
	if cfg.DB == nil {
		return nil, errors.New("maintenancejobs: db is nil")
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}

	jobs := &Jobs{deps: maintenance.Deps{
		DB:         cfg.DB,
		Replica:    cfg.Replica,
		Storage:    cfg.Storage,
		Secrets:    cfg.Secrets,
		GooglePlay: cfg.GooglePlay,
		Payments:   cfg.Payments,
		AppStore:   cfg.AppStore,
		Logger:     cfg.Logger,

		DataExports:      cfg.DataExports,
		DataExportBucket: cfg.DataExportBucket,
		TenantCache:      cfg.TenantCache,

		AppStoreVerifier: cfg.AppStoreVerifier,
	}, turnWait: passTurnWait}

	var err error
	if jobs.episodeReads, err = maintenance.LoadEpisodeReadProjection(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.rankings, err = maintenance.LoadRankingAggregation(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.recommendFeatures, err = maintenance.LoadRecommendFeatureBuild(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.contentEvents, err = maintenance.LoadContentEventPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.rankingSnapshots, err = maintenance.LoadRankingSnapshotPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.mfaChallenges, err = maintenance.LoadMfaChallengePurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.withdrawnComments, err = maintenance.LoadWithdrawnCommentPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.orphanImages, err = maintenance.LoadOrphanImagePurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.webhookDeliveries, err = maintenance.LoadWebhookDeliveryPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.emailDeliveries, err = maintenance.LoadNotificationEmailDeliveryPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	if jobs.outboxEvents, err = maintenance.LoadOutboxEventPurge(); err != nil {
		return nil, fmt.Errorf("maintenancejobs: %w", err)
	}
	return jobs, nil
}

// Unhosted is the jobs as a worker replica that hosts none of QueueName,
// SearchIndexQueueName, PaymentReconciliationQueueName, DataExportQueueName,
// and TenantErasureQueueName holds them: built without the pool New needs, so none
// of them can run, and no tunable is read. Whichever replica River elects
// leader still needs every one of them, hosted or not: it enqueues each
// periodic job, and it retries a pass left running by a replica that died only
// when its own registry knows the kind, discarding any other. The client
// handed these must work neither queue.
func Unhosted() *Jobs {
	return &Jobs{}
}

// Register adds the workers to the River client's registry.
func (j *Jobs) Register(workers *river.Workers) error {
	if err := river.AddWorkerSafely(workers, &projectEpisodeReadsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register project-episode-reads worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &aggregateContentStatsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register aggregate-content-stats worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &aggregateRankingsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register aggregate-rankings worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &buildRecommendFeaturesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register build-recommend-features worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeContentEventsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-content-events worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeRankingSnapshotsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-ranking-snapshots worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeMfaChallengesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-mfa-challenges worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeWithdrawnCommentsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-withdrawn-comments worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeOrphanImagesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-orphan-images worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeWebhookDeliveriesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-webhook-deliveries worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeNotificationEmailDeliveriesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-notification-email-deliveries worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeOutboxEventsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-outbox-events worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &closeRoyaltyStatementsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register close-royalty-statements worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &syncGooglePlayVoidedPurchasesWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register sync-google-play-voided-purchases worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &buildSearchIndexWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register build-search-index worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &reconcilePaymentsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register reconcile-payments worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &buildDataExportsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register build-data-exports worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &purgeDataExportsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register purge-data-exports worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &eraseTenantsWorker{jobs: j}); err != nil {
		return fmt.Errorf("maintenancejobs: register erase-tenants worker: %w", err)
	}
	return nil
}

// PeriodicJobs is the schedule River enqueues them on. Only the head of the
// daily rebuild chain is scheduled, and each link enqueues the next.
//
// Every one runs on start as well. A purge deletes whatever is past its cutoff
// at the time it runs, so the first pass after a restart drains everything
// that expired while the worker was down, and a worker restarted more often
// than a day is not a worker whose daily purges never come due. The automatic
// royalty close likewise closes every month it is owed, so a close day the
// worker was down for is closed on its return.
func (j *Jobs) PeriodicJobs() []*river.PeriodicJob {
	schedules := []struct {
		interval time.Duration
		args     river.JobArgs
	}{
		{dailyRebuildInterval, ProjectEpisodeReadsArgs{}},
		{contentEventPurgeInterval, PurgeContentEventsArgs{}},
		{rankingSnapshotPurgeInterval, PurgeRankingSnapshotsArgs{}},
		{mfaChallengePurgeInterval, PurgeMfaChallengesArgs{}},
		{withdrawnCommentPurgeInterval, PurgeWithdrawnCommentsArgs{}},
		{orphanImagePurgeInterval, PurgeOrphanImagesArgs{}},
		{webhookDeliveryPurgeInterval, PurgeWebhookDeliveriesArgs{}},
		{notificationEmailDeliveryPurgeInterval, PurgeNotificationEmailDeliveriesArgs{}},
		{outboxEventPurgeInterval, PurgeOutboxEventsArgs{}},
		{royaltyCloseInterval, CloseRoyaltyStatementsArgs{}},
		{googlePlayVoidedPurchaseInterval, SyncGooglePlayVoidedPurchasesArgs{}},
		{searchIndexBuildInterval, BuildSearchIndexArgs{}},
		{paymentReconciliationInterval, ReconcilePaymentsArgs{}},
		{dataExportBuildInterval, BuildDataExportsArgs{}},
		{dataExportPurgeInterval, PurgeDataExportsArgs{}},
		{tenantErasureInterval, EraseTenantsArgs{}},
	}
	periodic := make([]*river.PeriodicJob, 0, len(schedules))
	for _, schedule := range schedules {
		args := schedule.args
		periodic = append(periodic, river.NewPeriodicJob(
			river.PeriodicInterval(schedule.interval),
			func() (river.JobArgs, *river.InsertOpts) { return args, nil },
			&river.PeriodicJobOpts{RunOnStart: true},
		))
	}
	return periodic
}

// Queues is the queues they are enqueued on, for the client that runs them.
func (j *Jobs) Queues() map[string]river.QueueConfig {
	return map[string]river.QueueConfig{
		QueueName:                      {MaxWorkers: queueMaxWorkers},
		SearchIndexQueueName:           {MaxWorkers: 1},
		PaymentReconciliationQueueName: {MaxWorkers: 1},
		DataExportQueueName:            {MaxWorkers: 1},
		TenantErasureQueueName:         {MaxWorkers: 1},
	}
}

// Settings reports what the jobs were built with, for the startup log of the
// process that runs them.
func (j *Jobs) Settings() []any {
	return []any{
		"episode_read_projection_batch_size", j.episodeReads.BatchSize,
		"content_ranking_item_limit", j.rankings.ItemLimit,
		"recommend_features_window_days", j.recommendFeatures.WindowDays,
		"content_events_purge_chunk_size", j.contentEvents.ChunkSize,
		"content_ranking_purge_chunk_size", j.rankingSnapshots.ChunkSize,
		"mfa_challenge_purge_chunk_size", j.mfaChallenges.ChunkSize,
		"comment_purge_chunk_size", j.withdrawnComments.ChunkSize,
		"orphan_images_min_age", j.orphanImages.MinAge,
		"orphan_images_page_size", j.orphanImages.PageSize,
		"webhook_delivery_purge_chunk_size", j.webhookDeliveries.ChunkSize,
		"notification_email_delivery_purge_chunk_size", j.emailDeliveries.ChunkSize,
		"outbox_event_purge_chunk_size", j.outboxEvents.ChunkSize,
	}
}

// insertOpts is what keeps one table from being rebuilt or drained twice.
//
// Every run of one of these jobs spans every tenant, so two at once would have
// two connections restating the same rows or deleting the same chunk. Unique
// over the in-flight states means the insert is skipped while a run of that
// kind is still pending, scheduled, running, or waiting to retry — which covers
// both a second instance of the worker enqueueing its own copy, and a pass that
// outlasts the interval it was enqueued on.
func insertOpts() river.InsertOpts {
	return river.InsertOpts{
		Queue:       QueueName,
		MaxAttempts: maxAttempts,
		UniqueOpts: river.UniqueOpts{
			ByState: []rivertype.JobState{
				rivertype.JobStateAvailable,
				rivertype.JobStatePending,
				rivertype.JobStateRunning,
				rivertype.JobStateRetryable,
				rivertype.JobStateScheduled,
			},
		},
	}
}

// purgeInsertOpts is insertOpts, and also keeps a purge to one run per
// interval.
//
// Running on start would otherwise make every restart a pass of its own, and a
// sweep of the whole bucket on every deploy. A run that completed in the
// current interval, aligned to the epoch rather than to the process start,
// therefore skips the insert as well. A run that failed for good does not, so
// the next restart tries again.
func purgeInsertOpts(interval time.Duration) river.InsertOpts {
	opts := insertOpts()
	opts.UniqueOpts.ByPeriod = interval
	opts.UniqueOpts.ByState = append(opts.UniqueOpts.ByState, rivertype.JobStateCompleted)
	return opts
}

// run executes one pass under the span it hangs off, taken from the provider
// registered for that job's own service.name.
//
// A trace UI attributes a trace to the service of its root span, so this is
// what keeps the jobs apart now that they share a process with each other and
// with the outbox drain: a rebuild of the daily stats is still a
// publira-aggregate-content-stats trace. The spans inside it belong to the
// worker that executed it and carry its name.
//
// The span and every log line of the pass carry the river_job id and attempt,
// so a failure found in either leads to the row that holds its retries.
//
// A pass on QueueName first takes its turn, and is snoozed rather than failed
// when another replica's pass has it. A snoozed attempt is not a pass, so it
// records no span.
func (j *Jobs) run(ctx context.Context, job *rivertype.JobRow, serviceName string, pass func(context.Context, maintenance.Deps) error) error {
	if job.Queue == QueueName {
		release, ok, err := takeTurn(ctx, j.deps.DB)
		if err != nil {
			return err
		}
		if !ok {
			return river.JobSnooze(j.turnWait)
		}
		defer release()
	}

	tracer := tracing.TracerProvider(serviceName).Tracer("github.com/publira/publira/server/internal/maintenancejobs")
	ctx, span := tracer.Start(ctx, job.Kind, trace.WithAttributes(
		attribute.Int64("river.job.id", job.ID),
		attribute.Int("river.job.attempt", job.Attempt),
	))
	defer span.End()

	deps := j.deps
	deps.Logger = deps.Logger.With("job_kind", job.Kind, "job_id", job.ID, "attempt", job.Attempt)
	err := pass(ctx, deps)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, "pass failed")
	}
	return err
}

// takeTurn takes passLockKey on a connection of its own, which holds it until
// the returned function releases it, or until the connection is gone with a
// process that died mid-pass. ok is false when another pass holds it.
func takeTurn(ctx context.Context, db *sql.DB) (release func(), ok bool, err error) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("connect for the maintenance pass lock: %w", err)
	}
	if err := conn.QueryRowContext(ctx, "SELECT pg_try_advisory_lock(hashtextextended($1, 0))", passLockKey).Scan(&ok); err != nil {
		_ = conn.Close()
		return nil, false, fmt.Errorf("take the maintenance pass lock: %w", err)
	}
	if !ok {
		_ = conn.Close()
		return nil, false, nil
	}
	return func() {
		_, _ = conn.ExecContext(context.WithoutCancel(ctx), "SELECT pg_advisory_unlock(hashtextextended($1, 0))", passLockKey)
		_ = conn.Close()
	}, true, nil
}
