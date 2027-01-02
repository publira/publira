package payjp_test

import (
	"errors"
	"net/url"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/payjp/payjptest"
)

const (
	testSecretKey    = "sk_test_ProviderTestAAAA"
	testWebhookToken = "whook_ProviderTestAAAA"
)

var testCredentials = paymentprovider.Credentials{
	payjp.FieldSecretKey:    testSecretKey,
	payjp.FieldWebhookToken: testWebhookToken,
}

func testPurchase() paymentprovider.Purchase {
	return paymentprovider.Purchase{
		TenantID:           uuid.New(),
		ReaderID:           uuid.New(),
		EpisodeID:          uuid.New(),
		Kind:               paymentprovider.KindPurchase,
		Price:              500,
		Currency:           "JPY",
		ReadingPeriodHours: 72,
	}
}

func TestStartCheckoutAsksForACardPaymentWithThreeDSecure(t *testing.T) {
	api := payjptest.NewAPI(t)
	purchase := testPurchase()
	checkoutURL, err := payjp.New(payjp.WithBaseURL(api.URL())).StartCheckout(t.Context(), testCredentials, paymentprovider.CheckoutRequest{
		Purchase:       purchase,
		LineItemName:   "Episode 1",
		SuccessURL:     "https://store.example/series/SR01/episodes/EP01?checkout=success",
		CancelURL:      "https://store.example/series/SR01/episodes/EP01?checkout=cancelled",
		IdempotencyKey: "episode-checkout:key",
	})
	if err != nil {
		t.Fatalf("StartCheckout: %v", err)
	}
	if checkoutURL != "https://checkout.pay.jp/c/cs_fake0001" {
		t.Fatalf("url = %q, want the Checkout Session's", checkoutURL)
	}

	sessions := api.CheckoutSessions()
	if len(sessions) != 1 {
		t.Fatalf("checkout sessions = %d, want 1", len(sessions))
	}
	session := sessions[0]
	if session.SecretKey != testSecretKey || session.IdempotencyKey != "episode-checkout:key" {
		t.Fatalf("request key = %q, idempotency key = %q", session.SecretKey, session.IdempotencyKey)
	}
	body := session.Body
	if body["mode"] != "payment" || body["cancel_url"] != "https://store.example/series/SR01/episodes/EP01?checkout=cancelled" {
		t.Fatalf("session = %v, want a payment returning to the episode", body)
	}
	successURL, err := url.Parse(body["success_url"].(string))
	if err != nil {
		t.Fatalf("success_url: %v", err)
	}
	if successURL.Path != "/series/SR01/episodes/EP01" || successURL.Query().Get("checkout") != "success" || successURL.Query().Get("session_id") == "" {
		t.Fatalf("success_url = %s, want the episode with checkout=success and a session_id", successURL)
	}
	if methods, _ := body["payment_method_types"].([]any); len(methods) != 1 || methods[0] != "card" {
		t.Fatalf("payment_method_types = %v, want card alone", body["payment_method_types"])
	}
	options, _ := body["payment_method_options"].(map[string]any)
	card, _ := options["card"].(map[string]any)
	if card["request_three_d_secure"] != "any" {
		t.Fatalf("payment_method_options = %v, want 3-D Secure required", body["payment_method_options"])
	}
	items, _ := body["line_items"].([]any)
	if len(items) != 1 {
		t.Fatalf("line_items = %v, want one", body["line_items"])
	}
	item, _ := items[0].(map[string]any)
	price, _ := item["price_data"].(map[string]any)
	product, _ := price["product_data"].(map[string]any)
	if item["quantity"] != float64(1) || price["unit_amount"] != float64(500) || price["currency"] != "jpy" || product["name"] != "Episode 1" {
		t.Fatalf("line item = %v, want one Episode 1 at 500 yen", item)
	}
	metadata, _ := body["metadata"].(map[string]any)
	for key, want := range payjptest.PurchaseMetadata(purchase) {
		if metadata[key] != want {
			t.Fatalf("metadata[%s] = %v, want %v", key, metadata[key], want)
		}
	}
}

