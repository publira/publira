package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/push"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
	"github.com/publira/publira/server/internal/webpushsettings"
)

// newWebPushClient serves the platform API over pg the way `publira server` does. A
// second call over the same database is the same installation after a
// restart: nothing but the database carries over.
func newWebPushClient(t *testing.T, pg *testutil.PostgresEnv, encryptor emailsettings.SecretManager) publirasplatformv1connect.PlatformWebPushSettingsServiceClient {
	t.Helper()
	db := pg.OpenPlatformDB(t)
	api := newAPI(db, dbmodels.New(db), slog.Default(), encryptor, nil, testutil.TokenManager(), droppingRecorder{}, openMailGuard(), &recordingTester{})
	ts := newPlatformTestServer(handlerFromServer(api.server))
	t.Cleanup(ts.Close)
	return publirasplatformv1connect.NewPlatformWebPushSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
}

func getWebPushSettings(
	t *testing.T,
	client publirasplatformv1connect.PlatformWebPushSettingsServiceClient,
	operator testutil.PlatformOperator,
) *publirasplatformv1.PlatformWebPushSettings {
	t.Helper()
	resp, err := client.GetPlatformWebPushSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformWebPushSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformWebPushSettings: %v", err)
	}
	return resp.GetSettings()
}

func updateWebPushSubject(
	client publirasplatformv1connect.PlatformWebPushSettingsServiceClient,
	operator testutil.PlatformOperator,
	subject string,
	revision int64,
) (*publirasplatformv1.PlatformWebPushSettings, error) {
	resp, err := client.UpdatePlatformWebPushSubject(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.UpdatePlatformWebPushSubjectRequest{
		Subject:          subject,
		ExpectedRevision: revision,
	})
	if err != nil {
		return nil, err
	}
	return resp.GetSettings(), nil
}

func storedVAPIDPrivateKey(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var ciphertext string
	if err := pg.DB.QueryRowContext(ctx, `SELECT vapid_private_key_encrypted FROM platform_webpush_config`).Scan(&ciphertext); err != nil {
		t.Fatalf("read the stored private key: %v", err)
	}
	return ciphertext
}

// publishedWebPushPublicKey is what the storefront reads, as the role it reads
// with: the key, or "" when it is offered none.
func publishedWebPushPublicKey(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	key, err := dbmodels.New(pg.OpenPublicDB(t)).GetPublishedWebPushPublicKey(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return ""
	}
	if err != nil {
		t.Fatalf("GetPublishedWebPushPublicKey as publira_public: %v", err)
	}
	return key
}

// workerWebPushCredentials is what the worker signs with, read as its role.
func workerWebPushCredentials(t *testing.T, pg *testutil.PostgresEnv, encryptor emailsettings.SecretManager) (webpushsettings.Credentials, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return webpushsettings.LoadCredentials(ctx, dbmodels.New(pg.OpenOutboxDB(t)), encryptor)
}

// auditedWebPushActions counts the platform audit entries filed under action
// against the Web Push settings.
func auditedWebPushActions(t *testing.T, pg *testutil.PostgresEnv, action string) int {
	t.Helper()
	return countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs WHERE action = $1 AND target_type = 'webpush_config'`, action)
}

// Reading the settings writes nothing, so a read-only role opening the screen
// on a fresh installation leaves it without a key pair, and Web Push stays off
// everywhere.
func TestDBGetPlatformWebPushSettingsWritesNothing(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := storageTestEncryptor(t)
	client := newWebPushClient(t, pg, encryptor)
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT01", "auditor@example.com", "Platform Auditor")

	settings := getWebPushSettings(t, client, auditor)
	if settings.GetVapidPublicKey() != "" || settings.GetHasSubject() || settings.GetSubject() != "" {
		t.Fatalf("settings = %+v, want neither a key nor a subject", settings)
	}
	if settings.GetRevision() != webpushsettings.NoRevision {
		t.Fatalf("revision = %d, want %d", settings.GetRevision(), webpushsettings.NoRevision)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 0 {
		t.Fatalf("platform_webpush_config rows = %d, want none", got)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs`); got != 0 {
		t.Fatalf("platform_audit_logs rows = %d, want none", got)
	}
	if got := publishedWebPushPublicKey(t, pg); got != "" {
		t.Fatalf("the storefront reads %q, want no key", got)
	}
	if _, err := workerWebPushCredentials(t, pg, encryptor); !errors.Is(err, webpushsettings.ErrNotConfigured) {
		t.Fatalf("the worker's credentials = %v, want ErrNotConfigured", err)
	}
}

