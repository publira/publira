package maintenance

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

func newVoidedSyncEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{3}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

// seedPlayTenant stores a Google Play store for a tenant whose Android app is
// packageName, and one Play purchase of a paid episode bought with token.
func seedPlayTenant(t *testing.T, pg *testutil.PostgresEnv, encryptor *secretcrypto.Manager, publicID, packageName, token string, enabled bool) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	tenant := pg.SeedTenant(t, publicID, strings.ToLower(publicID)+".example.com", publicID)
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, android_application_id, android_sha256_cert_fingerprints)
		VALUES ($1, $2, ARRAY[$3])
	`, tenant.ID, packageName, strings.Repeat("AB:", 31)+"AB"); err != nil {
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
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: publicID[:8] + "SER1"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: publicID[:8] + "EP01", Price: 300})
	reader := pg.SeedEndUser(t, tenant.ID, publicID[:8]+"USR1", "reader@"+strings.ToLower(publicID)+".example.com", "Reader")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, store, store_transaction_id, currency)
		VALUES ($1, $2, $3, $4, 300, 'google_play', $5, 'JPY')
	`, uuid.New(), tenant.ID, reader.ID, episode.ID, token); err != nil {
		t.Fatalf("insert play purchase: %v", err)
	}
	return tenant.ID
}

func refundedAt(t *testing.T, db *sql.DB, tenantID uuid.UUID, token string) sql.NullTime {
	t.Helper()
	var at sql.NullTime
	var amount sql.NullInt32
	if err := db.QueryRowContext(context.Background(),
		"SELECT refunded_at, refunded_amount FROM purchases WHERE tenant_id = $1 AND store = 'google_play' AND store_transaction_id = $2",
		tenantID, token,
	).Scan(&at, &amount); err != nil {
		t.Fatalf("read purchase: %v", err)
	}
	if at.Valid && amount.Int32 != 300 {
		t.Fatalf("refunded_amount = %v, want the whole price", amount)
	}
	return at
}

// A voided purchase is taken back on the tenant it belongs to, a store the
// tenant switched off included, a voided token with no purchase yet is held
// for the confirmation that records it, and a second pass over the same
// window changes nothing.
func TestDBGooglePlayVoidedPurchaseSyncTakesBackRefundedPurchases(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newVoidedSyncEncryptor(t)
	now := time.Now()

	selling := seedPlayTenant(t, pg, encryptor, "PLAYSELLING1", "com.example.selling", "voided-token", true)
	kept := seedPlayTenant(t, pg, encryptor, "PLAYKEPTBUY1", "com.example.kept", "kept-token", true)
	off := seedPlayTenant(t, pg, encryptor, "PLAYOFFSTOR1", "com.example.off", "off-token", false)
	keyless := seedPlayTenant(t, pg, encryptor, "PLAYNOKEYST1", "com.example.keyless", "keyless-token", false)
	if _, err := paymentsettings.NewAppStores(dbmodels.New(pg.DB), encryptor).Update(context.Background(), keyless, paymentsettings.StoreUpdateInput{
		Route:      paymentsettings.RouteExternalCheckout,
		GooglePlay: paymentsettings.GooglePlayUpdate{ServiceAccountKeyUpdateMode: secretupdate.Clear},
	}); err != nil {
		t.Fatalf("remove the google play key: %v", err)
	}

	play := googleplaytest.NewServer(t)
	play.Void(t, "com.example.selling", "voided-token", now.Add(-2*time.Hour))
	play.Void(t, "com.example.selling", "unconfirmed-token", now.Add(-time.Hour))
	play.Void(t, "com.example.off", "off-token", now.Add(-time.Hour))
	play.Void(t, "com.example.keyless", "keyless-token", now.Add(-time.Hour))

	deps := Deps{DB: pg.OpenContentStatsDB(t), Secrets: encryptor, GooglePlay: play.Client(), Logger: discardLogger()}
	for range 2 {
		if err := (GooglePlayVoidedPurchaseSync{}).run(context.Background(), deps, now); err != nil {
			t.Fatalf("run: %v", err)
		}
	}

	if !refundedAt(t, pg.DB, selling, "voided-token").Valid {
		t.Fatal("the voided purchase is not refunded")
	}
	if refundedAt(t, pg.DB, kept, "kept-token").Valid {
		t.Fatal("a purchase Google Play did not void is refunded")
	}
	// What a store sold is refunded through it after it is switched off, and
	// a store with no key has nothing to read through.
	if !refundedAt(t, pg.DB, off, "off-token").Valid {
		t.Fatal("a tenant with Google Play off did not have its voided purchase refunded")
	}
	if refundedAt(t, pg.DB, keyless, "keyless-token").Valid {
		t.Fatal("a tenant with no Google Play key had its purchase refunded")
	}
	var held int
	if err := pg.DB.QueryRowContext(context.Background(),
		"SELECT count(*) FROM unapplied_store_refunds WHERE tenant_id = $1 AND store = 'google_play' AND store_transaction_id = 'unconfirmed-token'", selling,
	).Scan(&held); err != nil {
		t.Fatalf("count held refunds: %v", err)
	}
	if held != 1 {
		t.Fatalf("held refunds = %d, want 1", held)
	}
	// Each pass reads the thirty days the API keeps, and no further.
	since := play.VoidedRequests[0].Get("startTime")
	if want := now.Add(-30*24*time.Hour + voidedPurchaseWindowMargin).UnixMilli(); since != strconv.FormatInt(want, 10) {
		t.Fatalf("startTime = %s, want %d", since, want)
	}
}

