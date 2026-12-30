package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverdatabasesql"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBWorkerProcessesTestEvent(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertTestEvent(t, ctx, queries, tenant.ID, "test:success", outbox.TestPayload{})

	w := startTestWorker(t, pg.DB, outbox.Config{})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	waitMetric(t, ctx, "done", &w.Metrics().Done, 1)
	waitMetric(t, ctx, "claimed", &w.Metrics().Claimed, 1)
}

func TestDBWorkerRetriesThenSucceeds(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertTestEvent(t, ctx, queries, tenant.ID, "test:retry-ok", outbox.TestPayload{FailUntilAttempt: 2})

	w := startTestWorker(t, pg.DB, outbox.Config{})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 2 {
		t.Fatalf("attempts = %d, want 2", got.Attempts)
	}
	waitMetric(t, ctx, "retry", &w.Metrics().Retry, 2)
}

func TestDBWorkerMarksDeadAfterMaxAttempts(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertTestEvent(t, ctx, queries, tenant.ID, "test:dead", outbox.TestPayload{Fail: true})

	w := startTestWorker(t, pg.DB, outbox.Config{MaxAttempts: 3})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 3 {
		t.Fatalf("attempts = %d, want 3", got.Attempts)
	}
	if !got.LastError.Valid || got.LastError.String == "" {
		t.Fatal("dead event missing last_error")
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

// A failure no retry can mend, such as a mail refused for good, is given up on
// at once, however much of the retry budget is left.
func TestDBWorkerMarksAPermanentFailureDeadOnItsFirstAttempt(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:permanent")

	const reason = "the payload names no recipient"
	var calls atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		calls.Add(1)
		return outbox.Permanent(errors.New(reason))
	})
	w := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers, MaxAttempts: 3})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1", got.Attempts)
	}
	if got.LastError.String != reason {
		t.Fatalf("last_error = %q, want %q", got.LastError.String, reason)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
	if n := calls.Load(); n != 1 {
		t.Fatalf("handler ran %d times, want 1", n)
	}
	if n := w.Metrics().Retry.Load(); n != 0 {
		t.Fatalf("retry metric = %d, want 0", n)
	}
}

// A worker of the release before an upgrade meets the event types only the new
// release writes. It leaves such an event pending for the new release's worker,
// running beside it, rather than marking it dead, and charges it no attempt.
func TestDBWorkerLeavesUnknownEventTypeForAWorkerThatHandlesIt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:unknown-handled")

	older := startTestWorker(t, pg.DB, outbox.Config{UnknownTypeWait: 20 * time.Millisecond})
	waitMetric(t, ctx, "claimed", &older.Metrics().Claimed, 2)
	got, err := queries.GetOutboxEvent(ctx, event.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	if got.Status == outbox.StatusDead {
		t.Fatalf("status = %q, want the event left for another worker", got.Status)
	}
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if !strings.Contains(got.LastError.String, "left for a worker that handles it") {
		t.Fatalf("last_error = %q, want the reason it is waiting", got.LastError.String)
	}

	var handled atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		handled.Add(1)
		return nil
	})
	newer := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers, UnknownTypeWait: 20 * time.Millisecond})

	got = waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	waitMetric(t, ctx, "done", &newer.Metrics().Done, 1)
	if n := handled.Load(); n != 1 {
		t.Fatalf("handler ran %d times, want 1", n)
	}
	if n := older.Metrics().Dead.Load(); n != 0 {
		t.Fatalf("older worker dead metric = %d, want 0", n)
	}
}

// A handler that cannot go on until something outside the outbox changes
// answers Blocked, and its event waits for that rather than spending the retry
// budget: with one attempt allowed, an ordinary failure would mark it dead.
func TestDBWorkerLeavesABlockedEventWaitingWithoutChargingAnAttempt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:blocked")

	var calls atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		if calls.Add(1) < 3 {
			return outbox.Blocked(errors.New("the tenant's settings are switched off"))
		}
		return nil
	})
	w := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers, MaxAttempts: 1, BlockedWait: 20 * time.Millisecond})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if n := calls.Load(); n != 3 {
		t.Fatalf("handler ran %d times, want 3", n)
	}
	if n := w.Metrics().Dead.Load(); n != 0 {
		t.Fatalf("dead metric = %d, want 0", n)
	}
}

