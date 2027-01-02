package outbox_test

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// seriesBundlePurchase records a purchase of two more episodes of the series,
// sold in an order of their own rather than the one they were created in.
func (e purchaseReceiptEnv) seriesBundlePurchase(t *testing.T, ctx context.Context, checkoutID string) dbmodels.Purchase {
	t.Helper()

	third := e.pg.SeedEpisode(t, e.tenantID, e.seriesID, testutil.EpisodeSeed{
		PublicID: "OUTBOXPRE03", Title: "The Lamp Goes Out", OrderIndex: 3, Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	second := e.pg.SeedEpisode(t, e.tenantID, e.seriesID, testutil.EpisodeSeed{
		PublicID: "OUTBOXPRE02", Title: "The Storm", OrderIndex: 2, Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	e.pg.SeedEpisodeTranslation(t, e.tenantID, second.ID, "ja", "Arashi")
	bundleID, err := e.queries.CreateSeriesBundle(ctx, dbmodels.CreateSeriesBundleParams{
		ID:                 uuid.Must(uuid.NewV7()),
		TenantID:           e.tenantID,
		SeriesID:           e.seriesID,
		UserID:             e.readerID,
		IdempotencyKey:     checkoutID,
		Price:              600,
		ListPrices:         []int32{300, 300},
		Prices:             []int32{300, 300},
		ReadingPeriodHours: []int32{0, 0},
		EpisodeIds:         []uuid.UUID{second.ID, third.ID},
	})
	if err != nil {
		t.Fatalf("CreateSeriesBundle: %v", err)
	}
	purchase, err := e.queries.CreatePurchaseFromProviderSeriesBundleCheckout(ctx, dbmodels.CreatePurchaseFromProviderSeriesBundleCheckoutParams{
		ID:                 uuid.New(),
		TenantID:           e.tenantID,
		UserID:             e.readerID,
		SeriesBundleID:     bundleID,
		PriceAtPurchase:    600,
		Provider:           "stripe",
		ProviderCheckoutID: checkoutID,
		Currency:           "JPY",
	})
	if err != nil {
		t.Fatalf("CreatePurchaseFromProviderSeriesBundleCheckout: %v", err)
	}
	// What the reader paid for is named whether or not it is still published.
	if _, err := e.pg.DB.ExecContext(ctx, `UPDATE episode_listings SET status = 'draft', published_at = NULL WHERE episode_id = $1`, third.ID); err != nil {
		t.Fatalf("unpublish the third episode: %v", err)
	}
	return purchase
}

// assertNamesTheBundle checks that both parts of a mail name the episodes
// seriesBundlePurchase bought, in the series' order and the mail's language.
func assertNamesTheBundle(t *testing.T, text string, data map[string]any) {
	t.Helper()

	if want := "Remaining episodes: 2 episodes\nEpisode 2: The Storm\nEpisode 3: The Lamp Goes Out\n\n"; !strings.Contains(text, want) {
		t.Errorf("the mail does not carry %q:\n%s", want, text)
	}
	want := []any{
		map[string]any{"number": int64(2), "title": "The Storm"},
		map[string]any{"number": int64(3), "title": "The Lamp Goes Out"},
	}
	if !reflect.DeepEqual(data["series_bundle_episodes"], want) || data["series_bundle_episode_count"] != int64(2) {
		t.Errorf("episodes = %#v of %#v, want %#v of 2", data["series_bundle_episodes"], data["series_bundle_episode_count"], want)
	}
}
