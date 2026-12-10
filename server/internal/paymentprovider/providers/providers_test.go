package providers_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/paidy"
	"github.com/publira/publira/server/internal/paymentprovider/paidy/paidytest"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/payjp/payjptest"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest"
	"github.com/publira/publira/server/internal/paymentprovider/paypay"
	"github.com/publira/publira/server/internal/paymentprovider/paypay/paypaytest"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/providers/providerstest"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
)

func TestEveryRegisteredProviderReadsItsNotifications(t *testing.T) {
	for _, provider := range providers.Registry().Providers() {
		id := provider.Declaration().ID
		t.Run(id, func(t *testing.T) {
			fixture, ok := providerstest.Fixture(t, id)
			if !ok {
				t.Fatalf("provider %q has no contract fixture in providerstest", id)
			}
			paymentprovidertest.RunParse(t, fixture)
		})
	}
}

// apiURLVariables are every variable ConfigFromEnv reads.
var apiURLVariables = []string{"PUBLIRA_STRIPE_API_URL", "PUBLIRA_PAIDY_API_URL", "PUBLIRA_PAYJP_API_URL", "PUBLIRA_PAYPAY_API_URL"}

func unsetAPIURLs(t *testing.T) {
	t.Helper()
	for _, name := range apiURLVariables {
		t.Setenv(name, "")
	}
}

func TestConfigFromEnvReadsTheProvidersAPIURLs(t *testing.T) {
	t.Run("unset keeps each provider's own API", func(t *testing.T) {
		unsetAPIURLs(t)
		cfg, err := providers.ConfigFromEnv()
		if err != nil {
			t.Fatalf("ConfigFromEnv: %v", err)
		}
		if cfg != (providers.Config{}) {
			t.Fatalf("cfg = %+v, want the zero value", cfg)
		}
	})

	t.Run("set replaces it", func(t *testing.T) {
		t.Setenv("PUBLIRA_STRIPE_API_URL", " http://127.0.0.1:8500 ")
		t.Setenv("PUBLIRA_PAIDY_API_URL", " http://127.0.0.1:8800 ")
		t.Setenv("PUBLIRA_PAYJP_API_URL", " http://127.0.0.1:8900 ")
		t.Setenv("PUBLIRA_PAYPAY_API_URL", " http://127.0.0.1:8910 ")
		cfg, err := providers.ConfigFromEnv()
		if err != nil {
			t.Fatalf("ConfigFromEnv: %v", err)
		}
		want := providers.Config{
			StripeAPIURL: "http://127.0.0.1:8500",
			PaidyAPIURL:  "http://127.0.0.1:8800",
			PayjpAPIURL:  "http://127.0.0.1:8900",
			PaypayAPIURL: "http://127.0.0.1:8910",
		}
		if cfg != want {
			t.Fatalf("cfg = %+v, want %+v", cfg, want)
		}
	})

	for _, name := range apiURLVariables {
		for _, value := range []string{"not a url", "127.0.0.1:8500", "ftp://127.0.0.1:8500", "http://"} {
			t.Run(name+" refuses "+value, func(t *testing.T) {
				unsetAPIURLs(t)
				t.Setenv(name, value)
				if _, err := providers.ConfigFromEnv(); err == nil {
					t.Fatalf("ConfigFromEnv(%s=%q) = nil error, want one", name, value)
				}
			})
		}
	}
}

func TestNewPointsStripeAtTheConfiguredAPI(t *testing.T) {
	api := stripetest.NewAPI(t)
	const secretKey = "sk_test_51ConfiguredAPIAAAA"
	api.SetPaymentIntent(secretKey, "pi_configured", 300, "JPY")

	provider, ok := providers.New(providers.Config{StripeAPIURL: api.URL()}).Lookup(stripe.ID)
	if !ok {
		t.Fatal("the registry has no Stripe provider")
	}
	refunded, err := provider.Refund(context.Background(), paymentprovider.Credentials{stripe.FieldSecretKey: secretKey}, paymentprovider.RefundRequest{
		PaymentID:      "pi_configured",
		IdempotencyKey: "refund-configured",
	})
	if err != nil || !refunded {
		t.Fatalf("Refund = %v, %v; want true, nil", refunded, err)
	}
	if got := api.RefundedTotal(secretKey, "pi_configured"); got != 300 {
		t.Fatalf("refunded on the configured API = %d, want 300", got)
	}
}

