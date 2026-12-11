package outbox_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	acknowledgeProductID = "plan_monthly"
	acknowledgeToken     = "play-subscription-0001.AO-J1Oy"
)

// acknowledgeEvent is the event ConfirmStoreSubscription queues for a Google
// Play subscription of tenantID.
func acknowledgeEvent(t *testing.T, tenantID uuid.UUID) dbmodels.OutboxEvent {
	t.Helper()
	payload, err := json.Marshal(outbox.GooglePlaySubscriptionAcknowledgePayload{
		TenantID:       tenantID.String(),
		SubscriptionID: uuid.NewString(),
		ProductID:      acknowledgeProductID,
		PurchaseToken:  acknowledgeToken,
	})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType: outbox.EventTypeGooglePlaySubscriptionAcknowledge,
		Payload:   payload,
		CreatedAt: time.Now(),
	}
}

func TestGooglePlaySubscriptionAcknowledgeHandlerAcknowledgesTheSubscriptionOnce(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))

	// The worker drains as publira_outbox, so the credentials are read through
	// the grants that role holds.
	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	event := acknowledgeEvent(t, tenantID)
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	// A repeated delivery finds the subscription acknowledged and asks nothing
	// more.
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler on redelivery: %v", err)
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 1 {
		t.Fatalf("acknowledge requests = %d, want 1", got)
	}
}

func TestGooglePlaySubscriptionAcknowledgeHandlerLeavesASubscriptionTheAppAcknowledged(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))
	play.AcknowledgeInApp(consumePackageName, acknowledgeToken)

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), acknowledgeEvent(t, tenantID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 0 {
		t.Fatalf("acknowledge requests = %d, want 0", got)
	}
}

// A store the tenant switched off still acknowledges what it sold, so Google
// Play does not refund a subscription the reader paid for.
func TestGooglePlaySubscriptionAcknowledgeHandlerAcknowledgesThroughAStoreSwitchedOff(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, false)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), acknowledgeEvent(t, tenantID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 1 {
		t.Fatalf("acknowledge requests = %d, want 1", got)
	}
}

// A store whose key was removed is waited for, as it is for a consume, until
// Google Play has refunded the subscription.
func TestGooglePlaySubscriptionAcknowledgeHandlerWaitsWhileTheStoreHasNoKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, false)
	removeGooglePlayKey(t, pg, encryptor, tenantID)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	event := acknowledgeEvent(t, tenantID)
	err := handler(context.Background(), event)
	if !outbox.IsBlocked(err) || outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a blocked error", err)
	}
	event.CreatedAt = time.Now().Add(-outbox.GooglePlayDeadline)
	if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
		t.Fatalf("handler error past the deadline = %v, want a permanent error", err)
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 0 {
		t.Fatalf("acknowledge requests = %d, want 0", got)
	}
}

func TestGooglePlaySubscriptionAcknowledgeHandlerDropsASubscriptionGooglePlayDoesNotKnow(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), acknowledgeEvent(t, tenantID)); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent error", err)
	}
}

// The tenant check keeps one tenant's service-account key away from another
// tenant's subscription: an event of one tenant whose payload names another is
// refused before any credentials are read.
func TestGooglePlaySubscriptionAcknowledgeHandlerRefusesAPayloadOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	otherTenantID := seedOtherTenant(t, pg)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	for name, eventTenant := range map[string]uuid.NullUUID{
		"event of another tenant": {UUID: otherTenantID, Valid: true},
		"event of no tenant":      {},
	} {
		t.Run(name, func(t *testing.T) {
			event := acknowledgeEvent(t, tenantID)
			event.TenantID = eventTenant
			if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want a permanent error", err)
			}
		})
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 0 {
		t.Fatalf("acknowledge requests = %d, want 0", got)
	}
}

// An outage of the Developer API is waited out on the event's budget, which
// lasts until Google Play would refund the subscription.
func TestGooglePlaySubscriptionAcknowledgeHandlerRetriesThroughAnOutage(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))
	play.FailReads(http.StatusServiceUnavailable)

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	assertRetryable(t, handler(context.Background(), acknowledgeEvent(t, tenantID)))
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 0 {
		t.Fatalf("acknowledge requests = %d, want 0", got)
	}
}

// A subscription Google Play read but then answers the acknowledgement of as
// unknown is gone, and no retry brings it back.
func TestGooglePlaySubscriptionAcknowledgeHandlerDropsASubscriptionGoneBeforeTheAcknowledgement(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.PutSubscription(t, consumePackageName, acknowledgeToken, googleplaytest.SubscriptionActive, acknowledgeProductID, uuid.NewString(), time.Now().Add(30*24*time.Hour))
	play.FailSettlements(http.StatusNotFound)

	handler := outbox.NewGooglePlaySubscriptionAcknowledgeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), acknowledgeEvent(t, tenantID)); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent error", err)
	}
	if got := play.Acknowledgments(consumePackageName, acknowledgeToken); got != 0 {
		t.Fatalf("acknowledge requests = %d, want 0", got)
	}
}
