// Package tickerjobs runs the jobs that have to act the moment a stored instant
// passes — promoting due episodes, applying free window boundaries and the
// publication of scheduled series, turning over each tenant's calendar day,
// taking down a banner whose pinned window has closed, applying the
// boundaries of scheduled campaign banners and campaign prices, recording
// the coins of each grant that expired, opening the episodes a series'
// free-after-publication rule has reached, and delivering the announcements
// scheduled for a time that has passed — as River periodic jobs.
//
// Each of them used to be a process of its own on a ticker, which meant a
// deployment each to schedule, supervise, and keep from overlapping. River is
// already in the worker next to them, and it answers all of it: the schedule is
// the periodic job, the overlap guard is the unique constraint below, and a due
// run is a row in river_job that an operator can see rather than a log line
// they have to go looking for.
//
// The jobs keep a connection of their own. The worker's own login owns River's
// schema and therefore holds CREATE on the public schema, which is exactly the
// privilege these must not have: they read and write a small set of catalog
// tables and create nothing.
package tickerjobs

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/publira/publira/server/internal/campaignbanners"
	"github.com/publira/publira/server/internal/campaignprices"
	"github.com/publira/publira/server/internal/coinexpiry"
	"github.com/publira/publira/server/internal/dayroll"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/freeafter"
	"github.com/publira/publira/server/internal/freewindows"
	"github.com/publira/publira/server/internal/pinnedannouncements"
	"github.com/publira/publira/server/internal/publishepisodes"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/scheduledannouncements"
	"github.com/publira/publira/server/internal/seriespublications"
	"github.com/publira/publira/server/internal/tenantday"
	"github.com/publira/publira/server/internal/tracing"
)

// The service.name each job's runs are recorded under. They are the names the
// subcommands reported when each job was a process, so a trace UI that was
// filtering on one of them keeps finding the same work.
const (
	ServiceNamePublishEpisodes  = "publira-publish-episodes"
	ServiceNameApplyFreeWindows = "publira-apply-free-windows"
	ServiceNameRollTenantDay    = "publira-roll-tenant-day"

	ServiceNameExpirePinnedAnnouncements = "publira-expire-pinned-announcements"
	ServiceNameApplySeriesPublications   = "publira-apply-series-publications"
	ServiceNameApplyCampaignBanners      = "publira-apply-campaign-banners"
	ServiceNameApplyCampaignPrices       = "publira-apply-campaign-prices"
	ServiceNameExpireCoinGrants          = "publira-expire-coin-grants"
	ServiceNameApplyFreeAfterRules       = "publira-apply-free-after-rules"
	ServiceNameDeliverAnnouncements      = "publira-deliver-announcements"
)

// QueueName is the River queue they run on. They are kept off the default queue
// because one pass is long and rare while an outbox job is short and constant:
// a publish that walks every tenant with retries would otherwise hold one of
// the drain's own workers for as long as it takes.
const QueueName = "ticker"

// queueMaxWorkers is one slot per job. Two runs of the same job are already
// refused by the unique constraint below, and the jobs are independent of each
// other, so nothing is gained by a wider queue.
const queueMaxWorkers = 10

const (
	kindPublishEpisodes  = "ticker.publish_episodes"
	kindApplyFreeWindows = "ticker.apply_free_windows"
	kindRollTenantDay    = "ticker.roll_tenant_day"

	kindExpirePinnedAnnouncements = "ticker.expire_pinned_announcements"
	kindApplySeriesPublications   = "ticker.apply_series_publications"
	kindApplyCampaignBanners      = "ticker.apply_campaign_banners"
	kindApplyCampaignPrices       = "ticker.apply_campaign_prices"
	kindExpireCoinGrants          = "ticker.expire_coin_grants"
	kindApplyFreeAfterRules       = "ticker.apply_free_after_rules"
	kindDeliverAnnouncements      = "ticker.deliver_announcements"

	DefaultPublishInterval               = time.Minute
	DefaultPublishMaxRetries             = 3
	DefaultFreeWindowInterval            = time.Minute
	DefaultTenantDayInterval             = time.Minute
	DefaultPinnedAnnouncementInterval    = time.Minute
	DefaultSeriesPublicationInterval     = time.Minute
	DefaultCampaignBannerInterval        = time.Minute
	DefaultCampaignPriceInterval         = time.Minute
	DefaultCoinExpiryInterval            = time.Minute
	DefaultFreeAfterInterval             = time.Minute
	DefaultScheduledAnnouncementInterval = time.Minute

	// jobTimeout bounds one pass. It is well above any interval because a pass
	// that has fallen behind is the one that must not be cut off half way: it
	// walks every tenant, and the episodes it publishes carry their own retry
	// schedule. A run that reaches this has stopped making progress.
	jobTimeout = 10 * time.Minute
)

