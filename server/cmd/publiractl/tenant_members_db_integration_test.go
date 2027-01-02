package main

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"io"
	"regexp"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

// tenantCommand runs one tenant command against pg and fails the test unless
// it exits 0. It returns what the command printed.
func tenantCommand(t *testing.T, stdin string, args ...string) string {
	t.Helper()
	var stdout, stderr bytes.Buffer
	if code := runGroup(t.Context(), &tenantGroup, args, pipedConsole(stdin, &stderr), &stdout); code != 0 {
		t.Fatalf("tenant %s: exit code = %d\n%s", strings.Join(args, " "), code, stderr.String())
	}
	return stdout.String()
}

func platformActions(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	rows, err := pg.DB.QueryContext(context.Background(), `SELECT actor_role, action FROM platform_audit_logs ORDER BY id`)
	if err != nil {
		t.Fatalf("read platform_audit_logs: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var actions []string
	for rows.Next() {
		var role, action string
		if err := rows.Scan(&role, &action); err != nil {
			t.Fatalf("scan platform_audit_logs: %v", err)
		}
		if role != auditlog.RoleSystem {
			t.Fatalf("audit entry %s is filed as %q, want the system actor", action, role)
		}
		actions = append(actions, action)
	}
	return strings.Join(actions, ",")
}

func TestDBTenantShowUpdateSuspendAndResume(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	shown := tenantCommand(t, "", "show", "--tenant", "tenant-a.example.com")
	for _, want := range []string{"Public ID:          TENANTAAAAAA\n", "Name:               Tenant A\n", "Status:             active\n", "Admin domain:       " + tenant.AdminDomain + "\n", "Image domain:       tenant-a.example.com (default)\n"} {
		if !strings.Contains(shown, want) {
			t.Fatalf("show = %q, want %q", shown, want)
		}
	}

	if got := tenantCommand(t, "", "update", "--tenant", "TENANTAAAAAA", "--name", "Renamed", "--admin-domain", ""); got != "Updated tenant TENANTAAAAAA for tenant-a.example.com\n" {
		t.Fatalf("update = %q", got)
	}
	if shown := tenantCommand(t, "", "show", "--tenant", "TENANTAAAAAA"); !strings.Contains(shown, "Name:               Renamed\n") || !strings.Contains(shown, "Admin domain:       admin.tenant-a.example.com (default)\n") {
		t.Fatalf("show after update = %q, want the new name and the default admin domain", shown)
	}
	tenantCommand(t, "", "update", "--tenant", "TENANTAAAAAA", "--admin-domain", "console.tenant-a.example.com", "--image-domain", "images.tenant-a.example.com")
	if shown := tenantCommand(t, "", "show", "--tenant", "TENANTAAAAAA"); !strings.Contains(shown, "Image domain:       images.tenant-a.example.com\n") {
		t.Fatalf("show after setting the image domain = %q, want it", shown)
	}
	// A flag left out keeps the image domain, and "" clears it.
	tenantCommand(t, "", "update", "--tenant", "TENANTAAAAAA", "--name", "Renamed")
	var imageDomain sql.NullString
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT image_domain FROM tenants WHERE id = $1`, tenant.ID).Scan(&imageDomain); err != nil || imageDomain.String != "images.tenant-a.example.com" {
		t.Fatalf("image_domain after a rename = %v (%v), want it kept", imageDomain, err)
	}
	tenantCommand(t, "", "update", "--tenant", "TENANTAAAAAA", "--image-domain", "")
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT image_domain FROM tenants WHERE id = $1`, tenant.ID).Scan(&imageDomain); err != nil || imageDomain.Valid {
		t.Fatalf("image_domain after clearing = %v (%v), want none", imageDomain, err)
	}
	if got := tenantCommand(t, "", "suspend", "--tenant", "tenant-a.example.com"); got != "Suspended tenant TENANTAAAAAA for tenant-a.example.com\n" {
		t.Fatalf("suspend = %q", got)
	}
	tenantCommand(t, "", "resume", "--tenant", "tenant-a.example.com")

	var name, adminDomain, status string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT name, admin_domain, status FROM tenants WHERE id = $1`, tenant.ID).Scan(&name, &adminDomain, &status); err != nil {
		t.Fatalf("read the tenant: %v", err)
	}
	if name != "Renamed" || adminDomain != "console.tenant-a.example.com" || status != "active" {
		t.Fatalf("tenant = %s, %s, %s; want the new name and admin domain, active", name, adminDomain, status)
	}
	if got := platformActions(t, pg); got != "tenant_info_updated,tenant_info_updated,tenant_info_updated,tenant_info_updated,tenant_suspended,tenant_resumed" {
		t.Fatalf("audit actions = %s", got)
	}
	// Each update that moved a host owes the storefront a drop, and so do the
	// suspension and the resumption; the rename alone owes none.
	var drops int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`, tenant.ID, outbox.EventTypeNextCacheRevalidation).Scan(&drops); err != nil {
		t.Fatalf("count outbox_events: %v", err)
	}
	if drops != 5 {
		t.Fatalf("cache invalidations recorded = %d, want 5", drops)
	}
}

