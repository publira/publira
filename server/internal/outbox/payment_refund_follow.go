package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outboxevent"
)

// EventTypePaymentRefundFollow reads back what became of a refund the server
// asked a payment provider for, when the provider is a
// paymentprovider.RefundFollower and so sends no notification of it. The
// handler is paymentrecord's, which records what the provider reports as the
// provider's notification would have.
const EventTypePaymentRefundFollow = "payment_refund_follow"

// EventTypePaymentRefundReadBack reads back what became of a refund the server
// asked for from a payment provider that does notify it, in case the
// notification never arrives. It is a type of its own because the worker of
// v0.11.0 marks an [EventTypePaymentRefundFollow] of such a provider dead, and
// leaves a type it does not know for the worker of a newer release.
const EventTypePaymentRefundReadBack = "payment_refund_read_back"

// PaymentRefundReadBackDelay is how long after the request a refund that the
// provider notifies is read back: long past the seconds a notification usually
// takes, so that the read finds the refund recorded already wherever the
// notifications arrive.
const PaymentRefundReadBackDelay = 10 * time.Minute

// PaymentRefundFollowPayload names the payment whose refunds are read back.
type PaymentRefundFollowPayload struct {
	TenantID  string `json:"tenant_id"`
	Provider  string `json:"provider"`
	PaymentID string `json:"payment_id"`
}

// QueuePaymentRefundFollow queues the reading back of the refunds of the
// payment paymentID names, after a request for a refund of it. Every request
// queues a follow-up of its own, a retry of the same refund included: one
// that read the payment before the refund was made, as a request that failed
// before reaching the provider leaves it, has finished, and only the retry's
// follow-up reads what the retry made.
func QueuePaymentRefundFollow(ctx context.Context, queries dbmodels.Querier, tenantID uuid.UUID, providerID, paymentID string) error {
	return queuePaymentRefundFollow(ctx, queries, EventTypePaymentRefundFollow, time.Time{}, tenantID, providerID, paymentID)
}

// QueuePaymentRefundReadBack queues the reading back of the refunds of the
// payment paymentID names [PaymentRefundReadBackDelay] from now, after a
// request for a refund of it from a provider that notifies its refunds. Every
// request queues one of its own, as [QueuePaymentRefundFollow] does.
func QueuePaymentRefundReadBack(ctx context.Context, queries dbmodels.Querier, tenantID uuid.UUID, providerID, paymentID string) error {
	return queuePaymentRefundFollow(ctx, queries, EventTypePaymentRefundReadBack, time.Now().Add(PaymentRefundReadBackDelay), tenantID, providerID, paymentID)
}

func queuePaymentRefundFollow(ctx context.Context, queries dbmodels.Querier, eventType string, availableAt time.Time, tenantID uuid.UUID, providerID, paymentID string) error {
	_, err := outboxevent.Queue(ctx, queries, outboxevent.Event{
		Type:        eventType,
		TenantID:    uuid.NullUUID{UUID: tenantID, Valid: true},
		AvailableAt: availableAt,
		Payload: PaymentRefundFollowPayload{
			TenantID:  tenantID.String(),
			Provider:  providerID,
			PaymentID: paymentID,
		},
	})
	return err
}

// DecodePaymentRefundFollow reads the payload of event, answering a
// [Permanent] error for one that cannot be read or that names another tenant
// than its event.
func DecodePaymentRefundFollow(event dbmodels.OutboxEvent) (uuid.UUID, PaymentRefundFollowPayload, error) {
	var payload PaymentRefundFollowPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, PaymentRefundFollowPayload{}, Permanent(fmt.Errorf("decode payment refund follow payload: %w", err))
	}
	tenantID, err := eventTenant(event, payload.TenantID)
	if err != nil {
		return uuid.Nil, PaymentRefundFollowPayload{}, err
	}
	if strings.TrimSpace(payload.Provider) == "" || strings.TrimSpace(payload.PaymentID) == "" {
		return uuid.Nil, PaymentRefundFollowPayload{}, Permanent(errors.New("payment refund follow payload names no provider or payment"))
	}
	return tenantID, payload, nil
}
