package tenantmembers

import (
	"errors"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

func TestNormalizeEmail(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		want    string
		wantErr error
	}{
		{name: "bare address lowercased", raw: " John@Example.com ", want: "john@example.com"},
		{name: "display name dropped", raw: "John <John@Example.com>", want: "john@example.com"},
		{name: "blank", raw: "  ", wantErr: ErrEmailRequired},
		{name: "not an address", raw: "john", wantErr: ErrInvalidEmail},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeEmail(tc.raw)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("NormalizeEmail(%q) error = %v, want %v", tc.raw, err, tc.wantErr)
			}
			if got != tc.want {
				t.Fatalf("NormalizeEmail(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}

// An invitation is expired from the instant expires_at names, not only after
// it: the last moment it admits anyone is the one just before.
func TestInvitationStatusExpiresAtTheExpiryInstant(t *testing.T) {
	t.Parallel()

	expiresAt := time.Date(2026, time.December, 9, 12, 0, 0, 0, time.UTC)
	invitation := dbmodels.TenantAdminInvitation{ExpiresAt: expiresAt}

	for _, tc := range []struct {
		name string
		now  time.Time
		want string
	}{
		{name: "just before the expiry", now: expiresAt.Add(-time.Nanosecond), want: StatusPending},
		{name: "at the expiry", now: expiresAt, want: StatusExpired},
		{name: "at the expiry in another zone", now: expiresAt.In(time.FixedZone("UTC+9", 9*60*60)), want: StatusExpired},
		{name: "just after the expiry", now: expiresAt.Add(time.Nanosecond), want: StatusExpired},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := InvitationStatus(invitation, tc.now); got != tc.want {
				t.Fatalf("InvitationStatus at %s with expires_at %s = %q, want %q", tc.now, expiresAt, got, tc.want)
			}
		})
	}
}