// Every browser subscription is made against the stored public key, so a
// restart must answer the same pair rather than generating another.
func TestDBPlatformWebPushKeyPairSurvivesARestart(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := storageTestEncryptor(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")

	first, err := updateWebPushSubject(newWebPushClient(t, pg, encryptor), operator, "mailto:push@example.com", webpushsettings.NoRevision)
	if err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject: %v", err)
	}
	ciphertext := storedVAPIDPrivateKey(t, pg)

	second := getWebPushSettings(t, newWebPushClient(t, pg, encryptor), operator)
	if second.GetVapidPublicKey() != first.GetVapidPublicKey() {
		t.Fatalf("public key after a restart = %q, want %q", second.GetVapidPublicKey(), first.GetVapidPublicKey())
	}
	if second.GetRevision() != first.GetRevision() {
		t.Fatalf("revision after a restart = %d, want %d", second.GetRevision(), first.GetRevision())
	}
	if storedVAPIDPrivateKey(t, pg) != ciphertext {
		t.Fatal("the stored private key changed across a restart")
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 1 {
		t.Fatalf("platform_webpush_config rows = %d, want 1", got)
	}
}

// The first save generates the key pair and turns Web Push on: the storefront
// publishes the key and the worker opens a pair that signs. Neither the
// response nor the row carries the private key in the clear, and the
// generation and the subject are each audited with the write. A later save
// keeps the pair and generates nothing.
func TestDBUpdatePlatformWebPushSubjectGeneratesThePairAndConfiguresWebPush(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := storageTestEncryptor(t)
	client := newWebPushClient(t, pg, encryptor)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")

	read := getWebPushSettings(t, client, operator)
	saved, err := updateWebPushSubject(client, operator, "  mailto:push@example.com  ", read.GetRevision())
	if err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject: %v", err)
	}
	if !saved.GetHasSubject() || saved.GetSubject() != "mailto:push@example.com" {
		t.Fatalf("saved = %+v, want the trimmed subject", saved)
	}
	if saved.GetVapidPublicKey() == "" {
		t.Fatal("vapid_public_key is empty, want the generated key")
	}
	if saved.GetRevision() <= read.GetRevision() {
		t.Fatalf("revision = %d, want past %d", saved.GetRevision(), read.GetRevision())
	}
	if got := getWebPushSettings(t, client, operator); got.GetVapidPublicKey() != saved.GetVapidPublicKey() || got.GetRevision() != saved.GetRevision() {
		t.Fatalf("settings read after the save = %+v, want %+v", got, saved)
	}

	if ciphertext := storedVAPIDPrivateKey(t, pg); !secretcrypto.IsEncryptedEnvelope(ciphertext) {
		t.Fatalf("the stored private key is %q, want an encrypted envelope", ciphertext)
	}
	if got := publishedWebPushPublicKey(t, pg); got != saved.GetVapidPublicKey() {
		t.Fatalf("the storefront reads %q, want the stored key", got)
	}
	credentials, err := workerWebPushCredentials(t, pg, encryptor)
	if err != nil {
		t.Fatalf("the worker's credentials: %v", err)
	}
	if _, err := push.NewWebPushClient(push.WebPushConfig{
		VAPIDPublicKey:  credentials.PublicKey,
		VAPIDPrivateKey: credentials.PrivateKey,
		Subscriber:      credentials.Subject,
	}); err != nil {
		t.Fatalf("the worker cannot sign with the stored pair: %v", err)
	}
	if storedVAPIDPrivateKey(t, pg) == credentials.PrivateKey {
		t.Fatal("the private key is stored in the clear")
	}

	if got := auditedWebPushActions(t, pg, "platform_webpush_key_pair_generated"); got != 1 {
		t.Fatalf("platform_webpush_key_pair_generated audit rows = %d, want 1", got)
	}
	if got := auditedWebPushActions(t, pg, "platform_webpush_subject_updated"); got != 1 {
		t.Fatalf("platform_webpush_subject_updated audit rows = %d, want 1", got)
	}

	again, err := updateWebPushSubject(client, operator, "mailto:other@example.com", saved.GetRevision())
	if err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject again: %v", err)
	}
	if again.GetVapidPublicKey() != saved.GetVapidPublicKey() {
		t.Fatal("saving another subject changed the public key")
	}
	if got := auditedWebPushActions(t, pg, "platform_webpush_key_pair_generated"); got != 1 {
		t.Fatalf("platform_webpush_key_pair_generated audit rows after another save = %d, want 1", got)
	}
}

