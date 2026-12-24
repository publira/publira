package secretreseal_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretcrypto/secretcryptotest"
	"github.com/publira/publira/server/internal/secretreseal"
	"github.com/publira/publira/server/internal/testutil"
)

// manager holds the keys keyIDs name. A key's material follows from its ID,
// so k1 is the same key in every manager that holds it.
func manager(t *testing.T, primary string, keyIDs ...string) *secretcrypto.Manager {
	t.Helper()
	keys := map[string][]byte{}
	for _, id := range keyIDs {
		keys[id] = bytes.Repeat([]byte{id[len(id)-1]}, 32)
	}
	mgr, err := secretcrypto.NewManager(keys, primary)
	if err != nil {
		t.Fatalf("secretcrypto.NewManager: %v", err)
	}
	return mgr
}

// encrypter seals a value: a [*secretcrypto.Manager], or a
// [secretcryptotest.V1Sealer] that seals it as the previous release did.
type encrypter interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
}

// sealedByPreviousRelease seals with key id in a v1 envelope, as releases before bound
// envelopes stored every value.
func sealedByPreviousRelease(id string) secretcryptotest.V1Sealer {
	return secretcryptotest.V1Sealer{KeyID: id, Key: bytes.Repeat([]byte{id[len(id)-1]}, 32)}
}

func seal(t *testing.T, mgr encrypter, b secretcrypto.Binding, plaintext string) string {
	t.Helper()
	sealed, err := mgr.EncryptString(b, plaintext)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	return sealed
}

func sealedJSON(t *testing.T, fields map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(fields)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	return string(raw)
}