// A checkout the tenant's own promotion code discounted charges the
// discounted price and carries the price before it and the code to the
// notification.
func TestStartCheckoutDiscountedByTheTenantsCodeChargesTheDiscountedPrice(t *testing.T) {
	api := payjptest.NewAPI(t)
	purchase := testPurchase()
	purchase.Price = 400
	purchase.ListPrice = 500
	purchase.PromotionCodeID = uuid.New()
	if _, err := payjp.New(payjp.WithBaseURL(api.URL())).StartCheckout(t.Context(), testCredentials, paymentprovider.CheckoutRequest{
		Purchase:              purchase,
		LineItemName:          "Episode 1",
		SuccessURL:            "https://store.example/series/SR01/episodes/EP01?checkout=success",
		CancelURL:             "https://store.example/series/SR01/episodes/EP01?checkout=cancelled",
		IdempotencyKey:        "episode-checkout:discounted",
		DisallowProviderCodes: true,
	}); err != nil {
		t.Fatalf("StartCheckout: %v", err)
	}
	body := api.CheckoutSessions()[0].Body
	items, _ := body["line_items"].([]any)
	item, _ := items[0].(map[string]any)
	price, _ := item["price_data"].(map[string]any)
	if len(items) != 1 || price["unit_amount"] != float64(400) {
		t.Fatalf("line_items = %v, want one at the discounted 400", body["line_items"])
	}
	metadata, _ := body["metadata"].(map[string]any)
	for key, want := range map[string]string{
		"price":             "400",
		"list_price":        "500",
		"promotion_code_id": purchase.PromotionCodeID.String(),
	} {
		if metadata[key] != want {
			t.Fatalf("metadata[%s] = %v, want %v", key, metadata[key], want)
		}
	}
}

// PAY.JP Checkout takes no discount, so a checkout of the rest of a series
// charges each line the part of the discounted price it accounts for.
func TestStartCheckoutChargesEachLineItsPartOfTheDiscountedPrice(t *testing.T) {
	api := payjptest.NewAPI(t)
	purchase := testPurchase()
	purchase.EpisodeID = uuid.Nil
	purchase.SeriesBundleID = uuid.New()
	purchase.Price = 450
	purchase.ReadingPeriodHours = 0
	if _, err := payjp.New(payjp.WithBaseURL(api.URL())).StartCheckout(t.Context(), testCredentials, paymentprovider.CheckoutRequest{
		Purchase: purchase,
		LineItems: []paymentprovider.LineItem{
			{Name: "Second", Price: 300, DiscountedPrice: 270},
			{Name: "Third", Price: 200, DiscountedPrice: 180},
		},
		Discount:       &paymentprovider.Discount{Name: "Bundle discount (10%)", Amount: 50},
		SuccessURL:     "https://store.example/series/SR01?checkout=success&remainder=1",
		CancelURL:      "https://store.example/series/SR01?checkout=cancelled&remainder=1",
		IdempotencyKey: "series-remainder-checkout:key",
	}); err != nil {
		t.Fatalf("StartCheckout: %v", err)
	}

	body := api.CheckoutSessions()[0].Body
	items, _ := body["line_items"].([]any)
	if len(items) != 2 {
		t.Fatalf("line_items = %v, want two", body["line_items"])
	}
	for i, want := range []struct {
		name   string
		amount float64
	}{{"Second", 270}, {"Third", 180}} {
		item, _ := items[i].(map[string]any)
		price, _ := item["price_data"].(map[string]any)
		product, _ := price["product_data"].(map[string]any)
		if product["name"] != want.name || price["unit_amount"] != want.amount || item["quantity"] != float64(1) {
			t.Fatalf("line %d = %v, want one %s at %v", i, item, want.name, want.amount)
		}
	}
	metadata, _ := body["metadata"].(map[string]any)
	if metadata["series_bundle_id"] != purchase.SeriesBundleID.String() || metadata["price"] != "450" {
		t.Fatalf("metadata = %v, want the bundle at 450", metadata)
	}
	if _, ok := metadata["episode_id"]; ok {
		t.Fatalf("metadata = %v, want no episode", metadata)
	}
}

