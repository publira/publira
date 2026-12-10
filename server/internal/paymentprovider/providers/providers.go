// Package providers lists the payment providers this build ships.
package providers

import (
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/paidy"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/paypay"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
)

// Config builds a registry with [New]. The zero value has every provider call
// its own API.
type Config struct {
	// StripeAPIURL replaces the origin of Stripe's API, which is how the E2E
	// stack has the server call its fake of Stripe.
	StripeAPIURL string
	// PaidyAPIURL, PayjpAPIURL, and PaypayAPIURL replace the origins of
	// Paidy's, PAY.JP's, and PayPay's APIs, as StripeAPIURL does Stripe's.
	// PayPay's replaces both its production and its sandbox origin, since the
	// stand-in that takes their place is one server.
	PaidyAPIURL  string
	PayjpAPIURL  string
	PaypayAPIURL string
}

// ConfigFromEnv reads PUBLIRA_STRIPE_API_URL, PUBLIRA_PAIDY_API_URL,
// PUBLIRA_PAYJP_API_URL, and PUBLIRA_PAYPAY_API_URL. An unset variable keeps
// the provider's own API, which is what every deployment calls.
func ConfigFromEnv() (Config, error) {
	var cfg Config
	for name, field := range map[string]*string{
		"PUBLIRA_STRIPE_API_URL": &cfg.StripeAPIURL,
		"PUBLIRA_PAIDY_API_URL":  &cfg.PaidyAPIURL,
		"PUBLIRA_PAYJP_API_URL":  &cfg.PayjpAPIURL,
		"PUBLIRA_PAYPAY_API_URL": &cfg.PaypayAPIURL,
	} {
		value, err := apiURLFromEnv(name)
		if err != nil {
			return Config{}, err
		}
		*field = value
	}
	return cfg, nil
}

// apiURLFromEnv reads the origin the variable name holds, which is empty when
// it is unset.
func apiURLFromEnv(name string) (string, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("%s must be an absolute http or https URL", name)
	}
	return raw, nil
}

// New answers every payment provider a tenant may choose from, configured by
// cfg.
func New(cfg Config) *paymentprovider.Registry {
	var stripeOptions []stripe.Option
	if cfg.StripeAPIURL != "" {
		stripeOptions = append(stripeOptions, stripe.WithAPIURL(cfg.StripeAPIURL))
	}
	var paidyOptions []paidy.Option
	if cfg.PaidyAPIURL != "" {
		paidyOptions = append(paidyOptions, paidy.WithAPIURL(cfg.PaidyAPIURL))
	}
	var payjpOptions []payjp.Option
	if cfg.PayjpAPIURL != "" {
		payjpOptions = append(payjpOptions, payjp.WithBaseURL(cfg.PayjpAPIURL))
	}
	var paypayOptions []paypay.Option
	if cfg.PaypayAPIURL != "" {
		paypayOptions = append(paypayOptions, paypay.WithBaseURLs(cfg.PaypayAPIURL, cfg.PaypayAPIURL))
	}
	return paymentprovider.NewRegistry(
		paidy.New(paidyOptions...),
		payjp.New(payjpOptions...),
		paypay.New(paypayOptions...),
		stripe.New(stripeOptions...),
	)
}

// Registry answers every payment provider a tenant may choose from, each
// calling its own API.
func Registry() *paymentprovider.Registry {
	return New(Config{})
}
