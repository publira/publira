package outbox_test

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// newDropLogger is a logger whose JSON lines a test reads back with
// assertDropLog.
func newDropLogger(t *testing.T) (*slog.Logger, *bytes.Buffer) {
	t.Helper()

	var logs bytes.Buffer
	return slog.New(slog.NewJSONHandler(&logs, nil)), &logs
}

// assertDropLog checks that the handler wrote exactly one line, the warning an
// event completed without its work leaves, naming the event, the row the reason
// is about, and the reason.
func assertDropLog(t *testing.T, logs *bytes.Buffer, event dbmodels.OutboxEvent, subjectID, reason string) {
	t.Helper()

	var record map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(logs.Bytes()), &record); err != nil {
		t.Fatalf("decode the one drop log line from %q: %v", logs.String(), err)
	}
	want := map[string]any{
		"level":      "WARN",
		"msg":        "dropped outbox event",
		"event_id":   event.ID.String(),
		"event_type": event.EventType,
		"subject_id": subjectID,
		"reason":     reason,
	}
	for key, value := range want {
		if got := record[key]; got != value {
			t.Errorf("%s = %v, want %v", key, got, value)
		}
	}
}
