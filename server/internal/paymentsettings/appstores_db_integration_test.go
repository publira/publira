package paymentsettings_test

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"encoding/pem"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	integrationIssuerID            = "57246542-96fe-1a63-e053-0824d011072a"
	integrationKeyID               = "2X9R4HXF34"
	integrationBundleIdentifier    = "com.example.reader"
	integrationPackageName         = "com.example.reader"
	integrationServiceAccountEmail = "publira@example-project.iam.gserviceaccount.com"
	integrationPrivateKeyID        = "0123456789abcdef0123456789abcdef01234567"
)

func TestDBAppStoresRoundTripBothStoresWithoutRevealingAKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000001", "store-a.example.com", "Store Tenant A")
	setAppIdentities(t, ctx, pg, tenant.ID)
	appStoreKey := appStorePrivateKeyPEM(t)
	serviceAccountKey := googlePlayServiceAccountKey(t)

	stores := newIntegrationAppStores(t, pg.DB)
	saved, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteStore,
		AppStore: paymentsettings.AppStoreUpdate{
			Enabled:              true,
			IssuerID:             strings.ToUpper(integrationIssuerID),
			KeyID:                strings.ToLower(integrationKeyID),
			PrivateKey:           appStoreKey,
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     true,
			ServiceAccountKey:           serviceAccountKey,
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}

	read, err := stores.Get(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if read != saved {
		t.Fatalf("Get = %+v, want what Update answered, %+v", read, saved)
	}
	if read.Route != paymentsettings.RouteStore {
		t.Fatalf("route = %q, want store", read.Route)
	}
	want := paymentsettings.AppStoreConfig{
		Enabled:              true,
		IssuerID:             integrationIssuerID,
		KeyID:                integrationKeyID,
		PrivateKeyConfigured: true,
		PrivateKeyHint:       read.AppStore.PrivateKeyHint,
		BundleIdentifier:     integrationBundleIdentifier,
		Ready:                true,
	}
	if read.AppStore != want {
		t.Fatalf("app store = %+v, want %+v", read.AppStore, want)
	}
	if want := secrethint.PrivateKey(appStoreKey); want == "" || read.AppStore.PrivateKeyHint != want {
		t.Fatalf("private key hint = %q, want the fingerprint of its public key, %q", read.AppStore.PrivateKeyHint, want)
	}
	wantPlay := paymentsettings.GooglePlayConfig{
		Enabled:                     true,
		ServiceAccountEmail:         integrationServiceAccountEmail,
		ServiceAccountKeyConfigured: true,
		ServiceAccountKeyHint:       "••••••••4567",
		PackageName:                 integrationPackageName,
		Ready:                       true,
	}
	if read.GooglePlay != wantPlay {
		t.Fatalf("google play = %+v, want %+v", read.GooglePlay, wantPlay)
	}

	var privateKeyEncrypted, serviceAccountKeyEncrypted string
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT a.private_key_encrypted, g.service_account_key_encrypted
		FROM tenant_app_store_config a
			JOIN tenant_google_play_config g ON g.tenant_id = a.tenant_id
		WHERE a.tenant_id = $1
	`, tenant.ID).Scan(&privateKeyEncrypted, &serviceAccountKeyEncrypted); err != nil {
		t.Fatalf("select stored rows: %v", err)
	}
	if !secretcrypto.IsEncryptedEnvelope(privateKeyEncrypted) || !secretcrypto.IsEncryptedEnvelope(serviceAccountKeyEncrypted) {
		t.Fatalf("stored keys are not envelopes: app store=%q google play=%q", privateKeyEncrypted, serviceAccountKeyEncrypted)
	}
	for _, stored := range []string{privateKeyEncrypted, serviceAccountKeyEncrypted, read.AppStore.PrivateKeyHint, read.GooglePlay.ServiceAccountKeyHint} {
		if strings.Contains(stored, "PRIVATE KEY") || strings.Contains(stored, "service_account") {
			t.Fatalf("a stored or answered value carries key material: %q", stored)
		}
	}

	// Saving the form again without touching a key keeps both keys, and
	// turning both stores off takes the route back to the external checkout.
	kept, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		AppStore: paymentsettings.AppStoreUpdate{
			IssuerID:             integrationIssuerID,
			KeyID:                integrationKeyID,
			PrivateKeyUpdateMode: secretupdate.Unchanged,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			ServiceAccountKeyUpdateMode: secretupdate.Unchanged,
		},
	})
	if err != nil {
		t.Fatalf("Update keeping keys: %v", err)
	}
	if !kept.AppStore.PrivateKeyConfigured || kept.AppStore.PrivateKeyHint != read.AppStore.PrivateKeyHint {
		t.Fatalf("app store key was not kept: %+v", kept.AppStore)
	}
	if kept.AppStore.Enabled || kept.AppStore.Ready {
		t.Fatalf("app store = %+v, want disabled", kept.AppStore)
	}
	if !kept.GooglePlay.ServiceAccountKeyConfigured || kept.GooglePlay.ServiceAccountEmail != integrationServiceAccountEmail {
		t.Fatalf("google play key was not kept: %+v", kept.GooglePlay)
	}
	if kept.Route != paymentsettings.RouteExternalCheckout {
		t.Fatalf("route = %q, want external_checkout", kept.Route)
	}

	cleared, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route:    paymentsettings.RouteExternalCheckout,
		AppStore: paymentsettings.AppStoreUpdate{PrivateKeyUpdateMode: secretupdate.Clear},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			ServiceAccountKeyUpdateMode: secretupdate.Clear,
		},
	})
	if err != nil {
		t.Fatalf("Update clearing keys: %v", err)
	}
	if cleared.AppStore != (paymentsettings.AppStoreConfig{BundleIdentifier: integrationBundleIdentifier}) {
		t.Fatalf("app store = %+v, want nothing stored", cleared.AppStore)
	}
	if cleared.GooglePlay != (paymentsettings.GooglePlayConfig{PackageName: integrationPackageName}) {
		t.Fatalf("google play = %+v, want nothing stored", cleared.GooglePlay)
	}
}

func TestDBAppStoresReadATenantThatSavedNothing(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000002", "store-b.example.com", "Store Tenant B")
	cfg, err := newIntegrationAppStores(t, pg.DB).Get(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if cfg != (paymentsettings.StoreConfig{Route: paymentsettings.RouteExternalCheckout}) {
		t.Fatalf("Get = %+v, want the external checkout and no store", cfg)
	}
}

func TestDBAppStoresRefuseTheStoreRouteWithoutAReadyStore(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000003", "store-c.example.com", "Store Tenant C")
	stores := newIntegrationAppStores(t, pg.DB)
	enabledAppStore := paymentsettings.AppStoreUpdate{
		Enabled:              true,
		IssuerID:             integrationIssuerID,
		KeyID:                integrationKeyID,
		PrivateKey:           appStorePrivateKeyPEM(t),
		PrivateKeyUpdateMode: secretupdate.Replace,
	}

	if _, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteStore,
	}); !errors.Is(err, paymentsettings.ErrStoreRouteRequiresReadyStore) {
		t.Fatalf("store route with no store: err = %v, want ErrStoreRouteRequiresReadyStore", err)
	}

	// An enabled store whose app the tenant has not named cannot sell yet.
	if _, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route:    paymentsettings.RouteStore,
		AppStore: enabledAppStore,
	}); !errors.Is(err, paymentsettings.ErrStoreRouteRequiresReadyStore) {
		t.Fatalf("store route with no iOS app: err = %v, want ErrStoreRouteRequiresReadyStore", err)
	}
	cfg, err := stores.Get(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if cfg.Route != paymentsettings.RouteExternalCheckout || cfg.AppStore.Enabled {
		t.Fatalf("a refused update wrote %+v", cfg)
	}

	setAppIdentities(t, ctx, pg, tenant.ID)
	cfg, err = stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route:    paymentsettings.RouteStore,
		AppStore: enabledAppStore,
	})
	if err != nil {
		t.Fatalf("store route with a ready App Store: %v", err)
	}
	if cfg.Route != paymentsettings.RouteStore || !cfg.AppStore.Ready || cfg.GooglePlay.Ready {
		t.Fatalf("Update = %+v, want the store route over the App Store alone", cfg)
	}
}

func TestDBAppStoresRejectCredentialsTheStoreWouldNotAccept(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000004", "store-d.example.com", "Store Tenant D")
	// The cases send the default route, so the tenant starts on the other one:
	// a route that a refused update wrote would otherwise read as unchanged.
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, app_purchase_route) VALUES ($1, $2)
	`, tenant.ID, paymentsettings.RouteStore); err != nil {
		t.Fatalf("set the purchase route: %v", err)
	}
	stores := newIntegrationAppStores(t, pg.DB)
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}

	cases := []struct {
		name  string
		input paymentsettings.StoreUpdateInput
		want  error
	}{
		{
			name:  "no route",
			input: paymentsettings.StoreUpdateInput{},
			want:  paymentsettings.ErrInvalidAppPurchaseRoute,
		},
		{
			name: "an issuer ID that is not a UUID",
			input: paymentsettings.StoreUpdateInput{
				Route:    paymentsettings.RouteExternalCheckout,
				AppStore: paymentsettings.AppStoreUpdate{IssuerID: "issuer"},
			},
			want: paymentsettings.ErrInvalidIssuerID,
		},
		{
			name: "a key ID of the wrong length",
			input: paymentsettings.StoreUpdateInput{
				Route:    paymentsettings.RouteExternalCheckout,
				AppStore: paymentsettings.AppStoreUpdate{KeyID: "2X9R4H"},
			},
			want: paymentsettings.ErrInvalidKeyID,
		},
		{
			name: "an RSA key for the App Store",
			input: paymentsettings.StoreUpdateInput{
				Route: paymentsettings.RouteExternalCheckout,
				AppStore: paymentsettings.AppStoreUpdate{
					PrivateKey:           pkcs8PEM(t, rsaKey),
					PrivateKeyUpdateMode: secretupdate.Replace,
				},
			},
			want: paymentsettings.ErrInvalidAppStorePrivateKey,
		},
		{
			name: "an enabled App Store without a key",
			input: paymentsettings.StoreUpdateInput{
				Route: paymentsettings.RouteExternalCheckout,
				AppStore: paymentsettings.AppStoreUpdate{
					Enabled:  true,
					IssuerID: integrationIssuerID,
					KeyID:    integrationKeyID,
				},
			},
			want: paymentsettings.ErrAppStoreCredentialsRequired,
		},
		{
			name: "a Google Play key that is not a service account's",
			input: paymentsettings.StoreUpdateInput{
				Route: paymentsettings.RouteExternalCheckout,
				GooglePlay: paymentsettings.GooglePlayUpdate{
					ServiceAccountKey:           `{"type":"authorized_user"}`,
					ServiceAccountKeyUpdateMode: secretupdate.Replace,
				},
			},
			want: paymentsettings.ErrInvalidServiceAccountKey,
		},
		{
			name: "an enabled Google Play without a key",
			input: paymentsettings.StoreUpdateInput{
				Route:      paymentsettings.RouteExternalCheckout,
				GooglePlay: paymentsettings.GooglePlayUpdate{Enabled: true},
			},
			want: paymentsettings.ErrGooglePlayCredentialsRequired,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := stores.Update(ctx, tenant.ID, tc.input); !errors.Is(err, tc.want) {
				t.Fatalf("Update err = %v, want %v", err, tc.want)
			}
		})
	}

	for _, table := range []string{"tenant_app_store_config", "tenant_google_play_config"} {
		var rows int
		if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM "+table+" WHERE tenant_id = $1", tenant.ID).Scan(&rows); err != nil {
			t.Fatalf("count %s rows: %v", table, err)
		}
		if rows != 0 {
			t.Errorf("a rejected update stored %d rows in %s", rows, table)
		}
	}
	var route string
	if err := pg.DB.QueryRowContext(ctx, "SELECT app_purchase_route FROM tenant_config WHERE tenant_id = $1", tenant.ID).Scan(&route); err != nil {
		t.Fatalf("select the purchase route: %v", err)
	}
	if route != paymentsettings.RouteStore {
		t.Errorf("a rejected update changed the purchase route to %q", route)
	}
}

