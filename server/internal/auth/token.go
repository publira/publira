package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"golang.org/x/crypto/bcrypt"

	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/logging"
)

// AccessTokenTTL is defined in jwt.go (24h).

// HashToken returns a hex-encoded SHA-256 digest (email tokens, reset tokens, etc.).
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func HashPassword(password string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

func VerifyPassword(password, storedHash string) bool {
	return compareHashAndPassword([]byte(storedHash), []byte(password)) == nil
}

// compareHashAndPassword is the one bcrypt comparison every check here goes
// through, kept in a variable so that a test can see it run.
var compareHashAndPassword = bcrypt.CompareHashAndPassword

// unmatchedPasswordHash is a bcrypt hash, at the cost [HashPassword] uses, of
// a random value that was thrown away. [RejectPassword] compares against it so
// that a refusal costs the same bcrypt computation as a wrong password.
const unmatchedPasswordHash = "$2a$10$BH9WeK/3iJDTJH1Vo/Z1vuLlRAnc/zQ3rtpssknOz3SJskiO.HcOm"

// RejectPassword spends the bcrypt comparison a password check would, and
// matches nothing. A sign-in calls it where no account holds the address, so
// that the refusal takes as long as one for a wrong password and its timing
// does not tell which addresses are registered.
func RejectPassword(password string) {
	_ = compareHashAndPassword([]byte(unmatchedPasswordHash), []byte(password))
}

// VerifyUserPassword checks password against a users row. An account that
// signed up through a provider has no password, and no password matches it;
// it is refused after the same bcrypt computation as a wrong password.
func VerifyUserPassword(password string, storedHash sql.NullString) bool {
	if !storedHash.Valid {
		RejectPassword(password)
		return false
	}
	return VerifyPassword(password, storedHash.String)
}

// BearerTokenFromHeader extracts the token from Authorization: Bearer <token>.
func BearerTokenFromHeader(headers *connect.Header) (string, bool) {
	return BearerToken(headers.Get("Authorization"))
}

// BearerToken extracts the token from an Authorization header value of the
// form "Bearer <token>".
func BearerToken(authorization string) (string, bool) {
	raw := strings.TrimSpace(authorization)
	if raw == "" {
		return "", false
	}
	const prefix = "Bearer "
	if len(raw) < len(prefix) || !strings.EqualFold(raw[:len(prefix)], prefix) {
		return "", false
	}
	token := strings.TrimSpace(raw[len(prefix):])
	if token == "" {
		return "", false
	}
	return token, true
}

// AuditEvent logs one step of a sign-in flow for the RPC ctx is serving, with
// the client address [clientip.Resolver.Middleware] determined for it.
func AuditEvent(ctx context.Context, action, outcome, tenantPublicID, userPublicID, reason string) {
	clientIP := clientip.FromContext(ctx)
	var userAgent string
	if info, ok := connect.CallInfoForServerContext(ctx); ok {
		userAgent = info.RequestHeader().Get("User-Agent")
	}
	// Logged without ctx, so the line carries no trace IDs: the sign-in it
	// records is identified by its own fields.
	logging.Audit(slog.Default()).Log(context.Background(), slog.LevelInfo, fmt.Sprintf(
		"audit auth action=%s outcome=%s tenant_public_id=%s user_public_id=%s reason=%s client_ip=%s user_agent=%q",
		action,
		outcome,
		tenantPublicID,
		userPublicID,
		reason,
		clientIP,
		userAgent,
	))
}

// FormatExpiresAt formats token expiry for API responses.
func FormatExpiresAt(t time.Time) string {
	return t.UTC().Format(time.RFC3339)
}