// ServiceNames lists every service.name these jobs record under, for the
// tracing.Setup call of the process that runs them.
func ServiceNames() []string {
	return []string{
		ServiceNamePublishEpisodes,
		ServiceNameApplyFreeWindows,
		ServiceNameRollTenantDay,
		ServiceNameExpirePinnedAnnouncements,
		ServiceNameApplySeriesPublications,
		ServiceNameApplyCampaignBanners,
		ServiceNameApplyCampaignPrices,
		ServiceNameExpireCoinGrants,
		ServiceNameApplyFreeAfterRules,
		ServiceNameDeliverAnnouncements,
	}
}

// Config is the wiring one process needs to run every job. A zero
// interval takes the default above; a zero retry budget does not, because one
// attempt per episode is a setting rather than an omission, and the process
// that reads the environment is where the unset variable becomes the default.
type Config struct {
	// DB is the ticker role's own pool. Every query below runs on it.
	DB *sql.DB
	// Revalidate records the Next.js cache tags each job answers for. A nil
	// requester makes every drop a no-op, which is what a deployment without a
	// revalidate token gets. These jobs run inside the outbox worker's own
	// process, so the record is all they do: the drain that sends it is seconds
	// away, and an attempt from here would only send the same tags twice.
	Revalidate *revalidate.Requester
	Logger     *slog.Logger

	PublishInterval time.Duration
	// PublishMaxRetries is the retry budget of one episode. Zero is a single
	// attempt; a negative budget is clamped to the same by the runner.
	PublishMaxRetries          int
	FreeWindowInterval         time.Duration
	TenantDayInterval          time.Duration
	PinnedAnnouncementInterval time.Duration
	SeriesPublicationInterval  time.Duration
	CampaignBannerInterval     time.Duration
	CampaignPriceInterval      time.Duration
	CoinExpiryInterval         time.Duration
	FreeAfterInterval          time.Duration
	// ScheduledAnnouncementInterval is how often due announcements are looked
	// for, which bounds how late after its time one goes out.
	ScheduledAnnouncementInterval time.Duration
}

func (c Config) withDefaults() Config {
	if c.Logger == nil {
		c.Logger = slog.Default()
	}
	if c.PublishInterval <= 0 {
		c.PublishInterval = DefaultPublishInterval
	}
	if c.FreeWindowInterval <= 0 {
		c.FreeWindowInterval = DefaultFreeWindowInterval
	}
	if c.TenantDayInterval <= 0 {
		c.TenantDayInterval = DefaultTenantDayInterval
	}
	if c.PinnedAnnouncementInterval <= 0 {
		c.PinnedAnnouncementInterval = DefaultPinnedAnnouncementInterval
	}
	if c.SeriesPublicationInterval <= 0 {
		c.SeriesPublicationInterval = DefaultSeriesPublicationInterval
	}
	if c.CampaignBannerInterval <= 0 {
		c.CampaignBannerInterval = DefaultCampaignBannerInterval
	}
	if c.CampaignPriceInterval <= 0 {
		c.CampaignPriceInterval = DefaultCampaignPriceInterval
	}
	if c.CoinExpiryInterval <= 0 {
		c.CoinExpiryInterval = DefaultCoinExpiryInterval
	}
	if c.FreeAfterInterval <= 0 {
		c.FreeAfterInterval = DefaultFreeAfterInterval
	}
	if c.ScheduledAnnouncementInterval <= 0 {
		c.ScheduledAnnouncementInterval = DefaultScheduledAnnouncementInterval
	}
	return c
}

// Jobs holds the runners for the life of the process. The runners are built
// once rather than per job run because one of them remembers something:
// dayroll keeps the date each tenant was last turned over in memory, and a
// runner rebuilt on every tick would drop a tag for every tenant every minute.
type Jobs struct {
	cfg        Config
	publish    *publishepisodes.Runner
	freeWindow *freewindows.Runner
	tenantDay  *dayroll.Runner
	pinned     *pinnedannouncements.Runner
	series     *seriespublications.Runner
	banners    *campaignbanners.Runner
	prices     *campaignprices.Runner
	coins      *coinexpiry.Runner
	freeAfter  *freeafter.Runner
	scheduled  *scheduledannouncements.Runner
}