func exec(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

// bindings is what each plaintext a test seals is sealed for.
type bindings map[string]secretcrypto.Binding

// seal seals plaintext with mgr for b, and records b as what it is sealed for.
func (bs bindings) seal(t *testing.T, mgr encrypter, b secretcrypto.Binding, plaintext string) string {
	t.Helper()
	bs[plaintext] = b
	return seal(t, mgr, b, plaintext)
}

// seedEveryColumn stores a value sealed with sealer in every column that holds
// one, the way each save path stores it, and answers what each plaintext is
// sealed for.
func seedEveryColumn(t *testing.T, pg *testutil.PostgresEnv, sealer encrypter) bindings {
	t.Helper()
	db := pg.DB
	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMIN0000001", "admin@example.com", "Admin")
	reader := pg.SeedEndUser(t, tenant.ID, "READER000001", "reader@example.com", "Reader")
	bs := bindings{}
	platform := func(p secretcrypto.Purpose) secretcrypto.Binding { return secretcrypto.ForPlatform(p) }
	tenantOf := func(p secretcrypto.Purpose) secretcrypto.Binding { return secretcrypto.ForTenant(tenant.ID, p) }

	exec(t, db, `INSERT INTO platform_smtp_config (host, port, username, password_encrypted, encryption, from_address)
		VALUES ('smtp.example.com', 587, 'mailer', $1, 'starttls', 'noreply@example.com')`, bs.seal(t, sealer, platform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password"))
	exec(t, db, `INSERT INTO platform_sign_in_config (google_client_id, google_client_secret_encrypted,
			microsoft_client_id, microsoft_directory_id, microsoft_client_secret_encrypted)
		VALUES ('123-web.apps.googleusercontent.com', $1,
			'11111111-2222-3333-4444-555555555555', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', $2)`,
		bs.seal(t, sealer, platform(secretcrypto.PurposePlatformGoogleClientSecret), "google-client-secret"),
		bs.seal(t, sealer, platform(secretcrypto.PurposePlatformMicrosoftClientSecret), "platform-microsoft-client-secret"))
	exec(t, db, `INSERT INTO platform_storage_config (bucket, region, access_key_id, secret_access_key_encrypted)
		VALUES ('publira', 'auto', 'access-key', $1)`, bs.seal(t, sealer, platform(secretcrypto.PurposePlatformStorageSecretKey), "storage-secret"))
	exec(t, db, `INSERT INTO platform_search_config (engine, url, index_alias, username, password_encrypted,
			serving_engine, serving_url, serving_index_alias, serving_username, serving_password_encrypted)
		VALUES ('opensearch', 'https://search.example.com', 'catalog', 'search', $1,
			'opensearch', 'https://search.example.com', 'catalog', 'search', $2)`,
		bs.seal(t, sealer, platform(secretcrypto.PurposePlatformSearchPassword), "search-password"), bs.seal(t, sealer, platform(secretcrypto.PurposePlatformSearchPassword), "search-password"))
	exec(t, db, `INSERT INTO platform_webpush_config (vapid_public_key, vapid_private_key_encrypted)
		VALUES ('public-key', $1)`, bs.seal(t, sealer, platform(secretcrypto.PurposePlatformWebPushPrivateKey), "vapid-private-key"))

	exec(t, db, `INSERT INTO tenant_smtp_config (tenant_id, password_encrypted) VALUES ($1, $2)`,
		tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeTenantSMTPPassword), "tenant-smtp-password"))
	exec(t, db, `INSERT INTO tenant_payment_config (tenant_id, provider, currency, credentials_encrypted, credential_hints)
		VALUES ($1, 'stripe', 'JPY', $2, '{"secret_key": "sk_…1234"}')`, tenant.ID, sealedJSON(t, map[string]any{
		"secret_key":     bs.seal(t, sealer, tenantOf(secretcrypto.PurposePaymentCredentials.Field("stripe", "secret_key")), "sk_test_1234"),
		"webhook_secret": bs.seal(t, sealer, tenantOf(secretcrypto.PurposePaymentCredentials.Field("stripe", "webhook_secret")), "whsec_1234"),
	}))
	exec(t, db, `INSERT INTO tenant_inbound_email_config (tenant_id, provider, credentials_encrypted)
		VALUES ($1, 'postmark', $2)`, tenant.ID, sealedJSON(t, map[string]any{
		"webhook_password": bs.seal(t, sealer, tenantOf(secretcrypto.PurposeInboundEmailCredentials.Field("postmark", "webhook_password")), "inbound-password"),
	}))
	exec(t, db, `INSERT INTO tenant_mail_event_config (tenant_id, provider, credentials_encrypted)
		VALUES ($1, 'mailgun', $2)`, tenant.ID, sealedJSON(t, map[string]any{
		"webhook_signing_key": bs.seal(t, sealer, tenantOf(secretcrypto.PurposeTenantMailEventCredentials.Field("mailgun", "webhook_signing_key")), "tenant-signing-key"),
	}))
	exec(t, db, `INSERT INTO platform_mail_event_config (provider, credentials_encrypted)
		VALUES ('mailgun', $1)`, sealedJSON(t, map[string]any{
		"webhook_signing_key": bs.seal(t, sealer, platform(secretcrypto.PurposePlatformMailEventCredentials.Field("mailgun", "webhook_signing_key")), "platform-signing-key"),
	}))
	exec(t, db, `INSERT INTO tenant_app_store_config (tenant_id, private_key_encrypted) VALUES ($1, $2)`,
		tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeAppStorePrivateKey), "app-store-key"))
	exec(t, db, `INSERT INTO tenant_google_play_config (tenant_id, service_account_email, service_account_key_encrypted)
		VALUES ($1, 'play@example.iam.gserviceaccount.com', $2)`, tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeGooglePlayServiceAccountKey), "play-key"))
	exec(t, db, `INSERT INTO tenant_apple_sign_in_config (tenant_id, private_key_encrypted) VALUES ($1, $2)`,
		tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeAppleSignInPrivateKey), "apple-key"))
	exec(t, db, `INSERT INTO tenant_console_sign_in_config (tenant_id, google_client_id, google_client_secret_encrypted,
			microsoft_client_id, microsoft_directory_id, microsoft_client_secret_encrypted)
		VALUES ($1, '123-console.apps.googleusercontent.com', $2,
			'11111111-2222-3333-4444-555555555555', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', $3)`,
		tenant.ID,
		bs.seal(t, sealer, tenantOf(secretcrypto.PurposeConsoleGoogleClientSecret), "console-google-client-secret"),
		bs.seal(t, sealer, tenantOf(secretcrypto.PurposeConsoleMicrosoftClientSecret), "console-microsoft-client-secret"))
	exec(t, db, `INSERT INTO tenant_microsoft_sign_in_config (tenant_id, client_secret_encrypted) VALUES ($1, $2)`,
		tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeMicrosoftSignInClientSecret), "microsoft-client-secret"))
	exec(t, db, `INSERT INTO tenant_fcm_config (tenant_id, project_id, client_email, service_account_json_encrypted)
		VALUES ($1, 'project', 'fcm@example.iam.gserviceaccount.com', $2)`, tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeFCMServiceAccount), `{"type":"service_account"}`))
	exec(t, db, `INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://crm.example.com/publira', $3, 'whsec_••••', ARRAY['purchase.completed'])`,
		uuid.Must(uuid.NewV7()), tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeWebhookSecret), "whsec_webhook-secret"))

	exec(t, db, `INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted) VALUES ($1, $2, $3)`,
		admin.ID, tenant.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeTOTP), "TOTPSECRET"))
	operator := pg.SeedPlatformOperator(t, "OPERATOR0001", "operator@example.com", "Operator")
	exec(t, db, `INSERT INTO platform_user_mfa_totp (platform_user_id, secret_encrypted) VALUES ($1, $2)`,
		operator.ID, bs.seal(t, sealer, platform(secretcrypto.PurposePlatformOperatorTOTP), "OPERATORTOTPSECRET"))
	exec(t, db, `INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link,
			refresh_token_encrypted, refresh_token_client_id)
		VALUES ($1, $2, $3, 'apple', 'apple-subject', 'reader@example.com', $4, 'com.example.web')`,
		uuid.New(), tenant.ID, reader.ID, bs.seal(t, sealer, tenantOf(secretcrypto.PurposeAppleRefreshToken), "apple-refresh-token"))

	// A revocation the worker has not sent yet carries the token of a link
	// that is gone, and one it has sent still holds it.
	for _, status := range []string{"pending", "done"} {
		exec(t, db, `INSERT INTO outbox_events (id, tenant_id, event_type, idempotency_key, status, payload)
			VALUES ($1, $2, 'apple_sign_in_token_revoke', $3, $4, $5)`,
			uuid.New(), tenant.ID, "revoke:"+status, status, sealedJSON(t, map[string]any{
				"tenant_id":               tenant.ID.String(),
				"client_id":               "com.example.web",
				"refresh_token_encrypted": bs.seal(t, sealer, tenantOf(secretcrypto.PurposeAppleRefreshToken), "revoked-token-"+status),
			}))
	}
	exec(t, db, `INSERT INTO outbox_events (id, tenant_id, event_type, idempotency_key, payload)
		VALUES ($1, $2, 'apple_sign_in_code_exchange', 'exchange', $3)`,
		uuid.New(), tenant.ID, sealedJSON(t, map[string]any{
			"tenant_id":      tenant.ID.String(),
			"identity_id":    uuid.NewString(),
			"client_id":      "com.example.web",
			"code_encrypted": bs.seal(t, sealer, tenantOf(secretcrypto.PurposeAppleSignInCode), "apple-code"),
		}))
	// An event that carries no secret is left as it is, even where what a
	// tenant wrote in it looks like an envelope or is a copy of one.
	exec(t, db, `INSERT INTO outbox_events (id, event_type, idempotency_key, payload)
		VALUES ($1, 'announcement_notification', 'plain', $2)`, uuid.New(), sealedJSON(t, map[string]any{
		"subject": "<b>Hello</b>",
		"title":   "enc:v1:not-a-real-envelope",
		"body":    bs.seal(t, sealer, tenantOf(secretcrypto.PurposeWebhookSecret), "copied into an announcement"),
	}))
	return bs
}