// The previous release's Platform Console generated the pair by reading the
// settings, so an installation upgraded from it may hold a pair and no
// subject. The read answers that pair, and the save keeps it.
func TestDBUpdatePlatformWebPushSubjectKeepsAPairStoredWithoutASubject(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := storageTestEncryptor(t)
	client := newWebPushClient(t, pg, encryptor)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	stored, _, err := webpushsettings.Ensure(t.Context(), dbmodels.New(pg.OpenPlatformDB(t)), encryptor)
	if err != nil {
		t.Fatalf("Ensure: %v", err)
	}

	read := getWebPushSettings(t, client, operator)
	if read.GetVapidPublicKey() != stored.VapidPublicKey || read.GetRevision() != stored.Revision {
		t.Fatalf("settings = %+v, want the stored pair at revision %d", read, stored.Revision)
	}
	saved, err := updateWebPushSubject(client, operator, "mailto:push@example.com", read.GetRevision())
	if err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject: %v", err)
	}
	if saved.GetVapidPublicKey() != stored.VapidPublicKey {
		t.Fatal("saving a subject changed the public key")
	}
	if got := auditedWebPushActions(t, pg, "platform_webpush_key_pair_generated"); got != 0 {
		t.Fatalf("platform_webpush_key_pair_generated audit rows = %d, want none for a pair already stored", got)
	}
}

// pendingSiteRevalidations counts the drops of tenantID's site cache entry the
// outbox holds for the worker, sent no sooner than the storefront API rereads
// the key it publishes.
func pendingSiteRevalidations(t *testing.T, pg *testutil.PostgresEnv, tenantID string) int {
	t.Helper()
	return countRows(t, pg, `
SELECT COUNT(*)
FROM outbox_events
WHERE event_type = 'next_cache_revalidation'
    AND tenant_id = $1::uuid
    AND status = 'pending'
    AND payload->'tags' = jsonb_build_array('tenant:' || $1 || ':site')
    AND available_at >= created_at + make_interval(secs => $2)`,
		tenantID, webpushsettings.CacheTTL.Seconds())
}

// Every tenant's site caches the key it offers browser notifications with, so
// the save that turns Web Push on owes each of them a drop. A later subject
// changes nothing a site shows and owes none.
func TestDBUpdatePlatformWebPushSubjectRevalidatesEveryTenantSite(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, storageTestEncryptor(t))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenants := []testutil.Tenant{
		pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A"),
		pg.SeedTenant(t, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B"),
	}

	read := getWebPushSettings(t, client, operator)
	saved, err := updateWebPushSubject(client, operator, "mailto:push@example.com", read.GetRevision())
	if err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject: %v", err)
	}
	for _, tenant := range tenants {
		if got := pendingSiteRevalidations(t, pg, tenant.ID.String()); got != 1 {
			t.Fatalf("site revalidations owed to tenant %s = %d, want 1", tenant.PublicID, got)
		}
	}

	if _, err := updateWebPushSubject(client, operator, "mailto:other@example.com", saved.GetRevision()); err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject again: %v", err)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM outbox_events WHERE event_type = 'next_cache_revalidation'`); got != len(tenants) {
		t.Fatalf("next_cache_revalidation events after a second subject = %d, want %d", got, len(tenants))
	}
}