// New verifies that cfg.DB can reach every tenant, then constructs the runners
// over it. Every ticker query spans tenants, and an RLS-confined role would
// otherwise make a run with no visible rows look successful.
func New(cfg Config) (*Jobs, error) {
	if cfg.DB == nil {
		return nil, errors.New("tickerjobs: db is nil")
	}
	if err := dbroles.RequireEveryTenant(context.Background(), cfg.DB, "ticker jobs"); err != nil {
		return nil, fmt.Errorf("tickerjobs: %w", err)
	}
	cfg = cfg.withDefaults()
	queries := dbmodels.New(cfg.DB)
	return &Jobs{
		cfg:        cfg,
		publish:    publishepisodes.New(cfg.DB, queries, cfg.Revalidate, cfg.Logger, cfg.PublishMaxRetries),
		freeWindow: freewindows.New(queries, cfg.Revalidate, cfg.Logger),
		tenantDay: dayroll.New(func(ctx context.Context) ([]tenantday.Tenant, error) {
			return tenantday.List(ctx, cfg.DB)
		}, cfg.Revalidate, cfg.Logger),
		pinned:    pinnedannouncements.New(queries, cfg.Revalidate, cfg.Logger),
		series:    seriespublications.New(cfg.DB, queries, cfg.Revalidate, cfg.Logger),
		banners:   campaignbanners.New(queries, cfg.Revalidate, cfg.Logger),
		prices:    campaignprices.New(queries, cfg.Revalidate, cfg.Logger),
		coins:     coinexpiry.New(queries, cfg.Logger),
		freeAfter: freeafter.New(cfg.DB, queries, cfg.Revalidate, cfg.Logger),
		scheduled: scheduledannouncements.New(cfg.DB, cfg.Revalidate, cfg.Logger),
	}, nil
}

// Unhosted is the jobs as a worker replica that leaves the ticker queue to
// another holds them: built without the pool New needs, so none of them can
// run, and only the intervals of cfg are read. Whichever replica River elects
// leader still needs every one of them, hosted or not: it enqueues each
// periodic job, and it retries a job left running by a replica that died only
// when its own registry knows the kind, discarding any other. The client
// handed these must not work QueueName.
func Unhosted(cfg Config) *Jobs {
	return &Jobs{cfg: cfg.withDefaults()}
}

// Register adds the workers to the River client's registry.
func (j *Jobs) Register(workers *river.Workers) error {
	if err := river.AddWorkerSafely(workers, &publishEpisodesWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register publish-episodes worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &applyFreeWindowsWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register apply-free-windows worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &rollTenantDayWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register roll-tenant-day worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &expirePinnedAnnouncementsWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register expire-pinned-announcements worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &applySeriesPublicationsWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register apply-series-publications worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &applyCampaignBannersWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register apply-campaign-banners worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &applyCampaignPricesWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register apply-campaign-prices worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &expireCoinGrantsWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register expire-coin-grants worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &applyFreeAfterRulesWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register apply-free-after-rules worker: %w", err)
	}
	if err := river.AddWorkerSafely(workers, &deliverAnnouncementsWorker{jobs: j}); err != nil {
		return fmt.Errorf("tickerjobs: register deliver-announcements worker: %w", err)
	}
	return nil
}

// scheduled pairs one job's args with the schedule it is enqueued on.
//
// The pairing is named here because River's own PeriodicJob keeps both behind
// unexported fields: built straight into NewPeriodicJob, nothing outside this
// package could tell which interval each kind ended up on, and swapping two of
// them would be a silent mistake.
type scheduled struct {
	schedule river.PeriodicSchedule
	args     river.JobArgs
}

// schedule is what each job runs on, one entry per job.
func (j *Jobs) schedule() []scheduled {
	return []scheduled{
		{schedule: river.PeriodicInterval(j.cfg.PublishInterval), args: PublishEpisodesArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.FreeWindowInterval), args: ApplyFreeWindowsArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.TenantDayInterval), args: RollTenantDayArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.PinnedAnnouncementInterval), args: ExpirePinnedAnnouncementsArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.SeriesPublicationInterval), args: ApplySeriesPublicationsArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.CampaignBannerInterval), args: ApplyCampaignBannersArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.CampaignPriceInterval), args: ApplyCampaignPricesArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.CoinExpiryInterval), args: ExpireCoinGrantsArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.FreeAfterInterval), args: ApplyFreeAfterRulesArgs{}},
		{schedule: river.PeriodicInterval(j.cfg.ScheduledAnnouncementInterval), args: DeliverAnnouncementsArgs{}},
	}
}

