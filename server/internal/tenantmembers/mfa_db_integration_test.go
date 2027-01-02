package tenantmembers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/tenantwebauthn"
	"github.com/publira/publira/server/internal/testutil"
)

// seedMFA writes an authenticator for userID, confirmed when enabled, and two
// recovery codes beside it, as the superuser the test seeds with.
func seedMFA(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID uuid.UUID, enabled bool) {
	t.Helper()
	ctx := context.Background()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted, enabled_at)
		VALUES ($1, $2, 'enc:v1:k1:nonce:ciphertext', CASE WHEN $3 THEN now() END)
	`, userID, tenantID, enabled); err != nil {
		t.Fatalf("insert user_mfa_totp: %v", err)
	}
	for range 2 {
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash)
			VALUES ($1, $2, $3, '$2a$10$notarealhash')
		`, uuid.Must(uuid.NewV7()), tenantID, userID); err != nil {
			t.Fatalf("insert user_mfa_recovery_codes: %v", err)
		}
	}
}

// mfaRows counts what userID still holds in each of the two MFA tables.
func mfaRows(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID) (totp, codes int) {
	t.Helper()
	if err := pg.DB.QueryRowContext(context.Background(), `
		SELECT (SELECT count(*) FROM user_mfa_totp WHERE user_id = $1),
		       (SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1)
	`, userID).Scan(&totp, &codes); err != nil {
		t.Fatalf("count mfa rows: %v", err)
	}
	return totp, codes
}

func TestDBResetMFARemovesTheAuthenticatorAndEveryRecoveryCode(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TAADMIN", "admin@tenant-a.example.com", "Admin")
	other := pg.SeedTenantAdmin(t, tenant.ID, "TAOTHER", "other@tenant-a.example.com", "Other")
	seedMFA(t, pg, tenant.ID, admin.ID, true)
	seedMFA(t, pg, tenant.ID, other.ID, true)

	var member Member
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
		member, err = ResetMFA(context.Background(), tx, ResetMFAParams{TenantID: tenant.ID, Email: " Admin@Tenant-A.example.com "})
		return err
	}); err != nil {
		t.Fatalf("ResetMFA: %v", err)
	}
	if member.UserID != admin.ID || member.PublicID != "TAADMIN" {
		t.Fatalf("member = %+v, want the admin the address names", member)
	}
	if totp, codes := mfaRows(t, pg, admin.ID); totp != 0 || codes != 0 {
		t.Fatalf("admin's mfa rows = %d authenticator, %d recovery codes; want none", totp, codes)
	}
	if totp, codes := mfaRows(t, pg, other.ID); totp != 1 || codes != 2 {
		t.Fatalf("other admin's mfa rows = %d authenticator, %d recovery codes; want them untouched", totp, codes)
	}
}

// An enrollment that was started and never confirmed is removed as well, so
// the next one starts from nothing.
func TestDBResetMFARemovesAnUnconfirmedEnrollment(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TAADMIN", "admin@tenant-a.example.com", "Admin")
	seedMFA(t, pg, tenant.ID, admin.ID, false)

	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := ResetMFA(context.Background(), tx, ResetMFAParams{TenantID: tenant.ID, UserPublicID: "TAADMIN"})
		return err
	}); err != nil {
		t.Fatalf("ResetMFA: %v", err)
	}
	if totp, codes := mfaRows(t, pg, admin.ID); totp != 0 || codes != 0 {
		t.Fatalf("mfa rows = %d authenticator, %d recovery codes; want none", totp, codes)
	}
}

