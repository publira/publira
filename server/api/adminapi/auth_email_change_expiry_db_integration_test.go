package adminapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/mfachallenges"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A confirmation checked just before its request expired can wait on the
// account long enough for the request to expire and the purge to run. The
// change then does not go through: going through, it would complete a request
// the purge may already have deleted, and queue a notice that finds no request
// to read the addresses from.
func TestDBAdminConfirmEmailChangeRefusesARequestThatExpiredWhileItWaited(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()
	ctx := context.Background()

	if _, err := client.RequestEmailChange(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
		Tenant:          tenant.tenantContext(),
		CurrentEmail:    tenant.User.Email,
		NewEmail:        "moved@tenant-a.example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	var links []string
	for _, event := range env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail) {
		var payload outbox.AdminEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		links = append(links, payload.Token)
	}
	if len(links) != 2 {
		t.Fatalf("email change links = %d, want 2", len(links))
	}
	if _, err := client.ConfirmEmailChange(ctx, &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
		Tenant: tenant.tenantContext(),
		Token:  links[0],
	}); err != nil {
		t.Fatalf("ConfirmEmailChange with the first link: %v", err)
	}

	// The request is left a few seconds, long enough for the confirmation of
	// the other side to pass its checks and reach the account, which another
	// transaction holds.
	if _, err := env.PG.DB.ExecContext(ctx, "UPDATE user_email_change_tokens SET expires_at = now() + interval '5 seconds' WHERE user_id = $1", tenant.User.ID); err != nil {
		t.Fatalf("shorten the request: %v", err)
	}
	holder, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the holding transaction: %v", err)
	}
	defer holder.Rollback() //nolint:errcheck
	if _, err := holder.ExecContext(ctx, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", tenant.User.ID); err != nil {
		t.Fatalf("lock the account: %v", err)
	}
	confirmed := make(chan error, 1)
	go func() {
		_, err := client.ConfirmEmailChange(ctx, &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
			Tenant: tenant.tenantContext(),
			Token:  links[1],
		})
		confirmed <- err
	}()
	testutil.WaitForBlockedBackend(t, env.PG.DB)

	// Meanwhile the request expires and the purge runs.
	waitUntilEmailChangeRequestExpired(t, env.PG.DB, tenant.User.ID)
	if _, err := mfachallenges.New(env.PG.OpenContentStatsDB(t)).Run(ctx, mfachallenges.Options{Cutoff: time.Now().UTC()}); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if err := holder.Rollback(); err != nil {
		t.Fatalf("release the account: %v", err)
	}

	if err := <-confirmed; connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ConfirmEmailChange code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	user, err := dbmodels.New(env.PG.DB).GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.Tenant.ID, ID: tenant.User.ID})
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if user.Email != tenant.User.Email {
		t.Fatalf("email = %q, want the refused change to leave %q", user.Email, tenant.User.Email)
	}
	if notices := env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangedNoticeEmail); len(notices) != 0 {
		t.Fatalf("queued %d notices of a change that did not go through", len(notices))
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
