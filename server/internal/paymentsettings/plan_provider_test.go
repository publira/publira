package paymentsettings

import (
	"log/slog"
	"testing"

	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
)

func TestPlanProviderAnswersStripeAlone(t *testing.T) {
	t.Parallel()
	store := New(newMemoryPaymentQueries(), nil, providers.Registry(), nil, slog.Default())
	otherProvider := ProviderConfig{Provider: payjp.ID, Ready: true}
	selling := ProviderConfig{Provider: stripe.ID, Ready: true}
	retired := ProviderConfig{Provider: stripe.ID, Ready: true, Retired: true}
	unready := ProviderConfig{Provider: stripe.ID}

	for name, test := range map[string]struct {
		held    []ProviderConfig
		retired bool
		want    bool
	}{
		"Stripe beside another provider":       {held: []ProviderConfig{otherProvider, selling}, want: true},
		"another provider alone":               {held: []ProviderConfig{otherProvider}, retired: true},
		"Stripe that is not ready":             {held: []ProviderConfig{unready}, retired: true},
		"retired Stripe to sell through":       {held: []ProviderConfig{retired, otherProvider}},
		"retired Stripe to bill through still": {held: []ProviderConfig{retired}, retired: true, want: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			config, provider, ok := store.PlanProvider(test.held, test.retired)
			if ok != test.want || (provider != nil) != test.want {
				t.Fatalf("PlanProvider = %+v, %v, %v; want ok %v", config, provider, ok, test.want)
			}
			if test.want && config.Provider != stripe.ID {
				t.Fatalf("PlanProvider answers %q, want Stripe", config.Provider)
			}
		})
	}
}
