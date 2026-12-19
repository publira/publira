package publicapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	"github.com/publira/publira/server/internal/paymentsettings"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	testCheckoutSecretKey     = "sk_test_51TenantALeakXXXX"
	testCheckoutWebhookSecret = "whsec_TenantALeakYYYY"
	testOtherWebhookSecret    = "whsec_TenantBLeakZZZZ"
)

// capturingCheckoutProvider is the Stripe provider with its checkout captured
// instead of created. It refuses an idempotency key it has seen sent with
// other parameters, as Stripe does. Checkouts started at once are taken one at
// a time.
type capturingCheckoutProvider struct {
	paymentprovider.Provider
	mu        sync.Mutex
	secretKey string
	input     paymentprovider.CheckoutRequest
	url       string
	// sent is every request started so far, by its idempotency key.
	sent map[string]paymentprovider.CheckoutRequest
	// refusal, when set, is what every checkout is refused with, before
	// anything is started.
	refusal error
}

func (p *capturingCheckoutProvider) StartCheckout(_ context.Context, credentials paymentprovider.Credentials, input paymentprovider.CheckoutRequest) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.refusal != nil {
		return "", p.refusal
	}
	if earlier, ok := p.sent[input.IdempotencyKey]; ok && !reflect.DeepEqual(earlier, input) {
		return "", errors.New("keys for idempotent requests can only be used with the same parameters they were first used with")
	}
	if p.sent == nil {
		p.sent = make(map[string]paymentprovider.CheckoutRequest)
	}
	p.sent[input.IdempotencyKey] = input
	p.secretKey = credentials[stripe.FieldSecretKey]
	p.input = input
	return p.url, nil
}

func newCapturingCheckoutProvider() *capturingCheckoutProvider {
	return &capturingCheckoutProvider{Provider: stripe.New(), url: "https://checkout.stripe.test/cs_test"}
}

// paymentWebhookRequest is the request web-storefront makes for a provider's
// delivery.
func paymentWebhookRequest(tenantID, provider string, payload []byte, headers http.Header) *publirav1.ProcessPaymentWebhookRequest {
	forwarded := make(map[string]string, len(headers))
	for name := range headers {
		forwarded[strings.ToLower(name)] = headers.Get(name)
	}
	return &publirav1.ProcessPaymentWebhookRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID},
		Provider: provider,
		Payload:  payload,
		Headers:  forwarded,
	}
}

func stripeWebhookRequest(tenantID string, payload []byte, headers http.Header) *publirav1.ProcessPaymentWebhookRequest {
	return paymentWebhookRequest(tenantID, stripe.ID, payload, headers)
}

func stripeSettings(secretKey, webhookSecret string) paymentsettings.UpdateInput {
	return paymentsettings.UpdateInput{
		Provider: stripe.ID,
		Enabled:  true,
		Fields: []paymentsettings.FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Replace, Value: secretKey},
			{Name: stripe.FieldWebhookSecret, Mode: secretupdate.Replace, Value: webhookSecret},
		},
	}
}

func newPublicTestEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{5}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

func publicPaymentColumns() []string {
	return []string{
		"tenant_id", "provider", "enabled",
		"created_at", "updated_at",
		"credentials_encrypted", "credential_hints",
		"currency",
	}
}

// stripePaymentConfigRow is an enabled Stripe settings row in JPY holding the
// given ciphertexts and hints for its secret key and webhook secret.
func stripePaymentConfigRow(t *testing.T, tenantID uuid.UUID, secretEnc, webhookEnc, secretHint, webhookHint string, now time.Time) *sqlmock.Rows {
	t.Helper()
	fields := func(secretKey, webhookSecret string) []byte {
		encoded, err := json.Marshal(map[string]string{
			stripe.FieldSecretKey:     secretKey,
			stripe.FieldWebhookSecret: webhookSecret,
		})
		if err != nil {
			t.Fatalf("json.Marshal: %v", err)
		}
		return encoded
	}
	return sqlmock.NewRows(publicPaymentColumns()).AddRow(
		tenantID,
		stripe.ID,
		true,
		now,
		now,
		fields(secretEnc, webhookEnc),
		fields(secretHint, webhookHint),
		"JPY",
	)
}

func publicPaymentProviderColumns() []string {
	return []string{
		"id", "tenant_id", "provider", "enabled",
		"credentials_encrypted", "credential_hints",
		"retired_at", "created_at", "updated_at",
	}
}

