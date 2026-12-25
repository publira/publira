package publicapi

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBProcessPaymentWebhookIsolatesTenantSigningSecrets(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenantA := pg.SeedTenant(t, "PAYISOLA", "pay-iso-a.example.com", "Pay Iso A")
	tenantB := pg.SeedTenant(t, "PAYISOLB", "pay-iso-b.example.com", "Pay Iso B")
	tenantC := pg.SeedTenant(t, "PAYISOLC", "pay-iso-c.example.com", "Pay Iso C")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	if _, err := store.UpsertProvider(ctx, tenantA.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert tenant A: %v", err)
	}
	if _, err := store.UpsertProvider(ctx, tenantB.ID, stripeSettings("sk_test_51TenantBLeakXXXX", testOtherWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert tenant B: %v", err)
	}

	var logs bytes.Buffer
	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.New(slog.NewTextHandler(&logs, nil)), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	payload, headerA := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "ping", map[string]any{"id": "cs_a"})
	if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantA.ID.String(), payload, headerA)); err != nil {
		t.Fatalf("tenant A with own secret: %v", err)
	}

	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantB.ID.String(), payload, headerA))
	if reason, _ := errorInfoReason(err); connect.CodeOf(err) != connect.CodeUnauthenticated || reason != rpcerrors.ReasonPaymentWebhookInvalidSignature {
		t.Fatalf("tenant B with tenant A secret = %v (reason %q), want unauthenticated %s", err, reason, rpcerrors.ReasonPaymentWebhookInvalidSignature)
	}

	_, err = client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantC.ID.String(), payload, headerA))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("tenant C without settings code = %v, want failed_precondition", connect.CodeOf(err))
	}

	dump := logs.String()
	if err != nil {
		dump += err.Error()
	}
	assertNoSecretLeak(t, dump)
	if strings.Contains(dump, "sk_test_51TenantBLeakXXXX") {
		t.Fatalf("logs leaked tenant B secret: %s", dump)
	}
}

func TestDBStartEpisodeCheckoutRefusesDisabledTenantSettings(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "PAYDISAB", "pay-disabled.example.com", "Pay Disabled")
	user := pg.SeedEndUser(t, tenant.ID, "PAYUSR000001", "buyer@example.com", "Buyer")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	disabled := stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret)
	disabled.Enabled = false
	if _, err := store.UpsertProvider(ctx, tenant.ID, disabled, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert disabled settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	ts := httptest.NewServer(mustPublicHandler(t, db, dbmodels.New(db), encryptor))
	t.Cleanup(ts.Close)

	token, _, err := testutil.TokenManager().Issue(
		user.PublicID,
		auth.AudiencePublic,
		tenant.ID.String(),
		user.Role,
		user.CredentialsVersion,
		time.Now(),
	)
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err = client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), token), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: uuid.NewString(),
		Tenant:    tenantContext(tenant),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
	}
}

