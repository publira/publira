package platformapi

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// Two requests carrying the same reset link both find it unspent, because the
// read takes no lock. Holding the token row until both wait on their claim
// puts both of them inside that race every run; the claim then lets one
// through, and the other is answered as a replay of a spent link is.
func TestDBConfirmPasswordResetLetsOnlyOneOfTwoConcurrentResetsThrough(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	if _, err := authClient.RequestPasswordReset(ctx, &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)
	var payload []byte
	if err := pg.DB.QueryRow(`SELECT payload FROM outbox_events WHERE event_type = $1`, outbox.EventTypePlatformPasswordResetEmail).Scan(&payload); err != nil {
		t.Fatalf("read the queued reset mail: %v", err)
	}
	var reset outbox.PlatformPasswordResetEmailPayload
	if err := json.Unmarshal(payload, &reset); err != nil {
		t.Fatalf("decode reset payload: %v", err)
	}
	versionBefore := countRows(t, pg, `SELECT credentials_version FROM platform_users WHERE id = $1`, operator.ID)

	held, err := pg.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the link: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM platform_user_password_reset_tokens WHERE platform_user_id = $1 FOR UPDATE`, operator.ID); err != nil {
		t.Fatalf("hold the link row: %v", err)
	}

	candidates := []string{"first-new-password", "second-new-password"}
	errs := make(chan error, len(candidates))
	var wg sync.WaitGroup
	for _, candidate := range candidates {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := authClient.ConfirmPasswordReset(ctx, &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
				Token:       reset.Token,
				NewPassword: candidate,
			})
			errs <- err
		}()
	}
	testutil.WaitForBlockedBackends(t, pg.DB, len(candidates))
	if err := held.Rollback(); err != nil {
		t.Fatalf("release the link row: %v", err)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("ConfirmPasswordReset: %v", err)
		}
	}

	signedIn := 0
	for _, candidate := range candidates {
		_, err := authClient.Login(ctx, &publirasplatformv1.PlatformAuthServiceLoginRequest{
			Email:    operator.Email,
			Password: candidate,
		})
		switch {
		case err == nil:
			signedIn++
		case connect.CodeOf(err) != connect.CodeUnauthenticated:
			t.Fatalf("Login with %q: %v", candidate, err)
		}
	}
	if signedIn != 1 {
		t.Fatalf("passwords that sign in = %d, want exactly one of the two resets applied", signedIn)
	}
	if got := countRows(t, pg, `SELECT credentials_version FROM platform_users WHERE id = $1`, operator.ID); got != versionBefore+1 {
		t.Fatalf("credentials_version = %d, want %d: one reset ends the sessions once", got, versionBefore+1)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordChangedNoticeEmail); got != 1 {
		t.Fatalf("queued password changed notices = %d, want 1 for the one reset applied", got)
	}
}

// A password set from a reset link is reported to the operator's address, as a
// member of staff's is, and a second click on the same link reports nothing.
func TestDBConfirmPasswordResetQueuesOnePasswordChangedNotice(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := context.Background()

	if _, err := authClient.RequestPasswordReset(ctx, &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: operator.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	processPasswordResetRequests(t, pg)
	var payload []byte
	if err := pg.DB.QueryRow(`SELECT payload FROM outbox_events WHERE event_type = $1`, outbox.EventTypePlatformPasswordResetEmail).Scan(&payload); err != nil {
		t.Fatalf("read the queued reset mail: %v", err)
	}
	var reset outbox.PlatformPasswordResetEmailPayload
	if err := json.Unmarshal(payload, &reset); err != nil {
		t.Fatalf("decode reset payload: %v", err)
	}

	for attempt := range 2 {
		if _, err := authClient.ConfirmPasswordReset(ctx, &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
			Token:       reset.Token,
			NewPassword: "brand-new-password",
		}); err != nil {
			t.Fatalf("ConfirmPasswordReset %d: %v", attempt+1, err)
		}
	}

	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordChangedNoticeEmail); got != 1 {
		t.Fatalf("queued password changed notices = %d, want 1", got)
	}
	var notice outbox.PlatformPasswordChangedNoticeEmailPayload
	var tenantNamed bool
	if err := pg.DB.QueryRow(`SELECT payload, tenant_id IS NOT NULL FROM outbox_events WHERE event_type = $1`, outbox.EventTypePlatformPasswordChangedNoticeEmail).Scan(&payload, &tenantNamed); err != nil {
		t.Fatalf("read the queued notice: %v", err)
	}
	if err := json.Unmarshal(payload, &notice); err != nil {
		t.Fatalf("decode notice payload: %v", err)
	}
	if notice.PlatformUserID != operator.ID.String() {
		t.Fatalf("notice platform_user_id = %q, want %s", notice.PlatformUserID, operator.ID)
	}
	if tenantNamed {
		t.Fatal("the notice names a tenant, want none")
	}
}
