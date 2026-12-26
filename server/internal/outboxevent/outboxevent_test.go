package outboxevent_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outboxevent"
)

// stubInserter keeps the last row it was asked to insert and answers err.
type stubInserter struct {
	inserted dbmodels.InsertOutboxEventParams
	err      error
}

func (s *stubInserter) InsertOutboxEvent(_ context.Context, arg dbmodels.InsertOutboxEventParams) (dbmodels.OutboxEvent, error) {
	s.inserted = arg
	return dbmodels.OutboxEvent{}, s.err
}

func TestQueueInsertsTheEvent(t *testing.T) {
	tenantID := uuid.NullUUID{UUID: uuid.New(), Valid: true}
	availableAt := time.Date(2026, 1, 2, 3, 4, 5, 0, time.FixedZone("JST", 9*60*60))
	q := &stubInserter{}

	id, err := outboxevent.Queue(t.Context(), q, outboxevent.Event{
		Type:           "outbox_test",
		TenantID:       tenantID,
		Payload:        map[string]string{"tenant_id": tenantID.UUID.String()},
		IdempotencyKey: "outbox_test:one",
		AvailableAt:    availableAt,
	})
	if err != nil {
		t.Fatalf("Queue: %v", err)
	}
	if id == uuid.Nil || q.inserted.ID != id {
		t.Errorf("id = %s, inserted %s, want the id of the row", id, q.inserted.ID)
	}
	if q.inserted.EventType != "outbox_test" || q.inserted.TenantID != tenantID || q.inserted.IdempotencyKey != "outbox_test:one" {
		t.Errorf("inserted %+v, want the event's type, tenant, and key", q.inserted)
	}
	if got, want := string(q.inserted.Payload), `{"tenant_id":"`+tenantID.UUID.String()+`"}`; got != want {
		t.Errorf("payload = %s, want %s", got, want)
	}
	if !q.inserted.AvailableAt.Equal(availableAt) || q.inserted.AvailableAt.Location() != time.UTC {
		t.Errorf("available_at = %s, want %s in UTC", q.inserted.AvailableAt, availableAt)
	}
}

func TestQueueWithoutAKeyOrATimeOwesTheEventOnItsOwnNow(t *testing.T) {
	q := &stubInserter{}
	before := time.Now()

	id, err := outboxevent.Queue(t.Context(), q, outboxevent.Event{Type: "outbox_test", Payload: struct{}{}})
	if err != nil {
		t.Fatalf("Queue: %v", err)
	}
	if want := "outbox_test:" + id.String(); q.inserted.IdempotencyKey != want {
		t.Errorf("idempotency key = %q, want %q", q.inserted.IdempotencyKey, want)
	}
	if q.inserted.AvailableAt.Before(before) || q.inserted.AvailableAt.After(time.Now()) {
		t.Errorf("available_at = %s, want now", q.inserted.AvailableAt)
	}
	if q.inserted.TenantID.Valid {
		t.Errorf("tenant_id = %s, want none", q.inserted.TenantID.UUID)
	}
}

func TestQueueReportsAnEventAlreadyThere(t *testing.T) {
	id, err := outboxevent.Queue(t.Context(), &stubInserter{err: sql.ErrNoRows}, outboxevent.Event{Type: "outbox_test"})
	if err != nil || id != uuid.Nil {
		t.Errorf("Queue = %s, %v, want no id and no error", id, err)
	}
}

func TestQueueAnswersTheInsertsError(t *testing.T) {
	refused := errors.New("refused")
	id, err := outboxevent.Queue(t.Context(), &stubInserter{err: refused}, outboxevent.Event{Type: "outbox_test"})
	if !errors.Is(err, refused) || id != uuid.Nil {
		t.Errorf("Queue = %s, %v, want no id and the insert's error", id, err)
	}
}
