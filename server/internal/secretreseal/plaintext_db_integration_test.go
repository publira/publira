package secretreseal_test

import (
	"bytes"
	"context"
	"database/sql"
	"log/slog"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretreseal"
	"github.com/publira/publira/server/internal/testutil"
)

func refusesPlaintext(t *testing.T, db *sql.DB) bool {
	t.Helper()
	refused, err := secretreseal.RefusesPlaintext(context.Background(), db)
	if err != nil {
		t.Fatalf("RefusesPlaintext: %v", err)
	}
	return refused
}

func readString(t *testing.T, db *sql.DB, query string) string {
	t.Helper()
	var value string
	if err := db.QueryRowContext(context.Background(), query).Scan(&value); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return value
}

const (
	storedSMTPPassword  = `SELECT password_encrypted FROM platform_smtp_config`
	storedWebhookSecret = `SELECT secret_encrypted FROM tenant_webhook_endpoints`
	storedRevokedToken  = `SELECT payload->>'refresh_token_encrypted' FROM outbox_events WHERE idempotency_key = 'revoke'`
)

// seedPlaintext stores a value in no envelope for the platform, for a tenant,
// and in an outbox payload, beside an announcement whose text names a sealed
// member, and answers the tenant.
func seedPlaintext(t *testing.T, pg *testutil.PostgresEnv) uuid.UUID {
	t.Helper()
	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	exec(t, pg.DB, `INSERT INTO platform_smtp_config (host, port, username, password_encrypted, encryption, from_address)
		VALUES ('smtp.example.com', 587, 'mailer', 'smtp-password', 'starttls', 'noreply@example.com')`)
	exec(t, pg.DB, `INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://crm.example.com/publira', 'whsec_secret', 'whsec_••••', ARRAY['purchase.completed'])`,
		uuid.Must(uuid.NewV7()), tenant.ID)
	exec(t, pg.DB, `INSERT INTO outbox_events (id, tenant_id, event_type, idempotency_key, payload)
		VALUES ($1, $2, 'apple_sign_in_token_revoke', 'revoke', $3)`,
		uuid.New(), tenant.ID, sealedJSON(t, map[string]any{
			"tenant_id":               tenant.ID.String(),
			"client_id":               "com.example.web",
			"refresh_token_encrypted": "refresh-token",
		}))
	exec(t, pg.DB, `INSERT INTO outbox_events (id, event_type, idempotency_key, payload)
		VALUES ($1, 'announcement_notification', 'plain', $2)`, uuid.New(), sealedJSON(t, map[string]any{
		"body": `the member "code_encrypted": "text"`,
	}))
	return tenant.ID
}

func TestDBRunSealsWhatIsStoredUnsealed(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	mgr := manager(t, "k1", "k1")
	tenantID := seedPlaintext(t, pg)
	announcement := outboxPayload(t, pg.DB, "plain")

	report, err := secretreseal.Run(ctx, pg.DB, mgr, secretreseal.Options{DryRun: true})
	if err != nil {
		t.Fatalf("dry Run: %v", err)
	}
	if want := (secretreseal.Counts{Resealed: 3}); report.Plaintext != want || len(report.Keys) != 0 {
		t.Fatalf("dry report = %+v, want %+v values that are not sealed alone", report, want)
	}
	if got := readString(t, pg.DB, storedSMTPPassword); got != "smtp-password" {
		t.Fatalf("a dry run changed the stored password to %q", got)
	}
	if refusesPlaintext(t, pg.DB) {
		t.Fatal("a dry run recorded that values that are not sealed are refused")
	}

	var logs bytes.Buffer
	report, err = secretreseal.Run(ctx, pg.DB, mgr, secretreseal.Options{Logger: slog.New(slog.NewTextHandler(&logs, nil))})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (secretreseal.Counts{Resealed: 3}); report.Plaintext != want || report.Unreadable() != 0 {
		t.Fatalf("report = %+v, want %+v values that were not sealed", report, want)
	}
	for _, stored := range []struct {
		query, plaintext string
		binding          secretcrypto.Binding
	}{
		{storedSMTPPassword, "smtp-password", secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword)},
		{storedWebhookSecret, "whsec_secret", secretcrypto.ForTenant(tenantID, secretcrypto.PurposeWebhookSecret)},
		{storedRevokedToken, "refresh-token", secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleRefreshToken)},
	} {
		sealed := readString(t, pg.DB, stored.query)
		if !mgr.EncryptedWithPrimary(sealed) {
			t.Fatalf("%s = %q after the run, want it sealed", stored.query, sealed)
		}
		if got, err := mgr.DecryptString(stored.binding, sealed); err != nil || got != stored.plaintext {
			t.Fatalf("%s opens as %q, %v; want %q", stored.query, got, err, stored.plaintext)
		}
	}
	if got := outboxPayload(t, pg.DB, "plain"); got != announcement {
		t.Fatalf("the announcement = %s after the run, want it left as %s", got, announcement)
	}
	for _, want := range []string{"column=platform_smtp_config.password_encrypted", "column=tenant_webhook_endpoints.secret_encrypted", "path=$.refresh_token_encrypted"} {
		if !strings.Contains(logs.String(), want) {
			t.Fatalf("log does not name %q:\n%s", want, logs.String())
		}
	}
	for _, secret := range []string{"smtp-password", "whsec_secret", "refresh-token"} {
		if strings.Contains(logs.String(), secret) {
			t.Fatalf("log quotes the secret %q:\n%s", secret, logs.String())
		}
	}
	if !refusesPlaintext(t, pg.DB) || !refusesUnbound(t, pg.DB) {
		t.Fatal("a run that sealed every value did not record both refusals")
	}
}

