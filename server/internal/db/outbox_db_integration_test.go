package dbtest

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/lib/pq"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	outboxEventType          = "tenant_admin_invitation_email"
	insufficientPrivilegeSQL = "42501"

	// Backdates the claim of every processing row so the stale-reclaim
	// queries see it, standing in for a worker that died holding the claim.
	ageProcessingOutboxClaimsSQL = `
		UPDATE outbox_events
		SET updated_at = NOW() - interval '1 hour'
		WHERE status = 'processing'
	`
)

func tenantOutboxPayload(tenantID uuid.UUID) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"tenant_id":%q}`, tenantID.String()))
}

func insertTenantOutboxEvent(
	t *testing.T,
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	idempotencyKey string,
	availableAt time.Time,
) dbmodels.OutboxEvent {
	t.Helper()
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outboxEventType,
		Payload:        tenantOutboxPayload(tenantID),
		IdempotencyKey: idempotencyKey,
		AvailableAt:    availableAt,
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent %s: %v", idempotencyKey, err)
	}
	return event
}

// The immediate attempt an API server makes completes the row it recorded, and
// only while nothing else holds it: a drain that claimed it first is already
// sending the same tags, and marking it done underneath that worker would
// strand the row it is about to finish.
func TestDBMarkPendingOutboxEventDoneLeavesAClaimedEventAlone(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN010", "outbox-done.example.com", "admin-outbox-done.example.com", "Outbox Done Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)

	pending := insertTenantOutboxEvent(t, ctx, queries, tenantID, "next_cache_revalidation:"+uuid.Must(uuid.NewV7()).String(), now)
	done, err := queries.MarkPendingOutboxEventDone(ctx, pending.ID)
	if err != nil {
		t.Fatalf("MarkPendingOutboxEventDone: %v", err)
	}
	if done.Status != "done" {
		t.Fatalf("status = %q, want done", done.Status)
	}

	claimed := insertTenantOutboxEvent(t, ctx, queries, tenantID, "next_cache_revalidation:"+uuid.Must(uuid.NewV7()).String(), now)
	if _, err := queries.ClaimPendingOutboxEvents(ctx, 100); err != nil {
		t.Fatalf("ClaimPendingOutboxEvents: %v", err)
	}
	if _, err := queries.MarkPendingOutboxEventDone(ctx, claimed.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("MarkPendingOutboxEventDone on a claimed event = %v, want sql.ErrNoRows", err)
	}
	still, err := queries.GetOutboxEvent(ctx, claimed.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	if still.Status != "processing" {
		t.Fatalf("status = %q, want the claim left in place", still.Status)
	}
}

func TestDBInsertOutboxEventIgnoresDuplicateIdempotencyKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)
	key := "invite_email:" + uuid.Must(uuid.NewV7()).String()

	first := insertTenantOutboxEvent(t, ctx, queries, tenantID, key, now)

	_, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outboxEventType,
		Payload:        tenantOutboxPayload(tenantID),
		IdempotencyKey: key,
		AvailableAt:    now,
	})
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("duplicate InsertOutboxEvent error = %v, want sql.ErrNoRows", err)
	}

	_, err = pg.DB.ExecContext(ctx, `
		INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.Must(uuid.NewV7()), tenantID, outboxEventType, tenantOutboxPayload(tenantID), key)
	if !isUniqueViolation(err) || checkName(err) != "outbox_events_idempotency_key_key" {
		t.Fatalf("raw duplicate idempotency_key error = %v (%s), want outbox_events_idempotency_key_key", err, checkName(err))
	}

	var stored int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events WHERE idempotency_key = $1", key).Scan(&stored); err != nil {
		t.Fatalf("count the events of the key: %v", err)
	}
	if stored != 1 {
		t.Fatalf("events of the key = %d, want the first alone", stored)
	}
	got, err := queries.GetOutboxEvent(ctx, first.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	if got.Status != "pending" {
		t.Fatalf("status = %q, want pending", got.Status)
	}
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
}