func TestStartCheckoutReturnsTheSameURLForARetry(t *testing.T) {
	api := payjptest.NewAPI(t)
	provider := payjp.New(payjp.WithBaseURL(api.URL()))
	start := func(key string) {
		t.Helper()
		if _, err := provider.StartCheckout(t.Context(), testCredentials, paymentprovider.CheckoutRequest{
			Purchase:       testPurchase(),
			SuccessURL:     "https://store.example/series/SR01/episodes/EP01?checkout=success",
			IdempotencyKey: key,
		}); err != nil {
			t.Fatalf("StartCheckout: %v", err)
		}
	}
	start("episode-checkout:first")
	start("episode-checkout:first")
	start("episode-checkout:second")

	sessions := api.CheckoutSessions()
	if sessions[0].Body["success_url"] != sessions[1].Body["success_url"] {
		t.Fatalf("a retry returned to %v, then %v", sessions[0].Body["success_url"], sessions[1].Body["success_url"])
	}
	if sessions[0].Body["success_url"] == sessions[2].Body["success_url"] {
		t.Fatalf("two checkouts return to the same %v", sessions[0].Body["success_url"])
	}
}

func TestStartCheckoutNeedsASecretKey(t *testing.T) {
	api := payjptest.NewAPI(t)
	_, err := payjp.New(payjp.WithBaseURL(api.URL())).StartCheckout(t.Context(), paymentprovider.Credentials{}, paymentprovider.CheckoutRequest{
		Purchase: testPurchase(),
	})
	if err == nil {
		t.Fatal("StartCheckout without a secret key succeeded")
	}
	if got := len(api.CheckoutSessions()); got != 0 {
		t.Fatalf("checkout sessions = %d, want 0", got)
	}
}

// completedCheckout delivers the notification of the Checkout Session
// cs_provider, which the payment flow pfw_provider paid for purchase under
// secretKey.
func completedCheckout(t *testing.T, api *payjptest.API, secretKey string, purchase paymentprovider.Purchase) (paymentprovider.Event, error) {
	t.Helper()
	metadata := payjptest.PurchaseMetadata(purchase)
	api.CompleteCheckoutSession(secretKey, "cs_provider", "pfw_provider", metadata, false)
	payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
		"id":              "cs_provider",
		"payment_flow_id": "pfw_provider",
		"metadata":        metadata,
	})
	return payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
}

func TestACompletedCheckoutWaitsForItsPaymentToSettle(t *testing.T) {
	purchase := testPurchase()
	tests := []struct {
		name   string
		status string
		amount int
		want   string
	}{
		{name: "succeeded", status: "succeeded", amount: 500, want: "completed"},
		{name: "still processing", status: "processing", amount: 0, want: "retried"},
		{name: "canceled", status: "canceled", amount: 0, want: "ignored"},
		// A redelivery carries the same amount, so retrying it changes nothing.
		{name: "paid another amount", status: "succeeded", amount: 300, want: "malformed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			api := payjptest.NewAPI(t)
			api.SetPaymentFlow(testSecretKey, "pfw_provider", tt.status, tt.amount)
			event, err := completedCheckout(t, api, testSecretKey, purchase)
			switch tt.want {
			case "retried":
				if err == nil || errors.Is(err, paymentprovider.ErrMalformedNotification) {
					t.Fatalf("ParseNotification error = %v, want one PAY.JP retries", err)
				}
				return
			case "malformed":
				if !errors.Is(err, paymentprovider.ErrMalformedNotification) {
					t.Fatalf("ParseNotification error = %v, want ErrMalformedNotification", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseNotification: %v", err)
			}
			switch event := event.(type) {
			case paymentprovider.PurchaseCompleted:
				if tt.want != "completed" {
					t.Fatalf("event = %+v, want %s", event, tt.want)
				}
				if event.CheckoutID != "cs_provider" || event.PaymentID != "pfw_provider" || event.Purchase != purchase {
					t.Fatalf("event = %+v, want the checkout's purchase", event)
				}
			case paymentprovider.Ignored:
				if tt.want != "ignored" {
					t.Fatalf("event = %+v, want %s", event, tt.want)
				}
			default:
				t.Fatalf("event = %T", event)
			}
		})
	}
}

func TestACompletedCheckoutOfAnotherAccountIsRefused(t *testing.T) {
	api := payjptest.NewAPI(t)
	api.SetPaymentFlow("sk_test_AnotherAccount", "pfw_provider", "succeeded", 500)
	if _, err := completedCheckout(t, api, "sk_test_AnotherAccount", testPurchase()); !errors.Is(err, paymentprovider.ErrMalformedNotification) {
		t.Fatalf("ParseNotification error = %v, want ErrMalformedNotification", err)
	}
}

// The notification is trusted for the id of the session it reports alone: the
// purchase, and the payment flow that paid for it, are the session's as the
// API answers it.
func TestACompletedCheckoutIsTheSessionTheAPIAnswers(t *testing.T) {
	api := payjptest.NewAPI(t)
	purchase := testPurchase()
	api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
	api.CompleteCheckoutSession(testSecretKey, "cs_provider", "pfw_provider", payjptest.PurchaseMetadata(purchase), false)
	api.SetPaymentFlow(testSecretKey, "pfw_other", "succeeded", 500)
	other := purchase
	other.ReaderID = uuid.New()
	other.EpisodeID = uuid.Nil
	other.CoinPackID = uuid.New()
	other.Coins = 5000
	other.BonusCoins = 0
	other.CoinExpiryDays = 180
	other.Kind = paymentprovider.KindPurchase
	other.ReadingPeriodHours = 0
	payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
		"id":              "cs_provider",
		"payment_flow_id": "pfw_other",
		"metadata":        payjptest.PurchaseMetadata(other),
	})
	event, err := payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	completed, ok := event.(paymentprovider.PurchaseCompleted)
	if !ok {
		t.Fatalf("event = %T, want PurchaseCompleted", event)
	}
	if completed.CheckoutID != "cs_provider" || completed.PaymentID != "pfw_provider" || completed.Purchase != purchase {
		t.Fatalf("event = %+v, want the session's purchase paid by its own payment flow", completed)
	}
}

