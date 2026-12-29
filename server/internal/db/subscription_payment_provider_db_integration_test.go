package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// A payment id is unique only within the provider that issued it, so a refund
// or a dispute another provider reports under the id of a Stripe payment is
// not one of the subscription payment made through Stripe.
func TestDBSubscriptionPaymentsMatchOnlyTheProviderThatSoldTheSubscription(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	const paymentID = "payment_shared"
	tenant := pg.SeedTenant(t, "TENANTSUBPAY", "tenant-sub-pay.example.com", "Tenant Subscription Payments")
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{Published: true})
	reader := pg.SeedEndUser(t, tenant.ID, "SUBPAYREADER", "reader@tenant-sub-pay.example.com", "Reader")
	subscriptionID := pg.SeedSubscription(t, tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{})

	queries := dbmodels.New(pg.DB)
	paidAt := time.Now().UTC()
	if _, err := queries.RecordSubscriptionPayment(ctx, dbmodels.RecordSubscriptionPaymentParams{
		ID:                    uuid.Must(uuid.NewV7()),
		TenantID:              tenant.ID,
		SubscriptionID:        subscriptionID,
		PlanID:                plan.ID,
		StripeInvoiceID:       "in_shared",
		StripePaymentIntentID: sql.NullString{String: paymentID, Valid: true},
		Amount:                980,
		Currency:              "JPY",
		PeriodStart:           paidAt,
		PeriodEnd:             paidAt.AddDate(0, 1, 0),
		PaidAt:                paidAt,
	}); err != nil {
		t.Fatalf("RecordSubscriptionPayment: %v", err)
	}

	amount := sql.NullInt32{Int32: 300, Valid: true}
	currency := sql.NullString{String: "JPY", Valid: true}
	for _, provider := range []string{"payjp", "stripe"} {
		if err := queries.HoldUnappliedRefund(ctx, dbmodels.HoldUnappliedRefundParams{
			TenantID: tenant.ID, Provider: provider, ProviderPaymentID: paymentID, RefundedAmount: amount, Currency: currency,
		}); err != nil {
			t.Fatalf("HoldUnappliedRefund of %s: %v", provider, err)
		}
		if err := queries.HoldUnappliedDispute(ctx, dbmodels.HoldUnappliedDisputeParams{
			TenantID: tenant.ID, Provider: provider, ProviderPaymentID: paymentID, Lost: true,
		}); err != nil {
			t.Fatalf("HoldUnappliedDispute of %s: %v", provider, err)
		}
	}

	matches := []struct {
		name  string
		match func(provider string) error
	}{
		{"RecordRefundOnSubscriptionPayment", func(provider string) error {
			_, err := queries.RecordRefundOnSubscriptionPayment(ctx, dbmodels.RecordRefundOnSubscriptionPaymentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID, RefundedAmount: amount, Currency: currency,
			})
			return err
		}},
		{"RecordFailedRefundOnSubscriptionPayment", func(provider string) error {
			_, err := queries.RecordFailedRefundOnSubscriptionPayment(ctx, dbmodels.RecordFailedRefundOnSubscriptionPaymentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID, RefundedAmount: 100, Currency: "JPY",
			})
			return err
		}},
		{"ApplyUnappliedRefundToSubscriptionPayment", func(provider string) error {
			_, err := queries.ApplyUnappliedRefundToSubscriptionPayment(ctx, dbmodels.ApplyUnappliedRefundToSubscriptionPaymentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID,
			})
			return err
		}},
		{"GetSubscriptionPaymentIDByPaymentIntent", func(provider string) error {
			_, err := queries.GetSubscriptionPaymentIDByPaymentIntent(ctx, dbmodels.GetSubscriptionPaymentIDByPaymentIntentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID,
			})
			return err
		}},
		{"RecordLostDisputeOnSubscriptionPayment", func(provider string) error {
			_, err := queries.RecordLostDisputeOnSubscriptionPayment(ctx, dbmodels.RecordLostDisputeOnSubscriptionPaymentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID,
			})
			return err
		}},
		{"ApplyUnappliedDisputeToSubscriptionPayment", func(provider string) error {
			_, err := queries.ApplyUnappliedDisputeToSubscriptionPayment(ctx, dbmodels.ApplyUnappliedDisputeToSubscriptionPaymentParams{
				TenantID: tenant.ID, Provider: provider, StripePaymentIntentID: paymentID,
			})
			return err
		}},
	}
	for _, m := range matches {
		if err := m.match("payjp"); !errors.Is(err, sql.ErrNoRows) {
			t.Errorf("%s through PAY.JP = %v, want no Stripe payment matched", m.name, err)
		}
		if err := m.match("stripe"); err != nil {
			t.Errorf("%s through Stripe: %v", m.name, err)
		}
	}
}
