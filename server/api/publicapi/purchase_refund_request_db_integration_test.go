package publicapi

import (
	"context"
	"testing"
	"time"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The reader's library reads a refund staff asked for from the columns the
// refund writes, so a refund that waits for the provider is told apart from a
// revocation with nothing to wait for, on either page direction's query.
func TestDBPurchaseListReportsARefundStaffAskedFor(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTREFREQ", "refund-request.example.com", "Refund Request")
	reader := env.PG.SeedProvenEndUser(t, tenant.ID, "READERREFREQ", "reader@refund-request.example.com", "Reader")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "REFREQSERIES", Published: true})
	ctx := context.Background()
	base := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		publicID  string
		state     string
		requested int32
		active    bool
	}{
		{
			publicID:  "REFREQEP1",
			state:     `revoked_at = NOW(), revocation_reason = 'staff'`,
			requested: 500,
		},
		{
			publicID:  "REFREQEP2",
			state:     `refunded_amount = 100, staff_refund_requested_amount = 150`,
			requested: 150,
			active:    true,
		},
		{
			publicID: "REFREQEP3",
			state:    `revoked_at = NOW(), revocation_reason = 'staff', refunded_amount = 500, refunded_at = NOW()`,
		},
		{
			publicID: "REFREQEP4",
			state:    `revoked_at = NOW(), revocation_reason = 'dispute', disputed_at = NOW()`,
		},
		{
			// A dispute reported after staff asked keeps staff's revocation,
			// which a refund the provider then refuses does not lift.
			publicID: "REFREQEP5",
			state:    `revoked_at = NOW(), revocation_reason = 'staff', disputed_at = NOW()`,
		},
	}
	for i, c := range cases {
		episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: c.publicID, Price: 500, Status: testutil.EpisodeStatusPublished, PublishedAt: base})
		env.PG.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)
		if _, err := env.PG.DB.ExecContext(ctx, `UPDATE purchases SET purchased_at = $1, `+c.state+` WHERE episode_id = $2`, base.Add(-time.Duration(i)*time.Hour), episode.ID); err != nil {
			t.Fatalf("record the state of the purchase of %s: %v", c.publicID, err)
		}
	}

	token := tokenFor(t, tenant, reader)
	library, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(ctx, token), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(tenant),
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	// The second page from the newest purchase is read in the other direction,
	// by the other query.
	tail, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(ctx, token), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(tenant),
		Limit:  1,
	})
	if err != nil {
		t.Fatalf("ListMyPurchases of one: %v", err)
	}
	rest, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(ctx, token), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(tenant),
		Limit:  int32(len(cases)),
		Token:  tail.NextToken,
	})
	if err != nil {
		t.Fatalf("ListMyPurchases after the first: %v", err)
	}
	backward, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(ctx, token), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(tenant),
		Limit:  1,
		Token:  rest.PreviousToken,
	})
	if err != nil {
		t.Fatalf("ListMyPurchases backward: %v", err)
	}

	if len(library.Purchases) != len(cases) {
		t.Fatalf("library holds %d purchases, want %d", len(library.Purchases), len(cases))
	}
	for i, c := range cases {
		got := library.Purchases[i]
		if got.Episode.GetPublicId() != c.publicID {
			t.Fatalf("purchase %d is of %s, want %s", i, got.Episode.GetPublicId(), c.publicID)
		}
		if got.RefundRequestedAmount != c.requested || got.IsActive != c.active {
			t.Errorf("%s: refund_requested_amount %d, is_active %t, want %d and %t", c.publicID, got.RefundRequestedAmount, got.IsActive, c.requested, c.active)
		}
	}
	if len(backward.Purchases) != 1 || backward.Purchases[0].Episode.GetPublicId() != cases[0].publicID {
		t.Fatalf("backward page = %v, want the purchase of %s", backward.Purchases, cases[0].publicID)
	}
	if got := backward.Purchases[0].RefundRequestedAmount; got != cases[0].requested {
		t.Errorf("backward page: refund_requested_amount %d, want %d", got, cases[0].requested)
	}
}