// sealedValues is every envelope a column holds, keyed by the row and the path
// to it inside a document.
func sealedValues(t *testing.T, db *sql.DB, c secretreseal.Column) map[string]string {
	t.Helper()
	rows, err := db.QueryContext(context.Background(), fmt.Sprintf(
		`SELECT %[2]s::text, %[1]s::text FROM %[3]s WHERE %[1]s IS NOT NULL`,
		pgx.Identifier{c.Name}.Sanitize(), pgx.Identifier{c.Key}.Sanitize(), pgx.Identifier{c.Table}.Sanitize()))
	if err != nil {
		t.Fatalf("read %s: %v", c, err)
	}
	defer rows.Close() //nolint:errcheck
	values := map[string]string{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			t.Fatalf("read %s: %v", c, err)
		}
		if c.Type != "jsonb" {
			if secretcrypto.IsEncryptedEnvelope(value) {
				values[key] = value
			}
			continue
		}
		var doc any
		if err := json.Unmarshal([]byte(value), &doc); err != nil {
			t.Fatalf("decode %s of %s: %v", c, key, err)
		}
		collectEnvelopes(doc, key, strings.HasSuffix(c.Name, "_encrypted"), values)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read %s: %v", c, err)
	}
	return values
}

// collectEnvelopes collects the envelopes of a document that are sealed
// values: every one in a column named *_encrypted, and elsewhere only those
// under a member named that way.
func collectEnvelopes(node any, path string, sealed bool, into map[string]string) {
	switch v := node.(type) {
	case string:
		if sealed && secretcrypto.IsEncryptedEnvelope(v) {
			into[path] = v
		}
	case map[string]any:
		for k, child := range v {
			collectEnvelopes(child, path+"."+k, sealed || strings.HasSuffix(k, "_encrypted"), into)
		}
	case []any:
		for i, child := range v {
			collectEnvelopes(child, fmt.Sprintf("%s[%d]", path, i), sealed, into)
		}
	}
}