func TestDBResetMFARefusals(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	otherTenant := pg.SeedTenant(t, "TENANTB", "tenant-b.example.com", "Tenant B")
	pg.SeedTenantAdmin(t, tenant.ID, "TAADMIN", "admin@tenant-a.example.com", "Admin")
	outsider := pg.SeedTenantAdmin(t, otherTenant.ID, "TBADMIN", "admin@tenant-b.example.com", "Admin")
	seedMFA(t, pg, otherTenant.ID, outsider.ID, true)

	for _, tc := range []struct {
		name string
		p    ResetMFAParams
		want error
	}{
		{name: "nobody named", p: ResetMFAParams{TenantID: tenant.ID}, want: ErrUserOrEmailRequired},
		{name: "named twice", p: ResetMFAParams{TenantID: tenant.ID, UserPublicID: "TAADMIN", Email: "admin@tenant-a.example.com"}, want: ErrUserAndEmailBothSet},
		{name: "nothing set up", p: ResetMFAParams{TenantID: tenant.ID, UserPublicID: "TAADMIN"}, want: ErrMFANotSetUp},
		{name: "another tenant's user", p: ResetMFAParams{TenantID: tenant.ID, UserPublicID: "TBADMIN"}, want: ErrMemberNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
				_, err := ResetMFA(context.Background(), tx, tc.p)
				return err
			})
			if !errors.Is(err, tc.want) {
				t.Fatalf("ResetMFA = %v, want %v", err, tc.want)
			}
		})
	}
	if totp, codes := mfaRows(t, pg, outsider.ID); totp != 1 || codes != 2 {
		t.Fatalf("other tenant's mfa rows = %d authenticator, %d recovery codes; want them untouched", totp, codes)
	}
}

// seedPasskey writes a passkey for userID registered with relyingParty for
// rpID, as the superuser the test seeds with.
func seedPasskey(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID uuid.UUID, publicID, relyingParty, rpID string) {
	t.Helper()
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO user_webauthn_credentials (
			id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, aaguid, backup_eligible, backed_up
		) VALUES ($1, $2, $3, $4, $5, $6, $7, '\x00', '00000000-0000-0000-0000-000000000000', false, false)
	`, uuid.Must(uuid.NewV7()), publicID, tenantID, userID, relyingParty, rpID, []byte(publicID)); err != nil {
		t.Fatalf("insert user_webauthn_credentials: %v", err)
	}
}

func countRows(t *testing.T, pg *testutil.PostgresEnv, query string, args ...any) int {
	t.Helper()
	var count int
	if err := pg.DB.QueryRowContext(context.Background(), query, args...).Scan(&count); err != nil {
		t.Fatalf("count rows: %v", err)
	}
	return count
}

// An account whose only factor is a passkey is reset like one with an
// authenticator, and every console passkey goes, whatever relying party ID it
// was registered for: one made while the console was served on another host
// is dormant rather than gone, and would sign in again were the console moved
// back. The passkey the account signs in to the storefront with is no factor
// and stays. The count of refused attempts goes with the factors.
func TestDBResetMFARemovesEveryPasskeyAndTheLock(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TAADMIN", "admin@tenant-a.example.com", "Admin")
	other := pg.SeedTenantAdmin(t, tenant.ID, "TAOTHER", "other@tenant-a.example.com", "Other")
	seedPasskey(t, pg, tenant.ID, admin.ID, "PASSKEY00001", tenantwebauthn.KindAdminConsole, "admin-tenant-a.example.com")
	seedPasskey(t, pg, tenant.ID, admin.ID, "PASSKEY00002", tenantwebauthn.KindAdminConsole, "tenant-a.example.com")
	seedPasskey(t, pg, tenant.ID, other.ID, "PASSKEY00003", tenantwebauthn.KindAdminConsole, "admin-tenant-a.example.com")
	seedPasskey(t, pg, tenant.ID, admin.ID, "PASSKEY00004", tenantwebauthn.KindSite, "tenant-a.example.com")
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO user_mfa_lockouts (user_id, tenant_id, failed_attempts, locked_until)
		VALUES ($1, $2, 0, now() + interval '15 minutes')
	`, admin.ID, tenant.ID); err != nil {
		t.Fatalf("insert user_mfa_lockouts: %v", err)
	}

	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := ResetMFA(context.Background(), tx, ResetMFAParams{TenantID: tenant.ID, UserPublicID: "TAADMIN"})
		return err
	}); err != nil {
		t.Fatalf("ResetMFA: %v", err)
	}
	if got := countRows(t, pg, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1 AND relying_party = 'admin_console'", admin.ID); got != 0 {
		t.Fatalf("console passkeys = %d, want none", got)
	}
	if got := countRows(t, pg, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1 AND relying_party = 'site'", admin.ID); got != 1 {
		t.Fatalf("storefront passkeys = %d, want the one there was", got)
	}
	if got := countRows(t, pg, "SELECT count(*) FROM user_webauthn_credentials WHERE user_id = $1", other.ID); got != 1 {
		t.Fatalf("other admin's passkeys = %d, want them untouched", got)
	}
	if got := countRows(t, pg, "SELECT count(*) FROM user_mfa_lockouts WHERE user_id = $1", admin.ID); got != 0 {
		t.Fatalf("lockout rows = %d, want none", got)
	}
}