// A session the API does not answer under the tenant's key, or answers with
// no payment flow, completes nothing.
func TestACompletedCheckoutTheAPIDoesNotConfirmIsRefused(t *testing.T) {
	tests := map[string]func(api *payjptest.API){
		"a session the API does not have": func(*payjptest.API) {},
		"a session nothing has paid for": func(api *payjptest.API) {
			api.CompleteCheckoutSession(testSecretKey, "cs_provider", "", payjptest.PurchaseMetadata(testPurchase()), false)
		},
	}
	for name, arrange := range tests {
		t.Run(name, func(t *testing.T) {
			api := payjptest.NewAPI(t)
			api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
			arrange(api)
			payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
				"id":              "cs_provider",
				"payment_flow_id": "pfw_provider",
				"metadata":        payjptest.PurchaseMetadata(testPurchase()),
			})
			_, err := payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
			if !errors.Is(err, paymentprovider.ErrMalformedNotification) {
				t.Fatalf("ParseNotification error = %v, want ErrMalformedNotification", err)
			}
		})
	}
}

func TestACompletedCheckoutThisIntegrationDidNotStartIsIgnored(t *testing.T) {
	api := payjptest.NewAPI(t)
	metadata := map[string]any{"order": "tenant-own"}
	api.CompleteCheckoutSession(testSecretKey, "cs_provider", "pfw_provider", metadata, false)
	payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
		"id":              "cs_provider",
		"payment_flow_id": "pfw_provider",
		"metadata":        metadata,
	})
	event, err := payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	if _, ok := event.(paymentprovider.Ignored); !ok {
		t.Fatalf("event = %T, want Ignored", event)
	}
}

func refund(t *testing.T, api *payjptest.API) (paymentprovider.Event, error) {
	t.Helper()
	payload, headers := payjptest.Event(t, testWebhookToken, "refund.created.json", map[string]any{
		"payment_flow_id": "pfw_provider",
	})
	return payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
}

func TestARefundReportsTheTotalThatWentThrough(t *testing.T) {
	api := payjptest.NewAPI(t)
	api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
	api.AddRefund(testSecretKey, "pfw_provider", 200, "succeeded")
	api.AddRefund(testSecretKey, "pfw_provider", 100, "failed")
	api.AddRefund(testSecretKey, "pfw_provider", 300, "succeeded")

	event, err := refund(t, api)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	refunded, ok := event.(paymentprovider.Refunded)
	if !ok {
		t.Fatalf("event = %T, want Refunded", event)
	}
	if refunded.PaymentID != "pfw_provider" || refunded.AmountRefunded != 500 || refunded.Currency != "JPY" {
		t.Fatalf("refund = %+v, want 500 JPY on pfw_provider", refunded)
	}
}

