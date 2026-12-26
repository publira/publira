// Package outboxevent queues the events the worker drains from outbox_events.
// It is a package of its own, below internal/outbox, because the packages that
// internal/outbox imports queue events too.
package outboxevent

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// Inserter is the statement [Queue] runs. dbmodels.Querier satisfies it, and
// an interface naming the statements of one producer embeds it.
type Inserter interface {
	InsertOutboxEvent(ctx context.Context, arg dbmodels.InsertOutboxEventParams) (dbmodels.OutboxEvent, error)
}

// Event is one event to queue.
type Event struct {
	Type string
	// TenantID is the tenant the event belongs to, which the payload names as
	// well. It is left out for an event of the Platform Console, which belongs
	// to none.
	TenantID uuid.NullUUID
	// Payload is encoded as the JSON body the type's handler decodes.
	Payload any
	// IdempotencyKey is what keeps a second event for the same work from being
	// queued. Empty is an event owed on its own, however many like it are
	// queued: its key is its type and its own id.
	IdempotencyKey string
	// AvailableAt is the earliest the worker claims the event. Zero is now.
	AvailableAt time.Time
}

// Queue inserts event on q, the querier of the write it answers for, so that a
// rollback of the write takes the event with it. It answers the event's id, or
// [uuid.Nil] when an event with the same idempotency key is already there and
// nothing was inserted.
func Queue(ctx context.Context, q Inserter, event Event) (uuid.UUID, error) {
	payload, err := json.Marshal(event.Payload)
	if err != nil {
		return uuid.Nil, fmt.Errorf("encode %s event: %w", event.Type, err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, fmt.Errorf("generate %s event id: %w", event.Type, err)
	}
	key := event.IdempotencyKey
	if key == "" {
		key = event.Type + ":" + id.String()
	}
	availableAt := event.AvailableAt
	if availableAt.IsZero() {
		availableAt = time.Now()
	}
	_, err = q.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             id,
		TenantID:       event.TenantID,
		EventType:      event.Type,
		Payload:        payload,
		IdempotencyKey: key,
		AvailableAt:    availableAt.UTC(),
	})
	// The insert does nothing for a key already there, and :one then returns
	// no rows.
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("queue %s event: %w", event.Type, err)
	}
	return id, nil
}