// A type no running release handles cannot wait forever: once the event has
// waited out the window, the worker marks it dead as it marks any permanent
// failure.
func TestDBWorkerMarksUnknownEventTypeDeadAfterTheWindow(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:unknown-dead")
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET created_at = NOW() - interval '25 hours'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("age event: %v", err)
	}

	w := startTestWorker(t, pg.DB, outbox.Config{})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1 (permanent, no retries)", got.Attempts)
	}
	if want := `unknown outbox event type "` + unknownEventType + `"`; got.LastError.String != want {
		t.Fatalf("last_error = %q, want %q", got.LastError.String, want)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

// A worker of the release before an upgrade meets an event of a type it
// handles whose row holds a value only the new release writes. Its handler
// answers Unrecognized, and the event waits for the new release's worker as an
// event of an unknown type does, with no attempt charged: with one attempt
// allowed, an ordinary failure would mark it dead.
func TestDBWorkerLeavesAnUnrecognizedEventForAWorkerThatHandlesIt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:unrecognized")

	var calls atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		if calls.Add(1) < 3 {
			return outbox.Unrecognized(errors.New(`announcement delivery "staff_only" is not one the fan-out knows`))
		}
		return nil
	})
	w := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers, MaxAttempts: 1, UnknownTypeWait: 20 * time.Millisecond})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if n := calls.Load(); n != 3 {
		t.Fatalf("handler ran %d times, want 3", n)
	}
	if n := w.Metrics().Dead.Load(); n != 0 {
		t.Fatalf("dead metric = %d, want 0", n)
	}
}

// A value no running release knows cannot wait forever either: past the window
// an event of an unknown type waits, the worker marks it dead.
func TestDBWorkerMarksAnUnrecognizedEventDeadAfterTheWindow(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:unrecognized-dead")
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET created_at = NOW() - interval '25 hours'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("age event: %v", err)
	}

	const reason = `announcement delivery "staff_only" is not one the fan-out knows`
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		return outbox.Unrecognized(errors.New(reason))
	})
	w := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1 (permanent, no retries)", got.Attempts)
	}
	if got.LastError.String != reason {
		t.Fatalf("last_error = %q, want %q", got.LastError.String, reason)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

const unknownEventType = "not_a_real_event"

func insertUnknownTypeEvent(
	t *testing.T,
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	key string,
) dbmodels.OutboxEvent {
	t.Helper()
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      unknownEventType,
		Payload:        json.RawMessage(`{"tenant_id":"` + tenantID.String() + `"}`),
		IdempotencyKey: key,
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent %s: %v", key, err)
	}
	return event
}

func TestDBWorkerPicksUpPendingAfterRestart(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)

	first := insertTestEvent(t, ctx, queries, tenant.ID, "test:restart-1", outbox.TestPayload{})
	w := startTestWorker(t, pg.DB, outbox.Config{})
	waitStatus(t, ctx, queries, first.ID, outbox.StatusDone)

	stopCtx, stopCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer stopCancel()
	if err := w.Stop(stopCtx); err != nil {
		t.Fatalf("stop: %v", err)
	}

	second := insertTestEvent(t, ctx, queries, tenant.ID, "test:restart-2", outbox.TestPayload{})
	startTestWorker(t, pg.DB, outbox.Config{})
	waitStatus(t, ctx, queries, second.ID, outbox.StatusDone)
}

func TestDBWorkerRecoversStaleProcessing(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertTestEvent(t, ctx, queries, tenant.ID, "test:stale", outbox.TestPayload{})

	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET status = 'processing', updated_at = NOW() - interval '1 minute'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("stick processing: %v", err)
	}

	startTestWorker(t, pg.DB, outbox.Config{StaleProcessing: 50 * time.Millisecond})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	// Nothing recorded how the stalled attempt ended, so the reclaim charges
	// it: otherwise a worker that dies on every attempt would never spend the
	// event's budget.
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1", got.Attempts)
	}
}