// stripeProviderRow is an enabled Stripe provider of the tenant's holding the
// given ciphertexts and hints for its secret key and webhook secret.
func stripeProviderRow(t *testing.T, tenantID uuid.UUID, secretEnc, webhookEnc, secretHint, webhookHint string, now time.Time) *sqlmock.Rows {
	t.Helper()
	fields := func(secretKey, webhookSecret string) []byte {
		encoded, err := json.Marshal(map[string]string{
			stripe.FieldSecretKey:     secretKey,
			stripe.FieldWebhookSecret: webhookSecret,
		})
		if err != nil {
			t.Fatalf("json.Marshal: %v", err)
		}
		return encoded
	}
	return sqlmock.NewRows(publicPaymentProviderColumns()).AddRow(
		uuid.Must(uuid.NewV7()),
		tenantID,
		stripe.ID,
		true,
		fields(secretEnc, webhookEnc),
		fields(secretHint, webhookHint),
		nil,
		now,
		now,
	)
}

// expectHeldPaymentProvider answers the tenant's one provider, Stripe,
// holding secretKey and webhookSecret, to the list of the providers it holds
// and then to the read of it a caller decrypts.
func expectHeldPaymentProvider(t *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, encryptor *secretcrypto.Manager, secretKey, webhookSecret string, now time.Time) {
	t.Helper()
	rows := func() *sqlmock.Rows {
		return encryptedStripeProviderRow(t, tenantID, encryptor, secretKey, webhookSecret, now)
	}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
		WithArgs(tenantID).
		WillReturnRows(rows())
	expectWebhookPaymentProvider(t, mock, tenantID, encryptor, secretKey, webhookSecret, now)
}

// expectWebhookPaymentProvider answers the read of the tenant's Stripe
// provider, holding secretKey and webhookSecret, that a notification of it
// decrypts.
func expectWebhookPaymentProvider(t *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, encryptor *secretcrypto.Manager, secretKey, webhookSecret string, now time.Time) {
	t.Helper()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
		WithArgs(tenantID, stripe.ID).
		WillReturnRows(encryptedStripeProviderRow(t, tenantID, encryptor, secretKey, webhookSecret, now))
}

func encryptedStripeProviderRow(t *testing.T, tenantID uuid.UUID, encryptor *secretcrypto.Manager, secretKey, webhookSecret string, now time.Time) *sqlmock.Rows {
	t.Helper()
	secretEnc, err := encryptor.EncryptString(secretcrypto.ForTenant(tenantID, secretcrypto.PurposePaymentCredentials.Field(stripe.ID, stripe.FieldSecretKey)), secretKey)
	if err != nil {
		t.Fatalf("EncryptString secret: %v", err)
	}
	webhookEnc, err := encryptor.EncryptString(secretcrypto.ForTenant(tenantID, secretcrypto.PurposePaymentCredentials.Field(stripe.ID, stripe.FieldWebhookSecret)), webhookSecret)
	if err != nil {
		t.Fatalf("EncryptString webhook: %v", err)
	}
	return stripeProviderRow(t, tenantID, secretEnc, webhookEnc,
		secrethint.Mask(secretKey), secrethint.Mask(webhookSecret), now)
}

type publicPaymentServer struct {
	ts       *httptest.Server
	mock     sqlmock.Sqlmock
	logs     *bytes.Buffer
	checkout *capturingCheckoutProvider
}

func newPublicPaymentServer(t *testing.T, encryptor *secretcrypto.Manager) publicPaymentServer {
	t.Helper()
	// The links asserted below are on the default origin, whatever the shell
	// running the tests exports.
	t.Setenv(tenantorigin.SchemeEnv, "")
	if encryptor == nil {
		encryptor = newPublicTestEncryptor(t)
	}

	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	var logs bytes.Buffer
	checkout := newCapturingCheckoutProvider()
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.New(slog.NewTextHandler(&logs, nil)), readerGuards{}, nil, nil)
	server.paymentProviders = paymentprovider.NewRegistry(checkout)
	server.acquireTenantConn = acquireMockTenantConn(db)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	return publicPaymentServer{ts: ts, mock: mock, logs: &logs, checkout: checkout}
}