func TestDBOutboxEventTenantPayloadCheck(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	otherTenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN002", "outbox-b.example.com", "admin-outbox-b.example.com", "Outbox Tenant B")

	cases := []struct {
		name    string
		payload json.RawMessage
	}{
		{name: "missing tenant_id", payload: json.RawMessage(`{}`)},
		{name: "mismatched tenant_id", payload: tenantOutboxPayload(otherTenantID)},
	}
	for _, tc := range cases {
		_, err := pg.DB.ExecContext(ctx, `
			INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
			VALUES ($1, $2, $3, $4, $5)
		`, uuid.Must(uuid.NewV7()), tenantID, outboxEventType, tc.payload, "key:"+tc.name)
		if !isCheckViolation(err) {
			t.Fatalf("%s error = %v, want check_violation", tc.name, err)
		}
		if checkName(err) != "outbox_events_tenant_payload_check" {
			t.Fatalf("%s constraint = %q, want outbox_events_tenant_payload_check", tc.name, checkName(err))
		}
	}

	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO outbox_events (id, event_type, payload, idempotency_key)
		VALUES ($1, $2, $3, $4)
	`, uuid.Must(uuid.NewV7()), "platform_operator_invite_email", json.RawMessage(`{}`), "platform:ok"); err != nil {
		t.Fatalf("platform event with null tenant_id: %v", err)
	}
}

func TestDBOutboxEventStatusAndBlankChecks(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	payload := tenantOutboxPayload(tenantID)

	_, err := pg.DB.ExecContext(ctx, `
		INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key, status)
		VALUES ($1, $2, $3, $4, $5, 'queued')
	`, uuid.Must(uuid.NewV7()), tenantID, outboxEventType, payload, "status:queued")
	if !isCheckViolation(err) || checkName(err) != "outbox_events_status_check" {
		t.Fatalf("invalid status error = %v, want outbox_events_status_check", err)
	}

	_, err = pg.DB.ExecContext(ctx, `
		INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
		VALUES ($1, $2, '', $3, $4)
	`, uuid.Must(uuid.NewV7()), tenantID, payload, "event_type:blank")
	if !isCheckViolation(err) || checkName(err) != "outbox_events_event_type_check" {
		t.Fatalf("blank event_type error = %v, want outbox_events_event_type_check", err)
	}

	_, err = pg.DB.ExecContext(ctx, `
		INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
		VALUES ($1, $2, $3, $4, '')
	`, uuid.Must(uuid.NewV7()), tenantID, outboxEventType, payload)
	if !isCheckViolation(err) || checkName(err) != "outbox_events_idempotency_key_check" {
		t.Fatalf("blank idempotency_key error = %v, want outbox_events_idempotency_key_check", err)
	}
}

func TestDBClaimPendingOutboxEventsSkipsFutureAndTerminal(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)

	dueFirst := insertTenantOutboxEvent(t, ctx, queries, tenantID, "due:1", now.Add(-2*time.Minute))
	dueSecond := insertTenantOutboxEvent(t, ctx, queries, tenantID, "due:2", now.Add(-time.Minute))
	insertTenantOutboxEvent(t, ctx, queries, tenantID, "future:1", now.Add(time.Hour))

	done := insertTenantOutboxEvent(t, ctx, queries, tenantID, "done:1", now.Add(-3*time.Minute))
	if _, err := pg.DB.ExecContext(ctx, `UPDATE outbox_events SET status = 'done' WHERE id = $1`, done.ID); err != nil {
		t.Fatalf("mark done: %v", err)
	}

	claimed, err := queries.ClaimPendingOutboxEvents(ctx, 10)
	if err != nil {
		t.Fatalf("ClaimPendingOutboxEvents: %v", err)
	}
	if len(claimed) != 2 {
		t.Fatalf("claimed = %d, want 2", len(claimed))
	}
	if claimed[0].ID != dueFirst.ID || claimed[1].ID != dueSecond.ID {
		t.Fatalf("claim order = [%s %s], want [%s %s]", claimed[0].ID, claimed[1].ID, dueFirst.ID, dueSecond.ID)
	}
	for _, event := range claimed {
		if event.Status != "processing" {
			t.Fatalf("claimed status = %q, want processing", event.Status)
		}
	}

	again, err := queries.ClaimPendingOutboxEvents(ctx, 10)
	if err != nil {
		t.Fatalf("second ClaimPendingOutboxEvents: %v", err)
	}
	if len(again) != 0 {
		t.Fatalf("second claim = %d, want 0", len(again))
	}
}

func TestDBOutboxEventStatusTransitions(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)

	doneEvent := insertTenantOutboxEvent(t, ctx, queries, tenantID, "transition:done", now.Add(-time.Minute))
	retryEvent := insertTenantOutboxEvent(t, ctx, queries, tenantID, "transition:retry", now.Add(-time.Minute))
	deadEvent := insertTenantOutboxEvent(t, ctx, queries, tenantID, "transition:dead", now.Add(-time.Minute))
	if _, err := queries.ClaimPendingOutboxEvents(ctx, 10); err != nil {
		t.Fatalf("claim: %v", err)
	}

	markedDone, err := queries.MarkOutboxEventDone(ctx, doneEvent.ID)
	if err != nil {
		t.Fatalf("MarkOutboxEventDone: %v", err)
	}
	if markedDone.Status != "done" {
		t.Fatalf("done status = %q", markedDone.Status)
	}
	if markedDone.LastError.Valid {
		t.Fatalf("done last_error = %q, want NULL", markedDone.LastError.String)
	}

	retryAt := now.Add(5 * time.Minute)
	retried, err := queries.MarkOutboxEventRetry(ctx, dbmodels.MarkOutboxEventRetryParams{
		ID:          retryEvent.ID,
		AvailableAt: retryAt,
		LastError:   sql.NullString{String: "smtp timeout", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventRetry: %v", err)
	}
	if retried.Status != "pending" {
		t.Fatalf("retry status = %q, want pending", retried.Status)
	}
	if retried.Attempts != 1 {
		t.Fatalf("retry attempts = %d, want 1", retried.Attempts)
	}
	if retried.LastError.String != "smtp timeout" {
		t.Fatalf("retry last_error = %q", retried.LastError.String)
	}

	dead, err := queries.MarkOutboxEventDead(ctx, dbmodels.MarkOutboxEventDeadParams{
		ID:        deadEvent.ID,
		LastError: sql.NullString{String: "max attempts", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventDead: %v", err)
	}
	if dead.Status != "dead" {
		t.Fatalf("dead status = %q", dead.Status)
	}
	if dead.Attempts != 1 {
		t.Fatalf("dead attempts = %d, want 1", dead.Attempts)
	}

	_, err = queries.MarkOutboxEventDone(ctx, doneEvent.ID)
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("done again error = %v, want sql.ErrNoRows", err)
	}
}

func TestDBMarkOutboxEventDoneAndDeadStripToken(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)
	invitationID := uuid.Must(uuid.NewV7()).String()

	insert := func(key, token string) dbmodels.OutboxEvent {
		t.Helper()
		payload, err := json.Marshal(map[string]string{
			"tenant_id":     tenantID.String(),
			"invitation_id": invitationID,
			"token":         token,
		})
		if err != nil {
			t.Fatalf("marshal %s payload: %v", key, err)
		}
		event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
			EventType:      outboxEventType,
			Payload:        payload,
			IdempotencyKey: key,
			AvailableAt:    now.Add(-time.Minute),
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", key, err)
		}
		return event
	}

	doneEvent := insert("token:done", "raw-done-token")
	retryEvent := insert("token:retry", "raw-retry-token")
	deadEvent := insert("token:dead", "raw-dead-token")
	if _, err := queries.ClaimPendingOutboxEvents(ctx, 10); err != nil {
		t.Fatalf("claim: %v", err)
	}

	markedDone, err := queries.MarkOutboxEventDone(ctx, doneEvent.ID)
	if err != nil {
		t.Fatalf("MarkOutboxEventDone: %v", err)
	}
	assertOutboxPayloadDroppedToken(t, markedDone.Payload, "raw-done-token", tenantID.String(), invitationID)

	retried, err := queries.MarkOutboxEventRetry(ctx, dbmodels.MarkOutboxEventRetryParams{
		ID:          retryEvent.ID,
		AvailableAt: now.Add(5 * time.Minute),
		LastError:   sql.NullString{String: "smtp timeout", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventRetry: %v", err)
	}
	retryBody := outboxPayloadObject(t, retried.Payload)
	if retryBody["token"] != "raw-retry-token" {
		t.Fatalf("retry payload token = %v, want raw-retry-token", retryBody["token"])
	}
	if retryBody["tenant_id"] != tenantID.String() {
		t.Fatalf("retry payload tenant_id = %v", retryBody["tenant_id"])
	}

	dead, err := queries.MarkOutboxEventDead(ctx, dbmodels.MarkOutboxEventDeadParams{
		ID:        deadEvent.ID,
		LastError: sql.NullString{String: "max attempts", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventDead: %v", err)
	}
	assertOutboxPayloadDroppedToken(t, dead.Payload, "raw-dead-token", tenantID.String(), invitationID)
}

func TestDBMarkOutboxEventDoneAndDeadKeepNonAuthToken(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)

	insert := func(key, token string) dbmodels.OutboxEvent {
		t.Helper()
		payload, err := json.Marshal(map[string]string{
			"tenant_id": tenantID.String(),
			"token":     token,
		})
		if err != nil {
			t.Fatalf("marshal %s payload: %v", key, err)
		}
		event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
			EventType:      "outbox_test",
			Payload:        payload,
			IdempotencyKey: key,
			AvailableAt:    now.Add(-time.Minute),
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", key, err)
		}
		return event
	}

	doneEvent := insert("nontoken:done", "keep-done-token")
	deadEvent := insert("nontoken:dead", "keep-dead-token")
	if _, err := queries.ClaimPendingOutboxEvents(ctx, 10); err != nil {
		t.Fatalf("claim: %v", err)
	}

	markedDone, err := queries.MarkOutboxEventDone(ctx, doneEvent.ID)
	if err != nil {
		t.Fatalf("MarkOutboxEventDone: %v", err)
	}
	assertOutboxPayloadKeepsToken(t, markedDone.Payload, "keep-done-token", tenantID.String())

	dead, err := queries.MarkOutboxEventDead(ctx, dbmodels.MarkOutboxEventDeadParams{
		ID:        deadEvent.ID,
		LastError: sql.NullString{String: "max attempts", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventDead: %v", err)
	}
	assertOutboxPayloadKeepsToken(t, dead.Payload, "keep-dead-token", tenantID.String())
}

func outboxPayloadObject(t *testing.T, payload json.RawMessage) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode payload %s: %v", payload, err)
	}
	return body
}

func assertOutboxPayloadDroppedToken(t *testing.T, payload json.RawMessage, rawToken, tenantID, invitationID string) {
	t.Helper()
	if strings.Contains(string(payload), rawToken) {
		t.Fatalf("payload still contains raw token %q: %s", rawToken, payload)
	}
	body := outboxPayloadObject(t, payload)
	if _, ok := body["token"]; ok {
		t.Fatalf("payload still has token key: %s", payload)
	}
	if body["tenant_id"] != tenantID {
		t.Fatalf("payload tenant_id = %v, want %s", body["tenant_id"], tenantID)
	}
	if body["invitation_id"] != invitationID {
		t.Fatalf("payload invitation_id = %v, want %s", body["invitation_id"], invitationID)
	}
}

func assertOutboxPayloadKeepsToken(t *testing.T, payload json.RawMessage, rawToken, tenantID string) {
	t.Helper()
	body := outboxPayloadObject(t, payload)
	if body["token"] != rawToken {
		t.Fatalf("payload token = %v, want %s", body["token"], rawToken)
	}
	if body["tenant_id"] != tenantID {
		t.Fatalf("payload tenant_id = %v, want %s", body["tenant_id"], tenantID)
	}
}

func TestDBOutboxEventsExplainUsesPendingIndex(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	insertTenantOutboxEvent(t, ctx, queries, tenantID, "explain:1", time.Now().UTC().Add(-time.Minute))

	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable seqscan: %v", err)
	}

	rows, err := tx.QueryContext(ctx, `
		EXPLAIN SELECT id
		FROM outbox_events
		WHERE status = 'pending' AND available_at <= NOW()
		ORDER BY available_at ASC, id ASC
		LIMIT 20
	`)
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
	if !strings.Contains(plan.String(), "idx_outbox_events_pending_available_at") {
		t.Fatalf("plan did not use idx_outbox_events_pending_available_at:\n%s", plan.String())
	}
}

// The stale reclaim runs on a schedule whatever the table holds, and done and
// dead rows are never deleted, so it has to read the processing rows alone.
// It explains the generated statement rather than a copy of its filter, so the
// test follows any change to the query.
func TestDBRecoverStaleProcessingOutboxEventsUsesProcessingIndex(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable seqscan: %v", err)
	}

	rows, err := tx.QueryContext(ctx, "EXPLAIN "+dbmodels.RecoverStaleProcessingOutboxEvents,
		json.RawMessage(`{}`),
		int32(16),
		sql.NullString{String: "reclaimed", Valid: true},
		pq.Array([]uuid.UUID{uuid.Must(uuid.NewV7())}),
		time.Now().UTC().Add(-15*time.Minute),
	)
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

func TestDBOutboxEventsRLSHidesOtherTenantAndPlatformRows(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantA := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTENA01", "outbox-a.example.com", "admin-outbox-a.example.com", "Outbox A")
	tenantB := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTENB01", "outbox-b.example.com", "admin-outbox-b.example.com", "Outbox B")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)

	mine := insertTenantOutboxEvent(t, ctx, queries, tenantA, "rls:a", now)
	theirs := insertTenantOutboxEvent(t, ctx, queries, tenantB, "rls:b", now)
	platform, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		EventType:      "platform_operator_invite_email",
		Payload:        json.RawMessage(`{}`),
		IdempotencyKey: "rls:platform",
		AvailableAt:    now,
	})
	if err != nil {
		t.Fatalf("insert platform event: %v", err)
	}

	withAdminTenant(t, pg, tenantA, func(ctx context.Context, conn *sql.Conn) {
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events").Scan(&visible); err != nil {
			t.Fatalf("count outbox_events: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible events = %d, want 1", visible)
		}

		var status string
		err := conn.QueryRowContext(ctx, "SELECT status FROM outbox_events WHERE id = $1", theirs.ID).Scan(&status)
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read tenant B event error = %v, want sql.ErrNoRows", err)
		}
		err = conn.QueryRowContext(ctx, "SELECT status FROM outbox_events WHERE id = $1", platform.ID).Scan(&status)
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read platform event error = %v, want sql.ErrNoRows", err)
		}
		if err := conn.QueryRowContext(ctx, "SELECT status FROM outbox_events WHERE id = $1", mine.ID).Scan(&status); err != nil {
			t.Fatalf("read own event: %v", err)
		}

		_, err = conn.ExecContext(ctx, `
			INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
			VALUES ($1, $2, $3, $4, $5)
		`, uuid.Must(uuid.NewV7()), tenantB, outboxEventType, tenantOutboxPayload(tenantB), "rls:planted")
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeSQL {
			t.Fatalf("insert for another tenant error = %v, want SQLSTATE %s", err, insufficientPrivilegeSQL)
		}

		_, err = conn.ExecContext(ctx, `
			INSERT INTO outbox_events (id, event_type, payload, idempotency_key)
			VALUES ($1, $2, $3, $4)
		`, uuid.Must(uuid.NewV7()), "platform_operator_invite_email", json.RawMessage(`{}`), "rls:null")
		if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilegeSQL {
			t.Fatalf("insert null tenant_id error = %v, want SQLSTATE %s", err, insufficientPrivilegeSQL)
		}
	})

	platformDB := pg.OpenPlatformDB(t)
	var all int
	if err := platformDB.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events").Scan(&all); err != nil {
		t.Fatalf("platform count: %v", err)
	}
	if all != 3 {
		t.Fatalf("platform visible events = %d, want 3", all)
	}
}

func TestDBOutboxEventsRLSHidesEverythingWithoutTenantSetting(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	insertTenantOutboxEvent(t, ctx, dbmodels.New(pg.DB), tenantID, "rls:none", time.Now().UTC())

	db := pg.OpenAdminDB(t)
	var visible int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events").Scan(&visible); err != nil {
		t.Fatalf("count outbox_events: %v", err)
	}
	if visible != 0 {
		t.Fatalf("events visible without a tenant setting = %d, want 0", visible)
	}
}

func TestDBOutboxEventsCascadeOnTenantDelete(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	insertTenantOutboxEvent(t, ctx, dbmodels.New(pg.DB), tenantID, "cascade:1", time.Now().UTC())

	if _, err := pg.DB.ExecContext(ctx, `DELETE FROM tenants WHERE id = $1`, tenantID); err != nil {
		t.Fatalf("delete tenant: %v", err)
	}
	var remaining int
	if err := pg.DB.QueryRowContext(ctx, `SELECT count(*) FROM outbox_events`).Scan(&remaining); err != nil {
		t.Fatalf("count after tenant delete: %v", err)
	}
	if remaining != 0 {
		t.Fatalf("events after tenant delete = %d, want 0 (CASCADE)", remaining)
	}
}

// A worker that dies mid-attempt records no failure, so the reclaim is the
// only thing that can end the row's life. It charges every event type's retry
// budget, its own where it has one, and the reclaim that exhausts the budget
// marks the row dead; for the event types whose payload holds a raw token it
// strips the token too, and every other type keeps its payload.
func TestDBRecoverStaleProcessingOutboxEventsChargesTheRetryBudget(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)
	invitationID := uuid.Must(uuid.NewV7()).String()

	insert := func(eventType, key, token string) dbmodels.OutboxEvent {
		t.Helper()
		payload, err := json.Marshal(map[string]string{
			"tenant_id":     tenantID.String(),
			"invitation_id": invitationID,
			"token":         token,
		})
		if err != nil {
			t.Fatalf("marshal %s payload: %v", key, err)
		}
		event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
			EventType:      eventType,
			Payload:        payload,
			IdempotencyKey: key,
			AvailableAt:    now.Add(-time.Minute),
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", key, err)
		}
		return event
	}

	const (
		maxAttempts    = 3
		ownBudget      = 2
		ownBudgetType  = "outbox_test_own_budget"
		authToken      = "raw-stale-auth-token"
		nonAuthToken   = "keep-stale-token"
		ownBudgetToken = "keep-own-budget-token"
		reclaimReason  = "reclaimed from processing after a stalled worker"
	)
	authEvent := insert(outboxEventType, "stale:auth", authToken)
	nonAuthEvent := insert("outbox_test", "stale:non-auth", nonAuthToken)
	ownBudgetEvent := insert(ownBudgetType, "stale:own-budget", ownBudgetToken)
	budgets, err := json.Marshal(map[string]int{ownBudgetType: ownBudget})
	if err != nil {
		t.Fatalf("marshal budgets: %v", err)
	}

	last := map[uuid.UUID]dbmodels.OutboxEvent{}
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if _, err := queries.ClaimPendingOutboxEvents(ctx, 10); err != nil {
			t.Fatalf("attempt %d claim: %v", attempt, err)
		}
		// The crashed worker recorded nothing, so only the claim time says the
		// row was ever picked up. Age it past the grace period.
		if _, err := pg.DB.ExecContext(ctx, ageProcessingOutboxClaimsSQL); err != nil {
			t.Fatalf("attempt %d age claims: %v", attempt, err)
		}

		recovered, err := queries.RecoverStaleProcessingOutboxEvents(ctx, dbmodels.RecoverStaleProcessingOutboxEventsParams{
			Budgets:     budgets,
			MaxAttempts: maxAttempts,
			LastError:   sql.NullString{String: reclaimReason, Valid: true},
			Ids:         []uuid.UUID{authEvent.ID, nonAuthEvent.ID, ownBudgetEvent.ID},
			StaleBefore: time.Now().UTC(),
		})
		if err != nil {
			t.Fatalf("attempt %d RecoverStaleProcessingOutboxEvents: %v", attempt, err)
		}
		// The event with the smaller budget of its own died on the reclaim
		// before this one, so it is no longer claimed.
		wantRecovered := 3
		if attempt > ownBudget {
			wantRecovered = 2
		}
		if len(recovered) != wantRecovered {
			t.Fatalf("attempt %d recovered %d rows, want %d", attempt, len(recovered), wantRecovered)
		}
		for _, event := range recovered {
			if event.Attempts != int32(attempt) {
				t.Fatalf("attempt %d %s attempts = %d, want %d", attempt, event.EventType, event.Attempts, attempt)
			}
			if event.LastError.String != reclaimReason {
				t.Fatalf("attempt %d %s last_error = %q, want %q", attempt, event.EventType, event.LastError.String, reclaimReason)
			}
			last[event.ID] = event
		}

		own := last[ownBudgetEvent.ID]
		switch {
		case attempt < ownBudget && own.Status != "pending":
			t.Fatalf("attempt %d own-budget status = %q, want pending", attempt, own.Status)
		case attempt >= ownBudget && own.Status != "dead":
			t.Fatalf("attempt %d own-budget status = %q, want dead", attempt, own.Status)
		}
		assertOutboxPayloadKeepsToken(t, own.Payload, ownBudgetToken, tenantID.String())

		for _, id := range []uuid.UUID{authEvent.ID, nonAuthEvent.ID} {
			if attempt < maxAttempts && last[id].Status != "pending" {
				t.Fatalf("attempt %d %s status = %q, want pending", attempt, last[id].EventType, last[id].Status)
			}
		}
		if attempt < maxAttempts {
			// The event is still deliverable, so the link's secret has to stay.
			assertOutboxPayloadKeepsToken(t, last[authEvent.ID].Payload, authToken, tenantID.String())
		}
		assertOutboxPayloadKeepsToken(t, last[nonAuthEvent.ID].Payload, nonAuthToken, tenantID.String())
	}

	for _, id := range []uuid.UUID{authEvent.ID, nonAuthEvent.ID} {
		if last[id].Status != "dead" {
			t.Fatalf("%s status after %d reclaims = %q, want dead", last[id].EventType, maxAttempts, last[id].Status)
		}
	}
	assertOutboxPayloadDroppedToken(t, last[authEvent.ID].Payload, authToken, tenantID.String(), invitationID)

	stored, err := queries.GetOutboxEvent(ctx, authEvent.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	assertOutboxPayloadDroppedToken(t, stored.Payload, authToken, tenantID.String(), invitationID)
}

// The sign-up attempt notice carries the address the sign-up typed, so every
// terminal update drops it as it drops a request's form, the rest of the
// payload stays, and a dead notice is not requeued without it.
func TestDBTerminalOutboxUpdatesDropTheSignupAttemptNoticeAddress(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	now := time.Now().UTC().Truncate(time.Microsecond)
	userID := uuid.Must(uuid.NewV7()).String()
	const typed = "reader+typed@example.com"

	insert := func(key string) dbmodels.OutboxEvent {
		t.Helper()
		payload, err := json.Marshal(map[string]string{
			"tenant_id": tenantID.String(),
			"user_id":   userID,
			"email":     typed,
		})
		if err != nil {
			t.Fatalf("marshal %s payload: %v", key, err)
		}
		event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
			EventType:      "reader_signup_attempt_notice_email",
			Payload:        payload,
			IdempotencyKey: key,
			AvailableAt:    now.Add(-time.Minute),
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", key, err)
		}
		return event
	}
	assertDropped := func(name string, payload json.RawMessage) {
		t.Helper()
		if strings.Contains(string(payload), typed) {
			t.Fatalf("%s payload still holds the typed address: %s", name, payload)
		}
		body := outboxPayloadObject(t, payload)
		if body["tenant_id"] != tenantID.String() || body["user_id"] != userID {
			t.Fatalf("%s payload = %s, want tenant_id and user_id kept", name, payload)
		}
	}

	doneEvent := insert("notice:done")
	deadEvent := insert("notice:dead")
	staleEvent := insert("notice:stale")
	if _, err := queries.ClaimPendingOutboxEvents(ctx, 10); err != nil {
		t.Fatalf("claim: %v", err)
	}

	done, err := queries.MarkOutboxEventDone(ctx, doneEvent.ID)
	if err != nil {
		t.Fatalf("MarkOutboxEventDone: %v", err)
	}
	assertDropped("done", done.Payload)

	dead, err := queries.MarkOutboxEventDead(ctx, dbmodels.MarkOutboxEventDeadParams{
		ID:        deadEvent.ID,
		LastError: sql.NullString{String: "max attempts", Valid: true},
	})
	if err != nil {
		t.Fatalf("MarkOutboxEventDead: %v", err)
	}
	assertDropped("dead", dead.Payload)

	if _, err := pg.DB.ExecContext(ctx, ageProcessingOutboxClaimsSQL); err != nil {
		t.Fatalf("age claims: %v", err)
	}
	recovered, err := queries.RecoverStaleProcessingOutboxEvents(ctx, dbmodels.RecoverStaleProcessingOutboxEventsParams{
		Budgets:     json.RawMessage(`{}`),
		MaxAttempts: 1,
		LastError:   sql.NullString{String: "reclaimed", Valid: true},
		Ids:         []uuid.UUID{staleEvent.ID},
		StaleBefore: time.Now().UTC(),
	})
	if err != nil {
		t.Fatalf("RecoverStaleProcessingOutboxEvents: %v", err)
	}
	if len(recovered) != 1 || recovered[0].Status != "dead" {
		t.Fatalf("recovered = %+v, want the stale notice dead", recovered)
	}
	assertDropped("reclaimed", recovered[0].Payload)

	requeued, err := queries.RequeueDeadOutboxEvents(ctx, dbmodels.RequeueDeadOutboxEventsParams{
		EventType: sql.NullString{String: "reader_signup_attempt_notice_email", Valid: true},
	})
	if err != nil {
		t.Fatalf("RequeueDeadOutboxEvents: %v", err)
	}
	if len(requeued) != 0 {
		t.Fatalf("requeued %d dead notices, want them left dead", len(requeued))
	}
}
