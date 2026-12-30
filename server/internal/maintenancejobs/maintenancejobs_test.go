package maintenancejobs

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"

	"github.com/publira/publira/server/internal/storage"
)

func TestNewRejectsAMissingPool(t *testing.T) {
	if _, err := New(Config{}); err == nil {
		t.Fatal("New with no DB returned no error, want one")
	}
}

// The tunables are read once, at startup, so a value an operator mistyped stops
// the worker with the variable's name instead of failing every scheduled pass
// from then on.
func TestNewRejectsAMistypedTunable(t *testing.T) {
	t.Setenv("PUBLIRA_CONTENT_EVENTS_PURGE_CHUNK_SIZE", "0")
	_, err := New(Config{DB: &sql.DB{}})
	if err == nil {
		t.Fatal("New with an invalid chunk size returned no error, want one")
	}
	if !strings.Contains(err.Error(), "PUBLIRA_CONTENT_EVENTS_PURGE_CHUNK_SIZE") {
		t.Fatalf("error = %v, want it to name the variable", err)
	}
}

// Every run of one of these spans every tenant, so two at once would restate
// the same rows or delete the same chunk twice. The unique states are what stop
// a second instance of the worker and a pass that outlasts its own interval.
func TestEveryJobIsUniqueWhileOneIsInFlight(t *testing.T) {
	for _, args := range EveryArgs() {
		opts := insertOptsOf(t, args)
		wantQueue := QueueName
		switch args.(type) {
		case BuildSearchIndexArgs:
			wantQueue = SearchIndexQueueName
		case ReconcilePaymentsArgs:
			wantQueue = PaymentReconciliationQueueName
		case BuildDataExportsArgs:
			wantQueue = DataExportQueueName
		case EraseTenantsArgs:
			wantQueue = TenantErasureQueueName
		}
		if opts.Queue != wantQueue {
			t.Fatalf("%s queue = %q, want %q", args.Kind(), opts.Queue, wantQueue)
		}
		if opts.MaxAttempts != maxAttempts {
			t.Fatalf("%s max attempts = %d, want %d", args.Kind(), opts.MaxAttempts, maxAttempts)
		}
		for _, state := range inFlight() {
			if !slices.Contains(opts.UniqueOpts.ByState, state) {
				t.Fatalf("%s unique states = %v, want them to include %s", args.Kind(), opts.UniqueOpts.ByState, state)
			}
		}
	}
}

// A purge runs on start, so without a completed run counting against the
// insert every restart would be a pass of its own. Each is kept to one run per
// interval, the same interval it is scheduled on, and so is the voided
// purchase sync, whose every pass rereads the same window.
//
// Every other kind keeps no completed run as a reason to skip one: each only
// takes up what is waiting or owed, so a run that finds nothing to do is the
// answer rather than a waste.
func TestOnlyAPurgeCountsACompletedRunAgainstTheNext(t *testing.T) {
	uniqueOnlyInFlight := []string{
		kindProjectEpisodeReads,
		kindAggregateContentStats,
		kindAggregateRankings,
		kindBuildRecommendFeatures,
		kindCloseRoyaltyStatements,
		kindBuildSearchIndex,
		kindReconcilePayments,
		kindBuildDataExports,
		kindEraseTenants,
	}
	oncePerInterval := map[string]time.Duration{
		kindPurgeContentEvents:               contentEventPurgeInterval,
		kindPurgeRankingSnapshots:            rankingSnapshotPurgeInterval,
		kindPurgeMfaChallenges:               mfaChallengePurgeInterval,
		kindPurgeWithdrawnComments:           withdrawnCommentPurgeInterval,
		kindPurgeOrphanImages:                orphanImagePurgeInterval,
		kindPurgeWebhookDeliveries:           webhookDeliveryPurgeInterval,
		kindPurgeNotificationEmailDeliveries: notificationEmailDeliveryPurgeInterval,
		kindPurgeOutboxEvents:                outboxEventPurgeInterval,
		kindPurgeDataExports:                 dataExportPurgeInterval,
		kindSyncGooglePlayVoidedPurchases:    googlePlayVoidedPurchaseInterval,
	}
	for _, r := range registrations() {
		kind := r.args.Kind()
		opts := insertOptsOf(t, r.args)
		wantStates := inFlight()
		wantPeriod, once := oncePerInterval[kind]
		if once {
			wantStates = append(wantStates, rivertype.JobStateCompleted)
			if r.interval != wantPeriod {
				t.Errorf("%s is scheduled every %v, want its unique period %v", kind, r.interval, wantPeriod)
			}
		} else if !slices.Contains(uniqueOnlyInFlight, kind) {
			t.Errorf("%s is in neither list of this test", kind)
			continue
		}
		if opts.UniqueOpts.ByPeriod != wantPeriod {
			t.Errorf("%s unique period = %v, want %v", kind, opts.UniqueOpts.ByPeriod, wantPeriod)
		}
		if !slices.Equal(opts.UniqueOpts.ByState, wantStates) {
			t.Errorf("%s unique states = %v, want %v", kind, opts.UniqueOpts.ByState, wantStates)
		}
	}
}

