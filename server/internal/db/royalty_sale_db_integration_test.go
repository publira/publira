package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPurchaseIsRoyaltySale(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	at := time.Date(2026, time.May, 1, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name                              string
		refundedAt, disputeLostAt, packID any
		isTest                            bool
		want                              bool
	}{
		{name: "a paid purchase", want: true},
		{name: "refunded in full", refundedAt: at},
		{name: "a lost dispute", disputeLostAt: at},
		{name: "a test purchase", isTest: true},
		{name: "a pack of coins", packID: uuid.Must(uuid.NewV7())},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got bool
			if err := pg.DB.QueryRowContext(ctx, "SELECT purchase_is_royalty_sale($1, $2, $3, $4)",
				tc.refundedAt, tc.disputeLostAt, tc.isTest, tc.packID,
			).Scan(&got); err != nil {
				t.Fatalf("purchase_is_royalty_sale: %v", err)
			}
			if got != tc.want {
				t.Fatalf("purchase_is_royalty_sale = %t, want %t", got, tc.want)
			}
		})
	}
}

func TestDBSubscriptionPaymentIsRoyaltySale(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	at := time.Date(2026, time.May, 1, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name                    string
		refunded, disputeLostAt any
		isTest                  bool
		want                    bool
	}{
		{name: "a paid payment", want: true},
		{name: "a refund that failed in full", refunded: 0, want: true},
		{name: "refunded in part", refunded: 979, want: true},
		{name: "refunded in full", refunded: 980},
		{name: "a lost dispute", disputeLostAt: at},
		{name: "a test payment", isTest: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got bool
			if err := pg.DB.QueryRowContext(ctx, "SELECT subscription_payment_is_royalty_sale(980, $1, $2, $3)",
				tc.refunded, tc.disputeLostAt, tc.isTest,
			).Scan(&got); err != nil {
				t.Fatalf("subscription_payment_is_royalty_sale: %v", err)
			}
			if got != tc.want {
				t.Fatalf("subscription_payment_is_royalty_sale = %t, want %t", got, tc.want)
			}
		})
	}
}
