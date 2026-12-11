package outbox_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	consumePackageName = "com.example.reader"
	consumeProductID   = "episode_300"
	consumeToken       = "play-token-0001.AO-J1Oy"
)

// consumeEvent is the event ConfirmStorePurchase queues for a Google Play
// purchase of tenantID.
func consumeEvent(t *testing.T, tenantID uuid.UUID) dbmodels.OutboxEvent {
	t.Helper()
	payload, err := json.Marshal(outbox.GooglePlayPurchaseConsumePayload{
		TenantID:      tenantID.String(),
		PurchaseID:    uuid.NewString(),
		ProductID:     consumeProductID,
		PurchaseToken: consumeToken,
	})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType: outbox.EventTypeGooglePlayPurchaseConsume,
		Payload:   payload,
		CreatedAt: time.Now(),
	}
}

// rewriteConsumePayload changes the payload of event as edit does.
func rewriteConsumePayload(t *testing.T, event *dbmodels.OutboxEvent, edit func(*outbox.GooglePlayPurchaseConsumePayload)) {
	t.Helper()
	var payload outbox.GooglePlayPurchaseConsumePayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	edit(&payload)
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	event.Payload = body
}

// seedOtherTenant saves a tenant with no store of its own, whose event may not
// settle a purchase of another tenant through that tenant's key.
func seedOtherTenant(t *testing.T, pg *testutil.PostgresEnv) uuid.UUID {
	t.Helper()
	return pg.SeedTenant(t, "PLAYOTHR0001", "play-other.example.com", "Play Other").ID
}

// assertRetryable fails the test unless err is an ordinary failure, one the
// worker retries and spends an attempt on.
func assertRetryable(t *testing.T, err error) {
	t.Helper()
	if err == nil || outbox.IsPermanent(err) || outbox.IsBlocked(err) {
		t.Fatalf("handler error = %v, want a retryable error", err)
	}
}

