package paymentreconciliation_test

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googleplay/googleplaytest"
	"github.com/publira/publira/server/internal/paymentreconciliation"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

// A tip is looked up on Google Play as the tip product it was sold as, not
// as the episode product of the same price, which Google Play would refuse
// as a token of another product: the tip and an episode bought at the same
// price both match their purchases.
func TestDBReconciliationLooksAGooglePlayTipUpAsItsTipProduct(t *testing.T) {
	t.Parallel()
	const pkg = "com.example.reader"
	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	tenant := pg.SeedTenant(t, "RECONPLAY001", "reconcile-play.example.com", "Reconcile Play")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, android_application_id, android_sha256_cert_fingerprints)
		VALUES ($1, $2, ARRAY[$3])
	`, tenant.ID, pkg, strings.Repeat("AB:", 31)+"AB"); err != nil {
		t.Fatalf("set app identity: %v", err)
	}
	if _, err := paymentsettings.NewAppStores(dbmodels.New(pg.DB), encryptor).Update(ctx, tenant.ID, paymentsettings.StoreUpdateInput{
		Route: paymentsettings.RouteExternalCheckout,
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     true,
			ServiceAccountKey:           testutil.ServiceAccountJSON(t, "reader-app", "publira@reader-app.iam.gserviceaccount.com"),
			ServiceAccountKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("save google play settings: %v", err)
	}
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "RECPLSER"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "RECPLEP1", Price: 300})
	reader := pg.SeedEndUser(t, tenant.ID, "RECPLUSR", "reader@reconcile-play.example.com", "Reader")

	march := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	purchasedAt := march.Add(9 * 24 * time.Hour)
	play := googleplaytest.NewServer(t)
	for _, p := range []struct{ kind, productID, token string }{
		{kind: "tip", productID: "tip_300", token: "tip-token"},
		{kind: "purchase", productID: "episode_300", token: "episode-token"},
	} {
		play.Put(t, pkg, p.productID, p.token, googleplaytest.Purchased, "")
		play.PutOrder(t, pkg, p.productID, p.token, purchasedAt, "JPY", 0, 300, 0, "PROCESSED")
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, kind, price_at_purchase, currency, purchased_at, store, store_transaction_id)
			VALUES ($1, $2, $3, $4, $5, 300, 'JPY', $6, 'google_play', $7)
		`, uuid.New(), tenant.ID, reader.ID, episode.ID, p.kind, purchasedAt, p.token); err != nil {
			t.Fatalf("insert %s purchase: %v", p.kind, err)
		}
	}

	runID := uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO payment_reconciliations (id, tenant_id, store, start_date, end_date, time_zone, starts_at, ends_at)
		VALUES ($1, $2, 'google_play', $3, $4, 'UTC', $5, $6)
	`, runID, tenant.ID, march, march.AddDate(0, 1, -1), march, march.AddDate(0, 1, 0)); err != nil {
		t.Fatalf("insert reconciliation: %v", err)
	}

	summary, err := paymentreconciliation.RunPending(ctx, paymentreconciliation.Deps{
		DB:         pg.OpenContentStatsDB(t),
		Secrets:    encryptor,
		GooglePlay: play.Client(),
		Logger:     slog.New(slog.DiscardHandler),
		Now:        func() time.Time { return march.Add(20 * 24 * time.Hour) },
	})
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary.Succeeded != 1 || summary.Failed != 0 {
		t.Fatalf("summary = %+v, want the run to succeed", summary)
	}
	run, err := dbmodels.New(pg.DB).GetPaymentReconciliation(ctx, dbmodels.GetPaymentReconciliationParams{TenantID: tenant.ID, ID: runID})
	if err != nil {
		t.Fatalf("get reconciliation: %v", err)
	}
	if run.RecordCount.Int32 != 2 || run.PurchaseCount.Int32 != 2 || run.MatchedCount.Int32 != 2 || run.FindingCount.Int32 != 0 {
		t.Fatalf("run = %+v, want the tip and the episode purchase matched with no finding", run)
	}
}
