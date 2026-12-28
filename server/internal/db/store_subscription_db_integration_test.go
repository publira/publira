package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// previousReleaseUserHoldsLiveSubscription,
// previousReleaseListBilledStripeSubscriptionIDsForUser, and
// previousReleaseGetLatestStripeCustomerIDForUser are the v0.6.0 reads of a
// reader's subscriptions: whether the reader may start a checkout, which
// subscriptions closing the account cancels through Stripe, and the Stripe
// customer a checkout and the billing portal name.
const (
	previousReleaseUserHoldsLiveSubscription = `
SELECT EXISTS (
        SELECT 1
        FROM billed_subscriptions
        WHERE tenant_id = $1
            AND user_id = $2
    ) AS holds`
	previousReleaseListBilledStripeSubscriptionIDsForUser = `
SELECT stripe_subscription_id
FROM billed_subscriptions
WHERE tenant_id = $1
    AND user_id = $2
    AND stripe_subscription_id IS NOT NULL
ORDER BY created_at,
    id`
	previousReleaseGetLatestStripeCustomerIDForUser = `
SELECT stripe_customer_id
FROM subscriptions
WHERE tenant_id = $1
    AND user_id = $2
    AND stripe_customer_id IS NOT NULL
ORDER BY created_at DESC,
    id DESC
LIMIT 1`
)

// The previous release reads a store subscription the way this one does: as a
// subscription the reader holds, so it refuses them a second one through the
// web checkout, and as no Stripe customer or Stripe subscription, so the
// billing portal and the cancellations an account deletion queues name only
// what Stripe bills, even when a store subscription is the reader's latest.
func TestDBPreviousReleaseReadsAStoreSubscriptionAsHeldAndNotStripes(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	stripeReader := pg.SeedEndUser(t, tenant.ID, "READER000001", "stripe@example.com", "Stripe")
	storeReader := pg.SeedEndUser(t, tenant.ID, "READER000002", "store@example.com", "Store")
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{GooglePlayProductID: "plan_monthly"})
	pg.SeedSubscription(t, tenant.ID, stripeReader.ID, plan.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_billed", StripeCustomerID: "cus_billed"})
	// The store reader once subscribed through Stripe, and their latest
	// subscription is the store one.
	pg.SeedSubscription(t, tenant.ID, storeReader.ID, plan.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_ended", StripeCustomerID: "cus_earlier", Status: "canceled"})
	storeID := pg.SeedSubscription(t, tenant.ID, storeReader.ID, plan.ID, testutil.SubscriptionSeed{Provider: "google_play"})
	if _, err := pg.DB.ExecContext(ctx, "UPDATE subscriptions SET created_at = now() + interval '1 minute' WHERE id = $1", storeID); err != nil {
		t.Fatalf("make the store subscription the latest: %v", err)
	}

	holds := func(readerID uuid.UUID) bool {
		t.Helper()
		var held bool
		if err := pg.DB.QueryRowContext(ctx, previousReleaseUserHoldsLiveSubscription, tenant.ID, readerID).Scan(&held); err != nil {
			t.Fatalf("previous release's UserHoldsLiveSubscription: %v", err)
		}
		return held
	}
	if !holds(stripeReader.ID) || !holds(storeReader.ID) {
		t.Fatalf("previous release holds: stripe %v, store %v, want both readers subscribed", holds(stripeReader.ID), holds(storeReader.ID))
	}

	billed := func(readerID uuid.UUID) []string {
		t.Helper()
		rows, err := pg.DB.QueryContext(ctx, previousReleaseListBilledStripeSubscriptionIDsForUser, tenant.ID, readerID)
		if err != nil {
			t.Fatalf("previous release's ListBilledStripeSubscriptionIDsForUser: %v", err)
		}
		defer rows.Close() //nolint:errcheck
		var ids []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatalf("scan a billed subscription: %v", err)
			}
			ids = append(ids, id)
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("read the billed subscriptions: %v", err)
		}
		return ids
	}
	if got := billed(stripeReader.ID); len(got) != 1 || got[0] != "sub_billed" {
		t.Fatalf("billed Stripe subscriptions of the Stripe subscriber = %v, want sub_billed", got)
	}
	if got := billed(storeReader.ID); len(got) != 0 {
		t.Fatalf("billed Stripe subscriptions of the store subscriber = %v, want none", got)
	}

	var customerID string
	if err := pg.DB.QueryRowContext(ctx, previousReleaseGetLatestStripeCustomerIDForUser, tenant.ID, storeReader.ID).Scan(&customerID); err != nil {
		t.Fatalf("previous release's GetLatestStripeCustomerIDForUser: %v", err)
	}
	if customerID != "cus_earlier" {
		t.Fatalf("previous release's Stripe customer of the store subscriber = %q, want cus_earlier", customerID)
	}
}

// A subscription names the ids of whoever bills it and nothing of anyone
// else's, and only a store's can be a test one.
func TestDBSubscriptionNamesOnlyTheIDsOfItsProvider(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "READER000001", "reader@example.com", "Reader")
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{})

	for name, insert := range map[string]string{
		"a store subscription naming a Stripe customer": `
			INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, provider, store_subscription_id, store_product_id, stripe_customer_id, status)
			VALUES ($1, $2, $3, $4, 'app_store', '2000000500000001', 'com.example.reader.monthly', 'cus_x', 'active')`,
		"a store subscription naming no product": `
			INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, provider, store_subscription_id, status)
			VALUES ($1, $2, $3, $4, 'google_play', 'token', 'active')`,
		"a Stripe subscription naming a store's subscription": `
			INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, provider, stripe_customer_id, stripe_subscription_id, stripe_price_id, store_subscription_id, status)
			VALUES ($1, $2, $3, $4, 'stripe', 'cus_x', 'sub_x', 'price_x', '2000000500000001', 'active')`,
		"a test Stripe subscription": `
			INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, provider, stripe_customer_id, stripe_subscription_id, stripe_price_id, is_test, status)
			VALUES ($1, $2, $3, $4, 'stripe', 'cus_x', 'sub_x', 'price_x', true, 'active')`,
		"a provider nobody knows": `
			INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, provider, store_subscription_id, store_product_id, status)
			VALUES ($1, $2, $3, $4, 'paypal', 'x', 'y', 'active')`,
	} {
		_, err := pg.DB.ExecContext(ctx, insert, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, plan.ID)
		if !isCheckViolation(err) || checkName(err) != "subscriptions_provider_check" {
			t.Errorf("%s: error = %v (%s), want subscriptions_provider_check", name, err, checkName(err))
		}
	}
}

// An insert that forgets who bills the subscription is refused rather than
// recorded as a Stripe one.
func TestDBSubscriptionNamingNoProviderIsRefused(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	reader := pg.SeedEndUser(t, tenant.ID, "READER000001", "reader@example.com", "Reader")
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{})

	_, err := pg.DB.ExecContext(ctx, `
		INSERT INTO subscriptions (id, tenant_id, user_id, plan_id, stripe_customer_id, stripe_subscription_id, stripe_price_id, status)
		VALUES ($1, $2, $3, $4, 'cus_x', 'sub_x', 'price_x', 'active')
	`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, plan.ID)
	if !isNotNullViolation(err) {
		t.Fatalf("error = %v, want a not-null violation", err)
	}
}
