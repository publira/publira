package contentstats

import (
	"testing"
	"time"

	"github.com/publira/publira/server/internal/tenantday"
)

func TestEventsGone(t *testing.T) {
	// 2026-08-28 begins at 2026-08-27T15:00Z in Seoul and at
	// 2026-08-28T07:00Z in Los Angeles, so a cutoff between UTC's midnight and
	// either of those gets a different answer there than it does in UTC.
	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	tests := []struct {
		name   string
		zone   string
		cutoff time.Time
		want   bool
	}{
		{name: "the day begins after the cutoff", zone: "UTC", cutoff: time.Date(2026, time.August, 27, 23, 59, 59, 0, time.UTC), want: false},
		{name: "the day begins exactly at the cutoff", zone: "UTC", cutoff: time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC), want: false},
		{name: "the cutoff falls inside the day", zone: "UTC", cutoff: time.Date(2026, time.August, 28, 12, 0, 0, 0, time.UTC), want: true},
		{name: "the day ended before the cutoff", zone: "UTC", cutoff: time.Date(2026, time.September, 2, 0, 0, 0, 0, time.UTC), want: true},
		{name: "Seoul's day begins exactly at the cutoff", zone: "Asia/Seoul", cutoff: time.Date(2026, time.August, 27, 15, 0, 0, 0, time.UTC), want: false},
		{name: "Seoul's day has begun by a cutoff before UTC's", zone: "Asia/Seoul", cutoff: time.Date(2026, time.August, 27, 20, 0, 0, 0, time.UTC), want: true},
		{name: "Los Angeles's day has not begun by a cutoff after UTC's", zone: "America/Los_Angeles", cutoff: time.Date(2026, time.August, 28, 3, 0, 0, 0, time.UTC), want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := EventsGone(tenantday.Tenant{TimeZone: tt.zone}, statDate, tt.cutoff)
			if err != nil {
				t.Fatalf("EventsGone: %v", err)
			}
			if got != tt.want {
				t.Fatalf("EventsGone = %t, want %t", got, tt.want)
			}
		})
	}
}

func TestEventsGoneRejectsAnUnloadableZone(t *testing.T) {
	statDate := time.Date(2026, time.August, 28, 0, 0, 0, 0, time.UTC)
	if _, err := EventsGone(tenantday.Tenant{TimeZone: "Mars/Olympus_Mons"}, statDate, statDate); err == nil {
		t.Fatal("EventsGone error = nil, want a failure naming the zone")
	}
}