// expectEnabledPaymentConfig answers what a checkout reads of the tenant's
// payments: its one provider, Stripe, holding secretKey and webhookSecret,
// and the settings row its currency, JPY, is read from.
func expectEnabledPaymentConfig(t *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, encryptor *secretcrypto.Manager, secretKey, webhookSecret string, now time.Time) {
	t.Helper()
	expectHeldPaymentProvider(t, mock, tenantID, encryptor, secretKey, webhookSecret, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(stripePaymentConfigRow(t, tenantID, "", "", "", "", now))
}

func TestStartEpisodeCheckoutRefusesWhenTenantSettingsMissing(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	env.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(publicPaymentProviderColumns()))

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: uuid.NewString(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if env.checkout.secretKey != "" {
		t.Fatalf("checkout used secret %q, want none", env.checkout.secretKey)
	}
	assertNoSecretLeak(t, err.Error()+"\n"+env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutRefusesWhenTenantDomainMissing(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	env.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(publicTenantColumns()).
			AddRow(tenantID, "TENANT", "", "Tenant", now, "active", nil, "UTC", "ja", testSupportedLocalesRow, nil, nil))
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: uuid.NewString(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if env.checkout.secretKey != "" {
		t.Fatalf("checkout used secret %q, want none", env.checkout.secretKey)
	}
	assertPublicExpectations(t, env.mock)
}

// expectAppPurchaseRoute stands in for the route read a checkout from the app
// makes before anything else about the purchase.
func expectAppPurchaseRoute(mock sqlmock.Sqlmock, tenantID uuid.UUID, route string) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantAppPurchaseRoute)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"app_purchase_route"}).AddRow(route))
}

// expectPurchasableEpisode stands in for the checkout's read of a paid episode
// the named surface may show, sold where purchaseAvailability says.
func expectPurchasableEpisode(mock sqlmock.Sqlmock, tenantID, episodeID uuid.UUID, surface, purchaseAvailability string) {
	expectPurchasableEpisodeTitled(mock, tenantID, episodeID, surface, purchaseAvailability, "Paid episode")
}

// expectPurchasableEpisodeTitled is [expectPurchasableEpisode] for an episode
// of the given title.
func expectPurchasableEpisodeTitled(mock sqlmock.Sqlmock, tenantID, episodeID uuid.UUID, surface, purchaseAvailability, title string) {
	expectPurchasableEpisodeRow(mock, tenantID, episodeID, surface, purchaseAvailability, title, sql.NullInt32{}, sql.NullInt32{}, sql.NullInt32{})
}

// expectRentedEpisode is [expectPurchasableEpisode] for an episode also rented
// at 200 for 48 hours.
func expectRentedEpisode(mock sqlmock.Sqlmock, tenantID, episodeID uuid.UUID, surface string) {
	expectPurchasableEpisodeRow(mock, tenantID, episodeID, surface, "all", "Paid episode",
		sql.NullInt32{Int32: 200, Valid: true}, sql.NullInt32{Int32: 48, Valid: true}, sql.NullInt32{})
}

// expectCampaignEpisode is [expectRentedEpisode] for an episode whose
// permanent copy sells for 300 under a campaign open on it.
func expectCampaignEpisode(mock sqlmock.Sqlmock, tenantID, episodeID uuid.UUID, surface string) {
	expectPurchasableEpisodeRow(mock, tenantID, episodeID, surface, "all", "Paid episode",
		sql.NullInt32{Int32: 200, Valid: true}, sql.NullInt32{Int32: 48, Valid: true}, sql.NullInt32{Int32: 300, Valid: true})
}

func expectPurchasableEpisodeRow(mock sqlmock.Sqlmock, tenantID, episodeID uuid.UUID, surface, purchaseAvailability, title string, rentalPrice, rentalPeriodHours, campaignPrice sql.NullInt32) {
	campaignEndsAt := sql.NullTime{}
	if campaignPrice.Valid {
		campaignEndsAt = sql.NullTime{Time: time.Now().Add(time.Hour), Valid: true}
	}
	// The locale is the reader's for a checkout and empty for a store purchase,
	// whose answer names no title; what these tests assert does not turn on it.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPurchasableEpisodeForTenant)).
		WithArgs(sqlmock.AnyArg(), episodeID, tenantID, surface).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "title", "series_public_id", "price", "reading_period_hours", "rental_price", "rental_period_hours", "purchase_availability", "campaign_price", "campaign_ends_at"}).
			AddRow(episodeID, "EPISODE001", title, "SERIES001", int32(500), sql.NullInt32{}, rentalPrice, rentalPeriodHours, purchaseAvailability, campaignPrice, campaignEndsAt))
}

// expectNoActivePurchase answers that the reader holds neither of the
// episode's sales.
func expectNoActivePurchase(mock sqlmock.Sqlmock, tenantID, userID, episodeID uuid.UUID) {
	expectActivePurchases(mock, tenantID, userID, episodeID, false, false)
}

// expectActivePurchases answers which of the episode's sales the reader holds
// an active purchase of.
func expectActivePurchases(mock sqlmock.Sqlmock, tenantID, userID, episodeID uuid.UUID, purchase, rental bool) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetActiveEpisodePurchaseKinds)).
		WithArgs(tenantID, userID, episodeID).
		WillReturnRows(sqlmock.NewRows([]string{"holds_purchase", "holds_rental"}).AddRow(purchase, rental))
}