func TestDBTenantMemberCommands(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	pg.SeedTenantAdmin(t, tenant.ID, "ADMIN0000001", "admin@tenant-a.example.com", "Admin")
	pg.SeedProvenEndUser(t, tenant.ID, "READER000001", "reader@tenant-a.example.com", "Reader")

	if got := tenantCommand(t, "", "member", "add", "--tenant", "tenant-a.example.com", "--email", "reader@tenant-a.example.com", "--role", auth.RoleTenantEditor); got != "Gave reader@tenant-a.example.com (READER000001) the tenant_editor role\n" {
		t.Fatalf("member add = %q", got)
	}
	listed := tenantCommand(t, "", "member", "list", "--tenant", "tenant-a.example.com")
	if !regexp.MustCompile(`(?m)^READER000001\s+reader@tenant-a\.example\.com\s+Reader\s+tenant_editor\s+active\s`).MatchString(listed) ||
		!strings.Contains(listed, "ADMIN0000001") {
		t.Fatalf("member list = %q, want both members", listed)
	}
	if got := tenantCommand(t, "", "member", "update-role", "--tenant", "tenant-a.example.com", "--user", "READER000001", "--role", auth.RoleTenantAuditor); got != "Gave reader@tenant-a.example.com (READER000001) the tenant_auditor role\n" {
		t.Fatalf("member update-role = %q", got)
	}
	tenantCommand(t, "", "member", "remove", "--tenant", "tenant-a.example.com", "--user", "READER000001")

	var roles int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM tenant_user_roles tur JOIN users u ON u.id = tur.user_id WHERE u.public_id = 'READER000001'`).Scan(&roles); err != nil {
		t.Fatalf("count roles: %v", err)
	}
	if roles != 0 {
		t.Fatalf("roles after remove = %d, want 0", roles)
	}
	if got := platformActions(t, pg); got != "tenant_member_added,tenant_member_role_updated,tenant_member_removed" {
		t.Fatalf("audit actions = %s", got)
	}
}

func TestDBTenantMemberResetMFA(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMIN0000001", "admin@tenant-a.example.com", "Admin")
	ctx := context.Background()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted, enabled_at)
		VALUES ($1, $2, 'enc:v1:k1:nonce:ciphertext', now())
	`, admin.ID, tenant.ID); err != nil {
		t.Fatalf("insert user_mfa_totp: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash)
		VALUES (gen_random_uuid(), $1, $2, '$2a$10$notarealhash')
	`, tenant.ID, admin.ID); err != nil {
		t.Fatalf("insert user_mfa_recovery_codes: %v", err)
	}

	if got := tenantCommand(t, "", "member", "reset-mfa", "--tenant", "tenant-a.example.com", "--email", "admin@tenant-a.example.com"); got != "Removed multi-factor authentication from admin@tenant-a.example.com (ADMIN0000001)\n" {
		t.Fatalf("member reset-mfa = %q", got)
	}

	var rows int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT (SELECT count(*) FROM user_mfa_totp WHERE user_id = $1) + (SELECT count(*) FROM user_mfa_recovery_codes WHERE user_id = $1)
	`, admin.ID).Scan(&rows); err != nil {
		t.Fatalf("count mfa rows: %v", err)
	}
	if rows != 0 {
		t.Fatalf("mfa rows after reset-mfa = %d, want 0", rows)
	}
	if got := platformActions(t, pg); got != "tenant_member_mfa_reset" {
		t.Fatalf("audit actions = %s", got)
	}
	var notices int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND payload->>'user_id' = $3
	`, tenant.ID, outbox.EventTypeAdminMfaChangedNoticeEmail, admin.ID.String()).Scan(&notices); err != nil {
		t.Fatalf("count outbox_events: %v", err)
	}
	if notices != 1 {
		t.Fatalf("notices to the member = %d, want 1", notices)
	}
}

func TestDBTenantInviteCommands(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	created := tenantCommand(t, "", "invite", "create", "--tenant", "tenant-a.example.com", "--email", "Owner@Tenant-A.example.com")
	match := regexp.MustCompile(`^Queued an invitation ([0-9a-f-]{36}) for owner@tenant-a\.example\.com, which expires at \S+\n$`).FindStringSubmatch(created)
	if match == nil {
		t.Fatalf("invite create = %q", created)
	}
	id := match[1]
	if listed := tenantCommand(t, "", "invite", "list", "--tenant", "tenant-a.example.com"); !regexp.MustCompile(`(?m)^` + id + `\s+owner@tenant-a\.example\.com\s+pending\s`).MatchString(listed) {
		t.Fatalf("invite list = %q, want the pending invitation", listed)
	}
	tenantCommand(t, "", "invite", "resend", "--tenant", "tenant-a.example.com", "--id", id)
	if got := tenantCommand(t, "", "invite", "cancel", "--tenant", "tenant-a.example.com", "--id", id); got != "Canceled the invitation "+id+" for owner@tenant-a.example.com\n" {
		t.Fatalf("invite cancel = %q", got)
	}

	if got := platformActions(t, pg); got != "tenant_admin_invited,tenant_admin_invite_resent,tenant_admin_invite_canceled" {
		t.Fatalf("audit actions = %s", got)
	}
}

// A generated password is printed once, to stdout, and nowhere else.
func TestDBTenantAdminCreateGeneratesAPassword(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	var stdout, stderr bytes.Buffer
	code := runGroup(t.Context(), &tenantGroup, []string{
		"admin", "create", "--tenant", "tenant-a.example.com", "--email", "owner@tenant-a.example.com", "--name", "Owner", "--generate-password",
	}, pipedConsole("", &stderr), &stdout)
	if code != 0 {
		t.Fatalf("exit code = %d\n%s", code, stderr.String())
	}
	match := regexp.MustCompile(`^Created tenant_admin (\S+) for owner@tenant-a\.example\.com\nPassword: (\S{24})\n$`).FindStringSubmatch(stdout.String())
	if match == nil {
		t.Fatalf("stdout = %q", stdout.String())
	}
	password := match[2]
	if strings.Contains(stderr.String(), password) {
		t.Fatal("the password is in the log on stderr")
	}

	var hash, status string
	var verified bool
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT password_hash, status, email_verified_at IS NOT NULL FROM users WHERE tenant_id = $1 AND public_id = $2`, tenant.ID, match[1],
	).Scan(&hash, &status, &verified); err != nil {
		t.Fatalf("read the user: %v", err)
	}
	if !auth.VerifyPassword(password, hash) || status != "active" || !verified {
		t.Fatalf("user status = %s, verified = %t; want an active, verified user the printed password signs in", status, verified)
	}
	var leaked int
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT count(*) FROM platform_audit_logs WHERE row_to_json(platform_audit_logs)::text LIKE '%' || $1 || '%'`, password,
	).Scan(&leaked); err != nil {
		t.Fatalf("search platform_audit_logs: %v", err)
	}
	if leaked != 0 {
		t.Fatal("the password is in platform_audit_logs")
	}
	if got := platformActions(t, pg); got != "tenant_member_created" {
		t.Fatalf("audit actions = %s", got)
	}
}

func TestDBTenantAdminCreateReadsThePasswordFromStdin(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	got := tenantCommand(t, testSecretValue+"\n",
		"admin", "create", "--tenant", "TENANTAAAAAA", "--email", "editor@tenant-a.example.com", "--name", "Editor", "--role", auth.RoleTenantEditor, "--password-stdin")
	if strings.Contains(got, testSecretValue) || !strings.HasPrefix(got, "Created tenant_editor ") {
		t.Fatalf("stdout = %q, want the account and not the password", got)
	}
	var hash string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT password_hash FROM users WHERE tenant_id = $1 AND email = 'editor@tenant-a.example.com'`, tenant.ID,
	).Scan(&hash); err != nil {
		t.Fatalf("read the user: %v", err)
	}
	if !auth.VerifyPassword(testSecretValue, hash) {
		t.Fatal("the stored hash does not verify the password read from stdin")
	}
}

