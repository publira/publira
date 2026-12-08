package adminapi

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Two requests carrying the same reset link both find it unspent, because the
// read takes no lock. Holding the token row until both wait on their claim
// puts both of them inside that race every run; the claim then lets one
// through, and the other is answered as a replay of a spent link is.
func TestDBAdminConfirmPasswordResetLetsOnlyOneOfTwoConcurrentResetsThrough(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()
	ctx := context.Background()

	if _, err := client.RequestPasswordReset(ctx, &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  tenant.User.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processPasswordResetRequests(t)
	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail)
	if len(events) != 1 {
		t.Fatalf("pending reset events = %d, want 1", len(events))
	}
	var reset outbox.AdminPasswordResetEmailPayload
	if err := json.Unmarshal(events[0].Payload, &reset); err != nil {
		t.Fatalf("decode reset payload: %v", err)
	}

	var versionBefore int
	if err := env.PG.DB.QueryRow(`SELECT credentials_version FROM users WHERE id = $1`, tenant.User.ID).Scan(&versionBefore); err != nil {
		t.Fatalf("read credentials_version: %v", err)
	}

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the link: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM user_password_reset_tokens WHERE user_id = $1 FOR UPDATE`, tenant.User.ID); err != nil {
		t.Fatalf("hold the link row: %v", err)
	}

	candidates := []string{"first-new-password", "second-new-password"}
	errs := make(chan error, len(candidates))
	var wg sync.WaitGroup
	for _, candidate := range candidates {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := client.ConfirmPasswordReset(ctx, &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
				Tenant:      tenant.tenantContext(),
				Token:       reset.Token,
				NewPassword: candidate,
			})
			errs <- err
		}()
	}
	testutil.WaitForBlockedBackends(t, env.PG.DB, len(candidates))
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
		_, err := client.Login(ctx, &publiraadminv1.AdminAuthServiceLoginRequest{
			Tenant:   tenant.tenantContext(),
			Email:    tenant.User.Email,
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
	var versionAfter int
	if err := env.PG.DB.QueryRow(`SELECT credentials_version FROM users WHERE id = $1`, tenant.User.ID).Scan(&versionAfter); err != nil {
		t.Fatalf("read credentials_version: %v", err)
	}
	if versionAfter != versionBefore+1 {
		t.Fatalf("credentials_version = %d, want %d: one reset ends the sessions once", versionAfter, versionBefore+1)
	}
}