// expectNoEarlierCheckout answers that the reader has neither let a checkout
// of the episode expire nor paid one, so the checkout is keyed by its request
// alone.
func expectNoEarlierCheckout(mock sqlmock.Sqlmock, tenantID, userID, episodeID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetExpiredCheckoutID)).
		WithArgs(tenantID, userID, episodeID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetLastPaidCheckoutID)).
		WithArgs(tenantID, userID, episodeID).
		WillReturnError(sql.ErrNoRows)
}

// expectNoEpisodeGrant answers that the reader holds no grant on the episode,
// so they are not credited on it.
func expectNoEpisodeGrant(mock sqlmock.Sqlmock, tenantID, userID, episodeID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetEpisodeEntitlementSource)).
		WithArgs(tenantID, userID, episodeID).
		WillReturnError(sql.ErrNoRows)
}

func TestStartEpisodeCheckoutRefusesASurfaceThatMayNotSellTheEpisode(t *testing.T) {
	surfaceValue := func(surface publirattypesv1.ClientSurface) *publirattypesv1.ClientSurface {
		return &surface
	}
	cases := []struct {
		name                 string
		client               publirav1.StartEpisodeCheckoutRequest_Client
		clientSurface        *publirattypesv1.ClientSurface
		wantSurface          string
		purchaseAvailability string
		isApp                bool
	}{
		{name: "an app-only episode from the storefront", client: publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB, wantSurface: "web", purchaseAvailability: "app"},
		{name: "an app-only episode from an unnamed client", client: publirav1.StartEpisodeCheckoutRequest_CLIENT_UNSPECIFIED, wantSurface: "web", purchaseAvailability: "app"},
		{name: "an app-only episode from the web surface", clientSurface: surfaceValue(publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB), wantSurface: "web", purchaseAvailability: "app"},
		{name: "an app-only episode from both web fields", client: publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB, clientSurface: surfaceValue(publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB), wantSurface: "web", purchaseAvailability: "app"},
		{name: "a web-only episode from the app", client: publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE, wantSurface: "app", purchaseAvailability: "web", isApp: true},
		{name: "a web-only episode from the app surface", clientSurface: surfaceValue(publirattypesv1.ClientSurface_CLIENT_SURFACE_APP), wantSurface: "app", purchaseAvailability: "web", isApp: true},
		{name: "a web-only episode from both app fields", client: publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE, clientSurface: surfaceValue(publirattypesv1.ClientSurface_CLIENT_SURFACE_APP), wantSurface: "app", purchaseAvailability: "web", isApp: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			encryptor := newPublicTestEncryptor(t)
			env := newPublicPaymentServer(t, encryptor)

			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			episodeID := uuid.Must(uuid.NewV7())
			expectTenantScope(env.mock, tenantID, now)
			expectTenantLookup(env.mock, tenantID, "TENANT", now)
			expectAuthSession(env.mock, tenantID, userID, now)
			expectLegalPagesAgreed(env.mock, tenantID, userID)
			expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
			if tc.isApp {
				expectAppPurchaseRoute(env.mock, tenantID, paymentsettings.RouteExternalCheckout)
			}
			expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
			expectPurchasableEpisode(env.mock, tenantID, episodeID, tc.wantSurface, tc.purchaseAvailability)

			client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
			_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
				EpisodeId: episodeID.String(),
				Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Client:    tc.client, //nolint:staticcheck // cover the deprecated field while testing the replacement
				Surface:   tc.clientSurface,
			})
			if connect.CodeOf(err) != connect.CodeFailedPrecondition {
				t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
			}
			if env.checkout.input.SuccessURL != "" {
				t.Fatalf("checkout created a Stripe session returning to %q, want none", env.checkout.input.SuccessURL)
			}
			assertPublicExpectations(t, env.mock)
		})
	}
}

