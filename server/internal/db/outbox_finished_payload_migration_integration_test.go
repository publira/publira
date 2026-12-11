package dbtest

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// The migration versions this test steps between: the last one before the
// finished sign-up attempt notices lost the address the sign-up typed, and the
// one that dropped it.
const (
	beforeOutboxFinishedPayloadVersion = 20261211054201
	outboxFinishedPayloadVersion       = 20261211132720
)

// A sign-up attempt notice that finished before the terminal updates dropped
// its address loses it to the migration, done or dead alike. One still pending
// or processing keeps it to be sent, and an event of another type keeps its
// payload as it was.
func TestOutboxFinishedPayloadMigrationDropsFinishedNoticeAddresses(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)

	pg.MigrateTo(t, beforeOutboxFinishedPayloadVersion)
	t.Cleanup(func() { pg.MigrateUp(t) })

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTA", "tenant-a.example.com", "Tenant A")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	const typed = "reader+typed@example.com"
	userID := uuid.Must(uuid.NewV7()).String()
	// Inserted by hand: the generated queries read back every column on the
	// newest schema, which this one predates.
	insert := func(eventType, status string) uuid.UUID {
		t.Helper()
		payload, err := json.Marshal(map[string]string{
			"tenant_id": tenant.ID.String(),
			"user_id":   userID,
			"email":     typed,
		})
		if err != nil {
			t.Fatalf("marshal payload: %v", err)
		}
		id := uuid.Must(uuid.NewV7())
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key, status)
			VALUES ($1, $2, $3, $4, $5, $6)
		`, id, tenant.ID, eventType, payload, eventType+":"+id.String(), status); err != nil {
			t.Fatalf("insert %s %s event: %v", status, eventType, err)
		}
		return id
	}
	const notice = "reader_signup_attempt_notice_email"
	done := insert(notice, "done")
	dead := insert(notice, "dead")
	pending := insert(notice, "pending")
	processing := insert(notice, "processing")
	other := insert("contact_message_reply_email", "done")

	pg.MigrateTo(t, outboxFinishedPayloadVersion)

	payload := func(id uuid.UUID) map[string]any {
		t.Helper()
		var raw json.RawMessage
		if err := pg.DB.QueryRowContext(ctx, `SELECT payload FROM outbox_events WHERE id = $1`, id).Scan(&raw); err != nil {
			t.Fatalf("read payload of %s: %v", id, err)
		}
		return outboxPayloadObject(t, raw)
	}
	for name, id := range map[string]uuid.UUID{"done": done, "dead": dead} {
		body := payload(id)
		if _, ok := body["email"]; ok {
			t.Fatalf("%s notice still holds the typed address: %v", name, body)
		}
		if body["tenant_id"] != tenant.ID.String() || body["user_id"] != userID {
			t.Fatalf("%s notice payload = %v, want tenant_id and user_id kept", name, body)
		}
	}
	for name, id := range map[string]uuid.UUID{"pending": pending, "processing": processing, "other type": other} {
		if body := payload(id); body["email"] != typed {
			t.Fatalf("%s event email = %v, want %s kept", name, body["email"], typed)
		}
	}
}