// A password typed at the prompt is asked for twice, and two that differ
// create no account.
func TestDBTenantAdminCreateConfirmsATypedPassword(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	args := []string{"admin", "create", "--tenant", "tenant-a.example.com", "--email", "owner@tenant-a.example.com", "--name", "Owner"}
	accounts := func() int {
		t.Helper()
		var n int
		if err := pg.DB.QueryRowContext(context.Background(),
			`SELECT count(*) FROM users WHERE tenant_id = $1 AND email = 'owner@tenant-a.example.com'`, tenant.ID,
		).Scan(&n); err != nil {
			t.Fatalf("count the users: %v", err)
		}
		return n
	}

	var stdout, stderr bytes.Buffer
	code := runGroup(t.Context(), &tenantGroup, args, terminalConsole(&stderr, "", testSecretValue, testSecretValue+"x"), &stdout)
	if code != 1 || !strings.Contains(stderr.String(), "the two passwords do not match") {
		t.Fatalf("exit code = %d, stderr = %q; want 1 and the mismatch", code, stderr.String())
	}
	if !strings.Contains(stderr.String(), "password again: ") {
		t.Fatalf("stderr = %q, want the second prompt", stderr.String())
	}
	if n := accounts(); n != 0 || stdout.Len() != 0 {
		t.Fatalf("accounts = %d, stdout = %q; want none created", n, stdout.String())
	}

	stdout.Reset()
	stderr.Reset()
	code = runGroup(t.Context(), &tenantGroup, args, terminalConsole(&stderr, "", testSecretValue, testSecretValue), &stdout)
	if code != 0 || !strings.HasPrefix(stdout.String(), "Created tenant_admin ") {
		t.Fatalf("exit code = %d, stdout = %q\n%s", code, stdout.String(), stderr.String())
	}
	var hash string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT password_hash FROM users WHERE tenant_id = $1 AND email = 'owner@tenant-a.example.com'`, tenant.ID,
	).Scan(&hash); err != nil {
		t.Fatalf("read the user: %v", err)
	}
	if !auth.VerifyPassword(testSecretValue, hash) {
		t.Fatal("the stored hash does not verify the password typed twice")
	}
}

// Each refusal names the flag for the field the Connect adapter names, and
// nothing is written.
func TestDBTenantCommandsNameTheRefusedFlag(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenantA := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	pg.SeedTenant(t, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B")
	pg.SeedTenantAdmin(t, tenantA.ID, "ADMIN0000001", "admin@tenant-a.example.com", "Admin")
	tenant := []string{"--tenant", "tenant-a.example.com"}

	for _, tc := range []struct {
		name  string
		args  []string
		stdin string
		want  string
	}{
		{name: "no tenant", args: []string{"show"}, want: "--tenant: tenant is required"},
		{name: "no such tenant", args: []string{"suspend", "--tenant", "nowhere.example.com"}, want: "tenant not found"},
		{name: "update with a blank name", args: append([]string{"update", "--name", " "}, tenant...), want: "--name: name is required"},
		{name: "update with a taken domain", args: append([]string{"update", "--domain", "tenant-b.example.com"}, tenant...), want: "--domain: domain already exists"},
		{name: "update with nothing", args: append([]string{"update"}, tenant...), want: "--name, --domain, --admin-domain, or --image-domain: name, domain, admin_domain, or image_domain is required"},
		{name: "update with a taken image domain", args: append([]string{"update", "--image-domain", "tenant-b.example.com"}, tenant...), want: "--image-domain: image_domain already exists"},
		{name: "add a member with an unknown role", args: append([]string{"member", "add", "--user", "USER1", "--role", "owner"}, tenant...), want: "--role: invalid role"},
		{name: "add a member by a malformed email", args: append([]string{"member", "add", "--email", "nobody", "--role", "tenant_admin"}, tenant...), want: "--email: invalid email"},
		{name: "add a member named twice", args: append([]string{"member", "add", "--user", "USER1", "--email", "a@example.com", "--role", "tenant_admin"}, tenant...), want: "--user or --email: user_public_id and email cannot both be set"},
		{name: "change the role of no user", args: append([]string{"member", "update-role", "--role", "tenant_admin"}, tenant...), want: "--user: user_public_id is required"},
		{name: "remove no user", args: append([]string{"member", "remove"}, tenant...), want: "--user: user_public_id is required"},
		{name: "reset the multi-factor authentication of no user", args: append([]string{"member", "reset-mfa"}, tenant...), want: "--user or --email: user_public_id or email is required"},
		{name: "reset multi-factor authentication nobody set up", args: append([]string{"member", "reset-mfa", "--user", "ADMIN0000001"}, tenant...), want: "user has no multi-factor authentication set up"},
		{name: "invite a malformed email", args: append([]string{"invite", "create", "--email", "nobody"}, tenant...), want: "--email: invalid email"},
		{name: "resend a malformed invitation ID", args: append([]string{"invite", "resend", "--id", "42"}, tenant...), want: "--id: invalid invitation_id"},
		{name: "create an account with a malformed email", args: append([]string{"admin", "create", "--email", "nobody", "--name", "A", "--generate-password"}, tenant...), want: "--email: invalid email"},
		{name: "create an account with two passwords", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--generate-password", "--password-stdin"}, tenant...), want: "--generate-password and --password-stdin cannot both be given"},
		{name: "create an account with a generated password and a file", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--generate-password", "--password-file", "password"}, tenant...), want: "--generate-password and --password-file cannot both be given"},
		{name: "create an account with a short password", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--password-stdin"}, tenant...), stdin: "short\n", want: "--password-stdin: password must be at least 8 characters"},
		{name: "create an account with a password bcrypt cannot hash", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--password-stdin"}, tenant...), stdin: strings.Repeat("a", 73) + "\n", want: "--password-stdin: password must be at most 72 bytes"},
		{name: "create an account with a common password", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--password-stdin"}, tenant...), stdin: "password\n", want: "--password-stdin: password must not be a commonly used password or the account's email address"},
		{name: "create an account with its address as the password", args: append([]string{"admin", "create", "--email", "a@example.com", "--name", "A", "--password-stdin"}, tenant...), stdin: "a@example.com\n", want: "--password-stdin: password must not be a commonly used password or the account's email address"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			code := runGroup(t.Context(), &tenantGroup, tc.args, pipedConsole(tc.stdin, &stderr), &stdout)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1\n%s", code, stderr.String())
			}
			if want := "publiractl: " + tc.want + "\n"; stderr.String() != want {
				t.Fatalf("stderr = %q, want %q", stderr.String(), want)
			}
		})
	}

	if got := platformActions(t, pg); got != "" {
		t.Fatalf("audit actions = %s, want none", got)
	}
}

// A change whose commit fails prints no success line, and the account that
// admin create printed first is reported as not created.
func TestDBTenantCommandsPrintNothingForAFailedCommit(t *testing.T) {
	pg := testutil.StartIsolatedPostgres(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	ctx := context.Background()
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	pg.SeedTenant(t, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMIN0000001", "admin@tenant-a.example.com", "Admin")
	pg.SeedProvenEndUser(t, tenant.ID, "READER000001", "reader@tenant-a.example.com", "Reader")
	pg.SeedProvenEndUser(t, tenant.ID, "READER000002", "other@tenant-a.example.com", "Other")
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted, enabled_at)
		VALUES ($1, $2, 'enc:v1:k1:nonce:ciphertext', now())
	`, admin.ID, tenant.ID); err != nil {
		t.Fatalf("insert user_mfa_totp: %v", err)
	}
	tenantCommand(t, "", "member", "add", "--tenant", "TENANTAAAAAA", "--user", "READER000001", "--role", auth.RoleTenantEditor)
	tenantCommand(t, "", "suspend", "--tenant", "TENANTBBBBBB")
	invited := regexp.MustCompile(`^Queued an invitation ([0-9a-f-]{36}) `).FindStringSubmatch(
		tenantCommand(t, "", "invite", "create", "--tenant", "TENANTAAAAAA", "--email", "invited@tenant-a.example.com"))
	if invited == nil {
		t.Fatal("invite create printed no invitation")
	}
	before := platformActions(t, pg)

	// Every change files a platform audit entry, so a deferred trigger on
	// the audit log fails the commit of each one after it has written
	// everything else.
	if _, err := pg.DB.ExecContext(ctx, `
		CREATE FUNCTION fail_the_commit() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'the commit fails';
		END
		$$;
		CREATE CONSTRAINT TRIGGER fail_the_commit AFTER INSERT ON platform_audit_logs
			DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_the_commit();
	`); err != nil {
		t.Fatalf("create the trigger: %v", err)
	}

	tenantA := []string{"--tenant", "TENANTAAAAAA"}
	for _, args := range [][]string{
		append([]string{"update", "--name", "Renamed"}, tenantA...),
		append([]string{"suspend"}, tenantA...),
		{"resume", "--tenant", "TENANTBBBBBB"},
		{"delete", "--tenant", "TENANTBBBBBB", "--name", "Tenant B"},
		append([]string{"member", "add", "--user", "READER000002", "--role", auth.RoleTenantEditor}, tenantA...),
		append([]string{"member", "update-role", "--user", "READER000001", "--role", auth.RoleTenantAuditor}, tenantA...),
		append([]string{"member", "remove", "--user", "READER000001"}, tenantA...),
		append([]string{"member", "reset-mfa", "--user", "ADMIN0000001"}, tenantA...),
		append([]string{"invite", "create", "--email", "another@tenant-a.example.com"}, tenantA...),
		append([]string{"invite", "resend", "--id", invited[1]}, tenantA...),
		append([]string{"invite", "cancel", "--id", invited[1]}, tenantA...),
	} {
		command, _, _ := strings.Cut(strings.Join(args, " "), " --")
		t.Run(command, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			if code := runGroup(t.Context(), &tenantGroup, args, pipedConsole("", &stderr), &stdout); code != 1 {
				t.Fatalf("exit code = %d, want 1\n%s", code, stderr.String())
			}
			if stdout.Len() != 0 {
				t.Fatalf("stdout = %q, want nothing for a change that was not committed", stdout.String())
			}
			if !strings.HasPrefix(lastLine(stderr.String()), "publiractl: commit: ") {
				t.Fatalf("stderr = %q, want the failed commit", stderr.String())
			}
		})
	}

	var stdout, stderr bytes.Buffer
	code := runGroup(t.Context(), &tenantGroup, append([]string{
		"admin", "create", "--email", "owner@tenant-a.example.com", "--name", "Owner", "--generate-password",
	}, tenantA...), pipedConsole("", &stderr), &stdout)
	if code != 1 {
		t.Fatalf("admin create: exit code = %d, want 1\n%s", code, stderr.String())
	}
	if !strings.HasPrefix(stdout.String(), "Created tenant_admin ") {
		t.Fatalf("admin create: stdout = %q, want the account and its password printed before the commit", stdout.String())
	}
	if got := lastLine(stderr.String()); !strings.HasPrefix(got, "publiractl: commit: ") || !strings.HasSuffix(got, "; the account was not created") {
		t.Fatalf("admin create: stderr = %q, want the failed commit and that the account was not created", stderr.String())
	}

	if got := platformActions(t, pg); got != before {
		t.Fatalf("audit actions = %s, want only the ones before the trigger, %s", got, before)
	}
}

