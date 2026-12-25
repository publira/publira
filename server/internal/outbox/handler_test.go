package outbox

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// assertListedFor fails unless a recipient query was called and every call
// named tenantID. A stub answers its rows whatever tenant it is asked for, so
// this is what tells a handler that would list another tenant's readers from
// one that lists the event's own.
func assertListedFor(t *testing.T, query string, listed []uuid.UUID, tenantID uuid.UUID) {
	t.Helper()
	if len(listed) == 0 {
		t.Fatalf("%s was never called", query)
	}
	for i, got := range listed {
		if got != tenantID {
			t.Fatalf("%s call %d named tenant %s, want the event's %s", query, i+1, got, tenantID)
		}
	}
}

func TestHandleTestEvent(t *testing.T) {
	t.Parallel()

	tenantID := uuid.Must(uuid.NewV7())
	cases := []struct {
		name     string
		payload  TestPayload
		attempts int32
		wantErr  bool
	}{
		{name: "success", payload: TestPayload{TenantID: tenantID.String()}},
		{name: "forced fail", payload: TestPayload{TenantID: tenantID.String(), Fail: true}, wantErr: true},
		{
			name:     "fail until attempt still failing",
			payload:  TestPayload{TenantID: tenantID.String(), FailUntilAttempt: 2},
			attempts: 1,
			wantErr:  true,
		},
		{
			name:     "fail until attempt then success",
			payload:  TestPayload{TenantID: tenantID.String(), FailUntilAttempt: 2},
			attempts: 2,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			body, err := json.Marshal(tc.payload)
			if err != nil {
				t.Fatal(err)
			}
			err = HandleTestEvent(t.Context(), dbmodels.OutboxEvent{
				EventType: EventTypeTest,
				Payload:   body,
				Attempts:  tc.attempts,
			})
			if tc.wantErr {
				if err == nil {
					t.Fatal("expected error")
				}
				return
			}
			if err != nil {
				t.Fatalf("HandleTestEvent: %v", err)
			}
		})
	}

	t.Run("invalid json is permanent", func(t *testing.T) {
		t.Parallel()
		err := HandleTestEvent(t.Context(), dbmodels.OutboxEvent{
			EventType: EventTypeTest,
			Payload:   json.RawMessage(`{`),
		})
		if !IsPermanent(err) {
			t.Fatalf("error = %v, want permanent", err)
		}
	})
}

func TestRegistryLookup(t *testing.T) {
	t.Parallel()

	r := NewRegistry()
	if _, ok := r.Lookup(EventTypeTest); ok {
		t.Fatal("new registry already handles outbox_test")
	}
	r.Register(EventTypeTest, HandleTestEvent)
	h, ok := r.Lookup(EventTypeTest)
	if !ok || h == nil {
		t.Fatal("registered event not looked up")
	}
	if _, ok := r.Lookup("unknown.event"); ok {
		t.Fatal("unknown event looked up")
	}
	if _, ok := (*Registry)(nil).Lookup(EventTypeTest); ok {
		t.Fatal("nil registry looked up")
	}
}