// snapshot is every envelope in every column, keyed by column, row, and path.
func snapshot(t *testing.T, db *sql.DB) map[string]string {
	t.Helper()
	columns, err := secretreseal.SealedColumns(context.Background(), db)
	if err != nil {
		t.Fatalf("SealedColumns: %v", err)
	}
	all := map[string]string{}
	for _, c := range columns {
		for k, v := range sealedValues(t, db, c) {
			all[c.String()+" "+k] = v
		}
	}
	return all
}

// open opens every value with mgr. A v2 envelope opens only for what it was
// sealed for, and has to open for what bs says its plaintext was sealed for,
// so a run that sealed one again for anything else fails here.
func open(t *testing.T, mgr *secretcrypto.Manager, bs bindings, values map[string]string) map[string]string {
	t.Helper()
	plaintexts := make(map[string]string, len(values))
	for k, v := range values {
		p, err := openFor(mgr, bs, v)
		if err != nil {
			t.Fatalf("open %s: %v", k, err)
		}
		plaintexts[k] = p
	}
	return plaintexts
}

func openFor(mgr *secretcrypto.Manager, bs bindings, value string) (string, error) {
	tried := map[secretcrypto.Binding]bool{}
	for _, b := range bs {
		if tried[b] {
			continue
		}
		tried[b] = true
		var p string
		var err error
		if strings.HasPrefix(value, secretcrypto.EnvelopeV1Prefix) {
			p, err = mgr.DecryptUnbound(value)
		} else {
			p, err = mgr.DecryptString(b, value)
		}
		if err != nil {
			continue
		}
		if strings.HasPrefix(value, secretcrypto.EnvelopeV2Prefix) && bs[p] != b {
			return "", fmt.Errorf("%q opens for %+v, and was sealed for %+v", p, b, bs[p])
		}
		return p, nil
	}
	return "", errors.New("opens for nothing it was sealed for")
}

func countByKey(values map[string]string) map[string]int {
	counts := map[string]int{}
	for _, v := range values {
		id, _ := secretcrypto.EnvelopeKeyID(v)
		counts[id]++
	}
	return counts
}

// mirroredCredentials counts the sealed values tenant_payment_providers holds
// as the copy of tenant_payment_config's that a trigger keeps for the previous
// release. A run reseals tenant_payment_config first, and the trigger carries
// the resealed values across before the run reaches the copy, which it then
// finds current.
func mirroredCredentials(t *testing.T, db *sql.DB) int {
	t.Helper()
	var n int
	if err := db.QueryRowContext(context.Background(), `
		SELECT count(*)
		FROM tenant_payment_providers p
			JOIN tenant_payment_config c ON c.tenant_id = p.tenant_id AND c.provider = p.provider,
			jsonb_each_text(p.credentials_encrypted)
	`).Scan(&n); err != nil {
		t.Fatalf("count the mirrored payment credentials: %v", err)
	}
	return n
}

// After a run with the old key and the new, every value opens with the new
// key alone, to the plaintext it held before, nothing names the old key, and
// every value is bound to what it is stored for and opens for nothing else.
// The values the previous release stored, unbound, are bound by the run, the
// ones its primary key sealed included.
func refusesUnbound(t *testing.T, db *sql.DB) bool {
	t.Helper()
	refused, err := secretreseal.RefusesUnbound(db)(context.Background())
	if err != nil {
		t.Fatalf("RefusesUnbound: %v", err)
	}
	return refused
}

func TestRunResealsEveryStoredSecretWithThePrimaryKey(t *testing.T) {
	for _, tc := range []struct {
		name            string
		previousRelease bool
	}{
		{name: "bound"},
		{name: "previous release", previousRelease: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			testRunResealsEveryStoredSecret(t, tc.previousRelease)
		})
	}
}