// seedGooglePlayTenant saves a Google Play store, switched on or off, for a
// tenant whose Android app is consumePackageName.
func seedGooglePlayTenant(t *testing.T, pg *testutil.PostgresEnv, encryptor *secretcrypto.Manager, enabled bool) uuid.UUID {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tenant := pg.SeedTenant(t, "PLAYCONS0001", "play-consume.example.com", "Play Consume")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, android_application_id, android_sha256_cert_fingerprints)
		VALUES ($1, $2, ARRAY[$3])
	`, tenant.ID, consumePackageName, strings.Repeat("AB:", 31)+"AB"); err != nil {
		t.Fatalf("set app identity: %v", err)
	}
	if _, err := paymentsettings.NewAppStores(dbmodels.New(pg.DB), encryptor).Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     enabled,
			ServiceAccountKey:           testutil.ServiceAccountJSON(t, "reader-app", "publira@reader-app.iam.gserviceaccount.com"),
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("save google play settings: %v", err)
	}
	return tenant.ID
}

// removeGooglePlayKey removes the key of the tenant's Google Play store, which
// nothing can be settled through after.
func removeGooglePlayKey(t *testing.T, pg *testutil.PostgresEnv, encryptor *secretcrypto.Manager, tenantID uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := paymentsettings.NewAppStores(dbmodels.New(pg.DB), encryptor).Update(ctx, tenantID, paymentsettings.StoreUpdateInput{
		Route:      paymentsettings.RouteExternalCheckout,
		GooglePlay: paymentsettings.GooglePlayUpdate{ServiceAccountKeyUpdateMode: secretupdate.Clear},
	}); err != nil {
		t.Fatalf("remove the google play key: %v", err)
	}
}

func newConsumeEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{9}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

func TestGooglePlayPurchaseConsumeHandlerConsumesThePurchaseOnce(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())

	// The worker drains as publira_outbox, so the credentials are read through
	// the grants that role holds.
	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	event := consumeEvent(t, tenantID)
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	// A repeated delivery finds the purchase consumed and asks nothing more.
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler on redelivery: %v", err)
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 1 {
		t.Fatalf("consume requests = %d, want 1", got)
	}
}

func TestGooglePlayPurchaseConsumeHandlerLeavesAPurchaseTheAppConsumed(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Consumed, uuid.NewString())

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), consumeEvent(t, tenantID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 0 {
		t.Fatalf("consume requests = %d, want 0", got)
	}
}

// A tenant that switched Google Play off is waited for without spending the
// event's budget, since the reader paid and the credentials may come back
// before Google Play refunds the purchase. Once the three days are out there
// is nothing left to settle, and the event is given up.
// A store the tenant switched off still settles what it sold: the reader paid
// for the purchase, and Google Play refunds one nobody consumed.
func TestGooglePlayPurchaseConsumeHandlerConsumesThroughAStoreSwitchedOff(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, false)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), consumeEvent(t, tenantID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 1 {
		t.Fatalf("consume requests = %d, want 1", got)
	}
}

func TestGooglePlayPurchaseConsumeHandlerWaitsWhileTheStoreHasNoKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, false)
	removeGooglePlayKey(t, pg, encryptor, tenantID)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	event := consumeEvent(t, tenantID)
	err := handler(context.Background(), event)
	if !outbox.IsBlocked(err) || outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a blocked error", err)
	}
	event.CreatedAt = time.Now().Add(-outbox.GooglePlayDeadline)
	if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
		t.Fatalf("handler error past the deadline = %v, want a permanent error", err)
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 0 {
		t.Fatalf("consume requests = %d, want 0", got)
	}
}

func TestGooglePlayPurchaseConsumeHandlerDropsAPurchaseGooglePlayDoesNotKnow(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), consumeEvent(t, tenantID)); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent error", err)
	}
}

// The tenant check keeps one tenant's service-account key away from another
// tenant's purchase: an event of one tenant whose payload names another is
// refused before any credentials are read.
func TestGooglePlayPurchaseConsumeHandlerRefusesAPayloadOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	otherTenantID := seedOtherTenant(t, pg)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	for name, eventTenant := range map[string]uuid.NullUUID{
		"event of another tenant": {UUID: otherTenantID, Valid: true},
		"event of no tenant":      {},
	} {
		t.Run(name, func(t *testing.T) {
			event := consumeEvent(t, tenantID)
			event.TenantID = eventTenant
			if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want a permanent error", err)
			}
		})
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 0 {
		t.Fatalf("consume requests = %d, want 0", got)
	}
}

// A payload that names no purchase will not name one on a retry, so it is
// refused without asking Google Play. The store is down throughout: a request
// that reached it would come back retryable.
func TestGooglePlayPurchaseConsumeHandlerRefusesAPayloadNamingNoPurchase(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.FailReads(http.StatusServiceUnavailable)
	play.FailSettlements(http.StatusServiceUnavailable)

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	for name, edit := range map[string]func(*outbox.GooglePlayPurchaseConsumePayload){
		"no product": func(p *outbox.GooglePlayPurchaseConsumePayload) { p.ProductID = "" },
		"no token":   func(p *outbox.GooglePlayPurchaseConsumePayload) { p.PurchaseToken = "" },
	} {
		t.Run(name, func(t *testing.T) {
			event := consumeEvent(t, tenantID)
			rewriteConsumePayload(t, &event, edit)
			if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want a permanent error", err)
			}
		})
	}
}

// An outage of the Developer API is waited out on the event's budget, which
// lasts until Google Play would refund the purchase.
func TestGooglePlayPurchaseConsumeHandlerRetriesThroughAnOutage(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())
	play.FailReads(http.StatusServiceUnavailable)

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	assertRetryable(t, handler(context.Background(), consumeEvent(t, tenantID)))
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 0 {
		t.Fatalf("consume requests = %d, want 0", got)
	}
}

// A purchase Google Play read but then answers the consume of as unknown is
// gone, and no retry brings it back.
func TestGooglePlayPurchaseConsumeHandlerDropsAPurchaseGoneBeforeTheConsume(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newConsumeEncryptor(t)
	tenantID := seedGooglePlayTenant(t, pg, encryptor, true)
	play := googleplaytest.NewServer(t)
	play.Put(t, consumePackageName, consumeProductID, consumeToken, googleplaytest.Purchased, uuid.NewString())
	play.FailSettlements(http.StatusNotFound)

	handler := outbox.NewGooglePlayPurchaseConsumeHandler(outbox.GooglePlayHandlerConfig{
		DB:        pg.OpenOutboxDB(t),
		Encryptor: encryptor,
		Purchases: play.Client(),
	})
	if err := handler(context.Background(), consumeEvent(t, tenantID)); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent error", err)
	}
	if got := play.Consumes(consumePackageName, consumeProductID, consumeToken); got != 0 {
		t.Fatalf("consume requests = %d, want 0", got)
	}
}