// The drain claims rows whatever River's queue already holds, so behind a
// backlog that takes longer than StaleProcessing to work through, a row waits
// in processing for its job and the job starts long after the claim. That row
// has not stalled: the reclaim leaves it to its job, so every event is handled
// once, in its turn, and none is charged an attempt for waiting.
//
// The worker's own reclaim waits in River's queue behind the process jobs
// enqueued before it, so it reaches the backlog only as the last of them run,
// and whether any are still waiting then is a matter of timing. The test puts
// a reclaim at the head of the queue instead, once every claim is older than
// the grace period, and the backlog still has rows waiting behind it when that
// reclaim runs.
func TestDBWorkerDoesNotReclaimRowsWaitingBehindABacklog(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)

	// Four workers take at least three seconds to work through forty events
	// of 300ms each, three times the grace period, while no handler outlasts
	// it. A slower runner only leaves more of the backlog waiting.
	const (
		backlog         = 40
		handlerTime     = 300 * time.Millisecond
		maxWorkers      = 4
		staleProcessing = time.Second
	)
	events := make([]dbmodels.OutboxEvent, 0, backlog)
	for i := range backlog {
		events = append(events, insertUnknownTypeEvent(t, ctx, queries, tenant.ID, fmt.Sprintf("test:backlog-%02d", i)))
	}

	var mu sync.Mutex
	calls := map[uuid.UUID]int{}
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(ctx context.Context, event dbmodels.OutboxEvent) error {
		mu.Lock()
		calls[event.ID]++
		mu.Unlock()
		select {
		case <-time.After(handlerTime):
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	// The worker's own reclaim does not run within the test: it is not
	// enqueued on start, and an hour passes before it is.
	startTestWorker(t, pg.DB, outbox.Config{
		Handlers:        handlers,
		MaxWorkers:      maxWorkers,
		StaleProcessing: staleProcessing,
		ReclaimInterval: time.Hour,
	})

	// One drain claims the whole backlog, which is under the claim limit.
	claimedBy := waitBacklogClaimed(t, ctx, pg.DB)
	time.Sleep(staleProcessing)

	// River runs the available job scheduled earliest first, so a reclaim
	// dated before the backlog takes the next slot a process job frees, ahead
	// of the rest of it. It is dated in the same transaction that inserts it:
	// River inserts a job given a time of its own as scheduled, and leaves it
	// for its scheduler to make available seconds later.
	reclaim := insertReclaimAheadOf(t, ctx, pg.DB, claimedBy)
	reclaimedAt := waitJobCompleted(t, ctx, pg.DB, reclaim)

	for _, event := range events {
		got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
		if got.Attempts != 0 || got.LastError.Valid {
			t.Errorf("event %s done after %d attempts (last_error %q), want none charged", event.IdempotencyKey, got.Attempts, got.LastError.String)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	for _, event := range events {
		if n := calls[event.ID]; n != 1 {
			t.Errorf("event %s handled %d times, want once", event.IdempotencyKey, n)
		}
	}

	// The reclaim did run with rows claimed longer ago than the grace period
	// still waiting for their job; otherwise the test would pass with any
	// reclaim at all.
	var waiting int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*) FROM river_job
		WHERE kind = 'outbox.process' AND attempted_at > $1
	`, reclaimedAt).Scan(&waiting); err != nil {
		t.Fatalf("count jobs started after the reclaim: %v", err)
	}
	if waiting == 0 {
		t.Fatal("no row was waiting behind the backlog when the reclaim ran")
	}
}

// insertReclaimAheadOf inserts an available reclaim job scheduled an hour
// before scheduledBefore and returns its id.
func insertReclaimAheadOf(t *testing.T, ctx context.Context, db *sql.DB, scheduledBefore time.Time) int64 {
	t.Helper()
	client, err := river.NewClient(riverdatabasesql.New(db), &river.Config{})
	if err != nil {
		t.Fatalf("river insert client: %v", err)
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	res, err := client.InsertTx(ctx, tx, outbox.ReclaimArgs{}, nil)
	if err != nil {
		t.Fatalf("insert reclaim: %v", err)
	}
	if res.UniqueSkippedAsDuplicate {
		t.Fatal("insert reclaim: skipped as a duplicate of a reclaim already queued")
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE river_job SET scheduled_at = $2 WHERE id = $1
	`, res.Job.ID, scheduledBefore.Add(-time.Hour)); err != nil {
		t.Fatalf("schedule reclaim: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit reclaim: %v", err)
	}
	return res.Job.ID
}

// waitBacklogClaimed waits until no outbox row is pending and returns the
// database's clock then, which every claim precedes.
func waitBacklogClaimed(t *testing.T, ctx context.Context, db *sql.DB) time.Time {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		var pending int
		var now time.Time
		if err := db.QueryRowContext(ctx, `
			SELECT count(*), now() FROM outbox_events WHERE status = 'pending'
		`).Scan(&pending, &now); err != nil {
			t.Fatalf("count pending: %v", err)
		}
		if pending == 0 {
			return now
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("the backlog was not claimed")
	return time.Time{}
}

// waitJobCompleted waits until River has completed the job and returns when
// River started it.
func waitJobCompleted(t *testing.T, ctx context.Context, db *sql.DB, id int64) time.Time {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	var state string
	for time.Now().Before(deadline) {
		var attemptedAt sql.NullTime
		if err := db.QueryRowContext(ctx, `
			SELECT state, attempted_at FROM river_job WHERE id = $1
		`, id).Scan(&state, &attemptedAt); err != nil {
			t.Fatalf("read job %d: %v", id, err)
		}
		if state == "completed" {
			return attemptedAt.Time
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("job %d state = %q, want completed", id, state)
	return time.Time{}
}

// The reclaim runs on an interval of its own rather than on every drain: the
// drains keep claiming due rows while a stale one waits for the next reclaim.
func TestDBWorkerDoesNotReclaimOnEveryDrain(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	stale := insertTestEvent(t, ctx, queries, tenant.ID, "test:stale-waits", outbox.TestPayload{})
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET status = 'processing', updated_at = NOW() - interval '1 minute'
		WHERE id = $1
	`, stale.ID); err != nil {
		t.Fatalf("stick processing: %v", err)
	}

	startTestWorker(t, pg.DB, outbox.Config{
		StaleProcessing: 50 * time.Millisecond,
		ReclaimInterval: time.Hour,
	})
	// The drain that claimed this row would have reclaimed the stale one
	// first, had the reclaim still run in every drain.
	due := insertTestEvent(t, ctx, queries, tenant.ID, "test:due", outbox.TestPayload{})
	waitStatus(t, ctx, queries, due.ID, outbox.StatusDone)

	got, err := queries.GetOutboxEvent(ctx, stale.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	if got.Status != outbox.StatusProcessing || got.Attempts != 0 {
		t.Fatalf("stale row = %s after %d attempts, want processing and uncharged until the reclaim's own interval", got.Status, got.Attempts)
	}
}

// River cancels a handler's context once the job timeout passes. The worker
// still records the attempt as failed, with a context of its own, so a handler
// that always outlasts the timeout spends its budget and dies instead of
// leaving the row in processing for the stale reclaim.
func TestDBWorkerMarksAHandlerThatOutlastsTheJobTimeoutDead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:timeout")

	var calls atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(ctx context.Context, _ dbmodels.OutboxEvent) error {
		calls.Add(1)
		<-ctx.Done()
		return ctx.Err()
	})
	// Reclaim is off, so only the attempts the worker records can kill it.
	w := startTestWorker(t, pg.DB, outbox.Config{
		Handlers:        handlers,
		MaxAttempts:     3,
		JobTimeout:      100 * time.Millisecond,
		StaleProcessing: -1,
	})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 3 {
		t.Fatalf("attempts = %d, want 3", got.Attempts)
	}
	if !strings.Contains(got.LastError.String, "job timeout") {
		t.Fatalf("last_error = %q, want the job timeout", got.LastError.String)
	}
	if n := calls.Load(); n != 3 {
		t.Fatalf("handler ran %d times, want 3", n)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

// A handler that panics fails its attempt like one that returns an error. Left
// to River, the panic would fail the job without the row recording anything.
func TestDBWorkerMarksAPanickingHandlerDead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:panic")

	var calls atomic.Int64
	handlers := outbox.NewRegistry()
	handlers.Register(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		calls.Add(1)
		panic("handler bug")
	})
	w := startTestWorker(t, pg.DB, outbox.Config{
		Handlers:        handlers,
		MaxAttempts:     3,
		StaleProcessing: -1,
	})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 3 {
		t.Fatalf("attempts = %d, want 3", got.Attempts)
	}
	if !strings.Contains(got.LastError.String, "handler panicked: handler bug") {
		t.Fatalf("last_error = %q, want the panic", got.LastError.String)
	}
	if n := calls.Load(); n != 3 {
		t.Fatalf("handler ran %d times, want 3", n)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

// A worker that dies on every attempt records no failure. The reclaim charges
// each stall to the event's budget, its own where it was registered with one,
// and the reclaim that exhausts it marks the event dead.
func TestDBWorkerStaleReclaimMarksACrashLoopDead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertUnknownTypeEvent(t, ctx, queries, tenant.ID, "test:crash-loop")

	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET status = 'processing', attempts = 1, updated_at = NOW() - interval '1 minute'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("stick processing: %v", err)
	}

	handlers := outbox.NewRegistry()
	handlers.RegisterWithAttempts(unknownEventType, func(context.Context, dbmodels.OutboxEvent) error {
		return nil
	}, 2)
	// The default budget would leave the event pending; its own is spent by
	// this reclaim.
	w := startTestWorker(t, pg.DB, outbox.Config{
		Handlers:        handlers,
		MaxAttempts:     16,
		StaleProcessing: 50 * time.Millisecond,
	})

	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 2 {
		t.Fatalf("attempts = %d, want 2", got.Attempts)
	}
	if !strings.Contains(got.LastError.String, "reclaimed from processing") {
		t.Fatalf("last_error = %q, want the stale reclaim reason", got.LastError.String)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}

func TestDBWorkerKeepsNonAuthTokenWhenDone(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	const rawToken = "keep-done-token"
	event := insertRawTestEvent(t, ctx, queries, tenant.ID, "test:keep-done", map[string]any{
		"tenant_id": tenant.ID.String(),
		"token":     rawToken,
	})

	startTestWorker(t, pg.DB, outbox.Config{})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	assertPayloadKeepsToken(t, got.Payload, rawToken, tenant.ID.String())
}

func TestDBWorkerKeepsNonAuthTokenWhenDead(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	const rawToken = "keep-dead-token"
	event := insertRawTestEvent(t, ctx, queries, tenant.ID, "test:keep-dead", map[string]any{
		"tenant_id": tenant.ID.String(),
		"token":     rawToken,
		"fail":      true,
	})

	startTestWorker(t, pg.DB, outbox.Config{MaxAttempts: 1})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	assertPayloadKeepsToken(t, got.Payload, rawToken, tenant.ID.String())
}

func TestDBWorkerProcessesPlatformEvent(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	queries := dbmodels.New(pg.DB)
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		EventType:      outbox.EventTypeTest,
		Payload:        json.RawMessage(`{}`),
		IdempotencyKey: "test:platform",
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}

	startTestWorker(t, pg.DB, outbox.Config{})
	waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
}

// An event that needs several runs goes back to pending after each one with
// its cursor kept and no attempt charged, and every run starts where the last
// recorded one left off.
func TestDBWorkerResumesAnEventFromItsRecordedProgress(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	event := insertTestEvent(t, ctx, queries, tenant.ID, "test:resume", outbox.TestPayload{})

	var mu sync.Mutex
	var seen []string
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeTest, func(ctx context.Context, event dbmodels.OutboxEvent) error {
		mu.Lock()
		defer mu.Unlock()
		seen = append(seen, event.ProgressCursor.String)
		if len(seen) == 3 {
			return nil
		}
		if _, err := queries.RecordOutboxEventProgress(ctx, dbmodels.RecordOutboxEventProgressParams{
			ID:             event.ID,
			ProgressCursor: sql.NullString{String: fmt.Sprintf("page-%d", len(seen)), Valid: true},
		}); err != nil {
			return err
		}
		return outbox.ErrResume
	})

	w := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers, MaxAttempts: 1})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if got.ProgressCursor.Valid {
		t.Fatalf("progress_cursor = %q, want NULL once the event is done", got.ProgressCursor.String)
	}
	mu.Lock()
	defer mu.Unlock()
	if want := []string{"", "page-1", "page-2"}; !slices.Equal(seen, want) {
		t.Fatalf("cursors the runs started from = %v, want %v", seen, want)
	}
	waitMetric(t, ctx, "resumed", &w.Metrics().Resumed, 2)
}

func insertRawTestEvent(
	t *testing.T,
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	key string,
	payload map[string]any,
) dbmodels.OutboxEvent {
	t.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outbox.EventTypeTest,
		Payload:        body,
		IdempotencyKey: key,
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent %s: %v", key, err)
	}
	return event
}

func assertPayloadKeepsToken(t *testing.T, payload json.RawMessage, rawToken, tenantID string) {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode payload %s: %v", payload, err)
	}
	if body["token"] != rawToken {
		t.Fatalf("payload token = %v, want %s", body["token"], rawToken)
	}
	if body["tenant_id"] != tenantID {
		t.Fatalf("payload tenant_id = %v, want %s", body["tenant_id"], tenantID)
	}
}

func insertTestEvent(
	t *testing.T,
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	key string,
	payload outbox.TestPayload,
) dbmodels.OutboxEvent {
	t.Helper()
	if payload.TenantID == "" {
		payload.TenantID = tenantID.String()
	}
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outbox.EventTypeTest,
		Payload:        body,
		IdempotencyKey: key,
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent %s: %v", key, err)
	}
	return event
}

// startTestWorker starts a worker that polls fast enough for a test. One given
// no handlers handles [outbox.EventTypeTest] alone.
func startTestWorker(t *testing.T, db *sql.DB, cfg outbox.Config) *outbox.Worker {
	t.Helper()
	if cfg.Handlers == nil {
		cfg.Handlers = outbox.NewRegistry()
		cfg.Handlers.Register(outbox.EventTypeTest, outbox.HandleTestEvent)
	}
	cfg.DrainInterval = 50 * time.Millisecond
	if cfg.ReclaimInterval == 0 {
		cfg.ReclaimInterval = 50 * time.Millisecond
	}
	cfg.FetchCooldown = 10 * time.Millisecond
	cfg.FetchPollInterval = 20 * time.Millisecond
	if cfg.RetryDelay == nil {
		cfg.RetryDelay = func(int) time.Duration { return time.Millisecond }
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	w, err := outbox.Start(ctx, db, cfg)
	if err != nil {
		t.Fatalf("start worker: %v", err)
	}
	t.Cleanup(func() {
		stopCtx, stopCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer stopCancel()
		if err := w.Stop(stopCtx); err != nil {
			t.Errorf("stop worker: %v", err)
		}
	})
	return w
}

func waitStatus(
	t *testing.T,
	ctx context.Context,
	queries *dbmodels.Queries,
	id uuid.UUID,
	want string,
) dbmodels.OutboxEvent {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	var last dbmodels.OutboxEvent
	for time.Now().Before(deadline) {
		if err := ctx.Err(); err != nil {
			t.Fatalf("wait %s: %v (last status %q)", want, err, last.Status)
		}
		got, err := queries.GetOutboxEvent(ctx, id)
		if err == nil {
			last = got
			if got.Status == want {
				return got
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("event %s status = %q, want %q (attempts=%d last_error=%q)", id, last.Status, want, last.Attempts, last.LastError.String)
	return last
}

// waitMetric polls a worker counter the way waitStatus polls a row: the worker
// commits a status before it records the metric, so a test that has seen the
// row can still be ahead of the counter.
func waitMetric(t *testing.T, ctx context.Context, name string, counter *atomic.Int64, atLeast int64) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if err := ctx.Err(); err != nil {
			t.Fatalf("wait %s metric: %v (last value %d)", name, err, counter.Load())
		}
		if counter.Load() >= atLeast {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("%s metric = %d, want at least %d", name, counter.Load(), atLeast)
}

// A worker that dies between claiming an auth-mail event and finishing it
// leaves the raw token in payload with no failure recorded. The reclaim is
// what ends that: it charges the retry budget, and the reclaim that exhausts
// it marks the row dead and drops the token.
func TestDBWorkerStaleReclaimBoundsAuthMailToken(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXWK001", "outbox-worker.example.com", "Outbox Worker Tenant")
	queries := dbmodels.New(pg.DB)
	const rawToken = "raw-stale-auth-token"
	body, err := json.Marshal(map[string]any{
		"tenant_id":     tenant.ID.String(),
		"invitation_id": uuid.Must(uuid.NewV7()).String(),
		"token":         rawToken,
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenant.ID, Valid: true},
		EventType:      "tenant_admin_invitation_email",
		Payload:        body,
		IdempotencyKey: "test:stale-auth",
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}

	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET status = 'processing', updated_at = NOW() - interval '1 minute'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("stick processing: %v", err)
	}

	// One attempt of budget, so the first reclaim is the one that exhausts it.
	w := startTestWorker(t, pg.DB, outbox.Config{MaxAttempts: 1, StaleProcessing: 50 * time.Millisecond})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDead)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1", got.Attempts)
	}
	// The event never reached a handler, so only the reclaim can have killed
	// it; an unknown-event-type death would say so instead.
	if !strings.Contains(got.LastError.String, "reclaimed from processing") {
		t.Fatalf("last_error = %q, want the stale reclaim reason", got.LastError.String)
	}
	if strings.Contains(string(got.Payload), rawToken) {
		t.Fatalf("payload still contains the raw token: %s", got.Payload)
	}
	waitMetric(t, ctx, "dead", &w.Metrics().Dead, 1)
}