func TestNewPointsPaidyAtTheConfiguredAPI(t *testing.T) {
	api := paidytest.NewAPI(t)
	credentials := paymentprovider.Credentials{paidy.FieldPublicKey: "pk_test_configured", paidy.FieldSecretKey: "sk_test_configured"}
	api.Take(credentials, "pay_configured", "0123456789abcdef0123456789abcdef", 300, "JPY", false, time.Now())

	provider, ok := providers.New(providers.Config{PaidyAPIURL: api.URL()}).Lookup(paidy.ID)
	if !ok {
		t.Fatal("the registry has no Paidy provider")
	}
	refunded, err := provider.Refund(context.Background(), credentials, paymentprovider.RefundRequest{
		PaymentID:      "pay_configured",
		IdempotencyKey: "refund-configured",
	})
	if err != nil || !refunded {
		t.Fatalf("Refund = %v, %v; want true, nil", refunded, err)
	}
	if got := api.RefundedTotal(credentials, "pay_configured"); got != 300 {
		t.Fatalf("refunded on the configured API = %d, want 300", got)
	}
}

// checkoutRequest answers a checkout of one 500 yen episode under checkoutID.
func checkoutRequest(checkoutID string) paymentprovider.CheckoutRequest {
	return paymentprovider.CheckoutRequest{
		Purchase: paymentprovider.Purchase{
			TenantID:  uuid.New(),
			ReaderID:  uuid.New(),
			EpisodeID: uuid.New(),
			Kind:      paymentprovider.KindPurchase,
			Price:     500,
			Currency:  "JPY",
		},
		LineItemName:   "Episode 1",
		SuccessURL:     "https://store.example/series/SR01/episodes/EP01?checkout=success",
		CancelURL:      "https://store.example/series/SR01/episodes/EP01?checkout=cancelled",
		IdempotencyKey: "episode-checkout:" + checkoutID,
		CheckoutID:     checkoutID,
	}
}

func TestNewPointsPayjpAtTheConfiguredAPI(t *testing.T) {
	api := payjptest.NewAPI(t)
	credentials := paymentprovider.Credentials{payjp.FieldSecretKey: "sk_test_configured", payjp.FieldWebhookToken: "whook_configured"}

	provider, ok := providers.New(providers.Config{PayjpAPIURL: api.URL()}).Lookup(payjp.ID)
	if !ok {
		t.Fatal("the registry has no PAY.JP provider")
	}
	if _, err := provider.StartCheckout(t.Context(), credentials, checkoutRequest("0123456789abcdef0123456789abcdef")); err != nil {
		t.Fatalf("StartCheckout: %v", err)
	}
	if sessions := api.CheckoutSessions(); len(sessions) != 1 || sessions[0].SecretKey != "sk_test_configured" {
		t.Fatalf("checkout sessions on the configured API = %+v, want one under the secret key", sessions)
	}
}

func TestNewPointsPaypayAtTheConfiguredAPI(t *testing.T) {
	api := paypaytest.NewAPI(t)
	credentials := paymentprovider.Credentials{
		paypay.FieldAPIKey:     "a_ConfiguredAPIAAAA",
		paypay.FieldAPISecret:  "ConfiguredAPISecretAAAA",
		paypay.FieldMerchantID: "000000000000000001",
	}
	api.Register(credentials)

	provider, ok := providers.New(providers.Config{PaypayAPIURL: api.URL("")}).Lookup(paypay.ID)
	if !ok {
		t.Fatal("the registry has no PayPay provider")
	}
	if _, err := provider.StartCheckout(t.Context(), credentials, checkoutRequest("0123456789abcdef0123456789abcdef")); err != nil {
		t.Fatalf("StartCheckout: %v", err)
	}
	if codes := api.Codes(); len(codes) != 1 || codes[0].APIKey != "a_ConfiguredAPIAAAA" {
		t.Fatalf("codes on the configured API = %+v, want one under the API key", codes)
	}
}
