package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// The migration versions this test steps between: the last one before a
// subscription kept when it ended, the one that lets a Stripe subscription be
// a test one, and the one that fills both in.
const (
	beforeSubscriptionEndVersion   = 20270102055314
	subscriptionEndVersion         = 20270102073120
	subscriptionEndBackfillVersion = 20270102073124
)

// A subscription recorded before its end was kept is given the end its period
// tells, and keeps none where the period does not tell it; a Stripe one paid in
// test mode becomes a test one. The schema goes back only once no Stripe
// subscription is a test one.
func TestDBSubscriptionEndMigrationFillsInWhatTheRowsTell(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	pg.MigrateTo(t, beforeSubscriptionEndVersion)

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedEndUserOnOlderSchema(t, tenant.ID, "READER000001", "reader@example.com", "Reader")
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{})

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	past := time.Now().UTC().Add(-48 * time.Hour).Truncate(time.Second)
	future := past.AddDate(0, 1, 0)
	seed := func(subscription testutil.SubscriptionSeed, cancelAtPeriodEnd bool) uuid.UUID {
		t.Helper()
		id := pg.SeedSubscription(t, tenant.ID, reader.ID, plan.ID, subscription)
		mustExec(t, ctx, pg.DB, "UPDATE subscriptions SET cancel_at_period_end = $2 WHERE id = $1", id, cancelAtPeriodEnd)
		return id
	}
	atPeriodEnd := seed(testutil.SubscriptionSeed{Status: "canceled", CurrentPeriodEnd: past}, true)
	atOnce := seed(testutil.SubscriptionSeed{Status: "canceled", CurrentPeriodEnd: past}, false)
	beforeItsPeriodEnd := seed(testutil.SubscriptionSeed{Status: "canceled", CurrentPeriodEnd: future}, true)
	store := seed(testutil.SubscriptionSeed{Status: "canceled", CurrentPeriodEnd: past, Provider: "app_store"}, false)
	live := seed(testutil.SubscriptionSeed{CurrentPeriodEnd: future}, true)
	paidInTest := seed(testutil.SubscriptionSeed{CurrentPeriodEnd: future}, false)
	for id, test := range map[uuid.UUID]bool{live: false, paidInTest: true} {
		mustExec(t, ctx, pg.DB, `
			INSERT INTO subscription_payments (id, tenant_id, subscription_id, plan_id, stripe_invoice_id, amount, currency, period_start, period_end, paid_at, is_test)
			VALUES ($1, $2, $3, $4, $5, 980, 'JPY', $6, $7, $6, $8)
		`, uuid.Must(uuid.NewV7()), tenant.ID, id, plan.ID, "in_"+id.String(), past, future, test)
	}

	pg.MigrateTo(t, subscriptionEndBackfillVersion)

	for name, tc := range map[string]struct {
		id    uuid.UUID
		ended bool
		test  bool
	}{
		"canceled at the end of its period":           {id: atPeriodEnd, ended: true},
		"canceled at once":                            {id: atOnce},
		"canceled at once after it was set to end":    {id: beforeItsPeriodEnd},
		"ended in the App Store":                      {id: store, ended: true},
		"going on until the end of its period":        {id: live},
		"going on and paid for in Stripe's test mode": {id: paidInTest, test: true},
	} {
		var endedAt sql.NullTime
		var test bool
		if err := pg.DB.QueryRowContext(ctx, "SELECT ended_at, is_test FROM subscriptions WHERE id = $1", tc.id).Scan(&endedAt, &test); err != nil {
			t.Fatalf("read the subscription %s: %v", name, err)
		}
		if endedAt.Valid != tc.ended || (tc.ended && !endedAt.Time.Equal(past)) {
			t.Errorf("the subscription %s ended at %+v, want %v at %s", name, endedAt, tc.ended, past)
		}
		if test != tc.test {
			t.Errorf("the subscription %s has is_test = %v, want %v", name, test, tc.test)
		}
	}

	pg.MigrateTo(t, subscriptionEndVersion)
	if err := pg.TryMigrateTo(t, beforeSubscriptionEndVersion); err == nil {
		t.Fatal("the schema went back with a Stripe subscription recorded as a test one, want it refused")
	}
}
