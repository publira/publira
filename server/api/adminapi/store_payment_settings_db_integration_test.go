package adminapi

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	testStoreIssuerID    = "57246542-96fe-1a63-e053-0824d011072a"
	testStoreKeyID       = "2X9R4HXF34"
	testStoreAccount     = "publira@example-project.iam.gserviceaccount.com"
	testStoreAppIdentity = "com.example.reader"

	routeExternalCheckout = publirattypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT
	routeStore            = publirattypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_STORE
)

func (e *adminDBEnv) paymentClient() publiraadminv1connect.AdminPaymentSettingsServiceClient {
	return publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func updateDBStorePaymentSettings(env *adminDBEnv, tenant adminDBTenant, req *publiraadminv1.UpdateTenantStorePaymentSettingsRequest) (*publiraadminv1.TenantStorePaymentSettings, error) {
	req.Tenant = tenant.tenantContext()
	resp, err := env.paymentClient().UpdateTenantStorePaymentSettings(testutil.WithBearer(context.Background(), tenant.token()), req)
	if err != nil {
		return nil, err
	}
	return resp.Settings, nil
}

func getDBStorePaymentSettings(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *publiraadminv1.TenantStorePaymentSettings {
	t.Helper()
	resp, err := env.paymentClient().GetTenantStorePaymentSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantStorePaymentSettingsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantStorePaymentSettings: %v", err)
	}
	return resp.Settings
}

// An administrator stores both stores' keys, reads them back as hints, and
// chooses to sell through the store; no key comes back in any response.
func TestDBStorePaymentSettingsAreStoredAndReadBackMasked(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{
		Android: &publiraadminv1.TenantAndroidAppAssociation{ApplicationId: testStoreAppIdentity, Sha256CertFingerprints: []string{testFingerprintA}},
		Ios:     &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: testStoreAppIdentity},
	}); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}

	initial := getDBStorePaymentSettings(t, env, tenant)
	if initial.AppPurchaseRoute != routeExternalCheckout || initial.AppStore.Enabled || initial.GooglePlay.Enabled {
		t.Fatalf("initial settings = %v, want the external checkout and no store", initial)
	}
	if initial.AppStore.BundleIdentifier != testStoreAppIdentity || initial.GooglePlay.PackageName != testStoreAppIdentity {
		t.Fatalf("initial settings = %v, want the apps the association names", initial)
	}

	appStoreKey := testAppStorePrivateKey(t)
	serviceAccountKey, serviceAccountPrivateKey := testServiceAccountKey(t)
	saved, err := updateDBStorePaymentSettings(env, tenant, &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
		AppPurchaseRoute: routeStore,
		AppStore: &publiraadminv1.AppStorePaymentSettingsUpdate{
			Enabled:              true,
			IssuerId:             testStoreIssuerID,
			KeyId:                testStoreKeyID,
			PrivateKeyUpdateMode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			PrivateKey:           appStoreKey,
		},
		GooglePlay: &publiraadminv1.GooglePlayPaymentSettingsUpdate{
			Enabled:                     true,
			ServiceAccountKeyUpdateMode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			ServiceAccountKey:           serviceAccountKey,
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantStorePaymentSettings: %v", err)
	}
	read := getDBStorePaymentSettings(t, env, tenant)
	for label, got := range map[string]*publiraadminv1.TenantStorePaymentSettings{"update": saved, "read": read} {
		if got.AppPurchaseRoute != routeStore {
			t.Fatalf("%s: route = %s, want STORE", label, got.AppPurchaseRoute)
		}
		if !got.AppStore.Ready || got.AppStore.IssuerId != testStoreIssuerID || got.AppStore.KeyId != testStoreKeyID || got.AppStore.PrivateKeyHint == "" {
			t.Fatalf("%s: app store = %v, want a ready App Store with its IDs and a hint", label, got.AppStore)
		}
		if !got.GooglePlay.Ready || got.GooglePlay.ServiceAccountEmail != testStoreAccount || got.GooglePlay.ServiceAccountKeyHint == "" {
			t.Fatalf("%s: google play = %v, want a ready Google Play with its account and a hint", label, got.GooglePlay)
		}
		assertNoKeyMaterial(t, label, got.String(), appStoreKey, serviceAccountPrivateKey)
	}

	if got := env.countRows(t, `SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2`, tenant.Tenant.ID, paymentsettings.ActionUpdated); got != 1 {
		t.Fatalf("audit rows = %d, want 1", got)
	}
}