func TestDBUpdatePlatformWebPushSubjectRefusesAnInvalidSubject(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, storageTestEncryptor(t))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	read := getWebPushSettings(t, client, operator)

	for _, tc := range []struct {
		subject  string
		revision int64
		field    string
	}{
		{subject: "", revision: read.GetRevision(), field: "subject"},
		{subject: "push@example.com", revision: read.GetRevision(), field: "subject"},
		{subject: "http://example.com", revision: read.GetRevision(), field: "subject"},
		{subject: "mailto:push@example.com", revision: -1, field: "expected_revision"},
	} {
		_, err := updateWebPushSubject(client, operator, tc.subject, tc.revision)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("UpdatePlatformWebPushSubject(%q, %d) code = %v, want invalid_argument", tc.subject, tc.revision, connect.CodeOf(err))
		}
		assertFieldViolation(t, err, tc.field)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 0 {
		t.Fatalf("platform_webpush_config rows = %d, want none", got)
	}
}

// A save based on a read another session has since saved over would roll that
// save back, so it is refused, the first save on a fresh installation included.
func TestDBUpdatePlatformWebPushSubjectRefusesAStaleRevision(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, storageTestEncryptor(t))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	read := getWebPushSettings(t, client, operator)

	if _, err := updateWebPushSubject(client, operator, "mailto:first@example.com", read.GetRevision()); err != nil {
		t.Fatalf("UpdatePlatformWebPushSubject: %v", err)
	}
	if _, err := updateWebPushSubject(client, operator, "mailto:second@example.com", read.GetRevision()); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale UpdatePlatformWebPushSubject code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := getWebPushSettings(t, client, operator); got.GetSubject() != "mailto:first@example.com" {
		t.Fatalf("subject = %q, want the first save kept", got.GetSubject())
	}
}

// A save that names a revision no stored row was read at is refused, and
// generates nothing.
func TestDBUpdatePlatformWebPushSubjectRefusesARevisionNothingWasReadAt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, storageTestEncryptor(t))
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")

	if _, err := updateWebPushSubject(client, operator, "mailto:push@example.com", 1); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformWebPushSubject code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 0 {
		t.Fatalf("platform_webpush_config rows = %d, want none", got)
	}
}

// A process started without secret encryption keys has nothing to seal a
// private key with, so the read says so before the save that would need one,
// and the save stores nothing in the clear.
func TestDBPlatformWebPushSettingsWithoutEncryptionKeys(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, nil)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")

	_, err := client.GetPlatformWebPushSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformWebPushSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("GetPlatformWebPushSettings code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if _, err := updateWebPushSubject(client, operator, "mailto:push@example.com", webpushsettings.NoRevision); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformWebPushSubject code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 0 {
		t.Fatalf("platform_webpush_config rows = %d, want none", got)
	}
}

// An auditor may read the settings but may not turn Web Push on, and so never
// generates the pair.
func TestDBPlatformAuditorCannotUpdateTheWebPushSubject(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	client := newWebPushClient(t, pg, storageTestEncryptor(t))
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT01", "auditor@example.com", "Platform Auditor")

	read := getWebPushSettings(t, client, auditor)
	if _, err := updateWebPushSubject(client, auditor, "mailto:push@example.com", read.GetRevision()); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UpdatePlatformWebPushSubject code = %v, want permission_denied", connect.CodeOf(err))
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_webpush_config`); got != 0 {
		t.Fatalf("platform_webpush_config rows = %d, want none", got)
	}
}
