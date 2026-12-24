package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/appstore"
	"github.com/publira/publira/server/internal/appstore/appstoretest"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	storeTestBundleIdentifier = "com.example.reader"
	storeTestPackageName      = "com.example.reader"
	// storeTestIssuerID and storeTestKeyID name the App Store Connect API key
	// the test tenant saved.
	storeTestIssuerID = "57246542-96fe-1a63-e053-0824d011072a"
	storeTestKeyID    = "2X9R4HXF34"
)

// fakeAppStore answers Get Transaction Info from the transactions a test put,
// signed by the chain the server under test trusts.
type fakeAppStore struct {
	t            *testing.T
	signer       *appstoretest.Signer
	transactions map[string]appstoretest.Transaction
	// subscriptions are the customer's subscriptions Get All Subscription
	// Statuses answers, keyed by their original transaction ID. mu guards them
	// and calls for a test that confirms from two goroutines, and
	// answeringStatuses, when set, runs after the answer is read and before it
	// is returned, which is how such a test holds a confirmation inside the
	// store's call.
	mu                sync.Mutex
	subscriptions     map[string]fakeAppStoreSubscription
	answeringStatuses func()
	calls             int
}

// fakeAppStoreSubscription is one subscription as the App Store holds it now:
// its status, its latest transaction, and its renewal info.
type fakeAppStoreSubscription struct {
	status  int
	latest  appstoretest.Transaction
	renewal appstoretest.RenewalInfo
}

// GetAllSubscriptionStatuses answers the subscription a transaction belongs
// to, which the fake finds by its original transaction ID or by its latest
// transaction's.
func (f *fakeAppStore) GetAllSubscriptionStatuses(_ context.Context, credentials appstore.Credentials, environment, transactionID string) ([]appstore.SubscriptionStatus, error) {
	if credentials.BundleIdentifier != storeTestBundleIdentifier || credentials.PrivateKey == "" {
		f.t.Errorf("GetAllSubscriptionStatuses called with credentials for %q", credentials.BundleIdentifier)
	}
	statuses, hook := f.subscriptionStatuses(environment, transactionID)
	if hook != nil {
		hook()
	}
	if statuses == nil {
		return nil, appstore.ErrTransactionNotFound
	}
	return statuses, nil
}

func (f *fakeAppStore) subscriptionStatuses(environment, transactionID string) ([]appstore.SubscriptionStatus, func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	for originalID, subscription := range f.subscriptions {
		if subscription.latest.Environment != environment || (originalID != transactionID && subscription.latest.TransactionID != transactionID) {
			continue
		}
		return []appstore.SubscriptionStatus{{
			OriginalTransactionID: originalID,
			Status:                subscription.status,
			SignedTransactionInfo: f.signer.Sign(f.t, subscription.latest),
			SignedRenewalInfo:     f.signer.Sign(f.t, subscription.renewal),
		}}, f.answeringStatuses
	}
	return nil, f.answeringStatuses
}

func (f *fakeAppStore) GetTransactionInfo(_ context.Context, credentials appstore.Credentials, environment, transactionID string) (string, error) {
	f.calls++
	if credentials.BundleIdentifier != storeTestBundleIdentifier || credentials.PrivateKey == "" {
		f.t.Errorf("GetTransactionInfo called with credentials for %q", credentials.BundleIdentifier)
	}
	transaction, ok := f.transactions[transactionID]
	if !ok || transaction.Environment != environment {
		return "", appstore.ErrTransactionNotFound
	}
	return f.signer.Sign(f.t, transaction), nil
}

type storePurchaseEnv struct {
	pg       *testutil.PostgresEnv
	server   *apiServer
	tenant   testutil.Tenant
	reader   testutil.TenantUser
	token    string
	episode  testutil.Episode
	signer   *appstoretest.Signer
	appStore *fakeAppStore
	play     *googleplaytest.Server
	// playIssuer signs the tokens Cloud Pub/Sub pushes Google Play's
	// notifications with.
	playIssuer *googleplaytest.Issuer
	client     publirav1connect.PurchaseServiceClient
	tenants    publirav1connect.TenantServiceClient
	coins      publirav1connect.CoinServiceClient
	// subscriptions and catalog are the services a store subscription is
	// bought through and read through.
	subscriptions publirav1connect.SubscriptionServiceClient
	catalog       publirav1connect.CatalogServiceClient
	auth          publirav1connect.AuthServiceClient
}

// newStorePurchaseEnv seeds a tenant whose app sells through both stores and
// one paid episode at 300 yen, and signs in a reader.
func newStorePurchaseEnv(t *testing.T) *storePurchaseEnv {
	t.Helper()
	return newStorePurchaseEnvWithGuards(t, openReaderGuards())
}