func testRunResealsEveryStoredSecret(t *testing.T, previousRelease bool) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	var old, saved encrypter = manager(t, "k1", "k1"), manager(t, "k2", "k1", "k2")
	if previousRelease {
		old, saved = sealedByPreviousRelease("k1"), sealedByPreviousRelease("k2")
	}
	rotated := manager(t, "k2", "k1", "k2")
	retired := manager(t, "k2", "k2")

	bs := seedEveryColumn(t, pg, old)
	// One value saved again since k2 became the primary key.
	staff := pg.SeedTenantAdmin(t, mustTenantID(t, pg.DB), "ADMIN0000002", "second@example.com", "Second")
	exec(t, pg.DB, `INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted) VALUES ($1, $2, $3)`,
		staff.ID, staff.TenantID, bs.seal(t, saved, secretcrypto.ForTenant(staff.TenantID, secretcrypto.PurposeTOTP), "SECONDSECRET"))

	columns, err := secretreseal.SealedColumns(ctx, pg.DB)
	if err != nil {
		t.Fatalf("SealedColumns: %v", err)
	}
	for _, c := range columns {
		// The one storage row holds a secret access key or a service account
		// key, never both; TestRunResealsTheStorageServiceAccountKey seeds
		// the other.
		if c.String() == "platform_storage_config.service_account_key_encrypted" {
			continue
		}
		if countByKey(sealedValues(t, pg.DB, c))["k1"] == 0 {
			t.Fatalf("%s holds no value sealed with k1: seed one in seedEveryColumn, or the run is not shown to reach it", c)
		}
	}
	before := snapshot(t, pg.DB)
	plaintexts := open(t, rotated, bs, before)
	plainEvent := outboxPayload(t, pg.DB, "plain")

	// A batch of two makes every column with more rows than that page.
	report, err := secretreseal.Run(ctx, pg.DB, rotated, secretreseal.Options{BatchSize: 2})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	k1 := countByKey(before)["k1"]
	mirrored := mirroredCredentials(t, pg.DB)
	want := map[string]secretreseal.Counts{"k1": {Resealed: k1 - mirrored}, "k2": {Current: 1 + mirrored}}
	if previousRelease {
		want["k2"] = secretreseal.Counts{Resealed: 1, Current: mirrored}
	}
	if !maps.Equal(report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", report.Keys, want)
	}

	after := snapshot(t, pg.DB)
	if got := countByKey(after); !maps.Equal(got, map[string]int{"k2": len(before)}) {
		t.Fatalf("values by key after the run = %v, want all %d on k2", got, len(before))
	}
	if got := open(t, retired, bs, after); !maps.Equal(got, plaintexts) {
		t.Fatalf("plaintexts after the run = %v, want %v", got, plaintexts)
	}
	for k, v := range after {
		if !strings.HasPrefix(v, secretcrypto.EnvelopeV2Prefix) {
			t.Fatalf("%s = %q after the run, want it bound", k, v)
		}
	}
	if !refusesUnbound(t, pg.DB) {
		t.Fatal("a run that sealed every value as v2 did not record that v1 envelopes are refused")
	}
	if got := outboxPayload(t, pg.DB, "plain"); got != plainEvent {
		t.Fatalf("an event that carries no secret = %s, want it left as %s", got, plainEvent)
	}
	var clientID string
	if err := pg.DB.QueryRowContext(ctx,
		`SELECT payload->>'client_id' FROM outbox_events WHERE idempotency_key = 'revoke:pending'`,
	).Scan(&clientID); err != nil || clientID != "com.example.web" {
		t.Fatalf("the revocation's client_id = %q, %v; want it kept", clientID, err)
	}

	// A second run finds nothing left to move.
	report, err = secretreseal.Run(ctx, pg.DB, retired, secretreseal.Options{})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if want := map[string]secretreseal.Counts{"k2": {Current: len(before)}}; !maps.Equal(report.Keys, want) {
		t.Fatalf("second report = %+v, want %+v", report.Keys, want)
	}
}

func TestRunDryRunWritesNothing(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	seedEveryColumn(t, pg, manager(t, "k1", "k1"))
	before := snapshot(t, pg.DB)

	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k2", "k1", "k2"), secretreseal.Options{DryRun: true})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := map[string]secretreseal.Counts{"k1": {Resealed: len(before)}}; !maps.Equal(report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", report.Keys, want)
	}
	if after := snapshot(t, pg.DB); !maps.Equal(after, before) {
		t.Fatal("a dry run changed a stored value")
	}
	if refusesUnbound(t, pg.DB) {
		t.Fatal("a dry run recorded that v1 envelopes are refused")
	}
}

