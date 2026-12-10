package testutil

import (
	"bytes"
	"log/slog"
	"strings"
	"sync"
	"testing"
)

// AuthAuditLog collects the sign-in records auth.AuditEvent writes. Those
// records go to the slog default rather than to a logger a handler is built
// with, so capturing them replaces the default for the rest of the test: a
// test that calls CaptureAuthAudit cannot run in parallel with any other.
type AuthAuditLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

// CaptureAuthAudit points the slog default at a new AuthAuditLog until the
// test ends.
func CaptureAuthAudit(t *testing.T) *AuthAuditLog {
	t.Helper()

	log := &AuthAuditLog{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(log, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return log
}

// Write takes the records of handlers running on the server's goroutines.
func (l *AuthAuditLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

// Count reports how many sign-in records name action, outcome, and reason.
func (l *AuthAuditLog) Count(action, outcome, reason string) int {
	l.mu.Lock()
	defer l.mu.Unlock()

	head := "audit auth action=" + action + " outcome=" + outcome + " "
	tail := " reason=" + reason + " "
	count := 0
	for line := range strings.Lines(l.buf.String()) {
		if strings.Contains(line, head) && strings.Contains(line, tail) {
			count++
		}
	}
	return count
}