// PeriodicJobs is the schedule River enqueues them on.
//
// RunOnStart is what the ticker processes did with their first pass, and every
// job here still needs it: a deployment that was down over a scheduled time, a
// window boundary, or a midnight catches up as soon as it comes back rather
// than at the next interval.
func (j *Jobs) PeriodicJobs() []*river.PeriodicJob {
	entries := j.schedule()
	periodic := make([]*river.PeriodicJob, 0, len(entries))
	for _, entry := range entries {
		periodic = append(periodic, river.NewPeriodicJob(
			entry.schedule,
			func() (river.JobArgs, *river.InsertOpts) { return entry.args, nil },
			&river.PeriodicJobOpts{RunOnStart: true},
		))
	}
	return periodic
}

// Queues is the queue they are enqueued on, for the client that runs them.
func (j *Jobs) Queues() map[string]river.QueueConfig {
	return map[string]river.QueueConfig{QueueName: {MaxWorkers: queueMaxWorkers}}
}

// Settings reports what the jobs were built with, for the startup log of the
// process that runs them.
func (j *Jobs) Settings() []any {
	return []any{
		"publish_interval", j.cfg.PublishInterval,
		"publish_max_retries", j.cfg.PublishMaxRetries,
		"free_window_interval", j.cfg.FreeWindowInterval,
		"tenant_day_interval", j.cfg.TenantDayInterval,
		"pinned_announcement_interval", j.cfg.PinnedAnnouncementInterval,
		"series_publication_interval", j.cfg.SeriesPublicationInterval,
		"campaign_banner_interval", j.cfg.CampaignBannerInterval,
		"campaign_price_interval", j.cfg.CampaignPriceInterval,
		"coin_expiry_interval", j.cfg.CoinExpiryInterval,
		"free_after_interval", j.cfg.FreeAfterInterval,
		"scheduled_announcement_interval", j.cfg.ScheduledAnnouncementInterval,
	}
}

// PublishEpisodesArgs promotes every episode whose scheduled time has passed.
type PublishEpisodesArgs struct{}

func (PublishEpisodesArgs) Kind() string { return kindPublishEpisodes }