func TestStartEpisodeCheckoutSellsAnAppOnlyEpisodeInTheApp(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookupWithDefaultLocale(env.mock, tenantID, "TENANT", now, "en")
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectAppPurchaseRoute(env.mock, tenantID, paymentsettings.RouteExternalCheckout)
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisode(env.mock, tenantID, episodeID, "app", "app")
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectNoActivePurchase(env.mock, tenantID, userID, episodeID)
	expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	})
	if err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	if resp.CheckoutUrl != "https://checkout.stripe.test/cs_test" {
		t.Fatalf("checkout_url = %q", resp.CheckoutUrl)
	}
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutRefusesTheAppOfATenantSellingThroughTheStore(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectAppPurchaseRoute(env.mock, tenantID, paymentsettings.RouteStore)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: uuid.NewString(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if env.checkout.input.SuccessURL != "" {
		t.Fatalf("checkout created a Stripe session returning to %q, want none", env.checkout.input.SuccessURL)
	}
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutSellsOnTheWebOfATenantWhoseAppSellsThroughTheStore(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	// No route read: the route decides only what the app offers.
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisode(env.mock, tenantID, episodeID, "web", "all")
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectNoActivePurchase(env.mock, tenantID, userID, episodeID)
	expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	if _, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	}); err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutUsesTenantSecret(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisode(env.mock, tenantID, episodeID, "web", "all")
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectNoActivePurchase(env.mock, tenantID, userID, episodeID)
	expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	})
	if err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	if resp.CheckoutUrl != "https://checkout.stripe.test/cs_test" {
		t.Fatalf("checkout_url = %q", resp.CheckoutUrl)
	}
	if env.checkout.secretKey != testCheckoutSecretKey {
		t.Fatalf("checkout secret = %q, want tenant secret", env.checkout.secretKey)
	}
	if env.checkout.input.Purchase.Currency != "JPY" {
		t.Fatalf("checkout currency = %q, want the tenant's JPY", env.checkout.input.Purchase.Currency)
	}
	if env.checkout.input.SuccessURL != "https://tenant.example/series/SERIES001/episodes/EPISODE001?checkout=success" {
		t.Fatalf("successURL = %q, want web return URL", env.checkout.input.SuccessURL)
	}
	if env.checkout.input.CancelURL != "https://tenant.example/series/SERIES001/episodes/EPISODE001?checkout=cancelled" {
		t.Fatalf("cancelURL = %q, want web return URL", env.checkout.input.CancelURL)
	}
	assertNoSecretLeak(t, env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutReturnsMobileCheckoutToApp(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookupWithDefaultLocale(env.mock, tenantID, "TENANT", now, "en")
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectAppPurchaseRoute(env.mock, tenantID, paymentsettings.RouteExternalCheckout)
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisode(env.mock, tenantID, episodeID, "app", "all")
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectNoActivePurchase(env.mock, tenantID, userID, episodeID)
	expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	})
	if err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	if env.checkout.input.SuccessURL != "https://tenant.example/en/checkout/return?episode=EPISODE001&status=success" {
		t.Fatalf("successURL = %q, want mobile success return URL", env.checkout.input.SuccessURL)
	}
	if env.checkout.input.CancelURL != "https://tenant.example/en/checkout/return?episode=EPISODE001&status=cancelled" {
		t.Fatalf("cancelURL = %q, want mobile cancellation return URL", env.checkout.input.CancelURL)
	}
	assertNoSecretLeak(t, env.logs.String())
	assertPublicExpectations(t, env.mock)
}

// startRentalCheckout has the reader ask for a checkout of the episode rented
// at 200 for 48 hours, holding the given active purchases of it, and answers
// the RPC's error.
func startRentalCheckout(t *testing.T, env publicPaymentServer, encryptor *secretcrypto.Manager, kind publirattypesv1.PurchaseKind, holdsPurchase, holdsRental bool) error {
	t.Helper()
	return startCheckoutOf(t, env, encryptor, kind, holdsPurchase, holdsRental, expectRentedEpisode)
}

// startCheckoutOf is [startRentalCheckout] of the episode expectEpisode
// answers.
func startCheckoutOf(t *testing.T, env publicPaymentServer, encryptor *secretcrypto.Manager, kind publirattypesv1.PurchaseKind, holdsPurchase, holdsRental bool, expectEpisode func(sqlmock.Sqlmock, uuid.UUID, uuid.UUID, string)) error {
	t.Helper()
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookupWithDefaultLocale(env.mock, tenantID, "TENANT", now, "en")
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectEpisode(env.mock, tenantID, episodeID, "web")
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectActivePurchases(env.mock, tenantID, userID, episodeID, holdsPurchase, holdsRental)
	refused := holdsPurchase || (holdsRental && kind == publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL)
	if !refused {
		expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)
	}

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB, //nolint:staticcheck // exercise the deprecated field while older clients still send it
		Kind:      kind,
	})
	assertPublicExpectations(t, env.mock)
	return err
}

