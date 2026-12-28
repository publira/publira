package coinexpiry_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/coinexpiry"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBRunOncePassesOverALockedGrantAndExpiresItNextPass(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "COINEXPIRY", "coin-expiry.example.com", "Coin Expiry Press")
	reader := pg.SeedEndUser(t, tenant.ID, "COINREADER01", "reader@coin-expiry.example.com", "Reader")
	now := time.Now()
	// The held grant is the first one due, so a pass that waited for it would
	// not reach the other.
	held := pg.SeedCoinGrant(t, tenant.ID, reader.ID, 40, now.Add(-2*time.Hour))
	free := pg.SeedCoinGrant(t, tenant.ID, reader.ID, 25, now.Add(-time.Hour))

	ctx := context.Background()
	runner := coinexpiry.New(dbmodels.New(pg.OpenTickerDB(t)), nil)
	runOnce := func() {
		t.Helper()
		// The deadline ends a pass that waits for the lock instead of
		// skipping it.
		passCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		runner.RunOnce(passCtx)
	}
	type state struct{ remaining, expiries, expiredCoins int }
	check := func(when string, grantID uuid.UUID, want state) {
		t.Helper()
		var got state
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT g.remaining_coins, count(x.id), COALESCE(sum(x.coins), 0)
			FROM coin_grants g
			LEFT JOIN coin_transactions x ON x.grant_id = g.id AND x.kind = 'expiry'
			WHERE g.id = $1
			GROUP BY g.id
		`, grantID).Scan(&got.remaining, &got.expiries, &got.expiredCoins); err != nil {
			t.Fatalf("read grant %s: %v", grantID, err)
		}
		if got != want {
			t.Errorf("%s: grant = %+v, want %+v", when, got, want)
		}
	}

	spend, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the spend: %v", err)
	}
	defer func() { _ = spend.Rollback() }()
	var locked uuid.UUID
	if err := spend.QueryRowContext(ctx, `SELECT id FROM coin_grants WHERE id = $1 FOR UPDATE`, held).Scan(&locked); err != nil {
		t.Fatalf("lock the grant: %v", err)
	}

	runOnce()
	check("held grant while locked", held, state{remaining: 40})
	check("free grant while the other is locked", free, state{expiries: 1, expiredCoins: 25})

	if err := spend.Rollback(); err != nil {
		t.Fatalf("release the grant: %v", err)
	}
	runOnce()
	check("held grant after the next pass", held, state{expiries: 1, expiredCoins: 40})
	check("free grant after the next pass", free, state{expiries: 1, expiredCoins: 25})
}
