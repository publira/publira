package publicapi

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// seriesRemainderEnv is a tenant selling a series of four published
// episodes, with a 10% bundle discount, to a signed-in reader who already
// holds the first: owned at 500, then 300, then 200 with a 48-hour reading
// period, and a free one.
type seriesRemainderEnv struct {
	pg        *testutil.PostgresEnv
	tenant    testutil.Tenant
	reader    testutil.TenantUser
	series    testutil.Series
	owned     testutil.Episode
	second    testutil.Episode
	lent      testutil.Episode
	free      testutil.Episode
	checkout  *capturingCheckoutProvider
	purchases publirav1connect.PurchaseServiceClient
	catalog   publirav1connect.CatalogServiceClient
	token     string
}

// newSeriesRemainderEnv answers the tenant under openReaderGuards, or under
// the guards a case about a limit passes.
func newSeriesRemainderEnv(t *testing.T, slug, domain string, guards ...readerGuards) seriesRemainderEnv {
	t.Helper()
	readers := openReaderGuards()
	if len(guards) > 0 {
		readers = guards[0]
	}
	pg := testutil.StartIsolatedPostgres(t)

	encryptor := newPublicTestEncryptor(t)
	tenant := pg.SeedTenant(t, slug, domain, "Remainder tenant")
	reader := pg.SeedEndUser(t, tenant.ID, slug+"BUY", strings.ToLower(slug)+"-buyer@example.com", "Remainder buyer")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Published: true})
	episode := func(publicID, title string, price int32) testutil.Episode {
		return pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:    publicID,
			Title:       title,
			Price:       price,
			Status:      testutil.EpisodeStatusPublished,
			PublishedAt: time.Now().Add(-time.Hour),
		})
	}
	owned := episode(slug[:4]+"EPISODE1", "Owned", 500)
	second := episode(slug[:4]+"EPISODE2", "Second", 300)
	lent := episode(slug[:4]+"EPISODE3", "Lent", 200)
	free := episode(slug[:4]+"EPISODE4", "Free", 0)
	pg.SeedPurchase(t, tenant.ID, reader.ID, owned.ID, 500)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE episode_listings
		SET reading_period_hours = 48
		WHERE episode_id = $1
	`, lent.ID); err != nil {
		t.Fatalf("give an episode a reading period: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE series_listings
		SET bundle_discount_percent = 10
		WHERE series_id = $1
	`, series.ID); err != nil {
		t.Fatalf("give the series a bundle discount: %v", err)
	}
	if _, err := paymentsettings.New(dbmodels.New(pg.DB), encryptor, providers.Registry(), nil, slog.Default()).UpsertProvider(ctx, tenant.ID, stripeSettings(testCheckoutSecretKey, testCheckoutWebhookSecret), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("upsert payment settings: %v", err)
	}

	db := pg.OpenPublicDB(t)
	checkout := newCapturingCheckoutProvider()
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readers, openMailGuard(), nil)
	server.paymentProviders = paymentprovider.NewRegistry(checkout)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	token, _, err := testutil.TokenManager().Issue(reader.PublicID, auth.AudiencePublic, tenant.ID.String(), reader.Role, reader.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}
	return seriesRemainderEnv{
		pg:        pg,
		tenant:    tenant,
		reader:    reader,
		series:    series,
		owned:     owned,
		second:    second,
		lent:      lent,
		free:      free,
		checkout:  checkout,
		purchases: publirav1connect.NewPurchaseServiceClient(connect.NewClient(transport)),
		catalog:   publirav1connect.NewCatalogServiceClient(connect.NewClient(transport)),
		token:     token,
	}
}

func (env seriesRemainderEnv) startRemainderCheckout(ctx context.Context, seriesID uuid.UUID) error {
	_, err := env.purchases.StartSeriesRemainderCheckout(testutil.WithBearer(ctx, env.token), &publirav1.StartSeriesRemainderCheckoutRequest{
		Tenant:   tenantContext(env.tenant),
		SeriesId: seriesID.String(),
	})
	return err
}

// bundles counts the series_bundles rows of every tenant, so a start that
// writes one under another tenant's ID shows up as well.
func (env seriesRemainderEnv) bundles(t *testing.T, ctx context.Context) int {
	t.Helper()
	var n int
	if err := env.pg.DB.QueryRowContext(ctx, `SELECT count(*) FROM series_bundles`).Scan(&n); err != nil {
		t.Fatalf("count series bundles: %v", err)
	}
	return n
}

