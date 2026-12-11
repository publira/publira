package auth

import (
	"bytes"
	"database/sql"
	"log/slog"
	"slices"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"

	"github.com/publira/publira/server/internal/logging"
)

// The sign-in record is written at INFO even where the log is turned down to
// WARN. The test swaps the slog default, so it cannot run in parallel.
func TestAuditEventSurvivesAQuieterLogLevel(t *testing.T) {
	t.Setenv(logging.FormatEnv, "")
	t.Setenv(logging.LevelEnv, "warn")

	var buf bytes.Buffer
	logger, err := logging.New(&buf, slog.LevelInfo)
	if err != nil {
		t.Fatalf("logging.New: %v", err)
	}
	previous := slog.Default()
	slog.SetDefault(logger)
	t.Cleanup(func() { slog.SetDefault(previous) })

	AuditEvent(t.Context(), "admin_login", "failure", "t-1", "", "invalid_credentials")
	slog.Info("not an audit record")

	got := strings.TrimSuffix(buf.String(), "\n")
	if strings.Contains(got, "\n") || !strings.Contains(got, `level=INFO msg="audit auth action=admin_login outcome=failure`) {
		t.Errorf("records = %q, want the audit auth record alone", got)
	}
}

// A refusal for an address with no account, or an account with no password,
// runs the same bcrypt comparison as a wrong password, at the cost a stored
// password is hashed with. The test swaps the package's comparison, so it
// cannot run in parallel.
func TestRefusalWithoutAStoredPasswordRunsBcrypt(t *testing.T) {
	cost, err := bcrypt.Cost([]byte(unmatchedPasswordHash))
	if err != nil {
		t.Fatalf("unmatched hash is not a bcrypt hash: %v", err)
	}
	if cost != bcrypt.DefaultCost {
		t.Fatalf("unmatched hash cost = %d, want the cost HashPassword uses, %d", cost, bcrypt.DefaultCost)
	}

	var compared []string
	original := compareHashAndPassword
	compareHashAndPassword = func(hash, password []byte) error {
		compared = append(compared, string(hash))
		return original(hash, password)
	}
	t.Cleanup(func() { compareHashAndPassword = original })

	RejectPassword("correct horse")
	if VerifyUserPassword("correct horse", sql.NullString{}) {
		t.Fatal("an account with no password accepted one")
	}
	if want := []string{unmatchedPasswordHash, unmatchedPasswordHash}; !slices.Equal(compared, want) {
		t.Fatalf("compared against %q, want %q", compared, want)
	}
}