// The store route needs a store that can sell: an enabled one whose app the
// tenant names. A refused save stores nothing.
func TestDBStorePaymentSettingsRefuseTheStoreRouteWithoutAReadyStore(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	enabledAppStore := &publiraadminv1.AppStorePaymentSettingsUpdate{
		Enabled:              true,
		IssuerId:             testStoreIssuerID,
		KeyId:                testStoreKeyID,
		PrivateKeyUpdateMode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		PrivateKey:           testAppStorePrivateKey(t),
	}

	for label, req := range map[string]*publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
		"no store":            {AppPurchaseRoute: routeStore},
		"a store with no app": {AppPurchaseRoute: routeStore, AppStore: enabledAppStore},
	} {
		if _, err := updateDBStorePaymentSettings(env, tenant, req); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("%s: code = %v, want failed_precondition (err=%v)", label, connect.CodeOf(err), err)
		}
	}
	if _, err := updateDBStorePaymentSettings(env, tenant, &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("no route: code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if got := getDBStorePaymentSettings(t, env, tenant); got.AppPurchaseRoute != routeExternalCheckout || got.AppStore.Enabled {
		t.Fatalf("settings after refused saves = %v, want nothing stored", got)
	}
	if got := env.countRows(t, `SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2`, tenant.Tenant.ID, paymentsettings.ActionUpdated); got != 0 {
		t.Fatalf("audit rows after refused saves = %d, want 0", got)
	}
}