// pay completes the checkout last started as Stripe reports a session of
// several line items with a coupon on it.
func (env seriesRemainderEnv) pay(t *testing.T, ctx context.Context, checkoutID string) {
	t.Helper()
	env.payWithProviderCode(t, ctx, checkoutID, "", env.checkout.input.Purchase.Price)
}

// payWithProviderCode completes the checkout last started as Stripe reports
// it once the reader entered promotionCode on its page, which left total to
// pay. An empty promotionCode is a session no code was entered on.
func (env seriesRemainderEnv) payWithProviderCode(t *testing.T, ctx context.Context, checkoutID, promotionCode string, total int32) {
	t.Helper()
	started := env.checkout.input
	lineItems := make([]map[string]any, 0, len(started.LineItems))
	subtotal := int32(0)
	for i, line := range started.LineItems {
		lineItems = append(lineItems, map[string]any{
			"id":           fmt.Sprintf("li_%s_%d", checkoutID, i),
			"object":       "item",
			"description":  line.Name,
			"amount_total": line.DiscountedPrice,
			"quantity":     1,
		})
		subtotal += line.Price
	}
	session := map[string]any{
		"id":              checkoutID,
		"object":          "checkout.session",
		"amount_subtotal": subtotal,
		"amount_total":    total,
		"total_details":   map[string]any{"amount_discount": subtotal - total},
		"line_items":      map[string]any{"object": "list", "data": lineItems},
		"currency":        strings.ToLower(started.Purchase.Currency),
		"payment_status":  "paid",
		"livemode":        true,
		"payment_intent":  "pi_" + checkoutID,
		"metadata":        stripetest.PurchaseMetadata(started.Purchase),
	}
	if promotionCode != "" {
		session["discounts"] = []map[string]any{{"coupon": "co_" + promotionCode, "promotion_code": promotionCode}}
	}
	payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.completed", session)
	if _, err := env.purchases.ProcessPaymentWebhook(ctx, stripeWebhookRequest(env.tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("ProcessPaymentWebhook(%s): %v", checkoutID, err)
	}
}

// A series sold without a bundle discount lets the reader enter a promotion
// code on Stripe's checkout page, as an episode's checkout does, and the code
// is borne by the tenant as it is there: the purchase records the bundle's
// price as its list price, and each episode's royalty part is its share of
// that price while its paid part is its share of what the reader paid.
func TestDBAProviderCodeOnTheRestOfASeriesKeepsTheRoyaltyOnTheBundlesPrice(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINPRO", "remainder-provider-code.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if _, err := env.pg.DB.ExecContext(ctx, `
		UPDATE series_listings
		SET bundle_discount_percent = NULL
		WHERE series_id = $1
	`, env.series.ID); err != nil {
		t.Fatalf("take the series' bundle discount away: %v", err)
	}
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	started := env.checkout.input
	if started.Purchase.Price != 500 || started.Discount != nil || started.DisallowProviderCodes {
		t.Fatalf("checkout = price %d, discount %+v, provider codes disallowed %t; want 500 open to a provider's code", started.Purchase.Price, started.Discount, started.DisallowProviderCodes)
	}

	env.payWithProviderCode(t, ctx, "cs_remainder_code", "promo_bundle", 350)

	var (
		purchaseID    uuid.UUID
		price         int32
		listPrice     sql.NullInt32
		promotionCode sql.NullString
	)
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT id, price_at_purchase, list_price, provider_promotion_code_id
		FROM purchases
		WHERE tenant_id = $1
			AND provider_checkout_id = 'cs_remainder_code'
	`, env.tenant.ID).Scan(&purchaseID, &price, &listPrice, &promotionCode); err != nil {
		t.Fatalf("read the purchase: %v", err)
	}
	if price != 350 || listPrice != (sql.NullInt32{Int32: 500, Valid: true}) || promotionCode.String != "promo_bundle" {
		t.Fatalf("purchase = %d paid, list price %v, code %v; want 350 paid of 500 with promo_bundle", price, listPrice, promotionCode)
	}

	rows, err := env.pg.DB.QueryContext(ctx, `
		SELECT episode_id, price, royalty_price
		FROM purchase_episode_parts
		WHERE tenant_id = $1
			AND purchase_id = $2
		ORDER BY royalty_price DESC
	`, env.tenant.ID, purchaseID)
	if err != nil {
		t.Fatalf("read the purchase's episode parts: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	type part struct {
		episodeID    uuid.UUID
		price        int32
		royaltyPrice int32
	}
	var parts []part
	for rows.Next() {
		var p part
		if err := rows.Scan(&p.episodeID, &p.price, &p.royaltyPrice); err != nil {
			t.Fatalf("scan an episode part: %v", err)
		}
		parts = append(parts, p)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the purchase's episode parts: %v", err)
	}
	want := []part{
		{episodeID: env.second.ID, price: 210, royaltyPrice: 300},
		{episodeID: env.lent.ID, price: 140, royaltyPrice: 200},
	}
	if fmt.Sprint(parts) != fmt.Sprint(want) {
		t.Fatalf("episode parts = %+v, want %+v", parts, want)
	}
}

// access answers the reader's access to each published episode of the
// series, by episode id, and the rest of the series it quotes.
func (env seriesRemainderEnv) access(t *testing.T, ctx context.Context) (map[uuid.UUID]publirav1.EpisodeAccess, *publirav1.SeriesRemainderOffer) {
	t.Helper()
	res, err := env.catalog.GetSeriesEpisodeAccess(testutil.WithBearer(ctx, env.token), &publirav1.GetSeriesEpisodeAccessRequest{
		Tenant:   tenantContext(env.tenant),
		SeriesId: env.series.ID.String(),
	})
	if err != nil {
		t.Fatalf("GetSeriesEpisodeAccess: %v", err)
	}
	access := make(map[uuid.UUID]publirav1.EpisodeAccess, len(res.Episodes))
	for _, episode := range res.Episodes {
		access[uuid.MustParse(episode.EpisodeId)] = episode.Access
	}
	return access, res.Remainder
}

// Buying the rest of a series sells every priced episode the reader does not
// hold, one line each, with the series' discount taken off the total; the
// payment is recorded once as a purchase of the bundle, which opens each of
// those episodes for as long as its own purchase would.
func TestDBBuyingTheRestOfASeriesOpensEveryEpisodeTheReaderDidNotHold(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINBUY", "remainder-buy.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	_, offer := env.access(t, ctx)
	if offer.GetEpisodeCount() != 2 || offer.GetListPrice() != 500 || offer.GetDiscountPercent() != 10 || offer.GetPrice() != 450 {
		t.Fatalf("offer = %+v, want 2 episodes at 500 less 10%%, 450", offer)
	}

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	started := env.checkout.input
	purchase := started.Purchase
	if purchase.SeriesBundleID == uuid.Nil || purchase.EpisodeID != uuid.Nil || purchase.VolumeID != uuid.Nil || purchase.Price != 450 || purchase.Kind != paymentprovider.KindPurchase || purchase.ReadingPeriodHours != 0 {
		t.Fatalf("checkout purchase = %+v, want a bundle at 450", purchase)
	}
	wantLines := []paymentprovider.LineItem{
		{Name: "Second", Price: 300, DiscountedPrice: 270},
		{Name: "Lent", Price: 200, DiscountedPrice: 180},
	}
	if fmt.Sprint(started.LineItems) != fmt.Sprint(wantLines) {
		t.Fatalf("line items = %+v, want %+v", started.LineItems, wantLines)
	}
	if started.Discount == nil || started.Discount.Amount != 50 || started.Discount.Name == "" {
		t.Fatalf("discount = %+v, want 50 off under a name", started.Discount)
	}
	success, err := url.Parse(started.SuccessURL)
	if err != nil {
		t.Fatalf("parse success URL: %v", err)
	}
	if success.Path != "/series/"+env.series.PublicID || success.Query().Get("remainder") != "1" || success.Query().Get("checkout") != "success" {
		t.Fatalf("success URL = %s, want the series page naming the rest of the series", started.SuccessURL)
	}
	if !strings.HasPrefix(started.IdempotencyKey, "series-remainder-checkout:") {
		t.Fatalf("idempotency key = %q, want one of a remainder checkout", started.IdempotencyKey)
	}

	// A retried request is the same checkout of the same bundle.
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout again: %v", err)
	}
	if env.checkout.input.IdempotencyKey != started.IdempotencyKey || env.checkout.input.Purchase.SeriesBundleID != purchase.SeriesBundleID {
		t.Fatalf("retry = (%q, %s), want (%q, %s)", env.checkout.input.IdempotencyKey, env.checkout.input.Purchase.SeriesBundleID, started.IdempotencyKey, purchase.SeriesBundleID)
	}
	var bundles, bundleEpisodes int
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT count(DISTINCT b.id), count(sbe.episode_id)
		FROM series_bundles b
			JOIN series_bundle_episodes sbe ON sbe.series_bundle_id = b.id
		WHERE b.tenant_id = $1
	`, env.tenant.ID).Scan(&bundles, &bundleEpisodes); err != nil {
		t.Fatalf("count bundles: %v", err)
	}
	if bundles != 1 || bundleEpisodes != 2 {
		t.Fatalf("bundles = %d holding %d episodes, want one holding 2", bundles, bundleEpisodes)
	}

	env.pay(t, ctx, "cs_remainder")
	// A redelivery of the same checkout records nothing more.
	env.pay(t, ctx, "cs_remainder")

	var (
		purchaseCount  int
		seriesBundleID uuid.NullUUID
		price          int32
		receipts       int
	)
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT count(*) OVER (), series_bundle_id, price_at_purchase
		FROM purchases
		WHERE tenant_id = $1
			AND provider_checkout_id IS NOT NULL
	`, env.tenant.ID).Scan(&purchaseCount, &seriesBundleID, &price); err != nil {
		t.Fatalf("read the purchase: %v", err)
	}
	requireUUIDv7RowIDs(t, env.pg.DB, "SELECT id FROM purchases WHERE tenant_id = $1 AND provider_checkout_id IS NOT NULL", env.tenant.ID)
	requireUUIDv7RowIDs(t, env.pg.DB, "SELECT id FROM series_bundles WHERE tenant_id = $1", env.tenant.ID)
	if purchaseCount != 1 || seriesBundleID.UUID != purchase.SeriesBundleID || price != 450 {
		t.Fatalf("purchases = %d, bundle %v at %d; want one purchase of the bundle at 450", purchaseCount, seriesBundleID, price)
	}
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT count(*)
		FROM outbox_events
		WHERE tenant_id = $1
			AND event_type = 'purchase_receipt'
	`, env.tenant.ID).Scan(&receipts); err != nil {
		t.Fatalf("count receipts: %v", err)
	}
	if receipts != 1 {
		t.Fatalf("receipts queued = %d, want 1", receipts)
	}

	access, offer := env.access(t, ctx)
	for _, episode := range []testutil.Episode{env.owned, env.second, env.lent} {
		if access[episode.ID] != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
			t.Fatalf("episode %s after the purchase = %s, want ENTITLED", episode.Title, access[episode.ID])
		}
	}
	if offer != nil {
		t.Fatalf("offer after buying the rest = %+v, want none", offer)
	}
	if err := env.startRemainderCheckout(ctx, env.series.ID); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("buying the rest again = %v, want already_exists", err)
	}
	if _, err := env.purchases.StartEpisodeCheckout(testutil.WithBearer(ctx, env.token), &publirav1.StartEpisodeCheckoutRequest{
		Tenant:    tenantContext(env.tenant),
		EpisodeId: env.second.ID.String(),
	}); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("buying an episode of the bought bundle = %v, want already_exists", err)
	}

	library, err := env.purchases.ListMyPurchases(testutil.WithBearer(ctx, env.token), &publirav1.ListMyPurchasesRequest{Tenant: tenantContext(env.tenant)})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	var bought *publirav1.MyPurchase
	for _, item := range library.Purchases {
		if item.GetSeriesBundle() != nil {
			bought = item
		}
	}
	if bought == nil || bought.Episode != nil || bought.Volume != nil {
		t.Fatalf("library = %v, want the bundle and no episode or volume on it", library.Purchases)
	}
	if bundle := bought.GetSeriesBundle(); bundle.Id != purchase.SeriesBundleID.String() || bundle.EpisodeCount != 2 || bundle.DiscountPercent != 10 {
		t.Fatalf("library bundle = %+v, want the 2 episodes bought at 10%% off", bundle)
	}
	if bought.GetSeries().GetId() != env.series.ID.String() || !bought.IsActive || bought.PriceAtPurchase != 450 || bought.ExpiresAt != "" || bought.Kind != publiratypesv1.PurchaseKind_PURCHASE_KIND_PURCHASE {
		t.Fatalf("library purchase = %+v, want an active purchase at 450 of the series, with no expiry of its own", bought)
	}

	// The episode whose own purchase had a reading period closes when it runs
	// out, and is the rest of the series once more; the other stays open.
	if _, err := env.pg.DB.ExecContext(ctx, `
		UPDATE purchases
		SET purchased_at = purchased_at - interval '49 hours'
		WHERE series_bundle_id = $1
	`, purchase.SeriesBundleID); err != nil {
		t.Fatalf("age the purchase: %v", err)
	}
	access, offer = env.access(t, ctx)
	if access[env.lent.ID] != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED || access[env.second.ID] != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
		t.Fatalf("after the reading period = lent %s, second %s; want LOCKED and ENTITLED", access[env.lent.ID], access[env.second.ID])
	}
	if offer.GetEpisodeCount() != 1 || offer.GetPrice() != 180 {
		t.Fatalf("offer after the reading period = %+v, want the lent episode at 180", offer)
	}

	// A refund in full takes back every episode the bundle opened.
	refund, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "charge.refunded", refundedCharge("pi_cs_remainder", 450, 450))
	if _, err := env.purchases.ProcessPaymentWebhook(ctx, stripeWebhookRequest(env.tenant.ID.String(), refund, signature)); err != nil {
		t.Fatalf("ProcessPaymentWebhook(refund): %v", err)
	}
	access, _ = env.access(t, ctx)
	if access[env.second.ID] != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED || access[env.owned.ID] != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
		t.Fatalf("after a full refund = second %s, owned %s; want LOCKED and ENTITLED", access[env.second.ID], access[env.owned.ID])
	}
}

