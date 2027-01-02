package stripe_test

import (
	"errors"
	"testing"

	stripego "github.com/stripe/stripe-go/v87"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
)

func TestReadRefundsWaitsForARefundStripeHasNotSettled(t *testing.T) {
	for _, status := range []stripego.RefundStatus{stripego.RefundStatusPending, stripego.RefundStatusRequiresAction} {
		t.Run(string(status), func(t *testing.T) {
			api := stripetest.NewAPI(t)
			credentials := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_refunds"}
			api.SetPaymentIntent("sk_test_refunds", "pi_refunds", 500, "JPY")
			provider := stripe.New(stripe.WithAPIURL(api.URL()))
			if _, err := provider.Refund(t.Context(), credentials, paymentprovider.RefundRequest{PaymentID: "pi_refunds", IdempotencyKey: "refund"}); err != nil {
				t.Fatalf("Refund: %v", err)
			}
			api.SetLatestRefundStatus("sk_test_refunds", "pi_refunds", status)
			if _, err := provider.ReadRefunds(t.Context(), credentials, "pi_refunds"); !errors.Is(err, paymentprovider.ErrRefundPending) {
				t.Fatalf("ReadRefunds error = %v, want ErrRefundPending", err)
			}
		})
	}
}