// The key of a store that goes on billing subscriptions is kept, switched off
// or not: removing it is refused with the store's reason and how many it
// bills, and stores nothing.
func TestDBStorePaymentSettingsKeepTheKeyOfAStoreThatBillsSubscriptions(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{
		Android: &publiraadminv1.TenantAndroidAppAssociation{ApplicationId: testStoreAppIdentity, Sha256CertFingerprints: []string{testFingerprintA}},
		Ios:     &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: testStoreAppIdentity},
	}); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}
	serviceAccountKey, _ := testServiceAccountKey(t)
	switchedOff := func(appStoreKey, googlePlayKey publiraadminv1.SecretUpdateMode) *publiraadminv1.UpdateTenantStorePaymentSettingsRequest {
		return &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
			AppPurchaseRoute: routeExternalCheckout,
			AppStore: &publiraadminv1.AppStorePaymentSettingsUpdate{
				IssuerId:             testStoreIssuerID,
				KeyId:                testStoreKeyID,
				PrivateKeyUpdateMode: appStoreKey,
			},
			GooglePlay: &publiraadminv1.GooglePlayPaymentSettingsUpdate{ServiceAccountKeyUpdateMode: googlePlayKey},
		}
	}
	saved := switchedOff(publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE)
	saved.AppStore.PrivateKey = testAppStorePrivateKey(t)
	saved.GooglePlay.ServiceAccountKey = serviceAccountKey
	if _, err := updateDBStorePaymentSettings(env, tenant, saved); err != nil {
		t.Fatalf("UpdateTenantStorePaymentSettings: %v", err)
	}

	plan := env.PG.SeedSubscriptionPlan(t, tenant.Tenant.ID, testutil.SubscriptionPlanSeed{Published: true, AppStoreProductID: "plan_monthly", GooglePlayProductID: "plan_monthly"})
	for i, provider := range []string{"app_store", "app_store", "google_play"} {
		reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, fmt.Sprintf("TAREADER%02d", i), fmt.Sprintf("reader%d@tenant-a.example.com", i), "Reader")
		env.PG.SeedSubscription(t, tenant.Tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{
			Provider:            provider,
			StoreSubscriptionID: fmt.Sprintf("store-subscription-%d", i),
			StoreProductID:      "plan_monthly",
		})
	}

	unchanged := publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED
	clearKey := publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR
	for _, refusal := range []struct {
		name   string
		req    *publiraadminv1.UpdateTenantStorePaymentSettingsRequest
		reason string
		count  string
	}{
		{"the App Store key", switchedOff(clearKey, unchanged), rpcerrors.ReasonAppStoreSubscriptionsOutstanding, "2"},
		{"the Google Play key", switchedOff(unchanged, clearKey), rpcerrors.ReasonGooglePlaySubscriptionsOutstanding, "1"},
	} {
		_, err := updateDBStorePaymentSettings(env, tenant, refusal.req)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("removing %s: code = %v, want failed_precondition (err=%v)", refusal.name, connect.CodeOf(err), err)
		}
		if got := errorInfoReason(t, err); got != refusal.reason {
			t.Fatalf("removing %s: reason = %q, want %q", refusal.name, got, refusal.reason)
		}
		if got := errorInfoMetadata(t, err)[rpcerrors.MetadataSubscriptionCount]; got != refusal.count {
			t.Fatalf("removing %s: subscription_count = %q, want %q", refusal.name, got, refusal.count)
		}
	}
	if got := getDBStorePaymentSettings(t, env, tenant); !got.AppStore.PrivateKeyConfigured || !got.GooglePlay.ServiceAccountKeyConfigured {
		t.Fatalf("settings after refused saves = %v, want both keys kept", got)
	}
	if got := env.countRows(t, `SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = $2`, tenant.Tenant.ID, paymentsettings.ActionUpdated); got != 1 {
		t.Fatalf("audit rows after refused saves = %d, want the first save's", got)
	}
}

