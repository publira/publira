package publicapi

import (
	"context"
	"testing"
	"time"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A purchase of a kind a later release added is left out of the reader's
// library, which goes on listing the rest while both releases serve. The
// query leaves it out, so it takes no place on a page: a page of the newest
// purchases is filled with the ones after it rather than coming back empty.
func TestDBPurchaseListLeavesOutAKindItDoesNotKnow(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTKIND", "purchase-kind.example.com", "Purchase Kind")
	reader := env.PG.SeedProvenEndUser(t, tenant.ID, "READERKIND", "reader@purchase-kind.example.com", "Reader")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "KINDSERIES1", Published: true})
	ctx := context.Background()
	base := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	episodes := make([]testutil.Episode, 0, 4)
	for i, publicID := range []string{"KINDEPISODE1", "KINDEPISODE2", "KINDEPISODE3", "KINDEPISODE4"} {
		episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: publicID, Price: 500, Status: testutil.EpisodeStatusPublished, PublishedAt: base})
		env.PG.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)
		if _, err := env.PG.DB.ExecContext(ctx, `UPDATE purchases SET purchased_at = $1 WHERE episode_id = $2`, base.Add(time.Duration(i)*time.Hour), episode.ID); err != nil {
			t.Fatalf("date the purchase of %s: %v", publicID, err)
		}
		episodes = append(episodes, episode)
	}
	// The two newest purchases are of a kind a later release's migration and
	// writes would leave.
	if _, err := env.PG.DB.ExecContext(ctx, `ALTER TABLE purchases DROP CONSTRAINT purchases_kind_check`); err != nil {
		t.Fatalf("drop purchases_kind_check: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx, `UPDATE purchases SET kind = 'subscription' WHERE episode_id IN ($1, $2)`, episodes[2].ID, episodes[3].ID); err != nil {
		t.Fatalf("record the newest purchases as subscriptions: %v", err)
	}

	library, err := env.purchaseClient().ListMyPurchases(testutil.WithBearer(ctx, tokenFor(t, tenant, reader)), &publirav1.ListMyPurchasesRequest{
		Tenant: tenantContext(tenant),
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("ListMyPurchases: %v", err)
	}
	got := make([]string, 0, len(library.Purchases))
	for _, purchase := range library.Purchases {
		got = append(got, purchase.Episode.GetPublicId())
	}
	if len(got) != 2 || got[0] != episodes[1].PublicID || got[1] != episodes[0].PublicID {
		t.Fatalf("library = %v, want %s and %s", got, episodes[1].PublicID, episodes[0].PublicID)
	}
	if library.NextToken != "" || library.PreviousToken != "" {
		t.Fatalf("tokens = (%q, %q), want none past the purchases left out", library.PreviousToken, library.NextToken)
	}
}