// failingVoidedReads is a GooglePlayReader that answers err for the voided
// purchases of packageName and reads every other app's.
type failingVoidedReads struct {
	GooglePlayReader
	packageName string
	err         error
}

func (r failingVoidedReads) ListVoidedPurchases(ctx context.Context, serviceAccountKey []byte, packageName string, since, until time.Time) ([]googleplay.VoidedPurchase, error) {
	if packageName == r.packageName {
		return nil, r.err
	}
	return r.GooglePlayReader.ListVoidedPurchases(ctx, serviceAccountKey, packageName, since, until)
}

// A tenant whose voided purchases Google Play refuses to list, and one whose
// key no longer opens, each fail alone: the tenants on either side of them have
// their refunds taken, and the pass reports both failures.
func TestDBGooglePlayVoidedPurchaseSyncCarriesOnPastATenantThatFails(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newVoidedSyncEncryptor(t)
	lostKey, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{4}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	now := time.Now()

	before := seedPlayTenant(t, pg, encryptor, "PLAYBFORTEN1", "com.example.before", "before-token", true)
	refused := seedPlayTenant(t, pg, encryptor, "PLAYREFUSED1", "com.example.refused", "refused-token", true)
	sealed := seedPlayTenant(t, pg, lostKey, "PLAYSEALEDT1", "com.example.sealed", "sealed-token", true)
	after := seedPlayTenant(t, pg, encryptor, "PLAYAFTRTEN1", "com.example.after", "after-token", true)

	play := googleplaytest.NewServer(t)
	play.Void(t, "com.example.before", "before-token", now.Add(-time.Hour))
	play.Void(t, "com.example.refused", "refused-token", now.Add(-time.Hour))
	play.Void(t, "com.example.sealed", "sealed-token", now.Add(-time.Hour))
	play.Void(t, "com.example.after", "after-token", now.Add(-time.Hour))

	errRefused := errors.New("the app is not this account's")
	deps := Deps{
		DB:         pg.OpenContentStatsDB(t),
		Secrets:    encryptor,
		GooglePlay: failingVoidedReads{GooglePlayReader: play.Client(), packageName: "com.example.refused", err: errRefused},
		Logger:     discardLogger(),
	}
	err = GooglePlayVoidedPurchaseSync{}.run(context.Background(), deps, now)
	if !errors.Is(err, errRefused) {
		t.Fatalf("run error = %v, want %v", err, errRefused)
	}
	for _, want := range []string{
		"tenant " + refused.String() + ": list voided purchases: ",
		"tenant " + sealed.String() + ": load google play credentials: ",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("run error = %q, want it to report %q", err, want)
		}
	}

	if !refundedAt(t, pg.DB, before, "before-token").Valid {
		t.Fatal("the tenant before the failures did not have its voided purchase refunded")
	}
	if !refundedAt(t, pg.DB, after, "after-token").Valid {
		t.Fatal("the tenant after the failures did not have its voided purchase refunded")
	}
	if refundedAt(t, pg.DB, refused, "refused-token").Valid {
		t.Fatal("a tenant whose voided purchases were not listed had its purchase refunded")
	}
	if refundedAt(t, pg.DB, sealed, "sealed-token").Valid {
		t.Fatal("a tenant whose key does not open had its purchase refunded")
	}
}