func TestDBAppStoresRejectPlaintextAtDatabase(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000005", "store-e.example.com", "Store Tenant E")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_app_store_config (tenant_id, private_key_encrypted)
		VALUES ($1, '-----BEGIN PRIVATE KEY-----')
	`, tenant.ID); !isCheckViolation(err) {
		t.Fatalf("plaintext App Store key insert error = %v, want check_violation", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_google_play_config (tenant_id, service_account_email, service_account_key_encrypted)
		VALUES ($1, 'a@example.com', '{"type":"service_account"}')
	`, tenant.ID); !isCheckViolation(err) {
		t.Fatalf("plaintext Google Play key insert error = %v, want check_violation", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_app_store_config (tenant_id, enabled) VALUES ($1, true)
	`, tenant.ID); !isCheckViolation(err) {
		t.Fatalf("enabled App Store without a key error = %v, want check_violation", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, app_purchase_route) VALUES ($1, 'coins')
	`, tenant.ID); !isCheckViolation(err) {
		t.Fatalf("unknown route insert error = %v, want check_violation", err)
	}
}

func TestDBAppStoresRLSHidesOtherTenantStores(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantA := pg.SeedTenant(t, "STRTNT00000A", "store-ra.example.com", "Store Tenant RA")
	tenantB := pg.SeedTenant(t, "STRTNT00000B", "store-rb.example.com", "Store Tenant RB")
	setAppIdentities(t, ctx, pg, tenantB.ID)
	if _, err := newIntegrationAppStores(t, pg.DB).Update(ctx, tenantB.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteStore,
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     true,
			ServiceAccountKey:           googlePlayServiceAccountKey(t),
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("seed tenant B stores: %v", err)
	}

	withAdminTenant(t, pg, tenantA.ID, func(ctx context.Context, conn *sql.Conn) {
		cfg, err := newIntegrationAppStores(t, conn).Get(ctx, tenantB.ID)
		if err != nil {
			t.Fatalf("Get other tenant: %v", err)
		}
		if cfg != (paymentsettings.StoreConfig{Route: paymentsettings.RouteExternalCheckout}) {
			t.Fatalf("tenant A saw tenant B stores: %+v", cfg)
		}
	})

	adminDB := pg.OpenAdminDB(t)
	for _, table := range []string{"tenant_app_store_config", "tenant_google_play_config"} {
		var visible int
		if err := adminDB.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&visible); err != nil {
			t.Fatalf("count %s without tenant setting: %v", table, err)
		}
		if visible != 0 {
			t.Fatalf("%s rows visible without tenant setting = %d, want 0", table, visible)
		}
	}
}