// A rental is checked out at its own price and period, under a name that says
// it is one, and the purchase the provider reports back carries its kind.
func TestStartEpisodeCheckoutSellsTheRental(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	if err := startRentalCheckout(t, env, encryptor, publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL, false, false); err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	purchase := env.checkout.input.Purchase
	if purchase.Kind != paymentprovider.KindRental || purchase.Price != 200 || purchase.ReadingPeriodHours != 48 {
		t.Fatalf("checkout purchase = %+v, want a rental at 200 for 48 hours", purchase)
	}
	if got, want := env.checkout.input.LineItemName, "Paid episode (rental, 48 hours)"; got != want {
		t.Fatalf("line item = %q, want %q", got, want)
	}
}

// A campaign cuts what the permanent copy is charged while it is open, and the
// rental keeps its own price beside it.
func TestStartEpisodeCheckoutChargesTheCampaignPriceForThePermanentCopy(t *testing.T) {
	cases := []struct {
		kind      publirattypesv1.PurchaseKind
		wantKind  paymentprovider.Kind
		wantPrice int32
	}{
		{kind: publirattypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE, wantKind: paymentprovider.KindPurchase, wantPrice: 300},
		{kind: publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL, wantKind: paymentprovider.KindRental, wantPrice: 200},
	}
	for _, tc := range cases {
		t.Run(tc.kind.String(), func(t *testing.T) {
			encryptor := newPublicTestEncryptor(t)
			env := newPublicPaymentServer(t, encryptor)

			if err := startCheckoutOf(t, env, encryptor, tc.kind, false, false, expectCampaignEpisode); err != nil {
				t.Fatalf("StartEpisodeCheckout: %v", err)
			}
			purchase := env.checkout.input.Purchase
			if purchase.Kind != tc.wantKind || purchase.Price != tc.wantPrice {
				t.Fatalf("checkout purchase = %+v, want %s at %d", purchase, tc.wantKind, tc.wantPrice)
			}
		})
	}
}

// A client that names no kind buys the permanent copy, at its price and
// period, under the episode's own title, whether or not the episode is rented.
func TestStartEpisodeCheckoutSellsThePermanentCopyByDefault(t *testing.T) {
	for _, kind := range []publirattypesv1.PurchaseKind{
		publirattypesv1.PurchaseKind_PURCHASE_KIND_UNSPECIFIED,
		publirattypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE,
	} {
		t.Run(kind.String(), func(t *testing.T) {
			encryptor := newPublicTestEncryptor(t)
			env := newPublicPaymentServer(t, encryptor)

			if err := startRentalCheckout(t, env, encryptor, kind, false, false); err != nil {
				t.Fatalf("StartEpisodeCheckout: %v", err)
			}
			purchase := env.checkout.input.Purchase
			if purchase.Kind != paymentprovider.KindPurchase || purchase.Price != 500 || purchase.ReadingPeriodHours != 0 {
				t.Fatalf("checkout purchase = %+v, want the permanent copy at 500 that does not expire", purchase)
			}
			if got := env.checkout.input.LineItemName; got != "Paid episode" {
				t.Fatalf("line item = %q, want the episode title", got)
			}
		})
	}
}

// An active permanent copy leaves nothing to buy, while an active rental keeps
// the reader from renting again and not from buying the permanent copy.
func TestStartEpisodeCheckoutRefusesWhatTheReaderAlreadyHolds(t *testing.T) {
	const (
		purchase = publirattypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE
		rental   = publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL
	)
	cases := []struct {
		name                       string
		kind                       publirattypesv1.PurchaseKind
		holdsPurchase, holdsRental bool
		want                       connect.Code
	}{
		{name: "the permanent copy over the permanent copy", kind: purchase, holdsPurchase: true, want: connect.CodeAlreadyExists},
		{name: "a rental over the permanent copy", kind: rental, holdsPurchase: true, want: connect.CodeAlreadyExists},
		{name: "a rental over a rental", kind: rental, holdsRental: true, want: connect.CodeAlreadyExists},
		{name: "the permanent copy over a rental", kind: purchase, holdsRental: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			encryptor := newPublicTestEncryptor(t)
			env := newPublicPaymentServer(t, encryptor)

			err := startRentalCheckout(t, env, encryptor, tc.kind, tc.holdsPurchase, tc.holdsRental)
			if tc.want == 0 {
				if err != nil {
					t.Fatalf("StartEpisodeCheckout: %v", err)
				}
				return
			}
			if connect.CodeOf(err) != tc.want {
				t.Fatalf("StartEpisodeCheckout code = %v, want %v", connect.CodeOf(err), tc.want)
			}
			if env.checkout.input.SuccessURL != "" {
				t.Fatalf("checkout created a session returning to %q, want none", env.checkout.input.SuccessURL)
			}
		})
	}
}

