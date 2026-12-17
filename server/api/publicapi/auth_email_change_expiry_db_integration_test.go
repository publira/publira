package publicapi

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/mfachallenges"
	"github.com/publira/publira/server/internal/outbox"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A confirmation checked just before its request expired can wait on the
// account long enough for the request to expire and the purge to run. The
// change then does not go through: going through, it would complete a request
// the purge may already have deleted, and queue a notice that finds no request
// to read the addresses from.
func TestDBConfirmEmailChangeRefusesARequestThatExpiredWhileItWaited(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	ctx := context.Background()

	if _, err := env.authClient().RequestEmailChange(testutil.WithBearer(ctx, tokenFor(t, tenant, member)), &publirav1.RequestEmailChangeRequest{
		Tenant:          tenantContext(tenant),
		CurrentEmail:    member.Email,
		NewEmail:        "moved@tenant-a.example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	links := emailChangeLinks(t, env)
	if len(links) != 2 {
		t.Fatalf("email change links = %d, want 2", len(links))
	}
	if _, err := env.authClient().ConfirmEmailChange(ctx, &publirav1.ConfirmEmailChangeRequest{
		Tenant: tenantContext(tenant),
		Token:  links[0],
	}); err != nil {
		t.Fatalf("ConfirmEmailChange with the first link: %v", err)
	}

	// The request is left a few seconds, long enough for the confirmation of
	// the other side to pass its checks and reach the account, which another
	// transaction holds.
	if _, err := env.PG.DB.ExecContext(ctx, "UPDATE user_email_change_tokens SET expires_at = now() + interval '5 seconds' WHERE user_id = $1", member.ID); err != nil {
		t.Fatalf("shorten the request: %v", err)
	}
	holder, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the holding transaction: %v", err)
	}
	defer holder.Rollback() //nolint:errcheck
	if _, err := holder.ExecContext(ctx, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", member.ID); err != nil {
		t.Fatalf("lock the account: %v", err)
	}
	confirmed := make(chan error, 1)
	go func() {
		_, err := env.authClient().ConfirmEmailChange(ctx, &publirav1.ConfirmEmailChangeRequest{
			Tenant: tenantContext(tenant),
			Token:  links[1],
		})
		confirmed <- err
	}()
	testutil.WaitForBlockedBackend(t, env.PG.DB)

	// Meanwhile the request expires and the purge runs.
	waitUntilEmailChangeRequestExpired(t, env.PG.DB, member.ID)
	if _, err := mfachallenges.New(env.PG.OpenContentStatsDB(t)).Run(ctx, mfachallenges.Options{Cutoff: time.Now().UTC()}); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if err := holder.Rollback(); err != nil {
		t.Fatalf("release the account: %v", err)
	}

	if err := <-confirmed; connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmEmailChange code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if kept := countRows(t, env, `SELECT count(*) FROM users WHERE id = $1 AND email = $2`, member.ID, member.Email); kept != 1 {
		t.Fatal("the refused change moved the address")
	}
	if notices := countRows(t, env, `SELECT count(*) FROM outbox_events WHERE event_type = $1`, outbox.EventTypeReaderEmailChangedNoticeEmail); notices != 0 {
		t.Fatalf("queued %d notices of a change that did not go through", notices)
	}
}

// waitUntilEmailChangeRequestExpired returns once the account's change request
// has passed its expires_at by the database's clock, which is the one the
// purge reads.
func waitUntilEmailChangeRequestExpired(t *testing.T, db *sql.DB, userID uuid.UUID) {
	t.Helper()

	deadline := time.Now().Add(30 * time.Second)
	for {
		var live int
		if err := db.QueryRow(`SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1 AND expires_at >= now()`, userID).Scan(&live); err != nil {
			t.Fatalf("read the request's expiry: %v", err)
		}
		if live == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the request never expired")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