func TestARefundThatHasNotGoneThroughChangesNothing(t *testing.T) {
	api := payjptest.NewAPI(t)
	api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
	api.AddRefund(testSecretKey, "pfw_provider", 500, "pending")

	event, err := refund(t, api)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	if _, ok := event.(paymentprovider.Ignored); !ok {
		t.Fatalf("event = %T, want Ignored", event)
	}
}

func TestReadRefundsWaitsForARefundThatHasNotGoneThrough(t *testing.T) {
	for _, status := range []string{"pending", "requires_action"} {
		t.Run(status, func(t *testing.T) {
			api := payjptest.NewAPI(t)
			api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
			api.AddRefund(testSecretKey, "pfw_provider", 200, "succeeded")
			api.AddRefund(testSecretKey, "pfw_provider", 300, status)
			if _, err := payjp.New(payjp.WithBaseURL(api.URL())).ReadRefunds(t.Context(), testCredentials, "pfw_provider"); !errors.Is(err, paymentprovider.ErrRefundPending) {
				t.Fatalf("ReadRefunds error = %v, want ErrRefundPending", err)
			}
		})
	}
}

func TestARefundSumsEveryPageOfRefunds(t *testing.T) {
	api := payjptest.NewAPI(t)
	api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
	for range 250 {
		api.AddRefund(testSecretKey, "pfw_provider", 2, "succeeded")
	}

	event, err := refund(t, api)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	if refunded, ok := event.(paymentprovider.Refunded); !ok || refunded.AmountRefunded != 500 {
		t.Fatalf("event = %+v, want 500 refunded", event)
	}
}

func TestParseNotificationRejectsMalformedMetadata(t *testing.T) {
	purchase := testPurchase()
	tests := map[string]map[string]any{
		"a price of nothing":                    {paymentprovider.MetadataPrice: "0"},
		"a number price":                        {paymentprovider.MetadataPrice: 500},
		"a tenant that is not an id":            {paymentprovider.MetadataTenantID: "tenant"},
		"no reader":                             {paymentprovider.MetadataUserID: nil},
		"a reading period that is not a string": {paymentprovider.MetadataReadingPeriodHours: 72},
		"a kind that is not a string":           {paymentprovider.MetadataKind: true},
	}
	for name, fields := range tests {
		t.Run(name, func(t *testing.T) {
			api := payjptest.NewAPI(t)
			api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
			metadata := payjptest.PurchaseMetadata(purchase)
			for key, value := range fields {
				if value == nil {
					delete(metadata, key)
					continue
				}
				metadata[key] = value
			}
			api.CompleteCheckoutSession(testSecretKey, "cs_provider", "pfw_provider", metadata, false)
			payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
				"id":              "cs_provider",
				"payment_flow_id": "pfw_provider",
				"metadata":        metadata,
			})
			_, err := payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
			if !errors.Is(err, paymentprovider.ErrMalformedNotification) {
				t.Fatalf("ParseNotification error = %v, want ErrMalformedNotification", err)
			}
		})
	}
}

func TestParseNotificationIgnoresAValueTheTenantAddedToTheMetadata(t *testing.T) {
	purchase := testPurchase()
	api := payjptest.NewAPI(t)
	api.SetPaymentFlow(testSecretKey, "pfw_provider", "succeeded", 500)
	metadata := payjptest.PurchaseMetadata(purchase)
	metadata["order_number"] = 42
	api.CompleteCheckoutSession(testSecretKey, "cs_provider", "pfw_provider", metadata, false)
	payload, headers := payjptest.Event(t, testWebhookToken, "checkout.session.completed.json", map[string]any{
		"id":              "cs_provider",
		"payment_flow_id": "pfw_provider",
		"metadata":        metadata,
	})
	event, err := payjp.New(payjp.WithBaseURL(api.URL())).ParseNotification(t.Context(), payload, headers, testCredentials)
	if err != nil {
		t.Fatalf("ParseNotification: %v", err)
	}
	if completed, ok := event.(paymentprovider.PurchaseCompleted); !ok || completed.Purchase != purchase {
		t.Fatalf("event = %+v, want the purchase completed", event)
	}
}
