package outbox

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverdatabasesql"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// noJob, as the job a row is claimed with, leaves River with no process job
// for it.
const noJob = "-"

// A processing row is stalled when River has given up on its attempt or lost
// it, not when its claim is old: a row whose job waits in River's queue, or
// whose job River started within the grace period, is left to that job.
func TestDBStaleProcessingEventsSelectsOnlyStalledAttempts(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if err := Migrate(ctx, pg.DB); err != nil {
		t.Fatalf("migrate river: %v", err)
	}
	client, err := river.NewClient(riverdatabasesql.New(pg.DB), &river.Config{})
	if err != nil {
		t.Fatalf("river insert client: %v", err)
	}
	tenant := pg.SeedTenant(t, "OUTBOXRC001", "outbox-reclaim.example.com", "Outbox Reclaim Tenant")
	queries := dbmodels.New(pg.DB)

	// claimed inserts a row claimed claimedAgo ago and a process job for it,
	// which job moves on from the state River's insert leaves it in. An empty
	// job leaves it there; noJob deletes it.
	claimed := func(key string, claimedAgo time.Duration, job string) uuid.UUID {
		t.Helper()
		event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       uuid.NullUUID{UUID: tenant.ID, Valid: true},
			EventType:      EventTypeTest,
			Payload:        json.RawMessage(`{"tenant_id":"` + tenant.ID.String() + `"}`),
			IdempotencyKey: key,
			AvailableAt:    time.Now().UTC().Add(-time.Hour),
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", key, err)
		}
		if _, err := pg.DB.ExecContext(ctx, `
			UPDATE outbox_events
			SET status = 'processing', updated_at = NOW() - make_interval(secs => $2)
			WHERE id = $1
		`, event.ID, claimedAgo.Seconds()); err != nil {
			t.Fatalf("claim %s: %v", key, err)
		}
		res, err := client.Insert(ctx, ProcessArgs{EventID: event.ID}, nil)
		if err != nil {
			t.Fatalf("insert process job %s: %v", key, err)
		}
		switch job {
		case "":
		case noJob:
			if _, err := pg.DB.ExecContext(ctx, "DELETE FROM river_job WHERE id = $1", res.Job.ID); err != nil {
				t.Fatalf("delete process job %s: %v", key, err)
			}
		default:
			if _, err := pg.DB.ExecContext(ctx, "UPDATE river_job SET "+job+" WHERE id = $1", res.Job.ID); err != nil {
				t.Fatalf("set process job %s: %v", key, err)
			}
		}
		return event.ID
	}

	const longAgo = 20 * time.Minute
	stalled := map[uuid.UUID]string{
		claimed("test:no-job", longAgo, noJob): "a row River has no job for",
		claimed("test:killed", longAgo,
			"state = 'running', attempt = 1, attempted_at = NOW() - interval '5 minutes'",
		): "a row whose job a killed worker left running past the grace period",
		claimed("test:retryable", longAgo,
			"state = 'retryable', attempt = 1, attempted_at = NOW() - interval '5 minutes', scheduled_at = NOW() + interval '1 minute'",
		): "a row whose job River waits to retry",
		claimed("test:discarded", longAgo,
			"state = 'discarded', attempt = 5, attempted_at = NOW() - interval '5 minutes', finalized_at = NOW() - interval '5 minutes'",
		): "a row whose job River gave up on",
	}
	left := map[uuid.UUID]string{
		claimed("test:waiting", longAgo, ""): "a row whose job waits in River's queue",
		claimed("test:started", longAgo,
			"state = 'running', attempt = 1, attempted_at = NOW() - interval '10 seconds'",
		): "a row whose job River started within the grace period",
		claimed("test:claimed-within-grace", 10*time.Second, noJob): "a row claimed within the grace period",
	}

	rows, err := pg.DB.QueryContext(ctx, staleProcessingEventsSQL, time.Now().UTC().Add(-time.Minute))
	if err != nil {
		t.Fatalf("select stalled events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan stalled event: %v", err)
		}
		got = append(got, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("stalled event rows: %v", err)
	}

	for id, what := range stalled {
		if !slices.Contains(got, id) {
			t.Errorf("%s was not selected", what)
		}
	}
	for id, what := range left {
		if slices.Contains(got, id) {
			t.Errorf("%s was selected", what)
		}
	}
}

// The reclaim runs on a schedule whatever the table holds, and done and dead
// rows are never deleted, so the selection has to read the processing rows
// alone. It explains the statement the reclaim runs rather than a copy of its
// filter, so the test follows any change to the query.
func TestDBStaleProcessingEventsUsesProcessingIndex(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if err := Migrate(ctx, pg.DB); err != nil {
		t.Fatalf("migrate river: %v", err)
	}
	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable seqscan: %v", err)
	}

	rows, err := tx.QueryContext(ctx, "EXPLAIN "+staleProcessingEventsSQL, time.Now().UTC().Add(-15*time.Minute))
	if err != nil {
		t.Fatalf("explain: %v", err)
	}
	var plan strings.Builder
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("scan explain: %v", err)
		}
		plan.WriteString(line)
		plan.WriteByte('\n')
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("explain rows: %v", err)
	}
	if err := rows.Close(); err != nil {
		t.Fatalf("close explain: %v", err)
	}
	if !strings.Contains(plan.String(), "idx_outbox_events_processing_updated_at") {
		t.Fatalf("plan did not use idx_outbox_events_processing_updated_at:\n%s", plan.String())
	}
}