// A rebuild walks every tenant and a purge drains a table, so they run on a
// queue of their own rather than holding workers the outbox drain is sized for.
// The search index build has a second one, so a saved engine is not waiting
// behind the daily rebuilds, and one worker on it, so two builds never fill
// the same alias. The payment reconciliations have a third for the same
// reason, since a Tenant admin is waiting on each, the readers' archives a
// fourth, since a reader is waiting on each, and the erasure of deleted
// tenants a fifth, since an operator is waiting on each.
func TestJobsRunOnTheirOwnQueue(t *testing.T) {
	jobs := newJobs(t, Config{DB: &sql.DB{}})

	queues := jobs.Queues()
	if len(queues) != 5 {
		t.Fatalf("queues = %v, want exactly five", queues)
	}
	for name, maxWorkers := range map[string]int{QueueName: queueMaxWorkers, SearchIndexQueueName: 1, PaymentReconciliationQueueName: 1, DataExportQueueName: 1, TenantErasureQueueName: 1} {
		queue, ok := queues[name]
		if !ok {
			t.Fatalf("queues = %v, want one named %q", queues, name)
		}
		if queue.MaxWorkers != maxWorkers {
			t.Fatalf("%s max workers = %d, want %d", name, queue.MaxWorkers, maxWorkers)
		}
	}
	if _, ok := queues[river.QueueDefault]; ok {
		t.Fatalf("queues = %v, want the default queue left to the outbox drain", queues)
	}
}

// laterChainLinks are the kinds of the daily rebuild chain after its head.
var laterChainLinks = []string{kindAggregateContentStats, kindAggregateRankings, kindBuildRecommendFeatures}

// Only the head of the daily rebuild chain is scheduled, since each link
// enqueues the next. Every other kind is scheduled on its own.
func TestOnlyTheLaterChainLinksAreLeftOffTheSchedule(t *testing.T) {
	var unscheduled []string
	for _, r := range registrations() {
		if r.interval == onlyEnqueuedByAnotherKind {
			unscheduled = append(unscheduled, r.args.Kind())
		}
	}
	if !slices.Equal(unscheduled, laterChainLinks) {
		t.Fatalf("kinds left off the schedule = %v, want %v", unscheduled, laterChainLinks)
	}

	jobs := newJobs(t, Config{DB: &sql.DB{}})
	if got, want := len(jobs.PeriodicJobs()), len(EveryArgs())-len(laterChainLinks); got != want {
		t.Fatalf("periodic jobs = %d, want one per scheduled kind (%d)", got, want)
	}
}

// A replica that hosts neither queue opens no pool for them, and may still be
// the leader that enqueues these jobs and rescues one another replica left
// running.
func TestUnhostedNeedsNoPool(t *testing.T) {
	t.Setenv("PUBLIRA_CONTENT_EVENTS_PURGE_CHUNK_SIZE", "0")
	jobs := Unhosted()
	if err := jobs.Register(river.NewWorkers()); err != nil {
		t.Fatalf("Register: %v", err)
	}
	if got, want := len(jobs.PeriodicJobs()), len(EveryArgs())-len(laterChainLinks); got != want {
		t.Fatalf("periodic jobs = %d, want the same %d a hosted set schedules", got, want)
	}
}

func TestEveryKindIsNamespacedAndDistinct(t *testing.T) {
	seen := make(map[string]bool)
	for _, args := range EveryArgs() {
		kind := args.Kind()
		if !strings.HasPrefix(kind, "maintenance.") {
			t.Fatalf("kind %q is not namespaced under maintenance.", kind)
		}
		if seen[kind] {
			t.Fatalf("kind %q is declared twice", kind)
		}
		seen[kind] = true
	}
}

// A trace UI attributes a trace to the service of its root span, so a kind with
// no name of its own would report its runs as the worker process itself. The
// names are written out rather than read from the registrations, so a kind
// dropped from those is missed here.
func TestServiceNamesCoverEveryKind(t *testing.T) {
	var want []string
	for _, args := range EveryArgs() {
		want = append(want, "publira-"+strings.ReplaceAll(strings.TrimPrefix(args.Kind(), "maintenance."), "_", "-"))
	}
	got := ServiceNames()
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("service names = %v, want one per registered kind %v", got, want)
	}
}

