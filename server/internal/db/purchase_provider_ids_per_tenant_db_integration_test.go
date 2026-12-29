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

// A redelivered checkout records nothing new within its tenant, and a checkout
// of another tenant that happens to carry the same provider ids is recorded as
// that tenant's purchase. Some providers take the checkout id from Publira, and
// a purchase insert that answered no row for another tenant's id would accept
// the payment and record no purchase.
func TestDBProviderCheckoutRedeliveryIsMatchedWithinItsTenant(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	queries := dbmodels.New(pg.DB)

	type tenantFixture struct {
		tenantID  uuid.UUID
		readerID  uuid.UUID
		episodeID uuid.UUID
	}
	seed := func(prefix, domain string) tenantFixture {
		t.Helper()
		tenantID := mustInsertTenant(t, ctx, pg.DB, prefix+"TN001", domain, "admin-"+domain, "Tenant "+prefix)
		return tenantFixture{
			tenantID:  tenantID,
			readerID:  mustInsertUser(t, ctx, pg.DB, tenantID, prefix+"RD001", "reader@"+domain, "Reader "+prefix),
			episodeID: mustInsertEpisode(t, ctx, pg.DB, tenantID, prefix+"EP001", "Episode "+prefix),
		}
	}
	tenantA := seed("CHKIDTA", "checkout-a.example.com")
	tenantB := seed("CHKIDTB", "checkout-b.example.com")

	const (
		checkoutID = "merchant-payment-1"
		paymentID  = "payment-1"
	)
	record := func(f tenantFixture) (dbmodels.Purchase, error) {
		return queries.CreatePurchaseFromProviderCheckout(ctx, dbmodels.CreatePurchaseFromProviderCheckoutParams{
			ID:                 uuid.New(),
			TenantID:           f.tenantID,
			UserID:             f.readerID,
			EpisodeID:          f.episodeID,
			PriceAtPurchase:    500,
			Provider:           "paypay",
			ProviderCheckoutID: checkoutID,
			ProviderPaymentID:  sql.NullString{String: paymentID, Valid: true},
			Currency:           "JPY",
			Kind:               "purchase",
		})
	}
	countPurchases := func(f tenantFixture) int {
		t.Helper()
		var n int
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM purchases
			WHERE tenant_id = $1 AND provider = 'paypay' AND provider_checkout_id = $2
		`, f.tenantID, checkoutID).Scan(&n); err != nil {
			t.Fatalf("count purchases: %v", err)
		}
		return n
	}

	if _, err := record(tenantA); err != nil {
		t.Fatalf("record tenant A's checkout: %v", err)
	}
	if _, err := record(tenantA); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("redelivery of tenant A's checkout = %v; want no row", err)
	}
	if got := countPurchases(tenantA); got != 1 {
		t.Fatalf("tenant A holds %d purchases of the checkout; want 1", got)
	}

	if _, err := record(tenantB); err != nil {
		t.Fatalf("record tenant B's checkout with tenant A's ids: %v", err)
	}
	if got := countPurchases(tenantB); got != 1 {
		t.Fatalf("tenant B holds %d purchases of the checkout; want 1", got)
	}
	if got := countPurchases(tenantA); got != 1 {
		t.Fatalf("tenant A holds %d purchases of the checkout after tenant B's; want 1", got)
	}
}