func TestDBStorePaymentSettingsRequireTenantAdmin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER02", "editor@tenant-a.example.com", "Tenant A Editor", auth.RoleTenantEditor)

	if _, err := env.paymentClient().GetTenantStorePaymentSettings(testutil.WithBearer(context.Background(), tenant.as(editor).token()), &publiraadminv1.GetTenantStorePaymentSettingsRequest{
		Tenant: tenant.tenantContext(),
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("get: code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := updateDBStorePaymentSettings(env, tenant.as(editor), &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
		AppPurchaseRoute: routeExternalCheckout,
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("update: code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := env.paymentClient().ListTenantStoreProducts(testutil.WithBearer(context.Background(), tenant.as(editor).token()), &publiraadminv1.ListTenantStoreProductsRequest{
		Tenant: tenant.tenantContext(),
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("list products: code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
}

func listDBStoreProducts(t *testing.T, env *adminDBEnv, tenant adminDBTenant) []*publiraadminv1.TenantStoreProduct {
	t.Helper()
	resp, err := env.paymentClient().ListTenantStoreProducts(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListTenantStoreProductsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListTenantStoreProducts: %v", err)
	}
	return resp.Products
}

// One product per distinct price of a paid episode the app may show and sell,
// whatever the episode's publication status, and none from another tenant.
func TestDBListTenantStoreProductsNamesOneProductPerAppPrice(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")

	if got := listDBStoreProducts(t, env, tenant); len(got) != 0 {
		t.Fatalf("products without episodes = %v, want none", got)
	}

	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA1", Title: "Series A"})
	for _, seed := range []testutil.EpisodeSeed{
		{PublicID: "EPFREE01", Title: "Free", Price: 0, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EP300A01", Title: "Published 300", Price: 300, Status: testutil.EpisodeStatusPublished},
		{PublicID: "EP300B01", Title: "Draft 300", Price: 300},
		{PublicID: "EP500A01", Title: "Scheduled 500", Price: 500, Status: testutil.EpisodeStatusScheduled, ScheduledAt: time.Now().Add(24 * time.Hour)},
		{PublicID: "EP100A01", Title: "App only 100", Price: 100, Status: testutil.EpisodeStatusPublished, PurchaseAvailability: "app"},
		{PublicID: "EP700A01", Title: "Web sale only", Price: 700, Status: testutil.EpisodeStatusPublished, PurchaseAvailability: "web"},
		{PublicID: "EP900A01", Title: "Web shown only", Price: 900, Status: testutil.EpisodeStatusPublished, Availability: "web"},
	} {
		env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, seed)
	}
	otherSeries := env.PG.SeedSeries(t, other.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESB1", Title: "Series B"})
	env.PG.SeedEpisode(t, other.Tenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "EP200B01", Title: "Other tenant", Price: 200, Status: testutil.EpisodeStatusPublished})

	got := listDBStoreProducts(t, env, tenant)
	want := []struct {
		productID string
		price     int32
		count     int32
	}{
		{productID: "episode_100", price: 100, count: 1},
		{productID: "episode_300", price: 300, count: 2},
		{productID: "episode_500", price: 500, count: 1},
	}
	if len(got) != len(want) {
		t.Fatalf("products = %v, want %v", got, want)
	}
	for i, w := range want {
		if got[i].ProductId != w.productID || got[i].Price != w.price || got[i].EpisodeCount != w.count || got[i].Currency != platformconfig.DefaultCurrency {
			t.Fatalf("products[%d] = %v, want %+v", i, got[i], w)
		}
	}
}

// A campaign price that has not ended needs a product of its own beside the
// episode's price, counted once per episode however many of its campaigns
// share it. An ended campaign, and one that no longer undercuts the episode's
// price, sell nothing, nor does a campaign on an episode the app does not sell.
func TestDBListTenantStoreProductsNamesTheProductOfEveryCampaignNotEnded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA1", Title: "Series A"})
	onSale := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EP500A01", Title: "On sale", Price: 500, Status: testutil.EpisodeStatusPublished})
	scheduled := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EP500B01", Title: "Sale ahead", Price: 500, Status: testutil.EpisodeStatusPublished})
	ended := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EP500C01", Title: "Sale over", Price: 500, Status: testutil.EpisodeStatusPublished})
	undercut := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EP100A01", Title: "Repriced", Price: 100, Status: testutil.EpisodeStatusPublished})
	webOnly := env.PG.SeedEpisode(t, tenant.Tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EP700A01", Title: "Web sale only", Price: 700, Status: testutil.EpisodeStatusPublished, PurchaseAvailability: "web"})

	now := time.Now()
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, onSale.ID, 300, now.Add(-time.Hour), now.Add(time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, onSale.ID, 300, now.Add(24*time.Hour), now.Add(48*time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, scheduled.ID, 300, now.Add(24*time.Hour), now.Add(48*time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, scheduled.ID, 250, now.Add(72*time.Hour), now.Add(96*time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, ended.ID, 400, now.Add(-48*time.Hour), now.Add(-24*time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, webOnly.ID, 600, now.Add(-time.Hour), now.Add(time.Hour))
	// Scheduled under the episode's earlier price, which an editor has since
	// lowered to 100.
	env.PG.SeedEpisodeCampaignPrice(t, tenant.Tenant.ID, undercut.ID, 200, now.Add(24*time.Hour), now.Add(48*time.Hour))

	got := listDBStoreProducts(t, env, tenant)
	want := []struct {
		productID string
		price     int32
		count     int32
	}{
		{productID: "episode_100", price: 100, count: 1},
		{productID: "episode_250", price: 250, count: 1},
		{productID: "episode_300", price: 300, count: 2},
		{productID: "episode_500", price: 500, count: 3},
	}
	if len(got) != len(want) {
		t.Fatalf("products = %v, want %v", got, want)
	}
	for i, w := range want {
		if got[i].ProductId != w.productID || got[i].Price != w.price || got[i].EpisodeCount != w.count {
			t.Fatalf("products[%d] = %v, want %+v", i, got[i], w)
		}
	}
}

func assertNoKeyMaterial(t *testing.T, label, response string, keys ...string) {
	t.Helper()
	for _, key := range keys {
		for line := range strings.SplitSeq(key, "\n") {
			if strings.HasPrefix(line, "-----") || len(line) < 16 {
				continue
			}
			if strings.Contains(response, line) {
				t.Fatalf("%s: response carries key material %q", label, line)
			}
		}
	}
	if strings.Contains(response, "PRIVATE KEY") {
		t.Fatalf("%s: response carries a PEM block", label)
	}
}

func testAppStorePrivateKey(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	return testPKCS8PEM(t, key)
}

// testServiceAccountKey answers the JSON key file and the private key inside it.
func testServiceAccountKey(t *testing.T) (string, string) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	privateKey := testPKCS8PEM(t, key)
	encoded, err := json.Marshal(map[string]string{
		"type":           "service_account",
		"project_id":     "example-project",
		"private_key_id": "0123456789abcdef0123456789abcdef01234567",
		"private_key":    privateKey,
		"client_email":   testStoreAccount,
	})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	return string(encoded), privateKey
}

func testPKCS8PEM(t *testing.T, key any) string {
	t.Helper()
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatalf("MarshalPKCS8PrivateKey: %v", err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// The app each store sells in is the one the app association names, so while
// the tenant sells through the store the association may not take away the
// last app a ready store sells in; it may still change the other platform.
func TestDBMobileAppAssociationKeepsAnAppForTheStoreRoute(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ios := &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: testStoreAppIdentity}
	android := &publiraadminv1.TenantAndroidAppAssociation{ApplicationId: testStoreAppIdentity, Sha256CertFingerprints: []string{testFingerprintA}}
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{Ios: ios}); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}
	if _, err := updateDBStorePaymentSettings(env, tenant, &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
		AppPurchaseRoute: routeStore,
		AppStore: &publiraadminv1.AppStorePaymentSettingsUpdate{
			Enabled:              true,
			IssuerId:             testStoreIssuerID,
			KeyId:                testStoreKeyID,
			PrivateKeyUpdateMode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			PrivateKey:           testAppStorePrivateKey(t),
		},
	}); err != nil {
		t.Fatalf("UpdateTenantStorePaymentSettings: %v", err)
	}

	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{Ios: ios, Android: android}); err != nil {
		t.Fatalf("adding the Android app: %v", err)
	}
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{Android: android}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("removing the iOS app: code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if got := getDBTenantMobileAppAssociation(t, env, tenant); got.Ios == nil {
		t.Fatalf("association after a refused save = %v, want the iOS app kept", got)
	}
	if got := getDBStorePaymentSettings(t, env, tenant); got.AppPurchaseRoute != routeStore || !got.AppStore.Ready {
		t.Fatalf("store settings after a refused save = %v, want a ready App Store on the store route", got)
	}

	// Back on the external checkout, the app may go.
	if _, err := updateDBStorePaymentSettings(env, tenant, &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
		AppPurchaseRoute: routeExternalCheckout,
		AppStore: &publiraadminv1.AppStorePaymentSettingsUpdate{
			Enabled:              true,
			IssuerId:             testStoreIssuerID,
			KeyId:                testStoreKeyID,
			PrivateKeyUpdateMode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		},
	}); err != nil {
		t.Fatalf("UpdateTenantStorePaymentSettings: %v", err)
	}
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{}); err != nil {
		t.Fatalf("removing both apps on the external checkout: %v", err)
	}
}