// River refuses a kind its registry already holds, so an error is how a
// registered kind reports itself, which is the only way to read a Workers
// bundle back.
func TestRegisterAddsAWorkerForEveryKind(t *testing.T) {
	jobs := newJobs(t, Config{DB: &sql.DB{}, Storage: stubSource{}})

	workers := river.NewWorkers()
	if err := jobs.Register(workers); err != nil {
		t.Fatalf("Register: %v", err)
	}
	for _, r := range registrations() {
		if err := r.addWorker(workers, jobs); err == nil {
			t.Errorf("kind %q has no registered worker", r.args.Kind())
		}
	}
}

// A platform that has not configured its object store yet cannot sweep it, and
// no retry would change that, so the run is cancelled with the reason rather
// than retried until River discards it.
func TestPurgeOrphanImagesCancelsWithoutConfiguredStorage(t *testing.T) {
	jobs := newJobs(t, Config{DB: &sql.DB{}, Storage: stubSource{err: storage.ErrNotConfigured}})

	err := (&purgeOrphanImagesWorker{jobs: jobs}).Work(context.Background(), jobOf(PurgeOrphanImagesArgs{}))
	var cancel *river.JobCancelError
	if !errors.As(err, &cancel) {
		t.Fatalf("Work error = %v, want a JobCancelError", err)
	}
	if !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Work error = %v, want it to wrap %v", err, storage.ErrNotConfigured)
	}
}

// A failed pass is found from a trace or a log line, and both have to lead to
// the river_job row that holds its error and its retries.
func TestAFailedPassNamesItsJobInTheTraceAndTheLog(t *testing.T) {
	recorder := tracetest.NewSpanRecorder()
	previous := otel.GetTracerProvider()
	otel.SetTracerProvider(sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder)))
	t.Cleanup(func() { otel.SetTracerProvider(previous) })

	var logs bytes.Buffer
	jobs := newJobs(t, Config{
		DB:      &sql.DB{},
		Storage: stubSource{err: errors.New("bucket unreachable")},
		Logger:  slog.New(slog.NewJSONHandler(&logs, nil)),
	})
	job := jobOf(PurgeOrphanImagesArgs{})
	job.ID = 42
	job.Attempt = 2

	if err := (&purgeOrphanImagesWorker{jobs: jobs}).Work(context.Background(), job); err == nil {
		t.Fatal("Work succeeded, want the storage error")
	}

	spans := recorder.Ended()
	if len(spans) != 1 {
		t.Fatalf("ended spans = %d, want 1", len(spans))
	}
	span := spans[0]
	if span.Name() != kindPurgeOrphanImages {
		t.Fatalf("span name = %q, want %q", span.Name(), kindPurgeOrphanImages)
	}
	if span.Status().Code != codes.Error {
		t.Fatalf("span status = %v, want %v", span.Status().Code, codes.Error)
	}
	attrs := map[attribute.Key]attribute.Value{}
	for _, kv := range span.Attributes() {
		attrs[kv.Key] = kv.Value
	}
	if got := attrs["river.job.id"].AsInt64(); got != 42 {
		t.Fatalf("river.job.id = %d, want 42", got)
	}
	if got := attrs["river.job.attempt"].AsInt64(); got != 2 {
		t.Fatalf("river.job.attempt = %d, want 2", got)
	}

	var line struct {
		Kind    string `json:"job_kind"`
		ID      int64  `json:"job_id"`
		Attempt int    `json:"attempt"`
	}
	if err := json.Unmarshal(logs.Bytes(), &line); err != nil {
		t.Fatalf("decode the pass's log line %q: %v", logs.String(), err)
	}
	if line.Kind != kindPurgeOrphanImages || line.ID != 42 || line.Attempt != 2 {
		t.Fatalf("log line names job %+v, want %s 42 attempt 2", line, kindPurgeOrphanImages)
	}
}

// jobOf wraps args in the row River hands a worker, as a job of its kind.
func jobOf[T river.JobArgs](args T) *river.Job[T] {
	return &river.Job[T]{JobRow: &rivertype.JobRow{Kind: args.Kind()}, Args: args}
}

func inFlight() []rivertype.JobState {
	return []rivertype.JobState{
		rivertype.JobStateAvailable,
		rivertype.JobStatePending,
		rivertype.JobStateRunning,
		rivertype.JobStateRetryable,
		rivertype.JobStateScheduled,
	}
}

func insertOptsOf(t *testing.T, args river.JobArgs) river.InsertOpts {
	t.Helper()
	withOpts, ok := args.(river.JobArgsWithInsertOpts)
	if !ok {
		t.Fatalf("%s does not declare insert options", args.Kind())
	}
	return withOpts.InsertOpts()
}

func newJobs(t *testing.T, cfg Config) *Jobs {
	t.Helper()
	jobs, err := New(cfg)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return jobs
}

// stubSource stands in for the resolved bucket. It answers err, and no
// reclaimer, because no test here reaches a listing.
type stubSource struct{ err error }

func (s stubSource) Reclaimer(context.Context) (storage.Reclaimer, string, error) {
	return nil, "", s.err
}