// The owner of the account is told of the removal by the console's mail when
// they hold a console role and by the site's when they hold none, once each. An
// enrollment that was never confirmed protected nothing, and a refused reset
// changed nothing, so neither is told of.
func TestDBResetMFANoticesTheOwner(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	authenticator := pg.SeedTenantAdmin(t, tenant.ID, "TATOTP", "totp@tenant-a.example.com", "Totp")
	passkey := pg.SeedTenantAdmin(t, tenant.ID, "TAPASSKEY", "passkey@tenant-a.example.com", "Passkey")
	unconfirmed := pg.SeedTenantAdmin(t, tenant.ID, "TAPENDING", "unconfirmed@tenant-a.example.com", "Unconfirmed")
	pg.SeedTenantAdmin(t, tenant.ID, "TANONE", "none@tenant-a.example.com", "None")
	reader := pg.SeedEndUser(t, tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	seedMFA(t, pg, tenant.ID, authenticator.ID, true)
	seedMFA(t, pg, tenant.ID, unconfirmed.ID, false)
	seedMFA(t, pg, tenant.ID, reader.ID, true)
	seedPasskey(t, pg, tenant.ID, passkey.ID, "PASSKEY00001", tenantwebauthn.KindAdminConsole, "admin.tenant-a.example.com")

	for _, tc := range []struct {
		publicID string
		want     error
	}{
		{publicID: "TATOTP"},
		{publicID: "TATOTP", want: ErrMFANotSetUp},
		{publicID: "TAPASSKEY"},
		{publicID: "TAPENDING"},
		{publicID: "TANONE", want: ErrMFANotSetUp},
		{publicID: "TAREADER"},
	} {
		if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
			_, err := ResetMFA(context.Background(), tx, ResetMFAParams{TenantID: tenant.ID, UserPublicID: tc.publicID})
			return err
		}); !errors.Is(err, tc.want) {
			t.Fatalf("ResetMFA of %s = %v, want %v", tc.publicID, err, tc.want)
		}
	}

	rows, err := pg.DB.QueryContext(context.Background(), `SELECT event_type, payload FROM outbox_events WHERE tenant_id = $1 ORDER BY created_at, id`, tenant.ID)
	if err != nil {
		t.Fatalf("read outbox_events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	type notice struct{ eventType, userID, change string }
	var got []notice
	for rows.Next() {
		var eventType string
		var raw []byte
		if err := rows.Scan(&eventType, &raw); err != nil {
			t.Fatalf("scan outbox_events: %v", err)
		}
		var payload outbox.AdminMfaChangedNoticeEmailPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode %s payload: %v", eventType, err)
		}
		got = append(got, notice{eventType, payload.UserID, payload.Change})
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read outbox_events: %v", err)
	}
	want := []notice{
		{outbox.EventTypeAdminMfaChangedNoticeEmail, authenticator.ID.String(), "removed_by_staff"},
		{outbox.EventTypeAdminMfaChangedNoticeEmail, passkey.ID.String(), "removed_by_staff"},
		{outbox.EventTypeReaderMfaChangedNoticeEmail, reader.ID.String(), "removed_by_staff"},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("notices = %+v, want %+v", got, want)
	}
}
