package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// The migration versions this test steps between: the last one before
// store_purchase_intents gained opened_at, the one that added it, and the one
// that gave the intents already there their created_at.
const (
	beforeIntentOpenedAtVersion   = 20261214054845
	intentOpenedAtVersion         = 20261214084639
	intentOpenedAtBackfillVersion = 20261214084655
)

// An open intent from before opened_at existed took its terms when it was
// created, so its lifetime counts from then rather than from the upgrade.
func TestDBStorePurchaseIntentOpenedAtMigrationStartsAnOpenIntentAtItsCreation(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	pg.MigrateTo(t, beforeIntentOpenedAtVersion)
	t.Cleanup(func() { pg.MigrateUp(t) })

	tenant := pg.SeedTenantOnOlderSchema(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedEndUserOnOlderSchema(t, tenant.ID, "ENDUSERA0001", "reader@tenant-a.example.com", "Reader")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEA0001", Status: testutil.EpisodeStatusPublished, Price: 300})

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	createdAt := time.Now().Add(-30 * 24 * time.Hour).UTC().Truncate(time.Microsecond)
	intent := func(productID string, consumed bool) uuid.UUID {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		var consumedAt any
		if consumed {
			consumedAt = createdAt.Add(time.Minute)
		}
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO store_purchase_intents (id, tenant_id, user_id, episode_id, price, product_id, currency, created_at, consumed_at)
			VALUES ($1, $2, $3, $4, 300, $5, 'JPY', $6, $7)
		`, id, tenant.ID, reader.ID, episode.ID, productID, createdAt, consumedAt); err != nil {
			t.Fatalf("insert intent: %v", err)
		}
		return id
	}
	open := intent("episode_300", false)
	consumed := intent("episode_300", true)

	pg.MigrateTo(t, intentOpenedAtVersion)
	pg.MigrateTo(t, intentOpenedAtBackfillVersion)

	openedAt := func(id uuid.UUID) time.Time {
		t.Helper()
		var at time.Time
		if err := pg.DB.QueryRowContext(ctx, `SELECT opened_at FROM store_purchase_intents WHERE id = $1`, id).Scan(&at); err != nil {
			t.Fatalf("read opened_at: %v", err)
		}
		return at
	}
	if got := openedAt(open); !got.Equal(createdAt) {
		t.Fatalf("open intent opened_at = %s, want its created_at %s", got, createdAt)
	}
	if got := openedAt(consumed); got.Before(time.Now().Add(-time.Hour)) {
		t.Fatalf("consumed intent opened_at = %s, want the default it was given, left as it was", got)
	}
}