// The library names the episodes a purchase of the rest of a series sold, in
// the order they were sold, titled in the reader's language, whether or not
// they are still published. It leaves out one the calling surface may not show,
// as it does a purchase of that episode alone.
func TestDBLibraryNamesTheEpisodesOfTheRestOfASeriesBought(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINNAM", "remainder-name.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	env.pay(t, ctx, "cs_remainder_names")
	env.pg.SeedEpisodeTranslation(t, env.tenant.ID, env.lent.ID, "en", "Lent in English")

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := env.pg.DB.ExecContext(ctx, query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	// titles answers the titles of the bundle's episodes, and checks that no
	// other purchase carries a bundle.
	titles := func(req *publirav1.ListMyPurchasesRequest) []string {
		t.Helper()
		req.Tenant = tenantContext(env.tenant)
		library, err := env.purchases.ListMyPurchases(testutil.WithBearer(ctx, env.token), req)
		if err != nil {
			t.Fatalf("ListMyPurchases: %v", err)
		}
		if len(library.Purchases) != 2 {
			t.Fatalf("library = %v, want the episode and the rest of the series", library.Purchases)
		}
		var named []string
		for _, item := range library.Purchases {
			if item.Episode != nil {
				if item.SeriesBundle != nil {
					t.Fatalf("purchase of an episode = %v, want no series bundle", item)
				}
				continue
			}
			if got := item.GetSeriesBundle().GetEpisodeCount(); got != 2 {
				t.Fatalf("episode_count = %d, want the 2 episodes sold", got)
			}
			for _, episode := range item.GetSeriesBundle().GetEpisodes() {
				want, orderIndex := env.second, int32(2)
				if episode.Id == env.lent.ID.String() {
					want, orderIndex = env.lent, 3
				}
				if episode.Id != want.ID.String() || episode.PublicId != want.PublicID || episode.OrderIndex != orderIndex || episode.Locale == "" {
					t.Fatalf("bundle episode = %v, want %+v at %d with the locale of its title", episode, want, orderIndex)
				}
				named = append(named, episode.Title)
			}
		}
		return named
	}

	if got, want := titles(&publirav1.ListMyPurchasesRequest{}), []string{"Second", "Lent"}; !slices.Equal(got, want) {
		t.Fatalf("episodes in the default locale = %q, want %q", got, want)
	}
	if got, want := titles(&publirav1.ListMyPurchasesRequest{Locale: "en"}), []string{"Second", "Lent in English"}; !slices.Equal(got, want) {
		t.Fatalf("episodes in en = %q, want %q", got, want)
	}

	exec(`UPDATE episode_listings SET status = 'draft', published_at = NULL WHERE episode_id = $1`, env.second.ID)
	if got, want := titles(&publirav1.ListMyPurchasesRequest{}), []string{"Second", "Lent"}; !slices.Equal(got, want) {
		t.Fatalf("episodes after one was unpublished = %q, want %q", got, want)
	}

	exec(`UPDATE episodes SET availability = 'web' WHERE id = $1`, env.lent.ID)
	if got, want := titles(&publirav1.ListMyPurchasesRequest{Surface: publiratypesv1.ClientSurface_CLIENT_SURFACE_APP}), []string{"Second"}; !slices.Equal(got, want) {
		t.Fatalf("episodes in the app = %q, want %q without the one only the site shows", got, want)
	}
	if got, want := titles(&publirav1.ListMyPurchasesRequest{Surface: publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB}), []string{"Second", "Lent"}; !slices.Equal(got, want) {
		t.Fatalf("episodes on the site = %q, want %q", got, want)
	}
}

// An episode under an open campaign counts at its campaign price, in the quote
// and the checkout alike, before the bundle discount is taken off, so the rest
// of a series never costs more than its episodes bought one by one. A
// campaign not open yet counts for nothing, and one that ends moves the next
// checkout onto a bundle of its own at the regular price.
func TestDBTheRestOfASeriesSellsAnEpisodeAtItsOpenCampaignPrice(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINCMP", "remainder-campaign.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	now := time.Now()
	campaignID := env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.second.ID, 100, now.Add(-time.Hour), now.Add(time.Hour))
	env.pg.SeedEpisodeCampaignPrice(t, env.tenant.ID, env.lent.ID, 50, now.Add(time.Hour), now.Add(2*time.Hour))

	_, offer := env.access(t, ctx)
	if offer.GetEpisodeCount() != 2 || offer.GetListPrice() != 300 || offer.GetDiscountPercent() != 10 || offer.GetPrice() != 270 {
		t.Fatalf("offer = %+v, want 2 episodes at 100 and 200 less 10%%, 270", offer)
	}

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	started := env.checkout.input
	if started.Purchase.Price != offer.GetPrice() {
		t.Fatalf("checkout price = %d, want the %d quoted", started.Purchase.Price, offer.GetPrice())
	}
	wantLines := []paymentprovider.LineItem{
		{Name: "Second", Price: 100, DiscountedPrice: 90},
		{Name: "Lent", Price: 200, DiscountedPrice: 180},
	}
	if fmt.Sprint(started.LineItems) != fmt.Sprint(wantLines) {
		t.Fatalf("line items = %+v, want %+v", started.LineItems, wantLines)
	}
	if started.Discount == nil || started.Discount.Amount != 30 {
		t.Fatalf("discount = %+v, want 30 off", started.Discount)
	}
	var listPrice, price int32
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT list_price, price
		FROM series_bundle_episodes
		WHERE series_bundle_id = $1
			AND episode_id = $2
	`, started.Purchase.SeriesBundleID, env.second.ID).Scan(&listPrice, &price); err != nil {
		t.Fatalf("read the bundled campaign episode: %v", err)
	}
	if listPrice != 100 || price != 90 {
		t.Fatalf("bundled campaign episode = list %d, price %d; want list 100, price 90", listPrice, price)
	}

	if _, err := env.pg.DB.ExecContext(ctx, `
		UPDATE episode_campaign_prices
		SET starts_at = $2,
			ends_at = $3
		WHERE id = $1
	`, campaignID, now.Add(-2*time.Hour), now.Add(-time.Minute)); err != nil {
		t.Fatalf("end the campaign: %v", err)
	}
	if _, offer := env.access(t, ctx); offer.GetListPrice() != 500 || offer.GetPrice() != 450 {
		t.Fatalf("offer after the campaign = %+v, want 500 less 10%%, 450", offer)
	}
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout after the campaign: %v", err)
	}
	next := env.checkout.input
	if next.Purchase.Price != 450 || next.IdempotencyKey == started.IdempotencyKey || next.Purchase.SeriesBundleID == started.Purchase.SeriesBundleID {
		t.Fatalf("checkout after the campaign = %d under %q for bundle %s, want a bundle of its own at 450", next.Purchase.Price, next.IdempotencyKey, next.Purchase.SeriesBundleID)
	}
}

// The rest of a series is no sale when the reader cannot see the series, when
// nothing is left to sell, when more is left than one checkout lists, or when
// the reader is credited on part of it.
func TestDBStartSeriesRemainderCheckoutRefusesWhatItCannotSell(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINNOT", "remainder-not.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	// Each series the reader cannot see has a priced episode left to sell, so
	// only the series' own visibility stands between it and a bundle.
	other := env.pg.SeedTenant(t, "REMAINOTHER", "remainder-other.example.com", "Other tenant")
	otherSeries := env.pg.SeedSeries(t, other.ID, testutil.SeriesSeed{PublicID: "REMAINOTHRSR", Published: true})
	env.pg.SeedEpisode(t, other.ID, otherSeries.ID, testutil.EpisodeSeed{
		PublicID:    "REMAINOTHR01",
		Title:       "Another tenant's",
		Price:       300,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})
	hidden := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "REMAINHIDESR"})
	env.pg.SeedEpisode(t, env.tenant.ID, hidden.ID, testutil.EpisodeSeed{
		PublicID:    "REMAINHIDE01",
		Title:       "Hidden",
		Price:       300,
		Status:      testutil.EpisodeStatusPublished,
		PublishedAt: time.Now().Add(-time.Hour),
	})
	for _, unseen := range []struct {
		name string
		id   uuid.UUID
	}{
		{"a series no tenant holds", uuid.Must(uuid.NewV7())},
		{"another tenant's published series", otherSeries.ID},
		{"an unpublished series of the reader's tenant", hidden.ID},
	} {
		before := env.bundles(t, ctx)
		if err := env.startRemainderCheckout(ctx, unseen.id); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("%s = %v, want not_found", unseen.name, err)
		}
		if after := env.bundles(t, ctx); after != before {
			t.Fatalf("%s left %d series bundles, want %d", unseen.name, after, before)
		}
	}
	if env.checkout.input.IdempotencyKey != "" {
		t.Fatalf("a series the reader cannot see asked the provider for %q", env.checkout.input.IdempotencyKey)
	}

	freeSeries := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "REMAINFREESR", Published: true})
	env.pg.SeedEpisode(t, env.tenant.ID, freeSeries.ID, testutil.EpisodeSeed{
		PublicID: "REMAINFREE01",
		Title:    "Free for all",
		Status:   testutil.EpisodeStatusPublished,
	})
	if err := env.startRemainderCheckout(ctx, freeSeries.ID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a series of free episodes = %v, want failed_precondition", err)
	}

	creator := env.pg.SeedCreator(t, env.tenant.ID, testutil.CreatorSeed{PublicID: "REMAINCRED01", Name: "Credited"})
	env.pg.SeedEpisodeCreator(t, env.tenant.ID, env.lent.ID, creator.ID, "")
	env.pg.SeedCreatorAccount(t, env.tenant.ID, creator.ID, env.reader.ID)
	if err := env.startRemainderCheckout(ctx, env.series.ID); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("a reader credited on part of the rest = %v, want permission_denied", err)
	}
	if _, offer := env.access(t, ctx); offer != nil {
		t.Fatalf("offer to a credited reader = %+v, want none", offer)
	}

	long := env.pg.SeedSeries(t, env.tenant.ID, testutil.SeriesSeed{PublicID: "REMAINLONGSR", Published: true})
	for i := range maxSeriesRemainderEpisodes + 1 {
		env.pg.SeedEpisode(t, env.tenant.ID, long.ID, testutil.EpisodeSeed{
			PublicID: fmt.Sprintf("REMAINLONG%02X", i),
			Title:    fmt.Sprintf("Episode %d", i+1),
			Price:    100,
			Status:   testutil.EpisodeStatusPublished,
		})
	}
	if err := env.startRemainderCheckout(ctx, long.ID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("a series with more left than one checkout lists = %v, want failed_precondition", err)
	}
}

// A remainder checkout that expires unpaid moves the reader's next attempt
// onto a checkout of its own.
func TestDBAnExpiredRemainderCheckoutMovesTheNextAttemptOn(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINEXP", "remainder-expired.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	first := env.checkout.input
	payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.expired", map[string]any{
		"id":       "cs_remainder_expired",
		"object":   "checkout.session",
		"currency": strings.ToLower(first.Purchase.Currency),
		"metadata": stripetest.PurchaseMetadata(first.Purchase),
	})
	if _, err := env.purchases.ProcessPaymentWebhook(ctx, stripeWebhookRequest(env.tenant.ID.String(), payload, signature)); err != nil {
		t.Fatalf("ProcessPaymentWebhook(expired): %v", err)
	}
	var recorded string
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT expired_provider_checkout_id
		FROM series_bundles
		WHERE tenant_id = $1
			AND id = $2
	`, env.tenant.ID, first.Purchase.SeriesBundleID).Scan(&recorded); err != nil {
		t.Fatalf("read the expired checkout: %v", err)
	}
	if recorded != "cs_remainder_expired" {
		t.Fatalf("expired checkout = %q, want cs_remainder_expired", recorded)
	}
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout after the expiry: %v", err)
	}
	next := env.checkout.input
	if next.IdempotencyKey == first.IdempotencyKey || next.Purchase.SeriesBundleID == first.Purchase.SeriesBundleID {
		t.Fatalf("the attempt after an expiry reuses the key %q or the bundle %s", first.IdempotencyKey, first.Purchase.SeriesBundleID)
	}

	// The second checkout expires too, and then the provider delivers the
	// first one's expiry again. The redelivery must not make the first the
	// latest, which would key the next attempt as the expired second one.
	expire := func(id string, purchase paymentprovider.Purchase) {
		t.Helper()
		payload, signature := stripetest.SignedEvent(t, testCheckoutWebhookSecret, "checkout.session.expired", map[string]any{
			"id":       id,
			"object":   "checkout.session",
			"currency": strings.ToLower(purchase.Currency),
			"metadata": stripetest.PurchaseMetadata(purchase),
		})
		if _, err := env.purchases.ProcessPaymentWebhook(ctx, stripeWebhookRequest(env.tenant.ID.String(), payload, signature)); err != nil {
			t.Fatalf("ProcessPaymentWebhook(expired %s): %v", id, err)
		}
	}
	expire("cs_remainder_expired_again", next.Purchase)
	expire("cs_remainder_expired", first.Purchase)
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout after the redelivery: %v", err)
	}
	third := env.checkout.input
	if third.IdempotencyKey == next.IdempotencyKey || third.Purchase.SeriesBundleID == next.Purchase.SeriesBundleID {
		t.Fatalf("the attempt after a redelivered expiry reuses the expired key %q or the bundle %s", next.IdempotencyKey, next.Purchase.SeriesBundleID)
	}
}

