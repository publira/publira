package stripe_test

import (
	"slices"
	"testing"
	"time"

	stripego "github.com/stripe/stripe-go/v87"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
)

// Stripe records a card payment as a charge and one made another way as a
// payment, and lists one type at a time.
func TestListTransactionsListsPaymentsBesideCharges(t *testing.T) {
	api := stripetest.NewAPI(t)
	credentials := paymentprovider.Credentials{stripe.FieldSecretKey: "sk_test_transactions"}
	secretKey := credentials[stripe.FieldSecretKey]
	from := time.Date(2026, time.March, 1, 0, 0, 0, 0, time.UTC)

	api.SetPaymentIntent(secretKey, "pi_bank", 800, "JPY")
	api.SetCreated(secretKey, "pi_bank", from.Add(time.Hour), true)
	api.SetTransactionType(secretKey, "pi_bank", stripego.BalanceTransactionTypePayment)
	api.SetRefunded(secretKey, "pi_bank", 300)
	api.SetPaymentIntent(secretKey, "pi_card", 500, "JPY")
	api.SetCreated(secretKey, "pi_card", from.Add(2*time.Hour), true)

	got, err := stripe.New(stripe.WithAPIURL(api.URL())).ListTransactions(t.Context(), credentials, from, from.AddDate(0, 1, 0), nil)
	if err != nil {
		t.Fatalf("ListTransactions: %v", err)
	}
	want := []paymentprovider.Transaction{
		{PaymentID: "pi_bank", Amount: 800, AmountRefunded: 300, Currency: "JPY", Created: from.Add(time.Hour)},
		{PaymentID: "pi_card", Amount: 500, Currency: "JPY", Created: from.Add(2 * time.Hour)},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("transactions = %+v, want %+v", got, want)
	}
}