func TestStartEpisodeCheckoutRefusesTheRentalOfAnEpisodeThatIsNotRented(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	episodeID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisode(env.mock, tenantID, episodeID, "web", "all")

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Kind:      publirattypesv1.PurchaseKind_PURCHASE_KIND_RENTAL,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartEpisodeCheckout code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertPublicExpectations(t, env.mock)
}

func TestStartEpisodeCheckoutRefusesAKindItDoesNotKnow(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)

	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: uuid.NewString(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Kind:      publirattypesv1.PurchaseKind(99),
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("StartEpisodeCheckout code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertPublicExpectations(t, env.mock)
}

// startCheckoutOn has the reader start a checkout of the episode from client,
// reading the episode under the given title, and answers the checkout URL.
func startCheckoutOn(t *testing.T, env publicPaymentServer, encryptor *secretcrypto.Manager, tenantID, userID, episodeID uuid.UUID, client publirav1.StartEpisodeCheckoutRequest_Client, title string) string {
	t.Helper()
	now := time.Now()
	surface := "web"
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookupWithDefaultLocale(env.mock, tenantID, "TENANT", now, "en")
	expectAuthSession(env.mock, tenantID, userID, now)
	expectLegalPagesAgreed(env.mock, tenantID, userID)
	expectNoTenantCommunityLimitOverrides(env.mock, tenantID)
	if client == publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE {
		surface = "app"
		expectAppPurchaseRoute(env.mock, tenantID, paymentsettings.RouteExternalCheckout)
	}
	expectEnabledPaymentConfig(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
	expectPurchasableEpisodeTitled(env.mock, tenantID, episodeID, surface, "all", title)
	expectNoEpisodeGrant(env.mock, tenantID, userID, episodeID)
	expectNoActivePurchase(env.mock, tenantID, userID, episodeID)
	expectNoEarlierCheckout(env.mock, tenantID, userID, episodeID)

	purchases := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := purchases.StartEpisodeCheckout(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.StartEpisodeCheckoutRequest{
		EpisodeId: episodeID.String(),
		Tenant:    &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Client:    client, //nolint:staticcheck // exercise the deprecated field while older clients still send it
	})
	if err != nil {
		t.Fatalf("StartEpisodeCheckout: %v", err)
	}
	return resp.CheckoutUrl
}

// A provider refuses an idempotency key it has seen sent with other
// parameters, so a second attempt that differs from the first in what the
// request sends must not reuse the first one's key, and a retry of the same
// request must.
func TestStartEpisodeCheckoutStartsAnotherCheckoutForADifferentRequest(t *testing.T) {
	const (
		web = publirav1.StartEpisodeCheckoutRequest_CLIENT_WEB
		app = publirav1.StartEpisodeCheckoutRequest_CLIENT_MOBILE
	)
	cases := []struct {
		name                      string
		firstClient, secondClient publirav1.StartEpisodeCheckoutRequest_Client
		firstTitle, secondTitle   string
		wantCheckouts             int
	}{
		{name: "on the web and then in the app", firstClient: web, secondClient: app, firstTitle: "Paid episode", secondTitle: "Paid episode", wantCheckouts: 2},
		{name: "in the app and then on the web", firstClient: app, secondClient: web, firstTitle: "Paid episode", secondTitle: "Paid episode", wantCheckouts: 2},
		{name: "before and after the episode is renamed", firstClient: web, secondClient: web, firstTitle: "Paid episode", secondTitle: "Renamed episode", wantCheckouts: 2},
		{name: "twice on the same terms", firstClient: web, secondClient: web, firstTitle: "Paid episode", secondTitle: "Paid episode", wantCheckouts: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			encryptor := newPublicTestEncryptor(t)
			env := newPublicPaymentServer(t, encryptor)
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			episodeID := uuid.Must(uuid.NewV7())

			if got := startCheckoutOn(t, env, encryptor, tenantID, userID, episodeID, tc.firstClient, tc.firstTitle); got == "" {
				t.Fatal("first checkout_url is empty")
			}
			if got := startCheckoutOn(t, env, encryptor, tenantID, userID, episodeID, tc.secondClient, tc.secondTitle); got == "" {
				t.Fatal("second checkout_url is empty")
			}
			if len(env.checkout.sent) != tc.wantCheckouts {
				t.Fatalf("provider received %d idempotency keys, want %d", len(env.checkout.sent), tc.wantCheckouts)
			}
			assertPublicExpectations(t, env.mock)
		})
	}
}

func TestProcessPaymentWebhookRefusesWhenTenantSettingsMissing(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	env.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
		WithArgs(tenantID, stripe.ID).
		WillReturnError(sql.ErrNoRows)

	payload, header := stripetest.SignedEvent(t, testOtherWebhookSecret, "ping", map[string]any{"object": "checkout.session"})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantID.String(), payload, header))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ProcessPaymentWebhook code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertNoSecretLeak(t, err.Error()+"\n"+env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookRejectsOtherTenantSigningSecret(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectWebhookPaymentProvider(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)

	payload, header := stripetest.SignedEvent(t, testOtherWebhookSecret, "ping", map[string]any{"id": "cs_other"})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantID.String(), payload, header))
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ProcessPaymentWebhook code = %v, want unauthenticated", connect.CodeOf(err))
	}
	if strings.Contains(err.Error(), testCheckoutWebhookSecret) || strings.Contains(err.Error(), testOtherWebhookSecret) {
		t.Fatalf("error leaked a webhook secret: %v", err)
	}
	assertNoSecretLeak(t, env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookAcceptsTenantSigningSecret(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectWebhookPaymentProvider(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)

	payload, header := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "ping", map[string]any{"id": "cs_ok"})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantID.String(), payload, header))
	if err != nil {
		t.Fatalf("ProcessPaymentWebhook: %v", err)
	}
	assertNoSecretLeak(t, env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookAnswersNotFoundForAnUnregisteredProvider(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, time.Now())

	payload, header := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "ping", map[string]any{"id": "cs_unknown"})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), paymentWebhookRequest(tenantID.String(), "unknown", payload, header))
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ProcessPaymentWebhook code = %v, want not_found", connect.CodeOf(err))
	}
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookReadsTheSignatureHeaderWhateverItsCase(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	expectWebhookPaymentProvider(t, env.mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)

	payload, header := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "ping", map[string]any{"id": "cs_case"})
	req := stripeWebhookRequest(tenantID.String(), payload, nil)
	req.Headers = map[string]string{"STRIPE-SIGNATURE": header.Get(stripe.SignatureHeader)}
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	if _, err := client.ProcessPaymentWebhook(context.Background(), req); err != nil {
		t.Fatalf("ProcessPaymentWebhook: %v", err)
	}
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookDecryptFailureDoesNotFulfillPurchase(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, tenantID, now)
	expectTenantLookup(env.mock, tenantID, "TENANT", now)
	env.mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
		WithArgs(tenantID, stripe.ID).
		WillReturnRows(stripeProviderRow(t, tenantID,
			"enc:v1:other:dGVzdA:dGVzdA", "enc:v1:other:dGVzdA:dGVzdA",
			"sk_test_••••••••XXXX", "whsec_••••••••YYYY", now))

	payload, header := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", map[string]any{
		"id":             "cs_decrypt",
		"object":         "checkout.session",
		"amount_total":   500,
		"currency":       "jpy",
		"payment_status": "paid",
	})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(tenantID.String(), payload, header))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ProcessPaymentWebhook code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertNoSecretLeak(t, err.Error()+"\n"+env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func TestProcessPaymentWebhookRejectsCheckoutTenantMismatch(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)

	now := time.Now()
	pathTenantID := uuid.Must(uuid.NewV7())
	metadataTenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(env.mock, pathTenantID, now)
	expectTenantLookup(env.mock, pathTenantID, "TENANT", now)
	expectWebhookPaymentProvider(t, env.mock, pathTenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)

	payload, header := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", map[string]any{
		"id":             "cs_mismatch",
		"object":         "checkout.session",
		"amount_total":   500,
		"currency":       "jpy",
		"payment_status": "paid",
		"metadata": map[string]string{
			stripe.MetadataTenantID:  metadataTenantID.String(),
			stripe.MetadataUserID:    uuid.Must(uuid.NewV7()).String(),
			stripe.MetadataEpisodeID: uuid.Must(uuid.NewV7()).String(),
			stripe.MetadataPrice:     "500",
		},
	})
	client := publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.ProcessPaymentWebhook(context.Background(), stripeWebhookRequest(pathTenantID.String(), payload, header))
	if reason, _ := errorInfoReason(err); connect.CodeOf(err) != connect.CodeInvalidArgument || reason != rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch {
		t.Fatalf("ProcessPaymentWebhook = %v (reason %q), want invalid_argument %s", err, reason, rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	assertNoSecretLeak(t, err.Error()+"\n"+env.logs.String())
	assertPublicExpectations(t, env.mock)
}

func assertNoSecretLeak(t *testing.T, haystack string) {
	t.Helper()
	for _, secret := range []string{
		testCheckoutSecretKey,
		testCheckoutWebhookSecret,
		testOtherWebhookSecret,
	} {
		if strings.Contains(haystack, secret) {
			t.Fatalf("leaked secret %q in %s", secret, haystack)
		}
	}
}