// A commit PostgreSQL refused rolled the account back; a commit whose answer
// never came may have gone through, so it is not reported as not created.
func TestUncreatedAccountSaysOnlyWhatTheCommitShows(t *testing.T) {
	refused := fmt.Errorf("%w: %w", errCommit, &pgconn.PgError{Severity: "ERROR", Code: "40001", Message: "could not serialize access"})
	if got := uncreatedAccount(refused, "account", "look for it").Error(); !strings.HasSuffix(got, "; the account was not created") {
		t.Fatalf("refused commit = %q, want the account reported as not created", got)
	}
	lost := fmt.Errorf("%w: %w", errCommit, io.ErrUnexpectedEOF)
	if got := uncreatedAccount(lost, "account", "look for it").Error(); got != "commit: unexpected EOF; the account may have been created: look for it" {
		t.Fatalf("commit with no answer = %q, want the account reported as unconfirmed", got)
	}
}

// lastLine is the error a command ended on, after the log lines before it.
func lastLine(stderr string) string {
	lines := strings.Split(strings.TrimSuffix(stderr, "\n"), "\n")
	return lines[len(lines)-1]
}

func TestTenantUsageListsItsGroups(t *testing.T) {
	var stderr bytes.Buffer
	if code := run(t.Context(), []string{"tenant"}, &stderr); code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	for _, want := range []string{"list", "show", "update", "suspend", "resume", "member", "invite", "admin"} {
		if !regexp.MustCompile(`(?m)^  ` + want + `\s`).MatchString(stderr.String()) {
			t.Fatalf("usage = %q, want %q", stderr.String(), want)
		}
	}

	stderr.Reset()
	if code := run(t.Context(), []string{"tenant", "admin", "create", "-h"}, &stderr); code != 0 {
		t.Fatalf("exit code = %d, want 0\n%s", code, stderr.String())
	}
	for _, want := range []string{"Usage: publiractl tenant admin create [flags]", "--tenant", "--email", "--role", "--password-stdin", "--generate-password"} {
		if !strings.Contains(stderr.String(), want) {
			t.Fatalf("usage = %q, want %q", stderr.String(), want)
		}
	}
}