// A checkout started again after an editor changed what one of its episodes
// opens for is a checkout of its own, whose bundle records the new period:
// the request alone names the lines by title and price, which the change
// leaves as they were.
func TestDBARemainderCheckoutStartedAfterAPeriodChangeIsANewOne(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINPER", "remainder-period.example.com")
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	first := env.checkout.input
	if _, err := env.pg.DB.ExecContext(ctx, `
		UPDATE episode_listings
		SET reading_period_hours = 72
		WHERE episode_id = $1
	`, env.lent.ID); err != nil {
		t.Fatalf("change the reading period: %v", err)
	}
	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout after the change: %v", err)
	}
	next := env.checkout.input
	if next.IdempotencyKey == first.IdempotencyKey || next.Purchase.SeriesBundleID == first.Purchase.SeriesBundleID {
		t.Fatalf("the checkout after the change reuses the key %q or the bundle %s", first.IdempotencyKey, first.Purchase.SeriesBundleID)
	}
	var hours int32
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT reading_period_hours
		FROM series_bundle_episodes
		WHERE series_bundle_id = $1
			AND episode_id = $2
	`, next.Purchase.SeriesBundleID, env.lent.ID).Scan(&hours); err != nil {
		t.Fatalf("read the new bundle's period: %v", err)
	}
	if hours != 72 {
		t.Fatalf("new bundle's period = %d, want 72", hours)
	}
}

// Starting a checkout of the rest of a series spends the reader's allowance
// before anything is written or asked of the provider.
func TestDBStartSeriesRemainderCheckoutSpendsTheReadersAllowance(t *testing.T) {
	t.Parallel()

	env := newSeriesRemainderEnv(t, "REMAINLIM", "remainder-limit.example.com", guardsWith(func(policy *platformpolicy.Policy) {
		policy.SeriesRemainderCheckout = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if err := env.startRemainderCheckout(ctx, env.series.ID); err != nil {
		t.Fatalf("StartSeriesRemainderCheckout: %v", err)
	}
	started := env.checkout.input
	env.checkout.input = paymentprovider.CheckoutRequest{}
	before := env.bundles(t, ctx)
	if err := env.startRemainderCheckout(ctx, env.series.ID); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a second start over the limit = %v, want resource_exhausted", err)
	}
	if after := env.bundles(t, ctx); after != before {
		t.Fatalf("the refused start left %d series bundles, want %d", after, before)
	}
	if env.checkout.input.IdempotencyKey != "" {
		t.Fatalf("the refused start asked the provider for %q", env.checkout.input.IdempotencyKey)
	}
	if started.IdempotencyKey == "" {
		t.Fatal("the first start asked the provider for nothing")
	}
}
