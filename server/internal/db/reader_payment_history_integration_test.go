package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// The history a provider is told of a reader leaves out the payments made
// through that provider, as well as test payments and payments in another
// currency, and counts what was refunded off what was paid.
func TestReaderPaymentHistoryLeavesOutTheProvidersOwnPayments(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "HISTORYTN001", "history.example.com", "admin-history.example.com", "History Tenant")
	readerID := mustInsertUser(t, ctx, pg.DB, tenantID, "HISTORYRD001", "history-reader@example.com", "History Reader")
	episodeID := mustInsertEpisode(t, ctx, pg.DB, tenantID, "HISTORYEP001", "History Episode")

	paidAt := time.Date(2026, time.March, 1, 12, 0, 0, 0, time.UTC)
	for _, p := range []struct {
		provider string
		price    int32
		refunded int32
		currency string
		test     bool
		at       time.Time
	}{
		{provider: "stripe", price: 500, refunded: 100, currency: "JPY", at: paidAt},
		{provider: "paidy", price: 300, currency: "JPY", at: paidAt.Add(24 * time.Hour)},
		{provider: "stripe", price: 700, currency: "JPY", test: true, at: paidAt.Add(48 * time.Hour)},
		{provider: "stripe", price: 900, currency: "USD", at: paidAt.Add(72 * time.Hour)},
	} {
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, refunded_amount, currency, is_test, purchased_at, provider, provider_checkout_id)
			VALUES ($1, $2, $3, $4, $5, NULLIF($6, 0), $7, $8, $9, $10, $11)
		`, uuid.Must(uuid.NewV7()), tenantID, readerID, episodeID, p.price, p.refunded, p.currency, p.test, p.at, p.provider, "checkout_"+uuid.NewString()); err != nil {
			t.Fatalf("insert %s purchase: %v", p.provider, err)
		}
	}

	history := func(provider string) dbmodels.GetReaderPaymentHistoryRow {
		t.Helper()
		row, err := dbmodels.New(pg.DB).GetReaderPaymentHistory(ctx, dbmodels.GetReaderPaymentHistoryParams{
			Currency: "JPY",
			Provider: provider,
			TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
			UserID:   readerID,
		})
		if err != nil {
			t.Fatalf("GetReaderPaymentHistory for %s: %v", provider, err)
		}
		return row
	}

	if got := history("paidy"); got.Payments != 1 || got.AmountPaid != 400 || got.LastAmount != 500 || !got.LastPaidAt.Equal(paidAt) {
		t.Fatalf("history told to paidy = %d payments, %d paid, last %d at %v; want the Stripe payment alone: 1, 400, 500 at %v", got.Payments, got.AmountPaid, got.LastAmount, got.LastPaidAt, paidAt)
	}
	if got := history("stripe"); got.Payments != 1 || got.AmountPaid != 300 || got.LastAmount != 300 || !got.LastPaidAt.Equal(paidAt.Add(24*time.Hour)) {
		t.Fatalf("history told to stripe = %d payments, %d paid, last %d at %v; want the Paidy payment alone", got.Payments, got.AmountPaid, got.LastAmount, got.LastPaidAt)
	}
}

// A payment in the history is a purchase a provider or a store charged. A
// purchase paid with coins and one granted for nothing took no money, so they
// are neither counted nor taken as the latest payment, and a reader who has
// only those has paid nothing.
func TestReaderPaymentHistoryCountsOnlyChargedPurchases(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "CHARGEDTN001", "charged.example.com", "admin-charged.example.com", "Charged Tenant")
	payerID := mustInsertUser(t, ctx, pg.DB, tenantID, "CHARGEDRD001", "charged-payer@example.com", "Charged Payer")
	nonPayerID := mustInsertUser(t, ctx, pg.DB, tenantID, "CHARGEDRD002", "charged-non-payer@example.com", "Charged Non-Payer")
	episodeID := mustInsertEpisode(t, ctx, pg.DB, tenantID, "CHARGEDEP001", "Charged Episode")

	paidAt := time.Date(2026, time.March, 1, 12, 0, 0, 0, time.UTC)
	insert := func(userID uuid.UUID, name, provider, store string, price int32, at time.Time) {
		t.Helper()
		var checkout, transaction sql.NullString
		if provider != "" {
			checkout = sql.NullString{String: "checkout_" + uuid.NewString(), Valid: true}
		}
		if store != "" {
			transaction = sql.NullString{String: "transaction_" + uuid.NewString(), Valid: true}
		}
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at, provider, provider_checkout_id, store, store_transaction_id)
			VALUES ($1, $2, $3, $4, $5, 'JPY', $6, NULLIF($7, ''), $8, NULLIF($9, ''), $10)
		`, uuid.Must(uuid.NewV7()), tenantID, userID, episodeID, price, at, provider, checkout, store, transaction); err != nil {
			t.Fatalf("insert %s purchase: %v", name, err)
		}
	}
	insert(payerID, "store", "", "app_store", 200, paidAt)
	insert(payerID, "stripe", "stripe", "", 500, paidAt.Add(24*time.Hour))
	insert(payerID, "coin", "coins", "", 300, paidAt.Add(48*time.Hour))
	insert(payerID, "granted", "", "", 0, paidAt.Add(72*time.Hour))
	insert(nonPayerID, "coin", "coins", "", 300, paidAt)
	insert(nonPayerID, "granted", "", "", 0, paidAt.Add(24*time.Hour))

	history := func(userID uuid.UUID) dbmodels.GetReaderPaymentHistoryRow {
		t.Helper()
		row, err := dbmodels.New(pg.DB).GetReaderPaymentHistory(ctx, dbmodels.GetReaderPaymentHistoryParams{
			Currency: "JPY",
			Provider: "paidy",
			TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
			UserID:   userID,
		})
		if err != nil {
			t.Fatalf("GetReaderPaymentHistory: %v", err)
		}
		return row
	}

	if got := history(payerID); got.Payments != 2 || got.AmountPaid != 700 || got.LastAmount != 500 || !got.LastPaidAt.Equal(paidAt.Add(24*time.Hour)) {
		t.Fatalf("payer's history = %d payments, %d paid, last %d at %v; want the store and Stripe payments alone: 2, 700, 500 at %v", got.Payments, got.AmountPaid, got.LastAmount, got.LastPaidAt, paidAt.Add(24*time.Hour))
	}
	if got := history(nonPayerID); got.Payments != 0 || got.AmountPaid != 0 || got.LastAmount != 0 || !got.LastPaidAt.Equal(got.RegisteredAt) {
		t.Fatalf("non-payer's history = %d payments, %d paid, last %d at %v; want none: 0, 0, 0 at registration %v", got.Payments, got.AmountPaid, got.LastAmount, got.LastPaidAt, got.RegisteredAt)
	}
}