func newStorePurchaseEnvWithGuards(t *testing.T, guards readerGuards) *storePurchaseEnv {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, "STORETNT0001", "store-tenant.example.com", "Store Tenant")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, ios_team_id, ios_bundle_identifier, android_application_id, android_sha256_cert_fingerprints)
		VALUES ($1, 'ABCDE12345', $2, $3, ARRAY[$4])
	`, tenant.ID, storeTestBundleIdentifier, storeTestPackageName, strings.Repeat("AB:", 31)+"AB"); err != nil {
		t.Fatalf("set app identities: %v", err)
	}
	if _, err := paymentsettings.NewAppStores(dbmodels.New(pg.DB), encryptor).Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteStore,
		AppStore: paymentsettings.AppStoreUpdate{
			Enabled:              true,
			IssuerID:             storeTestIssuerID,
			KeyID:                storeTestKeyID,
			PrivateKey:           appstoretest.PrivateKeyPEM(t),
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     true,
			ServiceAccountKey:           testutil.ServiceAccountJSON(t, "reader-app", "publira@reader-app.iam.gserviceaccount.com"),
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("save store settings: %v", err)
	}

	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "STORESERIES1", Title: "Store Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "STOREEPISOD1",
		Title:    "Store Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    300,
	})
	reader := pg.SeedEndUser(t, tenant.ID, "STOREREADER1", "reader@example.com", "Reader")

	signer := appstoretest.NewSigner(t)
	fake := &fakeAppStore{t: t, signer: signer, transactions: map[string]appstoretest.Transaction{}, subscriptions: map[string]fakeAppStoreSubscription{}}
	play := googleplaytest.NewServer(t)
	playIssuer := googleplaytest.NewIssuer(t)

	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), guards, openMailGuard(), nil)
	server.stores = storeClients{appStoreVerifier: signer.Verifier(), appStore: fake, googlePlay: play.Client(), googlePlayPush: playIssuer.Verifier()}
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)

	return &storePurchaseEnv{
		pg:         pg,
		server:     server,
		tenant:     tenant,
		reader:     reader,
		token:      tokenFor(t, tenant, reader),
		episode:    episode,
		signer:     signer,
		appStore:   fake,
		play:       play,
		playIssuer: playIssuer,
		client:     publirav1connect.NewPurchaseServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
		tenants:    publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
		coins:      publirav1connect.NewCoinServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),

		subscriptions: publirav1connect.NewSubscriptionServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
		catalog:       publirav1connect.NewCatalogServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
		auth:          publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
	}
}

func (e *storePurchaseEnv) start(t *testing.T, token string) *publirav1.StartStorePurchaseResponse {
	t.Helper()
	res, err := e.client.StartStorePurchase(testutil.WithBearer(context.Background(), token), &publirav1.StartStorePurchaseRequest{
		Tenant:    tenantContext(e.tenant),
		EpisodeId: e.episode.ID.String(),
		Store:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
	})
	if err != nil {
		t.Fatalf("StartStorePurchase: %v", err)
	}
	return res
}

// appStoreTransaction is what the App Store holds for a purchase of the intent,
// and what the app sends is the same transaction signed the same way.
func (e *storePurchaseEnv) appStoreTransaction(id string, intent *publirav1.StartStorePurchaseResponse) appstoretest.Transaction {
	return appstoretest.Transaction{
		TransactionID:         id,
		OriginalTransactionID: id,
		BundleID:              storeTestBundleIdentifier,
		ProductID:             intent.ProductId,
		Type:                  appstore.TypeConsumable,
		AppAccountToken:       intent.IntentId,
		Environment:           appstore.EnvironmentProduction,
		PurchaseDate:          time.Now().UnixMilli(),
		SignedDate:            time.Now().UnixMilli(),
	}
}

func (e *storePurchaseEnv) confirmAppStore(t *testing.T, token string, transaction appstoretest.Transaction) (*publirav1.MyPurchase, error) {
	t.Helper()
	res, err := e.client.ConfirmStorePurchase(testutil.WithBearer(context.Background(), token), &publirav1.ConfirmStorePurchaseRequest{
		Tenant:      tenantContext(e.tenant),
		Store:       publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
		Transaction: e.signer.Sign(t, transaction),
	})
	if err != nil {
		return nil, err
	}
	return res.Purchase, nil
}

func (e *storePurchaseEnv) confirmGooglePlay(t *testing.T, token, productID, purchaseToken string) (*publirav1.MyPurchase, error) {
	t.Helper()
	res, err := e.client.ConfirmStorePurchase(testutil.WithBearer(context.Background(), token), &publirav1.ConfirmStorePurchaseRequest{
		Tenant:      tenantContext(e.tenant),
		Store:       publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
		Transaction: purchaseToken,
		ProductId:   productID,
	})
	if err != nil {
		return nil, err
	}
	return res.Purchase, nil
}

func (e *storePurchaseEnv) count(t *testing.T, query string, args ...any) int {
	t.Helper()
	var count int
	if err := e.pg.DB.QueryRowContext(context.Background(), query, args...).Scan(&count); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return count
}

func (e *storePurchaseEnv) purchases(t *testing.T) int {
	return e.count(t, "SELECT count(*) FROM purchases WHERE tenant_id = $1", e.tenant.ID)
}

func TestDBStartStorePurchaseAnswersTheTierProductAndReusesTheOpenIntent(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)

	first := env.start(t, env.token)
	if first.ProductId != "episode_300" {
		t.Fatalf("product_id = %q, want episode_300", first.ProductId)
	}
	if again := env.start(t, env.token); again.IntentId != first.IntentId {
		t.Fatalf("a second start opened intent %s, want the open one %s", again.IntentId, first.IntentId)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE tenant_id = $1", env.tenant.ID); got != 1 {
		t.Fatalf("store_purchase_intents rows = %d, want 1", got)
	}
}

// A campaign open when the purchase starts sells the episode as the product of
// its price, as the web checkout charges it, and the purchase keeps that price
// although the campaign ends before the store confirms it. One scheduled to
// start later changes nothing yet.
func TestDBStartStorePurchaseSellsAtTheCampaignPriceOpenNow(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	now := time.Now()
	env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.episode.ID, 150, now.Add(24*time.Hour), now.Add(48*time.Hour))
	if scheduled := env.start(t, env.token); scheduled.ProductId != "episode_300" {
		t.Fatalf("product_id under a scheduled campaign = %q, want episode_300", scheduled.ProductId)
	}

	campaignID := env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.episode.ID, 200, now.Add(-time.Hour), now.Add(time.Hour))
	intent := env.start(t, env.token)
	if intent.ProductId != "episode_200" {
		t.Fatalf("product_id under an open campaign = %q, want episode_200", intent.ProductId)
	}
	// Ended while the payment sheet was open.
	if _, err := env.pg.DB.ExecContext(context.Background(), "DELETE FROM episode_campaign_prices WHERE id = $1", campaignID); err != nil {
		t.Fatalf("end campaign: %v", err)
	}
	transaction := env.appStoreTransaction("2000000000000060", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction

	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if purchase.PriceAtPurchase != 200 {
		t.Fatalf("price_at_purchase = %d, want the campaign price 200", purchase.PriceAtPurchase)
	}
}

// The app's catalog reads name the product StartStorePurchase would open the
// intent at, so the app can ask the store for its price before the reader
// starts the purchase: the episode's own price, the campaign price while one
// is open, and nothing for an episode the store does not sell or a read the
// store has no part in.
func TestDBCatalogReadsNameTheStoreProductOfAnEpisodesCurrentPrice(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	ctx := context.Background()
	var seriesID uuid.UUID
	if err := env.pg.DB.QueryRowContext(ctx, `SELECT series_id FROM episodes WHERE id = $1`, env.episode.ID).Scan(&seriesID); err != nil {
		t.Fatalf("read the episode's series: %v", err)
	}
	free := env.pg.SeedEpisode(t, env.tenant.ID, seriesID, testutil.EpisodeSeed{PublicID: "STOREFREEEP1", Title: "Free", Status: testutil.EpisodeStatusPublished, OrderIndex: 2})
	webSold := env.pg.SeedEpisode(t, env.tenant.ID, seriesID, testutil.EpisodeSeed{PublicID: "STOREWEBEP01", Title: "Web Only", Status: testutil.EpisodeStatusPublished, Price: 500, OrderIndex: 3, PurchaseAvailability: "web"})

	products := func(surface publirattypesv1.ClientSurface) map[string]string {
		t.Helper()
		got := map[string]string{}
		series, err := env.catalog.GetSeriesDetail(ctx, &publirav1.GetSeriesDetailRequest{Tenant: tenantContext(env.tenant), PublicId: "STORESERIES1", Surface: surface})
		if err != nil {
			t.Fatalf("GetSeriesDetail: %v", err)
		}
		for _, episode := range series.Episodes {
			got[episode.PublicId] = episode.StoreProductId
		}
		for _, publicID := range []string{env.episode.PublicID, free.PublicID, webSold.PublicID} {
			detail, err := env.catalog.GetEpisodeDetail(ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(env.tenant), PublicId: publicID, Surface: surface})
			if err != nil {
				t.Fatalf("GetEpisodeDetail(%s): %v", publicID, err)
			}
			if detail.Episode.StoreProductId != got[publicID] {
				t.Fatalf("GetEpisodeDetail(%s) store_product_id = %q, but GetSeriesDetail lists %q", publicID, detail.Episode.StoreProductId, got[publicID])
			}
		}
		return got
	}
	assertProducts := func(name string, surface publirattypesv1.ClientSurface, want string) {
		t.Helper()
		got := products(surface)
		if got[env.episode.PublicID] != want || got[free.PublicID] != "" || got[webSold.PublicID] != "" {
			t.Fatalf("%s: store_product_id = %v, want %q on the paid episode and none on the free or web-only ones", name, got, want)
		}
	}

	assertProducts("the app's read", publirattypesv1.ClientSurface_CLIENT_SURFACE_APP, "episode_300")
	assertProducts("the storefront's read", publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB, "")

	now := time.Now()
	env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.episode.ID, 150, now.Add(24*time.Hour), now.Add(48*time.Hour))
	assertProducts("a scheduled campaign", publirattypesv1.ClientSurface_CLIENT_SURFACE_APP, "episode_300")
	env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.episode.ID, 200, now.Add(-time.Hour), now.Add(time.Hour))
	assertProducts("an open campaign", publirattypesv1.ClientSurface_CLIENT_SURFACE_APP, "episode_200")
	if intent := env.start(t, env.token); intent.ProductId != "episode_200" {
		t.Fatalf("StartStorePurchase product_id = %q, want the episode_200 the reads named", intent.ProductId)
	}

	if _, err := env.pg.DB.ExecContext(ctx, "UPDATE tenant_config SET app_purchase_route = 'external_checkout' WHERE tenant_id = $1", env.tenant.ID); err != nil {
		t.Fatalf("switch route: %v", err)
	}
	assertProducts("a tenant that sells through the checkout", publirattypesv1.ClientSurface_CLIENT_SURFACE_APP, "")
}

func TestDBStartStorePurchaseRefusesATenantThatSellsThroughTheCheckout(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	if _, err := env.pg.DB.ExecContext(context.Background(),
		"UPDATE tenant_config SET app_purchase_route = 'external_checkout' WHERE tenant_id = $1", env.tenant.ID); err != nil {
		t.Fatalf("switch route: %v", err)
	}
	_, err := env.client.StartStorePurchase(testutil.WithBearer(context.Background(), env.token), &publirav1.StartStorePurchaseRequest{
		Tenant:    tenantContext(env.tenant),
		EpisodeId: env.episode.ID.String(),
		Store:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartStorePurchase code = %v, want failed_precondition", connect.CodeOf(err))
	}
}

// The app offers a purchase only through a store StartStorePurchase would
// accept, so the tenant read answers each store on the same terms.
func TestDBGetTenantAnswersWhichStoreTheAppSellsThrough(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	storePayments := func() (bool, bool) {
		t.Helper()
		res, err := env.tenants.GetTenant(context.Background(), &publirav1.GetTenantRequest{
			Tenant: tenantContext(env.tenant),
		})
		if err != nil {
			t.Fatalf("GetTenant: %v", err)
		}
		return res.AcceptsAppStorePayments, res.AcceptsGooglePlayPayments
	}
	exec := func(query string) {
		t.Helper()
		if _, err := env.pg.DB.ExecContext(context.Background(), query, env.tenant.ID); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}

	if appStore, googlePlay := storePayments(); !appStore || !googlePlay {
		t.Fatalf("both stores ready: store payments = %v / %v, want true / true", appStore, googlePlay)
	}

	exec("UPDATE tenant_google_play_config SET enabled = false WHERE tenant_id = $1")
	if appStore, googlePlay := storePayments(); !appStore || googlePlay {
		t.Fatalf("App Store alone ready: store payments = %v / %v, want true / false", appStore, googlePlay)
	}

	// A key this server cannot decrypt could not verify the charge.
	exec("UPDATE tenant_app_store_config SET private_key_encrypted = 'enc:v1:not-a-key' WHERE tenant_id = $1")
	if appStore, googlePlay := storePayments(); appStore || googlePlay {
		t.Fatalf("App Store key that does not decrypt: store payments = %v / %v, want false / false", appStore, googlePlay)
	}

	exec("UPDATE tenant_config SET app_purchase_route = 'external_checkout' WHERE tenant_id = $1")
	if appStore, googlePlay := storePayments(); appStore || googlePlay {
		t.Fatalf("external checkout: store payments = %v / %v, want false / false", appStore, googlePlay)
	}
}

func TestDBConfirmStorePurchaseRecordsAnAppStoreTransactionOnce(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000001", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction

	first, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if first.Episode.GetPublicId() != env.episode.PublicID || first.PriceAtPurchase != 300 || !first.IsActive {
		t.Fatalf("purchase = %+v, want an active 300 yen purchase of %s", first, env.episode.PublicID)
	}
	second, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("second ConfirmStorePurchase: %v", err)
	}
	if second.Id != first.Id {
		t.Fatalf("second confirmation answered purchase %s, want %s", second.Id, first.Id)
	}
	if env.appStore.calls != 1 {
		t.Fatalf("the App Store was asked %d times, want once", env.appStore.calls)
	}

	var store, transactionID string
	var isTest bool
	if err := env.pg.DB.QueryRowContext(context.Background(),
		"SELECT store, store_transaction_id, is_test FROM purchases WHERE tenant_id = $1", env.tenant.ID,
	).Scan(&store, &transactionID, &isTest); err != nil {
		t.Fatalf("read purchase: %v", err)
	}
	requireUUIDv7RowIDs(t, env.pg.DB, "SELECT id FROM purchases WHERE tenant_id = $1", env.tenant.ID)
	if store != "app_store" || transactionID != transaction.TransactionID || isTest {
		t.Fatalf("purchase row = (%s, %s, test %v), want the production App Store transaction", store, transactionID, isTest)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE consumed_at IS NOT NULL"); got != 1 {
		t.Fatalf("consumed intents = %d, want 1", got)
	}
	if got := env.count(t, "SELECT count(*) FROM content_events WHERE event_type = 'purchase' AND tenant_id = $1", env.tenant.ID); got != 1 {
		t.Fatalf("purchase content events = %d, want 1", got)
	}
	// The App Store charges no follow-up of ours, so nothing is queued for it.
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypeGooglePlayPurchaseConsume); got != 0 {
		t.Fatalf("consume events = %d, want 0", got)
	}
}

// An intent keeps the currency it was opened in, as it keeps its price, so a
// payment sheet opened before the tenant changed its currency becomes a
// purchase in the currency that price was set in.
func TestDBConfirmStorePurchaseRecordsTheCurrencyTheIntentWasOpenedIn(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	ctx := context.Background()
	store := paymentsettings.New(dbmodels.New(env.pg.DB), newPublicTestEncryptor(t), providers.Registry(), nil, slog.Default())
	saveCurrency := func(currency string) {
		t.Helper()
		if _, err := store.UpsertProvider(ctx, env.tenant.ID, paymentsettings.ProviderInput{Provider: stripe.ID, Currency: currency}, paymentsettings.AuditMeta{}); err != nil {
			t.Fatalf("save %s: %v", currency, err)
		}
	}

	saveCurrency("JPY")
	intent := env.start(t, env.token)
	saveCurrency("USD")

	transaction := env.appStoreTransaction("2000000000000009", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction
	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if purchase.PriceAtPurchase != 300 || purchase.Currency != "JPY" {
		t.Fatalf("purchase = %d %s, want the 300 JPY the intent was opened on", purchase.PriceAtPurchase, purchase.Currency)
	}
}

func TestDBConfirmStorePurchaseRefusesAnAppStoreTransactionItCannotMatch(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)

	wrongProduct := env.appStoreTransaction("2000000000000002", intent)
	wrongProduct.ProductID = "episode_100"
	otherApp := env.appStoreTransaction("2000000000000003", intent)
	otherApp.BundleID = "com.example.another"
	unknownIntent := env.appStoreTransaction("2000000000000004", intent)
	unknownIntent.AppAccountToken = uuid.NewString()
	revoked := env.appStoreTransaction("2000000000000005", intent)
	revoked.RevocationDate = time.Now().UnixMilli()
	unknownToApple := env.appStoreTransaction("2000000000000006", intent)
	nonConsumable := env.appStoreTransaction("2000000000000012", intent)
	nonConsumable.Type = "Non-Consumable"
	// The App Store holds these two in the environment they name, so only the
	// server's own check of the environment keeps them from being recorded.
	noEnvironment := env.appStoreTransaction("2000000000000013", intent)
	noEnvironment.Environment = ""
	unknownEnvironment := env.appStoreTransaction("2000000000000014", intent)
	unknownEnvironment.Environment = "Xcode"
	for _, transaction := range []appstoretest.Transaction{wrongProduct, otherApp, unknownIntent, revoked, nonConsumable, noEnvironment, unknownEnvironment} {
		env.appStore.transactions[transaction.TransactionID] = transaction
	}

	for name, refusal := range map[string]struct {
		transaction appstoretest.Transaction
		wantReason  string
	}{
		"the wrong product":        {wrongProduct, rpcerrors.ReasonStorePurchaseIntentProductMismatch},
		"another tenant's app":     {otherApp, rpcerrors.ReasonAppStoreTransactionOtherApp},
		"an unknown intent":        {unknownIntent, ""},
		"a revoked transaction":    {revoked, ""},
		"a transaction unknown":    {unknownToApple, ""},
		"a non-consumable product": {nonConsumable, ""},
		"no environment":           {noEnvironment, ""},
		"an unknown environment":   {unknownEnvironment, ""},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := env.confirmAppStore(t, env.token, refusal.transaction)
			if reason, _ := errorInfoReason(err); connect.CodeOf(err) != connect.CodeInvalidArgument || (refusal.wantReason != "" && reason != refusal.wantReason) {
				t.Fatalf("ConfirmStorePurchase = %v (reason %q), want invalid_argument %s", err, reason, refusal.wantReason)
			}
		})
	}

	t.Run("a chain Apple did not issue", func(t *testing.T) {
		transaction := env.appStoreTransaction("2000000000000007", intent)
		_, err := env.client.ConfirmStorePurchase(testutil.WithBearer(context.Background(), env.token), &publirav1.ConfirmStorePurchaseRequest{
			Tenant:      tenantContext(env.tenant),
			Store:       publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
			Transaction: appstoretest.NewUnmarkedSigner(t).Sign(t, transaction),
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ConfirmStorePurchase code = %v, want invalid_argument", connect.CodeOf(err))
		}
	})

	if got := env.purchases(t); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE consumed_at IS NOT NULL"); got != 0 {
		t.Fatalf("consumed intents = %d, want 0", got)
	}
}

func TestDBConfirmStorePurchaseRefusesAConsumedIntent(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	first := env.appStoreTransaction("2000000000000010", intent)
	second := env.appStoreTransaction("2000000000000011", intent)
	env.appStore.transactions[first.TransactionID] = first
	env.appStore.transactions[second.TransactionID] = second

	if _, err := env.confirmAppStore(t, env.token, first); err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if _, err := env.confirmAppStore(t, env.token, second); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a second transaction on the same intent: code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := env.purchases(t); got != 1 {
		t.Fatalf("purchases = %d, want 1", got)
	}
}

func TestDBConfirmStorePurchaseRefusesAnotherReadersIntent(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000020", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction
	other := env.pg.SeedEndUser(t, env.tenant.ID, "STOREREADER2", "other@example.com", "Other Reader")

	if _, err := env.confirmAppStore(t, tokenFor(t, env.tenant, other), transaction); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ConfirmStorePurchase code = %v, want permission_denied", connect.CodeOf(err))
	}
	if got := env.purchases(t); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
}

// A transaction already recorded is answered from the purchase it was recorded
// as, without asking the store, so a second reader who sends it is refused on
// that purchase's owner rather than on the intent's.
func TestDBConfirmStorePurchaseRefusesARecordedTransactionSentByAnotherReader(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// put puts the purchase of intent in the store and answers how a
		// reader confirms it.
		put func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse) func(token string) error
	}{
		{
			name: "App Store",
			put: func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse) func(string) error {
				transaction := env.appStoreTransaction("2000000000000021", intent)
				env.appStore.transactions[transaction.TransactionID] = transaction
				return func(token string) error {
					_, err := env.confirmAppStore(t, token, transaction)
					return err
				}
			},
		},
		{
			name: "Google Play",
			put: func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse) func(string) error {
				const purchaseToken = "play-token-0021.AO-J1Oy"
				env.play.Put(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.Purchased, intent.IntentId)
				return func(token string) error {
					_, err := env.confirmGooglePlay(t, token, intent.ProductId, purchaseToken)
					return err
				}
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newStorePurchaseEnv(t)
			confirm := tc.put(t, env, env.start(t, env.token))
			if err := confirm(env.token); err != nil {
				t.Fatalf("ConfirmStorePurchase: %v", err)
			}
			asked := env.appStore.calls
			other := env.pg.SeedEndUser(t, env.tenant.ID, "STOREREADER2", "other@example.com", "Other Reader")

			if err := confirm(tokenFor(t, env.tenant, other)); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("ConfirmStorePurchase by another reader: code = %v, want permission_denied", connect.CodeOf(err))
			}
			if env.appStore.calls != asked {
				t.Fatalf("the App Store was asked %d more times, want the recorded transaction answered without it", env.appStore.calls-asked)
			}
			if got := env.purchases(t); got != 1 {
				t.Fatalf("purchases = %d, want 1", got)
			}
			if got := env.count(t, "SELECT count(*) FROM purchases WHERE tenant_id = $1 AND user_id = $2", env.tenant.ID, env.reader.ID); got != 1 {
				t.Fatalf("purchases of the reader who bought it = %d, want 1", got)
			}
		})
	}
}

func TestDBConfirmStorePurchaseKeepsASandboxPurchaseOffTheRoyaltyStatement(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	transaction := env.appStoreTransaction("2000000000000030", intent)
	transaction.Environment = appstore.EnvironmentSandbox
	env.appStore.transactions[transaction.TransactionID] = transaction

	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if !purchase.IsActive {
		t.Fatal("a sandbox purchase does not open the episode")
	}
	if got := env.count(t, "SELECT count(*) FROM purchases WHERE is_test"); got != 1 {
		t.Fatalf("test purchases = %d, want 1", got)
	}
	gross := func() int64 {
		t.Helper()
		month := time.Date(time.Now().UTC().Year(), time.Now().UTC().Month(), 1, 0, 0, 0, 0, time.UTC)
		totals, err := dbmodels.New(env.pg.DB).GetRoyaltySalesTotalsForPeriod(context.Background(), dbmodels.GetRoyaltySalesTotalsForPeriodParams{
			TenantID: env.tenant.ID,
			Currency: storeTestCurrency(t, env.pg, env.tenant.ID),
			StartsAt: month,
			EndsAt:   month.AddDate(0, 1, 0),
		})
		if err != nil {
			t.Fatalf("GetRoyaltySalesTotalsForPeriod: %v", err)
		}
		return totals.TotalGross
	}
	if got := gross(); got != 0 {
		t.Fatalf("royalty gross = %d, want 0 for a sandbox purchase", got)
	}
	// The same row paid for would be a sale, so the zero above is the flag's.
	if _, err := env.pg.DB.ExecContext(context.Background(), "UPDATE purchases SET is_test = false WHERE tenant_id = $1", env.tenant.ID); err != nil {
		t.Fatalf("clear is_test: %v", err)
	}
	if got := gross(); got != 300 {
		t.Fatalf("royalty gross = %d, want 300 once the purchase is paid for", got)
	}
}

func TestDBConfirmStorePurchaseRecordsAGooglePlayPurchaseAndQueuesItsConsumption(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	const purchaseToken = "play-token-0001.AO-J1Oy"
	env.play.Put(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.Purchased, intent.IntentId)

	first, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	second, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken)
	if err != nil {
		t.Fatalf("second ConfirmStorePurchase: %v", err)
	}
	if second.Id != first.Id {
		t.Fatalf("second confirmation answered purchase %s, want %s", second.Id, first.Id)
	}
	if got := env.count(t, "SELECT count(*) FROM purchases WHERE store = 'google_play' AND store_transaction_id = $1 AND NOT is_test", purchaseToken); got != 1 {
		t.Fatalf("google play purchases = %d, want 1", got)
	}

	var payload []byte
	if err := env.pg.DB.QueryRowContext(context.Background(),
		"SELECT payload FROM outbox_events WHERE event_type = $1", outbox.EventTypeGooglePlayPurchaseConsume,
	).Scan(&payload); err != nil {
		t.Fatalf("read consume event: %v", err)
	}
	var decoded outbox.GooglePlayPurchaseConsumePayload
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("decode consume event: %v", err)
	}
	if decoded.PurchaseID != first.Id || decoded.ProductID != intent.ProductId || decoded.PurchaseToken != purchaseToken {
		t.Fatalf("consume event = %+v, want the purchase %s", decoded, first.Id)
	}
}

func TestDBConfirmStorePurchaseMarksALicenseTestersPurchase(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	const purchaseToken = "play-token-0002.AO-J1Oy"
	env.play.Put(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.TestPurchase, intent.IntentId)

	if _, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken); err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if got := env.count(t, "SELECT count(*) FROM purchases WHERE is_test"); got != 1 {
		t.Fatalf("test purchases = %d, want 1", got)
	}
}

func TestDBConfirmStorePurchaseRefusesAGooglePlayPurchaseItCannotRecord(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	env.play.Put(t, storeTestPackageName, intent.ProductId, "pending-token", googleplaytest.Pending, intent.IntentId)
	env.play.Put(t, storeTestPackageName, "episode_100", "cheaper-token", googleplaytest.Purchased, intent.IntentId)
	env.play.Put(t, "com.example.another", intent.ProductId, "other-app-token", googleplaytest.Purchased, intent.IntentId)
	env.play.Put(t, storeTestPackageName, intent.ProductId, "canceled-token", googleplaytest.Canceled, intent.IntentId)

	for _, tc := range []struct {
		name       string
		productID  string
		token      string
		want       connect.Code
		wantReason string
	}{
		{name: "a pending purchase", productID: intent.ProductId, token: "pending-token", want: connect.CodeFailedPrecondition},
		{name: "the wrong product", productID: "episode_100", token: "cheaper-token", want: connect.CodeInvalidArgument, wantReason: rpcerrors.ReasonStorePurchaseIntentProductMismatch},
		{name: "another tenant's app", productID: intent.ProductId, token: "other-app-token", want: connect.CodeInvalidArgument, wantReason: rpcerrors.ReasonGooglePlayPurchaseNotFound},
		{name: "a canceled purchase", productID: intent.ProductId, token: "canceled-token", want: connect.CodeInvalidArgument},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := env.confirmGooglePlay(t, env.token, tc.productID, tc.token)
			if reason, _ := errorInfoReason(err); connect.CodeOf(err) != tc.want || (tc.wantReason != "" && reason != tc.wantReason) {
				t.Fatalf("ConfirmStorePurchase = %v (reason %q), want %v %s", err, reason, tc.want, tc.wantReason)
			}
		})
	}
	if got := env.purchases(t); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypeGooglePlayPurchaseConsume); got != 0 {
		t.Fatalf("consume events = %d, want 0", got)
	}
}

func TestDBConfirmStorePurchaseRecordsTheProductGooglePlaySaysTheTokenBought(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	// The reader bought the cheaper product with the intent of this one, and
	// names this one: a Play API that looked the purchase up by the product in
	// its path, without checking it against the token, would confirm it.
	env.play.Put(t, storeTestPackageName, "episode_100", "cheaper-token", googleplaytest.Purchased, intent.IntentId)
	env.play.AnswerAnyProduct()

	if _, err := env.confirmGooglePlay(t, env.token, intent.ProductId, "cheaper-token"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ConfirmStorePurchase code = %v, want invalid_argument", connect.CodeOf(err))
	}
	if got := env.purchases(t); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE id = $1 AND consumed_at IS NULL", intent.IntentId); got != 1 {
		t.Fatalf("unconsumed intents = %d, want the intent left for the purchase it was opened for", got)
	}
}

func TestDBStartStorePurchaseRefusesAStoreThatIsNotReady(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	if _, err := env.pg.DB.ExecContext(context.Background(),
		"UPDATE tenant_google_play_config SET enabled = false WHERE tenant_id = $1", env.tenant.ID); err != nil {
		t.Fatalf("switch Google Play off: %v", err)
	}
	_, err := env.client.StartStorePurchase(testutil.WithBearer(context.Background(), env.token), &publirav1.StartStorePurchaseRequest{
		Tenant:    tenantContext(env.tenant),
		EpisodeId: env.episode.ID.String(),
		Store:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartStorePurchase through a store that is off: code = %v, want failed_precondition", connect.CodeOf(err))
	}
	// The App Store is still ready, so the app on iOS keeps selling.
	env.start(t, env.token)
}

func TestDBStartStorePurchaseRefusesAStoreWhoseKeyDoesNotDecrypt(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	// A key this server cannot decrypt could not verify the charge.
	if _, err := env.pg.DB.ExecContext(context.Background(),
		"UPDATE tenant_app_store_config SET private_key_encrypted = 'enc:v1:not-a-key' WHERE tenant_id = $1", env.tenant.ID); err != nil {
		t.Fatalf("store a key that does not decrypt: %v", err)
	}
	_, err := env.client.StartStorePurchase(testutil.WithBearer(context.Background(), env.token), &publirav1.StartStorePurchaseRequest{
		Tenant:    tenantContext(env.tenant),
		EpisodeId: env.episode.ID.String(),
		Store:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("StartStorePurchase through a store whose key does not decrypt: code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE tenant_id = $1", env.tenant.ID); got != 0 {
		t.Fatalf("store_purchase_intents rows = %d, want 0", got)
	}
}

func TestDBConfirmStorePurchaseKeepsTheReadingPeriodTheIntentWasOpenedOn(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	if _, err := env.pg.DB.ExecContext(context.Background(),
		"UPDATE episode_listings SET reading_period_hours = 48 WHERE episode_id = $1", env.episode.ID); err != nil {
		t.Fatalf("set reading period: %v", err)
	}
	intent := env.start(t, env.token)
	// Changed while the payment sheet was open.
	if _, err := env.pg.DB.ExecContext(context.Background(),
		"UPDATE episode_listings SET reading_period_hours = NULL WHERE episode_id = $1", env.episode.ID); err != nil {
		t.Fatalf("clear reading period: %v", err)
	}
	transaction := env.appStoreTransaction("2000000000000040", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction

	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	expiresAt, err := time.Parse(time.RFC3339, purchase.ExpiresAt)
	if err != nil {
		t.Fatalf("expires_at = %q, want the 48 hours the intent was opened on", purchase.ExpiresAt)
	}
	if remaining := time.Until(expiresAt); remaining < 47*time.Hour || remaining > 49*time.Hour {
		t.Fatalf("expires in %s, want about 48 hours", remaining)
	}
}

func TestDBConfirmStorePurchaseChargesTheReaderBeforeAskingTheStore(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.StorePurchaseConfirmation = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	intent := env.start(t, env.token)
	unknown := env.appStoreTransaction("2000000000000050", intent)

	if _, err := env.confirmAppStore(t, env.token, unknown); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("first confirmation code = %v, want invalid_argument", connect.CodeOf(err))
	}
	if _, err := env.confirmAppStore(t, env.token, unknown); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("confirmation past the allowance: code = %v, want resource_exhausted", connect.CodeOf(err))
	}
	if env.appStore.calls != 1 {
		t.Fatalf("the App Store was asked %d times, want only by the confirmation within the allowance", env.appStore.calls)
	}
}

// A store start writes its intent on every call, the open one included, so a
// reader past the purchase allowance is refused before anything is read or
// written.
func TestDBStartStorePurchaseChargesTheReadersPurchaseAllowance(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.PurchaseCheckout = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	series := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "STORESERIES2", Title: "Second Series", Published: true})
	second := env.pg.SeedEpisode(t, env.tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "STOREEPISOD2",
		Title:    "Second Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    300,
	})

	env.start(t, env.token)
	_, err := env.client.StartStorePurchase(testutil.WithBearer(context.Background(), env.token), &publirav1.StartStorePurchaseRequest{
		Tenant:    tenantContext(env.tenant),
		EpisodeId: second.ID.String(),
		Store:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE,
	})
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("start past the allowance = %v, want resource_exhausted", err)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE tenant_id = $1 AND episode_id = $2", env.tenant.ID, second.ID); got != 0 {
		t.Fatalf("intents opened past the allowance = %d, want 0", got)
	}
}

// storeTestCurrency answers the currency the tenant's store purchases are
// recorded in: its own, which for a tenant with no payment settings is the
// platform's.
func storeTestCurrency(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID) string {
	t.Helper()
	currency, err := paymentsettings.TenantCurrency(context.Background(), dbmodels.New(pg.DB), tenantID)
	if err != nil {
		t.Fatalf("TenantCurrency: %v", err)
	}
	return currency
}

// openIntentAt makes the intent one that took its terms at openedAt.
func (e *storePurchaseEnv) openIntentAt(t *testing.T, intentID string, openedAt time.Time) {
	t.Helper()
	if _, err := e.pg.DB.ExecContext(context.Background(),
		"UPDATE store_purchase_intents SET opened_at = $2 WHERE id = $1", intentID, openedAt); err != nil {
		t.Fatalf("set when the intent was opened: %v", err)
	}
}

// A transaction the store charged for after the intent it names outlived its
// lifetime is refused, on either store, and leaves the intent unconsumed.
func TestDBConfirmStorePurchaseRefusesATransactionBoughtAfterItsIntentLapsed(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	intent := env.start(t, env.token)
	env.openIntentAt(t, intent.IntentId, time.Now().Add(-storePurchaseIntentLifetime-time.Hour))

	transaction := env.appStoreTransaction("2000000000000060", intent)
	env.appStore.transactions[transaction.TransactionID] = transaction
	if _, err := env.confirmAppStore(t, env.token, transaction); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("App Store ConfirmStorePurchase code = %v, want invalid_argument", connect.CodeOf(err))
	}
	const purchaseToken = "lapsed-token.AO-J1Oy"
	env.play.Put(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.Purchased, intent.IntentId)
	if _, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("Google Play ConfirmStorePurchase code = %v, want invalid_argument", connect.CodeOf(err))
	}

	if got := env.purchases(t); got != 0 {
		t.Fatalf("purchases = %d, want 0", got)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE id = $1 AND consumed_at IS NULL", intent.IntentId); got != 1 {
		t.Fatalf("unconsumed intents = %d, want the intent left unconsumed", got)
	}
	if got := env.count(t, "SELECT count(*) FROM outbox_events WHERE event_type = $1", outbox.EventTypeGooglePlayPurchaseConsume); got != 0 {
		t.Fatalf("consume events = %d, want 0", got)
	}
}

// Whether a transaction came in time is judged by when the store charged for
// it, so one the app confirms long after, as it does on the launch after one
// it could not confirm, is recorded on either store.
func TestDBConfirmStorePurchaseRecordsATransactionBoughtInTimeAndConfirmedLate(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		confirm func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse, purchasedAt time.Time) error
	}{
		{name: "the App Store", confirm: func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse, purchasedAt time.Time) error {
			transaction := env.appStoreTransaction("2000000000000061", intent)
			transaction.PurchaseDate = purchasedAt.UnixMilli()
			env.appStore.transactions[transaction.TransactionID] = transaction
			_, err := env.confirmAppStore(t, env.token, transaction)
			return err
		}},
		{name: "Google Play", confirm: func(t *testing.T, env *storePurchaseEnv, intent *publirav1.StartStorePurchaseResponse, purchasedAt time.Time) error {
			const purchaseToken = "late-token.AO-J1Oy"
			env.play.PutPurchasedAt(t, storeTestPackageName, intent.ProductId, purchaseToken, googleplaytest.Purchased, intent.IntentId, purchasedAt)
			_, err := env.confirmGooglePlay(t, env.token, intent.ProductId, purchaseToken)
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			env := newStorePurchaseEnv(t)
			openedAt := time.Now().Add(-storePurchaseIntentLifetime - 72*time.Hour)
			intent := env.start(t, env.token)
			env.openIntentAt(t, intent.IntentId, openedAt)

			if err := tc.confirm(t, env, intent, openedAt.Add(time.Hour)); err != nil {
				t.Fatalf("ConfirmStorePurchase: %v", err)
			}
			if got := env.purchases(t); got != 1 {
				t.Fatalf("purchases = %d, want the transaction recorded", got)
			}
		})
	}
}

// An intent asked for again keeps the terms it was opened on while it lives.
// One that has outlived them is set aside with its terms, and a new intent is
// opened on the terms in force now.
func TestDBStartStorePurchaseOpensANewIntentOnTheTermsInForceOnceTheOpenOneLapsed(t *testing.T) {
	t.Parallel()

	env := newStorePurchaseEnv(t)
	ctx := context.Background()
	if _, err := env.pg.DB.ExecContext(ctx,
		"UPDATE episode_listings SET reading_period_hours = 48 WHERE episode_id = $1", env.episode.ID); err != nil {
		t.Fatalf("set reading period: %v", err)
	}
	first := env.start(t, env.token)
	if _, err := env.pg.DB.ExecContext(ctx,
		"UPDATE episode_listings SET reading_period_hours = NULL WHERE episode_id = $1", env.episode.ID); err != nil {
		t.Fatalf("clear reading period: %v", err)
	}
	readingPeriod := func(intentID string) sql.NullInt32 {
		t.Helper()
		var hours sql.NullInt32
		if err := env.pg.DB.QueryRowContext(ctx,
			"SELECT reading_period_hours FROM store_purchase_intents WHERE id = $1", intentID).Scan(&hours); err != nil {
			t.Fatalf("read the intent: %v", err)
		}
		return hours
	}

	if again := env.start(t, env.token); again.IntentId != first.IntentId {
		t.Fatalf("a second start opened intent %s, want the open one %s", again.IntentId, first.IntentId)
	}
	if hours := readingPeriod(first.IntentId); !hours.Valid || hours.Int32 != 48 {
		t.Fatalf("reading period of an intent asked for again = %v, want the 48 hours it was opened on", hours)
	}

	env.openIntentAt(t, first.IntentId, time.Now().Add(-storePurchaseIntentLifetime-time.Hour))
	renewed := env.start(t, env.token)
	if renewed.IntentId == first.IntentId {
		t.Fatal("a start on a lapsed intent answered it again, want a new intent")
	}
	if hours := readingPeriod(renewed.IntentId); hours.Valid {
		t.Fatalf("reading period of the new intent = %v, want none, as the episode is sold now", hours)
	}
	if hours := readingPeriod(first.IntentId); !hours.Valid || hours.Int32 != 48 {
		t.Fatalf("reading period of the lapsed intent = %v, want the 48 hours it was opened on, kept", hours)
	}
	if got := env.count(t, "SELECT count(*) FROM store_purchase_intents WHERE id = $1 AND superseded_at IS NOT NULL", first.IntentId); got != 1 {
		t.Fatal("the lapsed intent was not set aside")
	}

	transaction := env.appStoreTransaction("2000000000000062", renewed)
	env.appStore.transactions[transaction.TransactionID] = transaction
	purchase, err := env.confirmAppStore(t, env.token, transaction)
	if err != nil {
		t.Fatalf("ConfirmStorePurchase: %v", err)
	}
	if purchase.ExpiresAt != "" {
		t.Fatalf("expires_at = %q, want none, as the new intent was opened on", purchase.ExpiresAt)
	}
}
