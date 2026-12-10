package outbox_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

// A reader who deleted their account after their archive was recorded is owed
// neither the bell's row nor the mail, and the event is done with a warning
// rather than dead.
func TestDataExportReadyNotificationSkipsAReaderWhoIsGone(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXDX001", "outbox-export.example.com", "Outbox Export Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "OUTBOXDXR01", "reader@example.com", "Reader")
	if _, err := pg.DB.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, reader.ID); err != nil {
		t.Fatalf("delete the reader: %v", err)
	}

	payload, err := json.Marshal(outbox.DataExportReadyNotification{
		TenantID:     tenant.ID,
		UserID:       reader.ID,
		DataExportID: uuid.Must(uuid.NewV7()),
		ExpiresAt:    time.Now().Add(7 * 24 * time.Hour),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event := dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenant.ID, Valid: true},
		EventType:      outbox.EventTypeDataExportReadyNotification,
		Payload:        payload,
		IdempotencyKey: outbox.EventTypeDataExportReadyNotification + ":" + uuid.Must(uuid.NewV7()).String(),
	}

	logger, logs := newDropLogger(t)
	handler := outbox.NewDataExportReadyNotificationHandler(outbox.DataExportReadyNotificationHandlerConfig{
		DB: pg.OpenOutboxDB(t), Logger: logger,
	})
	if err := handler(ctx, event); err != nil {
		t.Fatalf("data export ready handler: %v", err)
	}

	var mails int
	if err := pg.DB.QueryRowContext(ctx,
		`SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`,
		tenant.ID, outbox.EventTypeDataExportReadyEmail).Scan(&mails); err != nil {
		t.Fatalf("count queued mails: %v", err)
	}
	if mails != 0 {
		t.Fatalf("queued %d mails, want none", mails)
	}
	assertDropLog(t, logs, event, reader.ID.String(), "user_not_found")
}
