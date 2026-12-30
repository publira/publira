package stripetest_test

import (
	"errors"
	"testing"

	stripego "github.com/stripe/stripe-go/v87"

	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
)

const secretKey = "sk_test_fake"

func newClient(api *stripetest.API, secretKey string) *stripego.Client {
	return stripego.NewClient(secretKey, stripego.WithBackends(stripego.NewBackendsWithConfig(&stripego.BackendConfig{
		URL:           stripego.String(api.URL()),
		LeveledLogger: &stripego.LeveledLogger{Level: stripego.LevelNull},
	})))
}

func requireIdempotencyError(t *testing.T, err error) {
	t.Helper()
	var stripeErr *stripego.Error
	if !errors.As(err, &stripeErr) || stripeErr.Type != stripego.ErrorTypeIdempotency {
		t.Fatalf("err = %v, want an idempotency_error", err)
	}
}

func TestRefundReplayTakesOnlyTheParametersItsKeyWasFirstUsedWith(t *testing.T) {
	api := stripetest.NewAPI(t)
	api.SetPaymentIntent(secretKey, "pi_first", 500, "JPY")
	api.SetPaymentIntent(secretKey, "pi_other", 500, "JPY")
	client := newClient(api, secretKey)
	refund := func(paymentIntentID string, amount int64, reason string) (*stripego.Refund, error) {
		params := &stripego.RefundCreateParams{PaymentIntent: stripego.String(paymentIntentID), Amount: stripego.Int64(amount)}
		params.AddMetadata("reason", reason)
		params.SetIdempotencyKey("refund-key")
		return client.V1Refunds.Create(t.Context(), params)
	}

	first, err := refund("pi_first", 200, "damaged")
	if err != nil {
		t.Fatalf("refund: %v", err)
	}
	replayed, err := refund("pi_first", 200, "damaged")
	if err != nil {
		t.Fatalf("replay with the same parameters: %v", err)
	}
	if replayed.ID != first.ID {
		t.Fatalf("replayed refund = %s, want the first one %s", replayed.ID, first.ID)
	}

	for _, tt := range []struct {
		name            string
		paymentIntentID string
		amount          int64
		reason          string
	}{
		{name: "another amount", paymentIntentID: "pi_first", amount: 100, reason: "damaged"},
		{name: "other metadata", paymentIntentID: "pi_first", amount: 200, reason: "duplicate"},
		{name: "another payment", paymentIntentID: "pi_other", amount: 200, reason: "damaged"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := refund(tt.paymentIntentID, tt.amount, tt.reason)
			requireIdempotencyError(t, err)
		})
	}
	if total := api.RefundedTotal(secretKey, "pi_first"); total != 200 {
		t.Fatalf("refunded total = %d, want the 200 of the first refund alone", total)
	}
}

func TestCouponReplayTakesOnlyTheParametersItsKeyWasFirstUsedWith(t *testing.T) {
	api := stripetest.NewAPI(t)
	client := newClient(api, secretKey)
	coupon := func(amountOff int64) error {
		params := &stripego.CouponCreateParams{AmountOff: stripego.Int64(amountOff), Currency: stripego.String("jpy")}
		params.SetIdempotencyKey("coupon-key")
		_, err := client.V1Coupons.Create(t.Context(), params)
		return err
	}
	for range 2 {
		if err := coupon(50); err != nil {
			t.Fatalf("coupon: %v", err)
		}
	}
	requireIdempotencyError(t, coupon(60))
	if coupons := api.Coupons(); len(coupons) != 1 {
		t.Fatalf("coupons = %d, want the first one alone", len(coupons))
	}
}

// Stripe answers an expandable field as its id unless the request asks for the
// object.
func TestExpandableFieldsAreIDsUnlessAskedFor(t *testing.T) {
	api := stripetest.NewAPI(t)
	api.SetPaymentIntent(secretKey, "pi_paid", 500, "JPY")
	client := newClient(api, secretKey)
	session, err := client.V1CheckoutSessions.Create(t.Context(), &stripego.CheckoutSessionCreateParams{})
	if err != nil {
		t.Fatalf("create Checkout Session: %v", err)
	}
	api.FailCheckoutSessionPayment(secretKey, session.ID)

	for _, expand := range []bool{false, true} {
		intentParams := &stripego.PaymentIntentRetrieveParams{}
		sessionParams := &stripego.CheckoutSessionRetrieveParams{}
		var amount int64
		var status stripego.PaymentIntentStatus
		if expand {
			intentParams.AddExpand("latest_charge")
			sessionParams.AddExpand("payment_intent")
			amount, status = 500, stripego.PaymentIntentStatusRequiresPaymentMethod
		}
		intent, err := client.V1PaymentIntents.Retrieve(t.Context(), "pi_paid", intentParams)
		if err != nil {
			t.Fatalf("retrieve payment intent: %v", err)
		}
		if charge := intent.LatestCharge; charge == nil || charge.ID != "ch_pi_paid" || charge.Amount != amount {
			t.Fatalf("expand %t: latest_charge = %+v, want ch_pi_paid with amount %d", expand, charge, amount)
		}
		session, err := client.V1CheckoutSessions.Retrieve(t.Context(), session.ID, sessionParams)
		if err != nil {
			t.Fatalf("retrieve Checkout Session: %v", err)
		}
		if paid := session.PaymentIntent; paid == nil || paid.ID != "pi_"+session.ID || paid.Status != status {
			t.Fatalf("expand %t: payment_intent = %+v, want pi_%s with status %q", expand, paid, session.ID, status)
		}
	}
}

func TestCheckoutSessionIsMissingUnderAnotherAccountsKey(t *testing.T) {
	const otherSecretKey = "sk_test_other"
	api := stripetest.NewAPI(t)
	session, err := newClient(api, secretKey).V1CheckoutSessions.Create(t.Context(), &stripego.CheckoutSessionCreateParams{})
	if err != nil {
		t.Fatalf("create Checkout Session: %v", err)
	}
	other := newClient(api, otherSecretKey)

	for name, request := range map[string]func() error{
		"read": func() error {
			_, err := other.V1CheckoutSessions.Retrieve(t.Context(), session.ID, &stripego.CheckoutSessionRetrieveParams{})
			return err
		},
		"expire": func() error {
			_, err := other.V1CheckoutSessions.Expire(t.Context(), session.ID, &stripego.CheckoutSessionExpireParams{})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			err := request()
			var stripeErr *stripego.Error
			if !errors.As(err, &stripeErr) || stripeErr.Code != stripego.ErrorCodeResourceMissing {
				t.Fatalf("err = %v, want resource_missing", err)
			}
		})
	}

	// Neither the refused expiry nor a session paid on the other account
	// touches this account's.
	api.CompleteCheckoutSession(otherSecretKey, session.ID, "sub_other")
	if status := api.CheckoutSessionStatus(secretKey, session.ID); status != "open" {
		t.Fatalf("session status = %q, want it still open", status)
	}
}
