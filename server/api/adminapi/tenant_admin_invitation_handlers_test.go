package adminapi

import (
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// An invitation is expired from the instant expires_at names, not only after
// it: the last moment it admits anyone is the one just before.
func TestAdminInvitationStatusExpiresAtTheExpiryInstant(t *testing.T) {
	t.Parallel()

	expiresAt := time.Date(2026, time.December, 9, 12, 0, 0, 0, time.UTC)
	invitation := dbmodels.TenantAdminInvitation{ExpiresAt: expiresAt}

	for _, tc := range []struct {
		name string
		now  time.Time
		want string
	}{
		{name: "just before the expiry", now: expiresAt.Add(-time.Nanosecond), want: "pending"},
		{name: "at the expiry", now: expiresAt, want: "expired"},
		{name: "at the expiry in another zone", now: expiresAt.In(time.FixedZone("UTC+9", 9*60*60)), want: "expired"},
		{name: "just after the expiry", now: expiresAt.Add(time.Nanosecond), want: "expired"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := adminInvitationStatus(invitation, tc.now); got != tc.want {
				t.Fatalf("adminInvitationStatus at %s with expires_at %s = %q, want %q", tc.now, expiresAt, got, tc.want)
			}
		})
	}
}