func newIntegrationAppStores(t *testing.T, db dbmodels.DBTX) *paymentsettings.AppStores {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{
		"k1": bytes.Repeat([]byte{7}, 32),
	}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return paymentsettings.NewAppStores(dbmodels.New(db), mgr)
}

// setAppIdentities names the tenant's iOS and Android apps, which the stores
// sell in.
func setAppIdentities(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantID uuid.UUID) {
	t.Helper()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, ios_team_id, ios_bundle_identifier, android_application_id, android_sha256_cert_fingerprints)
		VALUES ($1, 'ABCDE12345', $2, $3, ARRAY[$4])
		ON CONFLICT (tenant_id) DO UPDATE
		SET ios_team_id = EXCLUDED.ios_team_id,
			ios_bundle_identifier = EXCLUDED.ios_bundle_identifier,
			android_application_id = EXCLUDED.android_application_id,
			android_sha256_cert_fingerprints = EXCLUDED.android_sha256_cert_fingerprints
	`, tenantID, integrationBundleIdentifier, integrationPackageName, strings.Repeat("AB:", 31)+"AB"); err != nil {
		t.Fatalf("set app identities: %v", err)
	}
}

func appStorePrivateKeyPEM(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	return pkcs8PEM(t, key)
}

func googlePlayServiceAccountKey(t *testing.T) string {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	encoded, err := json.Marshal(map[string]string{
		"type":           "service_account",
		"project_id":     "example-project",
		"private_key_id": integrationPrivateKeyID,
		"private_key":    pkcs8PEM(t, key),
		"client_email":   integrationServiceAccountEmail,
	})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	return string(encoded)
}

func pkcs8PEM(t *testing.T, key any) string {
	t.Helper()
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatalf("MarshalPKCS8PrivateKey: %v", err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

func TestDBAppStoresLoadTheCredentialsOfAStoreThatKeepsItsKeyAndItsApp(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000001", "store-a.example.com", "Store Tenant A")
	stores := newIntegrationAppStores(t, pg.DB)

	if _, err := stores.LoadAppStoreCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadAppStoreCredentials before saving = %v, want ErrStoreNotConfigured", err)
	}
	if _, err := stores.LoadGooglePlayCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadGooglePlayCredentials before saving = %v, want ErrStoreNotConfigured", err)
	}

	appStoreKey := appStorePrivateKeyPEM(t)
	serviceAccountKey := googlePlayServiceAccountKey(t)
	if _, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		AppStore: paymentsettings.AppStoreUpdate{
			Enabled:              false,
			IssuerID:             integrationIssuerID,
			KeyID:                integrationKeyID,
			PrivateKey:           appStoreKey,
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     false,
			ServiceAccountKey:           serviceAccountKey,
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("Update: %v", err)
	}
	// A key with no app to look a purchase up in verifies nothing.
	if _, err := stores.LoadAppStoreCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadAppStoreCredentials with no iOS app = %v, want ErrStoreNotConfigured", err)
	}
	if _, err := stores.LoadGooglePlayCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadGooglePlayCredentials with no Android app = %v, want ErrStoreNotConfigured", err)
	}

	// Switched off but keeping the key and the app: neither store sells, and
	// both still answer for what they sold.
	setAppIdentities(t, ctx, pg, tenant.ID)
	appStore, err := stores.LoadAppStoreCredentials(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("LoadAppStoreCredentials of a store switched off: %v", err)
	}
	want := paymentsettings.AppStoreCredentials{
		IssuerID:         integrationIssuerID,
		KeyID:            integrationKeyID,
		PrivateKey:       appStoreKey,
		BundleIdentifier: integrationBundleIdentifier,
	}
	if appStore != want {
		t.Fatal("LoadAppStoreCredentials did not answer the saved key and the app's bundle identifier")
	}
	googlePlay, err := stores.LoadGooglePlayCredentials(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("LoadGooglePlayCredentials of a store switched off: %v", err)
	}
	if googlePlay.ServiceAccountKey != serviceAccountKey || googlePlay.PackageName != integrationPackageName {
		t.Fatal("LoadGooglePlayCredentials did not answer the saved key and the app's package name")
	}
	cfg, err := stores.Get(ctx, tenant.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if cfg.AppStore.Ready || cfg.GooglePlay.Ready {
		t.Fatalf("stores switched off read as ready: App Store %v, Google Play %v", cfg.AppStore.Ready, cfg.GooglePlay.Ready)
	}

	if _, err := stores.Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route:      paymentsettings.RouteExternalCheckout,
		AppStore:   paymentsettings.AppStoreUpdate{PrivateKeyUpdateMode: secretupdate.Clear},
		GooglePlay: paymentsettings.GooglePlayUpdate{ServiceAccountKeyUpdateMode: secretupdate.Clear},
	}); err != nil {
		t.Fatalf("Update clearing both keys: %v", err)
	}
	if _, err := stores.LoadAppStoreCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadAppStoreCredentials after its key was removed = %v, want ErrStoreNotConfigured", err)
	}
	if _, err := stores.LoadGooglePlayCredentials(ctx, tenant.ID); !errors.Is(err, paymentsettings.ErrStoreNotConfigured) {
		t.Fatalf("LoadGooglePlayCredentials after its key was removed = %v, want ErrStoreNotConfigured", err)
	}
}

// The key of a store that goes on billing a subscription is kept: removing
// it, whole or in part, is refused until the subscription has ended, and
// switching the store off and replacing the key are not.
func TestDBAppStoresKeepTheKeyOfAStoreThatBillsSubscriptions(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "STRTNT000001", "store-a.example.com", "Store Tenant A")
	setAppIdentities(t, ctx, pg, tenant.ID)
	stores := newIntegrationAppStores(t, pg.DB)
	keyed := paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		AppStore: paymentsettings.AppStoreUpdate{
			Enabled:              true,
			IssuerID:             integrationIssuerID,
			KeyID:                integrationKeyID,
			PrivateKey:           appStorePrivateKeyPEM(t),
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     true,
			ServiceAccountKey:           googlePlayServiceAccountKey(t),
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}
	if _, err := stores.Update(ctx, tenant.ID, keyed); err != nil {
		t.Fatalf("Update: %v", err)
	}

	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{
		Published:           true,
		AppStoreProductID:   "plan_monthly",
		GooglePlayProductID: "plan_monthly",
	})
	reader := pg.SeedEndUser(t, tenant.ID, "STRREADER001", "reader@example.com", "Reader")
	other := pg.SeedEndUser(t, tenant.ID, "STRREADER002", "other@example.com", "Other Reader")
	appStoreSubscription := pg.SeedSubscription(t, tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{
		Status:              "active",
		Provider:            "app_store",
		StoreSubscriptionID: "2000000000000001",
		StoreProductID:      "plan_monthly",
	})
	googlePlaySubscription := pg.SeedSubscription(t, tenant.ID, other.ID, plan.ID, testutil.SubscriptionSeed{
		Status:              "past_due",
		Provider:            "google_play",
		StoreSubscriptionID: "play-token",
		StoreProductID:      "plan_monthly",
	})

	kept := paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		AppStore: paymentsettings.AppStoreUpdate{
			IssuerID:             integrationIssuerID,
			KeyID:                integrationKeyID,
			PrivateKeyUpdateMode: secretupdate.Unchanged,
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{ServiceAccountKeyUpdateMode: secretupdate.Unchanged},
	}
	if _, err := stores.Update(ctx, tenant.ID, kept); err != nil {
		t.Fatalf("Update switching both stores off: %v", err)
	}
	replaced := keyed
	replaced.AppStore.Enabled, replaced.GooglePlay.Enabled = false, false
	replaced.AppStore.PrivateKey, replaced.GooglePlay.ServiceAccountKey = appStorePrivateKeyPEM(t), googlePlayServiceAccountKey(t)
	if _, err := stores.Update(ctx, tenant.ID, replaced); err != nil {
		t.Fatalf("Update replacing both keys: %v", err)
	}

	refusals := []struct {
		name  string
		input paymentsettings.StoreUpdateInput
		store string
	}{
		{"clearing the App Store key", withAppStore(kept, paymentsettings.AppStoreUpdate{IssuerID: integrationIssuerID, KeyID: integrationKeyID, PrivateKeyUpdateMode: secretupdate.Clear}), "app_store"},
		{"blanking the App Store key ID", withAppStore(kept, paymentsettings.AppStoreUpdate{IssuerID: integrationIssuerID, PrivateKeyUpdateMode: secretupdate.Unchanged}), "app_store"},
		{"clearing the Google Play key", withGooglePlay(kept, paymentsettings.GooglePlayUpdate{ServiceAccountKeyUpdateMode: secretupdate.Clear}), "google_play"},
	}
	for _, refusal := range refusals {
		_, err := stores.Update(ctx, tenant.ID, refusal.input)
		var outstanding *paymentsettings.StoreSubscriptionsOutstandingError
		if !errors.As(err, &outstanding) || outstanding.Store != refusal.store || outstanding.Subscriptions != 1 {
			t.Fatalf("Update %s = %v, want the %s store's one subscription outstanding", refusal.name, err, refusal.store)
		}
	}
	if _, err := stores.LoadAppStoreCredentials(ctx, tenant.ID); err != nil {
		t.Fatalf("LoadAppStoreCredentials after the refusals: %v", err)
	}
	if _, err := stores.LoadGooglePlayCredentials(ctx, tenant.ID); err != nil {
		t.Fatalf("LoadGooglePlayCredentials after the refusals: %v", err)
	}

	// Once neither store bills anything, the keys can go.
	for _, id := range []uuid.UUID{appStoreSubscription, googlePlaySubscription} {
		if _, err := pg.DB.ExecContext(ctx, "UPDATE subscriptions SET status = 'canceled' WHERE id = $1", id); err != nil {
			t.Fatalf("end subscription: %v", err)
		}
	}
	for _, refusal := range refusals {
		if _, err := stores.Update(ctx, tenant.ID, refusal.input); err != nil {
			t.Fatalf("Update %s once the subscription ended: %v", refusal.name, err)
		}
		if _, err := stores.Update(ctx, tenant.ID, replaced); err != nil {
			t.Fatalf("Update restoring both keys: %v", err)
		}
	}
}

func withAppStore(input paymentsettings.StoreUpdateInput, appStore paymentsettings.AppStoreUpdate) paymentsettings.StoreUpdateInput {
	input.AppStore = appStore
	return input
}

func withGooglePlay(input paymentsettings.StoreUpdateInput, googlePlay paymentsettings.GooglePlayUpdate) paymentsettings.StoreUpdateInput {
	input.GooglePlay = googlePlay
	return input
}