// A value no configured key opens is counted under the key it names and left
// as it is, and every other value still moves.
func TestRunLeavesWhatNoKeyOpens(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	old := manager(t, "k1", "k1")
	rotated := manager(t, "k2", "k1", "k2")
	seedEveryColumn(t, pg, old)

	// Sealed with a key the configuration no longer lists.
	lost := seal(t, manager(t, "k0", "k0"), secretcrypto.ForTenant(mustTenantID(t, pg.DB), secretcrypto.PurposeTOTP), "lost")
	exec(t, pg.DB, `UPDATE user_mfa_totp SET secret_encrypted = $1`, lost)
	// Names k1, and is not what k1 sealed.
	parts := strings.Split(seal(t, old, secretcrypto.ForTenant(mustTenantID(t, pg.DB), secretcrypto.PurposePaymentCredentials.Field("stripe", "secret_key")), "tampered"), ":")
	ciphertext, err := base64.RawURLEncoding.DecodeString(parts[4])
	if err != nil {
		t.Fatalf("decode the ciphertext: %v", err)
	}
	ciphertext[0] ^= 1
	parts[4] = base64.RawURLEncoding.EncodeToString(ciphertext)
	tampered := strings.Join(parts, ":")
	exec(t, pg.DB, `UPDATE tenant_payment_config SET credentials_encrypted = jsonb_set(credentials_encrypted, '{secret_key}', to_jsonb($1::text))`, tampered)
	before := snapshot(t, pg.DB)

	var logs bytes.Buffer
	report, err := secretreseal.Run(context.Background(), pg.DB, rotated, secretreseal.Options{
		Logger: slog.New(slog.NewTextHandler(&logs, nil)),
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	// The tampered value is in the mirrored copy too, where it is unreadable
	// a second time, and the copy's other values arrive resealed.
	mirrored := mirroredCredentials(t, pg.DB)
	want := map[string]secretreseal.Counts{
		"k0": {Unreadable: 1},
		"k1": {Resealed: len(before) - 2 - mirrored, Unreadable: 2},
		"k2": {Current: mirrored - 1},
	}
	if !maps.Equal(report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", report.Keys, want)
	}
	if report.Unreadable() != 3 {
		t.Fatalf("Unreadable = %d, want 3", report.Unreadable())
	}
	if refusesUnbound(t, pg.DB) {
		t.Fatal("a run that left values as they are recorded that v1 envelopes are refused")
	}

	after := snapshot(t, pg.DB)
	for k, v := range after {
		switch v {
		case lost, tampered:
			if before[k] != v {
				t.Fatalf("%s changed although no key opens it", k)
			}
		default:
			if id, _ := secretcrypto.EnvelopeKeyID(v); id != "k2" {
				t.Fatalf("%s is sealed with %s after the run, want k2", k, id)
			}
		}
	}
	for _, want := range []string{"column=user_mfa_totp.secret_encrypted", "key_id=k0", "column=tenant_payment_config.credentials_encrypted", "path=$.secret_key"} {
		if !strings.Contains(logs.String(), want) {
			t.Fatalf("log does not name %q:\n%s", want, logs.String())
		}
	}
}

// Once a run has recorded that every value is bound, a v1 envelope written in
// afterwards is left as it is and counted as unreadable, rather than sealed
// again for the row it was written into.
func TestRunLeavesAV1EnvelopeWrittenInAfterItsRecord(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	mgr := manager(t, "k1", "k1")
	seedEveryColumn(t, pg, sealedByPreviousRelease("k1"))
	if _, err := secretreseal.Run(context.Background(), pg.DB, mgr, secretreseal.Options{}); err != nil {
		t.Fatalf("first Run: %v", err)
	}
	if !refusesUnbound(t, pg.DB) {
		t.Fatal("the first run did not record that v1 envelopes are refused")
	}

	tenantID := mustTenantID(t, pg.DB)
	written := seal(t, sealedByPreviousRelease("k1"), secretcrypto.Binding{}, "written in")
	exec(t, pg.DB, `UPDATE user_mfa_totp SET secret_encrypted = $1 WHERE tenant_id = $2`, written, tenantID)

	var logs bytes.Buffer
	report, err := secretreseal.Run(context.Background(), pg.DB, mgr, secretreseal.Options{
		Logger: slog.New(slog.NewTextHandler(&logs, nil)),
	})
	if err != nil {
		t.Fatalf("second Run: %v", err)
	}
	if got := report.Keys["k1"].Unreadable; got != 1 {
		t.Fatalf("report = %+v, want the v1 envelope counted as unreadable", report.Keys)
	}
	var stored string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT secret_encrypted FROM user_mfa_totp WHERE tenant_id = $1`, tenantID,
	).Scan(&stored); err != nil {
		t.Fatalf("read the written value: %v", err)
	}
	if stored != written {
		t.Fatalf("the v1 envelope = %q after the run, want it left as %q", stored, written)
	}
	if !strings.Contains(logs.String(), "column=user_mfa_totp.secret_encrypted") {
		t.Fatalf("log does not name the column:\n%s", logs.String())
	}
}

// copyingSealer copies a v1 refresh token into a new revocation the first time
// the run seals the reader's authenticator secret, as an unlink does while a
// run is under way: user_mfa_totp is read after outbox_events, so the first
// pass has already gone past the column the copy lands in.
type copyingSealer struct {
	secretreseal.Sealer
	t      *testing.T
	db     *sql.DB
	tenant uuid.UUID
	copied string
	done   bool
}

func (s *copyingSealer) EncryptString(b secretcrypto.Binding, plaintext string) (string, error) {
	if !s.done && b.Purpose == secretcrypto.PurposeTOTP {
		s.done = true
		exec(s.t, s.db, `INSERT INTO outbox_events (id, tenant_id, event_type, idempotency_key, payload)
			VALUES ($1, $2, 'apple_sign_in_token_revoke', 'revoke:copied', $3)`,
			uuid.New(), s.tenant, sealedJSON(s.t, map[string]any{
				"tenant_id":               s.tenant.String(),
				"client_id":               "com.example.web",
				"refresh_token_encrypted": s.copied,
			}))
	}
	return s.Sealer.EncryptString(b, plaintext)
}

// A v1 envelope copied into a column the run has already read is sealed again
// by a later pass, and the refusal is recorded only after it.
func TestRunSealsAV1EnvelopeCopiedWhileItRan(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	old := sealedByPreviousRelease("k1")
	mgr := manager(t, "k1", "k1")
	bs := seedEveryColumn(t, pg, old)
	tenantID := mustTenantID(t, pg.DB)
	copied := bs.seal(t, old, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleRefreshToken), "copied-token")

	report, err := secretreseal.Run(context.Background(), pg.DB, &copyingSealer{Sealer: mgr, t: t, db: pg.DB, tenant: tenantID, copied: copied}, secretreseal.Options{})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if report.Unreadable() != 0 {
		t.Fatalf("report = %+v, want nothing unreadable", report.Keys)
	}
	if got := outboxPayload(t, pg.DB, "revoke:copied"); strings.Contains(got, secretcrypto.EnvelopeV1Prefix) {
		t.Fatalf("the copied revocation = %s after the run, want its token bound", got)
	}
	for k, v := range snapshot(t, pg.DB) {
		if !strings.HasPrefix(v, secretcrypto.EnvelopeV2Prefix) {
			t.Fatalf("%s = %q after the run, want it bound", k, v)
		}
	}
	if !refusesUnbound(t, pg.DB) {
		t.Fatal("the run did not record that v1 envelopes are refused")
	}
}

// A save that commits while a run waits on its row is what the run then reads,
// rather than something the run's own write replaces.
func TestRunDoesNotOverwriteASaveItWaitedFor(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	rotated := manager(t, "k2", "k1", "k2")
	seedEveryColumn(t, pg, manager(t, "k1", "k1"))
	total := len(snapshot(t, pg.DB))

	save, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer save.Rollback() //nolint:errcheck
	saved := seal(t, rotated, secretcrypto.ForTenant(mustTenantID(t, pg.DB), secretcrypto.PurposeTOTP), "NEWSECRET")
	if _, err := save.ExecContext(ctx, `UPDATE user_mfa_totp SET secret_encrypted = $1`, saved); err != nil {
		t.Fatalf("save: %v", err)
	}

	type result struct {
		report secretreseal.Report
		err    error
	}
	done := make(chan result, 1)
	go func() {
		report, err := secretreseal.Run(ctx, pg.DB, rotated, secretreseal.Options{})
		done <- result{report, err}
	}()
	testutil.WaitForBlockedBackend(t, pg.DB)
	if err := save.Commit(); err != nil {
		t.Fatalf("commit the save: %v", err)
	}
	r := <-done
	if r.err != nil {
		t.Fatalf("Run: %v", r.err)
	}
	mirrored := mirroredCredentials(t, pg.DB)
	want := map[string]secretreseal.Counts{"k1": {Resealed: total - 1 - mirrored}, "k2": {Current: 1 + mirrored}}
	if !maps.Equal(r.report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", r.report.Keys, want)
	}
	var stored string
	if err := pg.DB.QueryRowContext(ctx, `SELECT secret_encrypted FROM user_mfa_totp`).Scan(&stored); err != nil {
		t.Fatalf("read user_mfa_totp: %v", err)
	}
	if stored != saved {
		t.Fatalf("the saved secret was replaced by the run")
	}
}

func mustTenantID(t *testing.T, db *sql.DB) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := db.QueryRowContext(context.Background(), `SELECT id FROM tenants LIMIT 1`).Scan(&id); err != nil {
		t.Fatalf("read the tenant: %v", err)
	}
	return id
}

func outboxPayload(t *testing.T, db *sql.DB, idempotencyKey string) string {
	t.Helper()
	var payload string
	if err := db.QueryRowContext(context.Background(),
		`SELECT payload::text FROM outbox_events WHERE idempotency_key = $1`, idempotencyKey,
	).Scan(&payload); err != nil {
		t.Fatalf("read the outbox event %s: %v", idempotencyKey, err)
	}
	return payload
}

func TestRunResealsTheStorageServiceAccountKey(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	binding := secretcrypto.ForPlatform(secretcrypto.PurposePlatformStorageServiceAccountKey)
	exec(t, pg.DB, `INSERT INTO platform_storage_config (backend, bucket, service_account_key_encrypted) VALUES ('gcs', 'publira', $1)`,
		seal(t, manager(t, "k1", "k1"), binding, "service-account-key"))

	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k2", "k1", "k2"), secretreseal.Options{})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := map[string]secretreseal.Counts{"k1": {Resealed: 1}}; !maps.Equal(report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", report.Keys, want)
	}
	var sealed string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT service_account_key_encrypted FROM platform_storage_config`).Scan(&sealed); err != nil {
		t.Fatalf("read the key: %v", err)
	}
	if key, err := manager(t, "k2", "k2").DecryptString(binding, sealed); err != nil || key != "service-account-key" {
		t.Fatalf("the key after the run = %q, %v; want it sealed with k2 for its own column", key, err)
	}
}

// A sealed member of an outbox event this release knows no binding for, such
// as one a newer release's server queued, is counted and left as it is for
// the worker that knows it, rather than failing the run.
func TestRunLeavesAValueWhoseBindingIsNotKnown(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANT001", "tenant.example.com", "Tenant")
	exec(t, pg.DB, `INSERT INTO outbox_events (id, tenant_id, event_type, idempotency_key, payload)
		VALUES ($1, $2, 'later_release_event', 'later', $3)`,
		uuid.New(), tenant.ID, sealedJSON(t, map[string]any{
			"tenant_id":       tenant.ID.String(),
			"token_encrypted": seal(t, manager(t, "k1", "k1"), secretcrypto.ForTenant(tenant.ID, "outbox_events.later_release_event.token_encrypted"), "later-token"),
		}))
	before := outboxPayload(t, pg.DB, "later")

	var logs bytes.Buffer
	report, err := secretreseal.Run(context.Background(), pg.DB, manager(t, "k2", "k1", "k2"), secretreseal.Options{
		Logger: slog.New(slog.NewTextHandler(&logs, nil)),
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if want := map[string]secretreseal.Counts{"k1": {Unreadable: 1}}; !maps.Equal(report.Keys, want) {
		t.Fatalf("report = %+v, want %+v", report.Keys, want)
	}
	if got := outboxPayload(t, pg.DB, "later"); got != before {
		t.Fatalf("the event = %s, want it left as %s", got, before)
	}
	for _, want := range []string{"binding is not known", "column=outbox_events.payload", "path=$.token_encrypted"} {
		if !strings.Contains(logs.String(), want) {
			t.Fatalf("log does not name %q:\n%s", want, logs.String())
		}
	}
}

// A column added to hold sealed values without saying what they are sealed for
// fails the run, which could neither open the values bound to it nor seal them
// again.
func TestSealedColumnsRefusesAColumnWhoseBindingIsNotKnown(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	exec(t, pg.DB, `ALTER TABLE tenant_webhook_endpoints ADD COLUMN signing_key_encrypted text`)
	_, err := secretreseal.SealedColumns(context.Background(), pg.DB)
	if err == nil || !strings.Contains(err.Error(), "tenant_webhook_endpoints.signing_key_encrypted") {
		t.Fatalf("SealedColumns error = %v, want one naming the column", err)
	}
}

// A column whose type is neither text nor jsonb fails the run rather than
// being skipped, which would leave its values on the old key while the run
// reported every value as moved. The column's binding is known, so the type
// alone refuses it.
func TestSealedColumnsRefusesAColumnThatIsNeitherTextNorJSONB(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	exec(t, pg.DB, `ALTER TABLE platform_smtp_config ALTER COLUMN password_encrypted TYPE bytea USING convert_to(password_encrypted, 'UTF8')`)
	_, err := secretreseal.SealedColumns(context.Background(), pg.DB)
	if err == nil || !strings.Contains(err.Error(), "platform_smtp_config.password_encrypted is bytea") {
		t.Fatalf("SealedColumns error = %v, want one naming the column and its type", err)
	}
}

// A table whose primary key is not a single column fails the run rather than
// being skipped, since a run has no key to update one of its rows by. The
// column's binding is known, so the key alone refuses it.
func TestSealedColumnsRefusesATableWithoutASingleColumnPrimaryKey(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	exec(t, pg.DB, `ALTER TABLE user_mfa_totp DROP CONSTRAINT user_mfa_totp_pkey CASCADE, ADD PRIMARY KEY (tenant_id, user_id)`)
	_, err := secretreseal.SealedColumns(context.Background(), pg.DB)
	if err == nil || !strings.Contains(err.Error(), "user_mfa_totp has no single-column primary key") {
		t.Fatalf("SealedColumns error = %v, want one naming the table", err)
	}
}