func TestDBProcessPaymentWebhookProjectsPurchaseEventIdempotently(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "PAYPROJ", "pay-projection.example.com", "Pay Projection")
	user := pg.SeedEndUser(t, tenant.ID, "PAYPROJUSER", "projection@example.com", "Projection buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Price:       500,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", map[string]any{
		"id":             "cs_purchase_projection",
		"object":         "checkout.session",
		"amount_total":   500,
		"currency":       "jpy",
		"payment_status": "paid",
		// The payment intent is stored alongside the session and carries a
		// unique index of its own, so the redelivery below also proves the
		// second insert conflicts on the session rather than on that index.
		"payment_intent": "pi_purchase_projection",
		"metadata": map[string]string{
			paymentprovider.MetadataTenantID:  tenant.ID.String(),
			paymentprovider.MetadataUserID:    user.ID.String(),
			paymentprovider.MetadataEpisodeID: episode.ID.String(),
			paymentprovider.MetadataPrice:     "500",
		},
	})
	if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("first ProcessPaymentWebhook: %v", err)
	}
	if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("retry ProcessPaymentWebhook: %v", err)
	}

	var (
		purchaseID   uuid.UUID
		eventType    string
		eventUser    uuid.UUID
		eventSeries  uuid.UUID
		eventEpisode uuid.UUID
		sourceTable  string
		sourceID     uuid.UUID
	)
	err := pg.DB.QueryRowContext(ctx, `
		SELECT p.id, ce.event_type, ce.user_id, ce.series_id, ce.episode_id, ce.source_table, ce.source_id
		FROM purchases p
		JOIN content_events ce
			ON ce.tenant_id = p.tenant_id
			AND ce.source_table = 'purchases'
			AND ce.source_id = p.id
		WHERE p.tenant_id = $1
	`, tenant.ID).Scan(&purchaseID, &eventType, &eventUser, &eventSeries, &eventEpisode, &sourceTable, &sourceID)
	if err != nil {
		t.Fatalf("read projected purchase event: %v", err)
	}
	requireUUIDv7RowIDs(t, pg.DB, "SELECT id FROM purchases WHERE tenant_id = $1", tenant.ID)
	if eventType != "purchase" || eventUser != user.ID || eventSeries != series.ID || eventEpisode != episode.ID || sourceTable != "purchases" || sourceID != purchaseID {
		t.Fatalf("projected event = type=%q user=%s series=%s episode=%s source=%s/%s, want purchase SoT projection", eventType, eventUser, eventSeries, eventEpisode, sourceTable, sourceID)
	}

	var eventCount int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*)
		FROM content_events
		WHERE tenant_id = $1 AND source_table = 'purchases' AND source_id = $2
	`, tenant.ID, purchaseID).Scan(&eventCount); err != nil {
		t.Fatalf("count projected purchase events: %v", err)
	}
	if eventCount != 1 {
		t.Fatalf("projected purchase events = %d, want 1", eventCount)
	}
}

// A provider redelivers a notification it is not sure arrived, and the reader
// is owed one receipt for the purchase however many times that happens. The
// receipt is queued with the purchase, so it names the row that was stored.
func TestDBProcessPaymentWebhookQueuesOneReceiptPerPurchase(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "PAYRCPT", "pay-receipt.example.com", "Pay Receipt")
	user := pg.SeedEndUser(t, tenant.ID, "PAYRCPTUSER", "receipt@example.com", "Receipt buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Price:       500,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", map[string]any{
		"id":             "cs_purchase_receipt",
		"object":         "checkout.session",
		"amount_total":   500,
		"currency":       "jpy",
		"payment_status": "paid",
		"payment_intent": "pi_purchase_receipt",
		"metadata": map[string]string{
			paymentprovider.MetadataTenantID:  tenant.ID.String(),
			paymentprovider.MetadataUserID:    user.ID.String(),
			paymentprovider.MetadataEpisodeID: episode.ID.String(),
			paymentprovider.MetadataPrice:     "500",
		},
	})
	for attempt := range 3 {
		if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
			t.Fatalf("delivery %d of ProcessPaymentWebhook: %v", attempt+1, err)
		}
	}

	var purchaseID uuid.UUID
	if err := pg.DB.QueryRowContext(ctx, `SELECT id FROM purchases WHERE tenant_id = $1`, tenant.ID).Scan(&purchaseID); err != nil {
		t.Fatalf("read purchase: %v", err)
	}
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT tenant_id, payload->>'tenant_id', payload->>'purchase_id', idempotency_key
		FROM outbox_events
		WHERE event_type = $1
	`, outbox.EventTypePurchaseReceipt)
	if err != nil {
		t.Fatalf("read receipt events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var receipts []string
	for rows.Next() {
		var (
			eventTenant                         uuid.NullUUID
			payloadTenant, payloadPurchase, key string
		)
		if err := rows.Scan(&eventTenant, &payloadTenant, &payloadPurchase, &key); err != nil {
			t.Fatalf("scan receipt event: %v", err)
		}
		receipts = append(receipts, fmt.Sprintf("%s:%s:%s:%s", eventTenant.UUID, payloadTenant, payloadPurchase, key))
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read receipt events: %v", err)
	}
	want := []string{fmt.Sprintf("%s:%s:%s:%s", tenant.ID, tenant.ID, purchaseID, outbox.PurchaseReceiptIdempotencyKey(purchaseID))}
	if !slices.Equal(receipts, want) {
		t.Fatalf("receipt events (tenant:payload tenant:purchase:key) = %v, want %v", receipts, want)
	}
}

// A reader who pays two checkouts of one episode — one started before an
// editor changed its price, and one after — paid twice, so both payments are
// purchases: each is a sale, and each can have a refund matched against it.
func TestDBProcessPaymentWebhookRecordsEveryPaidCheckoutOfAnEpisode(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "PAYTWICE", "pay-twice.example.com", "Pay Twice")
	user := pg.SeedEndUser(t, tenant.ID, "PAYTWICEUSER", "twice@example.com", "Twice buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Price:       500,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	for _, paid := range []struct {
		session, paymentIntent string
		price                  int
	}{
		{session: "cs_before_the_change", paymentIntent: "pi_before_the_change", price: 500},
		{session: "cs_after_the_change", paymentIntent: "pi_after_the_change", price: 300},
	} {
		payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", map[string]any{
			"id":             paid.session,
			"object":         "checkout.session",
			"amount_total":   paid.price,
			"currency":       "jpy",
			"payment_status": "paid",
			"payment_intent": paid.paymentIntent,
			"metadata": map[string]string{
				paymentprovider.MetadataTenantID:  tenant.ID.String(),
				paymentprovider.MetadataUserID:    user.ID.String(),
				paymentprovider.MetadataEpisodeID: episode.ID.String(),
				paymentprovider.MetadataPrice:     fmt.Sprint(paid.price),
			},
		})
		if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
			t.Fatalf("ProcessPaymentWebhook of %s: %v", paid.session, err)
		}
	}

	rows, err := pg.DB.QueryContext(ctx, `
		SELECT p.provider_checkout_id, p.price_at_purchase, count(ce.id)
		FROM purchases p
		LEFT JOIN content_events ce
			ON ce.tenant_id = p.tenant_id
			AND ce.source_table = 'purchases'
			AND ce.source_id = p.id
		WHERE p.tenant_id = $1 AND p.user_id = $2 AND p.episode_id = $3
		GROUP BY p.provider_checkout_id, p.price_at_purchase
		ORDER BY p.provider_checkout_id
	`, tenant.ID, user.ID, episode.ID)
	if err != nil {
		t.Fatalf("read purchases: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []string
	for rows.Next() {
		var checkout string
		var price, events int
		if err := rows.Scan(&checkout, &price, &events); err != nil {
			t.Fatalf("scan purchase: %v", err)
		}
		got = append(got, fmt.Sprintf("%s:%d:%d", checkout, price, events))
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read purchases: %v", err)
	}
	want := []string{"cs_after_the_change:300:1", "cs_before_the_change:500:1"}
	if !slices.Equal(got, want) {
		t.Fatalf("purchases (checkout:price:events) = %v, want %v", got, want)
	}
}

func TestDBProcessPaymentWebhookCreatesADelayedPurchaseOnceItIsPaid(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "PAYDELAY", "pay-delayed.example.com", "Pay Delayed")
	user := pg.SeedEndUser(t, tenant.ID, "PAYDELAYUSER", "delayed@example.com", "Delayed buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Price:       500,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	store := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default())
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	session := func(paymentStatus string) map[string]any {
		return map[string]any{
			"id":             "cs_delayed_payment",
			"object":         "checkout.session",
			"amount_total":   500,
			"currency":       "jpy",
			"payment_status": paymentStatus,
			"payment_intent": "pi_delayed_payment",
			"metadata": map[string]string{
				paymentprovider.MetadataTenantID:  tenant.ID.String(),
				paymentprovider.MetadataUserID:    user.ID.String(),
				paymentprovider.MetadataEpisodeID: episode.ID.String(),
				paymentprovider.MetadataPrice:     "500",
			},
		}
	}
	countPurchases := func() int {
		t.Helper()
		var count int
		if err := pg.DB.QueryRowContext(ctx, `SELECT count(*) FROM purchases WHERE tenant_id = $1`, tenant.ID).Scan(&count); err != nil {
			t.Fatalf("count purchases: %v", err)
		}
		return count
	}

	payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", session("unpaid"))
	if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("unpaid checkout.session.completed: %v", err)
	}
	if got := countPurchases(); got != 0 {
		t.Fatalf("purchases after the unpaid session = %d, want 0", got)
	}

	payload, signature = stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.async_payment_succeeded", session("paid"))
	if _, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("checkout.session.async_payment_succeeded: %v", err)
	}
	if got := countPurchases(); got != 1 {
		t.Fatalf("purchases after the payment succeeded = %d, want 1", got)
	}
}