// Once a run has recorded that every value is sealed, one written in unsealed
// afterwards is left as it is and counted as unreadable, rather than sealed for
// the row it was written into.
func TestDBRunLeavesPlaintextWrittenInAfterItsRecord(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	mgr := manager(t, "k1", "k1")
	seedPlaintext(t, pg)
	if _, err := secretreseal.Run(context.Background(), pg.DB, mgr, secretreseal.Options{}); err != nil {
		t.Fatalf("first Run: %v", err)
	}
	exec(t, pg.DB, `UPDATE tenant_webhook_endpoints SET secret_encrypted = 'written in'`)

	report, err := secretreseal.Run(context.Background(), pg.DB, mgr, secretreseal.Options{})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := (secretreseal.Counts{Unreadable: 1}); report.Plaintext != want || report.Unreadable() != 1 {
		t.Fatalf("report = %+v, want the value counted as unreadable", report)
	}
	if got := readString(t, pg.DB, storedWebhookSecret); got != "written in" {
		t.Fatalf("the value = %q after the run, want it left as it is", got)
	}
}

// A record an earlier release's run wrote refuses v1 envelopes alone, since
// that run did not look for a value that is not sealed, and a run of this
// release adds to it.
func TestDBRunAddsToTheRecordOfAnEarlierRelease(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	seedPlaintext(t, pg)
	exec(t, pg.DB, `INSERT INTO secret_seal_state DEFAULT VALUES`)
	if !refusesUnbound(t, pg.DB) || refusesPlaintext(t, pg.DB) {
		t.Fatal("the earlier release's record does not refuse v1 envelopes alone")
	}
	const refusedAt = `SELECT v1_refused_at::text FROM secret_seal_state`
	before := readString(t, pg.DB, refusedAt)

	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k1", "k1"), secretreseal.Options{})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (secretreseal.Counts{Resealed: 3}); report.Plaintext != want {
		t.Fatalf("report = %+v, want %+v values that were not sealed", report, want)
	}
	if !refusesPlaintext(t, pg.DB) {
		t.Fatal("the run did not record that values that are not sealed are refused")
	}
	if got := readString(t, pg.DB, refusedAt); got != before {
		t.Fatalf("v1_refused_at = %s after the run, want it kept at %s", got, before)
	}
}

// An envelope of a version only a later release knows is not sealed as if it
// were the secret, which would leave it opening to the envelope.
func TestDBRunLeavesAnEnvelopeOfALaterRelease(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	seedPlaintext(t, pg)
	const later = "enc:v3:k1:nonce:ciphertext"
	exec(t, pg.DB, `UPDATE tenant_webhook_endpoints SET secret_encrypted = $1`, later)

	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k1", "k1"), secretreseal.Options{})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if report.Unreadable() != 1 || report.Plaintext.Unreadable != 0 {
		t.Fatalf("report = %+v, want the envelope alone unreadable", report)
	}
	if got := readString(t, pg.DB, storedWebhookSecret); got != later {
		t.Fatalf("the envelope = %q after the run, want it left as it is", got)
	}
	if refusesPlaintext(t, pg.DB) || refusesUnbound(t, pg.DB) {
		t.Fatal("a run that left a value as it is recorded a refusal")
	}
}

// A blank value holds no secret, so it neither fails a run nor is counted.
func TestDBRunPassesOverABlankValue(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	seedPlaintext(t, pg)
	exec(t, pg.DB, `UPDATE tenant_webhook_endpoints SET secret_encrypted = ''`)

	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k1", "k1"), secretreseal.Options{})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := (secretreseal.Counts{Resealed: 2}); report.Plaintext != want || report.Unreadable() != 0 {
		t.Fatalf("report = %+v, want %+v values that were not sealed", report, want)
	}
	if got := readString(t, pg.DB, storedWebhookSecret); got != "" {
		t.Fatalf("the blank value = %q after the run, want it left blank", got)
	}
}
