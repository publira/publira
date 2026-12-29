package main

import (
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBTenantMemberUnlockSignIn(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	guard := sharedSignInCounters(t)
	spendSignInAllowance(t, guard, tenant.ID.String(), "reader@example.com")
	spendSignInAllowance(t, guard, loginguard.PlatformScope, "reader@example.com")

	stdout := tenantCommand(t, "", "member", "unlock-sign-in", "--tenant", "TENANTAAAAAA", "--email", "reader@example.com")
	if stdout != "Lifted the sign-in limit of reader@example.com on TENANTAAAAAA\n" {
		t.Fatalf("tenant member unlock-sign-in = %q", stdout)
	}
	if err := signInAllowed(guard, tenant.ID.String(), "reader@example.com"); err != nil {
		t.Fatalf("a sign-in to the tenant after the lift = %v, want it allowed", err)
	}
	// The same address on the Platform Console is another allowance.
	if err := signInAllowed(guard, loginguard.PlatformScope, "reader@example.com"); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the Platform Console after the tenant's lift code = %v, want what it spent to stand (err=%v)", connect.CodeOf(err), err)
	}
}