func (PublishEpisodesArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ApplyFreeWindowsArgs drops the public site caches at every free window
// boundary that has passed.
type ApplyFreeWindowsArgs struct{}

func (ApplyFreeWindowsArgs) Kind() string { return kindApplyFreeWindows }

func (ApplyFreeWindowsArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// RollTenantDayArgs turns over the caches of every tenant that has entered a
// new calendar day.
type RollTenantDayArgs struct{}

func (RollTenantDayArgs) Kind() string { return kindRollTenantDay }

func (RollTenantDayArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ExpirePinnedAnnouncementsArgs takes down every banner whose pinned window has
// closed.
type ExpirePinnedAnnouncementsArgs struct{}

func (ExpirePinnedAnnouncementsArgs) Kind() string { return kindExpirePinnedAnnouncements }

func (ExpirePinnedAnnouncementsArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ApplySeriesPublicationsArgs drops the public site caches for every series
// whose scheduled publication instant has passed.
type ApplySeriesPublicationsArgs struct{}

func (ApplySeriesPublicationsArgs) Kind() string { return kindApplySeriesPublications }

func (ApplySeriesPublicationsArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ApplyCampaignBannersArgs drops the public site caches at every campaign
// banner boundary that has passed.
type ApplyCampaignBannersArgs struct{}

func (ApplyCampaignBannersArgs) Kind() string { return kindApplyCampaignBanners }

func (ApplyCampaignBannersArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ApplyCampaignPricesArgs drops the public site caches at every campaign price
// boundary that has passed.
type ApplyCampaignPricesArgs struct{}

func (ApplyCampaignPricesArgs) Kind() string { return kindApplyCampaignPrices }

func (ApplyCampaignPricesArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ExpireCoinGrantsArgs records the coins of every grant that expired unspent.
type ExpireCoinGrantsArgs struct{}

func (ExpireCoinGrantsArgs) Kind() string { return kindExpireCoinGrants }

func (ExpireCoinGrantsArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// ApplyFreeAfterRulesArgs opens every episode a series' free-after-publication
// rule has reached.
type ApplyFreeAfterRulesArgs struct{}

func (ApplyFreeAfterRulesArgs) Kind() string { return kindApplyFreeAfterRules }

func (ApplyFreeAfterRulesArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// DeliverAnnouncementsArgs hands every announcement whose scheduled time has
// passed to the outbox.
type DeliverAnnouncementsArgs struct{}

func (DeliverAnnouncementsArgs) Kind() string { return kindDeliverAnnouncements }

func (DeliverAnnouncementsArgs) InsertOpts() river.InsertOpts { return tickerInsertOpts() }

// tickerInsertOpts is what keeps one tenant from being written twice.
//
// Every run of one of these jobs spans every tenant, so two of them at once
// would have two connections publishing the same episode and dropping the same
// tags. Unique over the in-flight states means the insert is skipped while a
// run of that job is still pending, scheduled, running, or waiting to retry —
// which covers both the second worker in a deployment enqueueing its own copy,
// and a pass that outlasts its own interval.
//
// MaxAttempts is 1 because none of them reports failure upwards: each one
// logs what it could not finish and leaves it for the next run, which is what
// made them tickers in the first place. A River retry would only start the same
// full pass again sooner than the schedule already will.
func tickerInsertOpts() river.InsertOpts {
	return river.InsertOpts{
		Queue:       QueueName,
		MaxAttempts: 1,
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

type publishEpisodesWorker struct {
	river.WorkerDefaults[PublishEpisodesArgs]
	jobs *Jobs
}

func (w *publishEpisodesWorker) Timeout(*river.Job[PublishEpisodesArgs]) time.Duration {
	return jobTimeout
}

func (w *publishEpisodesWorker) Work(ctx context.Context, _ *river.Job[PublishEpisodesArgs]) error {
	ctx, end := startRun(ctx, ServiceNamePublishEpisodes, kindPublishEpisodes)
	defer end()
	w.jobs.publish.RunOnce(ctx)
	return nil
}

type applyFreeWindowsWorker struct {
	river.WorkerDefaults[ApplyFreeWindowsArgs]
	jobs *Jobs
}

func (w *applyFreeWindowsWorker) Timeout(*river.Job[ApplyFreeWindowsArgs]) time.Duration {
	return jobTimeout
}

func (w *applyFreeWindowsWorker) Work(ctx context.Context, _ *river.Job[ApplyFreeWindowsArgs]) error {
	ctx, end := startRun(ctx, ServiceNameApplyFreeWindows, kindApplyFreeWindows)
	defer end()
	w.jobs.freeWindow.RunOnce(ctx)
	return nil
}

type rollTenantDayWorker struct {
	river.WorkerDefaults[RollTenantDayArgs]
	jobs *Jobs
}

func (w *rollTenantDayWorker) Timeout(*river.Job[RollTenantDayArgs]) time.Duration {
	return jobTimeout
}

func (w *rollTenantDayWorker) Work(ctx context.Context, _ *river.Job[RollTenantDayArgs]) error {
	ctx, end := startRun(ctx, ServiceNameRollTenantDay, kindRollTenantDay)
	defer end()
	w.jobs.tenantDay.RunOnce(ctx, time.Now())
	return nil
}

type expirePinnedAnnouncementsWorker struct {
	river.WorkerDefaults[ExpirePinnedAnnouncementsArgs]
	jobs *Jobs
}

func (w *expirePinnedAnnouncementsWorker) Timeout(*river.Job[ExpirePinnedAnnouncementsArgs]) time.Duration {
	return jobTimeout
}

func (w *expirePinnedAnnouncementsWorker) Work(ctx context.Context, _ *river.Job[ExpirePinnedAnnouncementsArgs]) error {
	ctx, end := startRun(ctx, ServiceNameExpirePinnedAnnouncements, kindExpirePinnedAnnouncements)
	defer end()
	w.jobs.pinned.RunOnce(ctx)
	return nil
}

type applySeriesPublicationsWorker struct {
	river.WorkerDefaults[ApplySeriesPublicationsArgs]
	jobs *Jobs
}

func (w *applySeriesPublicationsWorker) Timeout(*river.Job[ApplySeriesPublicationsArgs]) time.Duration {
	return jobTimeout
}

func (w *applySeriesPublicationsWorker) Work(ctx context.Context, _ *river.Job[ApplySeriesPublicationsArgs]) error {
	ctx, end := startRun(ctx, ServiceNameApplySeriesPublications, kindApplySeriesPublications)
	defer end()
	w.jobs.series.RunOnce(ctx)
	return nil
}

type applyCampaignBannersWorker struct {
	river.WorkerDefaults[ApplyCampaignBannersArgs]
	jobs *Jobs
}

func (w *applyCampaignBannersWorker) Timeout(*river.Job[ApplyCampaignBannersArgs]) time.Duration {
	return jobTimeout
}

func (w *applyCampaignBannersWorker) Work(ctx context.Context, _ *river.Job[ApplyCampaignBannersArgs]) error {
	ctx, end := startRun(ctx, ServiceNameApplyCampaignBanners, kindApplyCampaignBanners)
	defer end()
	w.jobs.banners.RunOnce(ctx)
	return nil
}

type applyCampaignPricesWorker struct {
	river.WorkerDefaults[ApplyCampaignPricesArgs]
	jobs *Jobs
}

func (w *applyCampaignPricesWorker) Timeout(*river.Job[ApplyCampaignPricesArgs]) time.Duration {
	return jobTimeout
}

func (w *applyCampaignPricesWorker) Work(ctx context.Context, _ *river.Job[ApplyCampaignPricesArgs]) error {
	ctx, end := startRun(ctx, ServiceNameApplyCampaignPrices, kindApplyCampaignPrices)
	defer end()
	w.jobs.prices.RunOnce(ctx)
	return nil
}

type expireCoinGrantsWorker struct {
	river.WorkerDefaults[ExpireCoinGrantsArgs]
	jobs *Jobs
}

func (w *expireCoinGrantsWorker) Timeout(*river.Job[ExpireCoinGrantsArgs]) time.Duration {
	return jobTimeout
}

func (w *expireCoinGrantsWorker) Work(ctx context.Context, _ *river.Job[ExpireCoinGrantsArgs]) error {
	ctx, end := startRun(ctx, ServiceNameExpireCoinGrants, kindExpireCoinGrants)
	defer end()
	w.jobs.coins.RunOnce(ctx)
	return nil
}

type applyFreeAfterRulesWorker struct {
	river.WorkerDefaults[ApplyFreeAfterRulesArgs]
	jobs *Jobs
}

func (w *applyFreeAfterRulesWorker) Timeout(*river.Job[ApplyFreeAfterRulesArgs]) time.Duration {
	return jobTimeout
}

func (w *applyFreeAfterRulesWorker) Work(ctx context.Context, _ *river.Job[ApplyFreeAfterRulesArgs]) error {
	ctx, end := startRun(ctx, ServiceNameApplyFreeAfterRules, kindApplyFreeAfterRules)
	defer end()
	w.jobs.freeAfter.RunOnce(ctx)
	return nil
}

type deliverAnnouncementsWorker struct {
	river.WorkerDefaults[DeliverAnnouncementsArgs]
	jobs *Jobs
}

func (w *deliverAnnouncementsWorker) Timeout(*river.Job[DeliverAnnouncementsArgs]) time.Duration {
	return jobTimeout
}

func (w *deliverAnnouncementsWorker) Work(ctx context.Context, _ *river.Job[DeliverAnnouncementsArgs]) error {
	ctx, end := startRun(ctx, ServiceNameDeliverAnnouncements, kindDeliverAnnouncements)
	defer end()
	w.jobs.scheduled.RunOnce(ctx)
	return nil
}

// startRun opens the span a pass hangs off, taken from the provider registered
// for that job's own service.name.
//
// A trace UI attributes a trace to the service of its root span, so this is
// what keeps them apart now that they share a process: a run of
// publish-episodes is still a publira-publish-episodes trace. The spans inside
// it — the runner's own, and every statement the instrumented pool issues —
// belong to the worker that executed it and carry its name, the way they do for
// every other job in the process.
func startRun(ctx context.Context, serviceName, kind string) (context.Context, func()) {
	tracer := tracing.TracerProvider(serviceName).Tracer("github.com/publira/publira/server/internal/tickerjobs")
	ctx, span := tracer.Start(ctx, kind)
	return ctx, func() { span.End() }
}
