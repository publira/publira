package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBTenantCreateWritesTheTenantAsTheSystemActor(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	var stdout, stderr bytes.Buffer

	code := runGroup(t.Context(), &tenantGroup, []string{
		"create",
		"--name", "Example Comics",
		"--domain", "comics.example.com",
		"--default-locale", "en",
		"--initial-admin-email", "owner@comics.example.com",
		"--initial-admin-email", "editor@comics.example.com",
	}, pipedConsole("", &stderr), &stdout)
	if code != 0 {
		t.Fatalf("exit code = %d, want 0\n%s", code, stderr.String())
	}

	ctx := context.Background()
	var tenantID uuid.UUID
	var publicID string
	var roles, invitations, mails int
	if err := pg.DB.QueryRowContext(ctx, `SELECT id, public_id FROM tenants WHERE domain = 'comics.example.com'`).Scan(&tenantID, &publicID); err != nil {
		t.Fatalf("read the tenant: %v", err)
	}
	if err := pg.DB.QueryRowContext(ctx, `SELECT
			(SELECT count(*) FROM creator_roles WHERE tenant_id = $1),
			(SELECT count(*) FROM tenant_admin_invitations WHERE tenant_id = $1),
			(SELECT count(*) FROM outbox_events WHERE tenant_id = $1)`, tenantID,
	).Scan(&roles, &invitations, &mails); err != nil {
		t.Fatalf("count the tenant's rows: %v", err)
	}
	if roles != 4 || invitations != 2 || mails != 2 {
		t.Fatalf("creator roles, invitations, mails = %d, %d, %d; want 4, 2, 2", roles, invitations, mails)
	}

	want := "Created tenant " + publicID + " for comics.example.com\n" +
		"Queued an invitation for owner@comics.example.com\n" +
		"Queued an invitation for editor@comics.example.com\n"
	if stdout.String() != want {
		t.Fatalf("stdout = %q, want %q", stdout.String(), want)
	}

	rows, err := pg.DB.QueryContext(ctx, `SELECT actor_platform_user_id, actor_role, action FROM platform_audit_logs ORDER BY id`)
	if err != nil {
		t.Fatalf("read platform_audit_logs: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var actions []string
	for rows.Next() {
		var userID uuid.NullUUID
		var role, action string
		if err := rows.Scan(&userID, &role, &action); err != nil {
			t.Fatalf("scan platform_audit_logs: %v", err)
		}
		if userID.Valid || role != auditlog.RoleSystem {
			t.Fatalf("audit entry %s is filed under %v as %q, want the system actor", action, userID, role)
		}
		actions = append(actions, action)
	}
	if got := strings.Join(actions, ","); got != "tenant_created,tenant_admin_invited,tenant_admin_invited" {
		t.Fatalf("audit actions = %s", got)
	}
}

// A refusal names the flag the Connect adapter names as a field, and nothing is
// written.
func TestDBTenantCreateNamesTheRefusedFlag(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	valid := []string{"--name", "Example Comics", "--domain", "comics.example.com", "--default-locale", "en"}

	var stdout, stderr bytes.Buffer
	if code := runGroup(t.Context(), &tenantGroup, append([]string{"create"}, valid...), pipedConsole("", &stderr), &stdout); code != 0 {
		t.Fatalf("first create: exit code = %d\n%s", code, stderr.String())
	}

	for _, tc := range []struct {
		name string
		args []string
		want string
	}{
		{name: "missing name", args: []string{"--domain", "other.example.com", "--default-locale", "en"}, want: "publiractl: --name: name is required\n"},
		{name: "missing domain", args: []string{"--name", "Other", "--default-locale", "en"}, want: "publiractl: --domain: domain is required\n"},
		{name: "unsupported locale", args: []string{"--name", "Other", "--domain", "other.example.com", "--default-locale", "fr"}, want: "publiractl: --default-locale: default_locale must be a supported locale\n"},
		{name: "default not offered", args: []string{"--name", "Other", "--domain", "other.example.com", "--default-locale", "en", "--supported-locale", "ja"}, want: "publiractl: --supported-locale: supported_locales must include default_locale\n"},
		{name: "unsupported offered locale", args: []string{"--name", "Other", "--domain", "other.example.com", "--default-locale", "en", "--supported-locale", "en", "--supported-locale", "fr"}, want: "publiractl: --supported-locale: supported_locales must name supported locales\n"},
		{name: "unknown time zone", args: []string{"--name", "Other", "--domain", "other.example.com", "--default-locale", "en", "--timezone", "Mars/Olympus_Mons"}, want: "publiractl: --timezone: timezone must be a valid IANA time zone name\n"},
		{name: "malformed admin email", args: append([]string{"--initial-admin-email", "nobody"}, valid...), want: "publiractl: --initial-admin-email: invalid initial_admin_emails\n"},
		{name: "taken domain", args: valid, want: "publiractl: --domain: domain already exists\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			code := runGroup(t.Context(), &tenantGroup, append([]string{"create"}, tc.args...), pipedConsole("", &stderr), &stdout)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1\n%s", code, stderr.String())
			}
			if stderr.String() != tc.want {
				t.Fatalf("stderr = %q, want %q", stderr.String(), tc.want)
			}
		})
	}

	var tenants int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM tenants`).Scan(&tenants); err != nil {
		t.Fatalf("count tenants: %v", err)
	}
	if tenants != 1 {
		t.Fatalf("tenants = %d, want only the first", tenants)
	}
}

func TestTenantCreateHelpListsItsFlags(t *testing.T) {
	var stderr bytes.Buffer
	if code := run(t.Context(), []string{"tenant", "create", "-h"}, &stderr); code != 0 {
		t.Fatalf("exit code = %d, want 0\n%s", code, stderr.String())
	}
	for _, want := range []string{"Usage: publiractl tenant create [flags]", "--domain", "--admin-domain", "--image-domain", "--default-locale", "--supported-locale", "--timezone", "--initial-admin-email"} {
		if !strings.Contains(stderr.String(), want) {
			t.Fatalf("usage = %q, want %q", stderr.String(), want)
		}
	}
}

// A tenant starts on the zone --timezone names, and on the platform's default
// without it.
func TestDBTenantCreateStartsOnTheTimeZoneGiven(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	ctx := context.Background()
	if _, err := pg.DB.ExecContext(ctx, `INSERT INTO platform_config (singleton, default_timezone, default_locale) VALUES (TRUE, 'Europe/Berlin', 'en')`); err != nil {
		t.Fatalf("save the platform default: %v", err)
	}

	for _, tc := range []struct {
		domain string
		extra  []string
		want   string
	}{
		{domain: "tokyo.example.com", extra: []string{"--timezone", "Asia/Tokyo"}, want: "Asia/Tokyo"},
		{domain: "berlin.example.com", want: "Europe/Berlin"},
	} {
		var stdout, stderr bytes.Buffer
		args := append([]string{"create", "--name", "Example", "--domain", tc.domain, "--default-locale", "en"}, tc.extra...)
		if code := runGroup(t.Context(), &tenantGroup, args, pipedConsole("", &stderr), &stdout); code != 0 {
			t.Fatalf("create %s: exit code = %d\n%s", tc.domain, code, stderr.String())
		}
		var timezone string
		if err := pg.DB.QueryRowContext(ctx, `SELECT timezone FROM tenants WHERE domain = $1`, tc.domain).Scan(&timezone); err != nil {
			t.Fatalf("read %s: %v", tc.domain, err)
		}
		if timezone != tc.want {
			t.Fatalf("%s starts on %q, want %q", tc.domain, timezone, tc.want)
		}
	}
}

// A tenant offers the languages --supported-locale names, stored and printed
// in the registry's order whatever order they were given in, and its default
// alone without the flag.
func TestDBTenantCreateOffersTheLanguagesGiven(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	ctx := context.Background()

	for _, tc := range []struct {
		domain string
		extra  []string
		want   string
	}{
		{domain: "bilingual.example.com", extra: []string{"--supported-locale", "en", "--supported-locale", "ja"}, want: "ja, en"},
		{domain: "english.example.com", want: "en"},
	} {
		var stdout, stderr bytes.Buffer
		args := append([]string{"create", "--name", "Example", "--domain", tc.domain, "--default-locale", "en"}, tc.extra...)
		if code := runGroup(t.Context(), &tenantGroup, args, pipedConsole("", &stderr), &stdout); code != 0 {
			t.Fatalf("create %s: exit code = %d\n%s", tc.domain, code, stderr.String())
		}
		var stored string
		if err := pg.DB.QueryRowContext(ctx, `SELECT array_to_string(supported_locales, ', ') FROM tenants WHERE domain = $1`, tc.domain).Scan(&stored); err != nil {
			t.Fatalf("read %s: %v", tc.domain, err)
		}
		if stored != tc.want {
			t.Fatalf("%s offers %q, want %q", tc.domain, stored, tc.want)
		}
		if shown := tenantCommand(t, "", "show", "--tenant", tc.domain); !strings.Contains(shown, "Supported locales:  "+tc.want+"\n") {
			t.Fatalf("show %s = %q, want the languages it offers", tc.domain, shown)
		}
	}
}

// tenant delete takes a suspended tenant and its name, marks it for the
// worker, and names the flag behind a refusal.
func TestDBTenantDeleteMarksASuspendedTenantForTheWorker(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	run := func(args ...string) (int, string, string) {
		var stdout, stderr bytes.Buffer
		code := runGroup(t.Context(), &tenantGroup, args, pipedConsole("", &stderr), &stdout)
		return code, stdout.String(), stderr.String()
	}
	if code, _, stderr := run("delete", "--tenant", "TENANTAAAAAA", "--name", "Tenant A"); code != 1 || stderr != "publiractl: only a suspended tenant can be deleted\n" {
		t.Fatalf("delete of an active tenant = %d %q, want the refusal", code, stderr)
	}
	if code, _, stderr := run("suspend", "--tenant", "TENANTAAAAAA"); code != 0 {
		t.Fatalf("suspend: exit code = %d\n%s", code, stderr)
	}
	if code, _, stderr := run("delete", "--tenant", "TENANTAAAAAA", "--name", "Tenant B"); code != 1 || stderr != "publiractl: --name: name does not match the tenant's name\n" {
		t.Fatalf("delete with another name = %d %q, want the refusal naming --name", code, stderr)
	}
	code, stdout, stderr := run("delete", "--tenant", "tenant-a.example.com", "--name", "Tenant A")
	if code != 0 {
		t.Fatalf("delete: exit code = %d\n%s", code, stderr)
	}
	if want := "Marked tenant TENANTAAAAAA for tenant-a.example.com for deletion; the worker erases it next\n"; stdout != want {
		t.Fatalf("stdout = %q, want %q", stdout, want)
	}
	var marked bool
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT deletion_requested_at IS NOT NULL FROM tenants WHERE id = $1`, tenant.ID).Scan(&marked); err != nil {
		t.Fatalf("read the tenant: %v", err)
	}
	if !marked {
		t.Fatal("the tenant is not marked for deletion")
	}
	if code, stdout, _ := run("show", "--tenant", "TENANTAAAAAA"); code != 0 || !strings.Contains(stdout, "deleting") {
		t.Fatalf("show = %d %q, want the tenant listed as deleting", code, stdout)
	}
}

// listPublicIDs runs tenant list as a script does, and answers the public IDs
// in the order they were printed.
func listPublicIDs(t *testing.T, args ...string) []string {
	t.Helper()
	out := tenantCommand(t, "", append([]string{"list", "--format", "json"}, args...)...)
	var listed []struct {
		PublicID string `json:"public_id"`
	}
	if err := json.Unmarshal([]byte(out), &listed); err != nil {
		t.Fatalf("tenant list printed %q: %v", out, err)
	}
	ids := make([]string, len(listed))
	for i, tenant := range listed {
		ids[i] = tenant.PublicID
	}
	return ids
}

func TestDBTenantListPrintsTheTenantsItsFiltersMatch(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	if got := tenantCommand(t, "", "list"); got != "PUBLIC ID  DOMAIN  NAME  STATUS  CREATED\n" {
		t.Fatalf("list with no tenant = %q, want the header alone", got)
	}

	for i, tenant := range []struct{ publicID, domain, name string }{
		{"TENANTAAAAAA", "comics.example.com", "Example Comics"},
		{"TENANTBBBBBB", "novels.example.com", "Example <Novels> & Co"},
		{"TENANTCCCCCC", "comics.example.net", "Other House"},
	} {
		seeded := pg.SeedTenant(t, tenant.publicID, tenant.domain, tenant.name)
		if _, err := pg.DB.ExecContext(t.Context(), `UPDATE tenants SET created_at = '2026-01-01T00:00:00Z'::timestamptz + make_interval(days => $2) WHERE id = $1`, seeded.ID, i); err != nil {
			t.Fatalf("date %s: %v", tenant.publicID, err)
		}
	}

	want := "PUBLIC ID     DOMAIN              NAME                   STATUS  CREATED\n" +
		"TENANTCCCCCC  comics.example.net  Other House            active  2026-01-03T00:00:00Z\n" +
		"TENANTBBBBBB  novels.example.com  Example <Novels> & Co  active  2026-01-02T00:00:00Z\n" +
		"TENANTAAAAAA  comics.example.com  Example Comics         active  2026-01-01T00:00:00Z\n"
	if got := tenantCommand(t, "", "list"); got != want {
		t.Fatalf("list = %q, want %q", got, want)
	}

	for _, tc := range []struct {
		name string
		args []string
		want string
	}{
		{name: "one by name", args: []string{"--name", "other"}, want: "TENANTCCCCCC"},
		{name: "several by domain", args: []string{"--domain", "COMICS."}, want: "TENANTCCCCCC,TENANTAAAAAA"},
		{name: "both filters", args: []string{"--name", "example", "--domain", "comics"}, want: "TENANTAAAAAA"},
		{name: "none", args: []string{"--name", "nobody"}, want: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := strings.Join(listPublicIDs(t, tc.args...), ","); got != tc.want {
				t.Fatalf("list %v = %q, want %q", tc.args, got, tc.want)
			}
		})
	}
	if got := platformActions(t, pg); got != "" {
		t.Fatalf("audit actions = %s, want none", got)
	}
}

func TestDBTenantListPrintsJSON(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	if got := tenantCommand(t, "", "list", "--format", "json"); got != "[]\n" {
		t.Fatalf("list with no tenant = %q, want an empty array", got)
	}

	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Comics & <Novels>")
	if _, err := pg.DB.ExecContext(t.Context(), `UPDATE tenants SET
			created_at = '2026-01-01T09:00:00+09:00', admin_domain = NULL, image_domain = 'images.example.com',
			timezone = 'Asia/Tokyo', default_locale = 'en', supported_locales = '{en,ja}',
			status = 'suspended', deletion_requested_at = now()
		WHERE id = $1`, tenant.ID); err != nil {
		t.Fatalf("change the tenant: %v", err)
	}
	want := `[
  {
    "public_id": "TENANTAAAAAA",
    "name": "Comics & <Novels>",
    "status": "deleting",
    "domain": "tenant-a.example.com",
    "admin_domain": null,
    "image_domain": "images.example.com",
    "timezone": "Asia/Tokyo",
    "default_locale": "en",
    "supported_locales": [
      "en",
      "ja"
    ],
    "created_at": "2026-01-01T00:00:00Z"
  }
]
`
	if got := tenantCommand(t, "", "list", "--format", "json"); got != want {
		t.Fatalf("list = %s, want %s", got, want)
	}
}

// Refused before a database is opened, so neither prints the whole install.
func TestTenantListNamesTheRefusedFlag(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{args: []string{"--format", "yaml"}, want: "publiractl: --format: must be table or json\n"},
		{args: []string{"--name", ""}, want: "publiractl: --name: must not be blank\n"},
		{args: []string{"--domain", " "}, want: "publiractl: --domain: must not be blank\n"},
	} {
		t.Run(strings.Join(tc.args, " "), func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			code := runGroup(t.Context(), &tenantGroup, append([]string{"list"}, tc.args...), pipedConsole("", &stderr), &stdout)
			if code != 1 || stderr.String() != tc.want || stdout.Len() != 0 {
				t.Fatalf("exit code, stderr, stdout = %d, %q, %q; want 1, %q, nothing", code, stderr.String(), stdout.String(), tc.want)
			}
		})
	}
}

func TestTenantListHelpNamesBothFormats(t *testing.T) {
	var stderr bytes.Buffer
	if code := run(t.Context(), []string{"tenant", "list", "-h"}, &stderr); code != 0 {
		t.Fatalf("exit code = %d, want 0\n%s", code, stderr.String())
	}
	for _, want := range []string{"Usage: publiractl tenant list [flags]", "--name", "--domain", "--format", "table, or json", `(default "table")`} {
		if !strings.Contains(stderr.String(), want) {
			t.Fatalf("usage = %q, want %q", stderr.String(), want)
		}
	}
}

func TestDBTenantEnablePasswordSignIn(t *testing.T) {
	pg := startPlatformDB(t)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	other := pg.SeedTenant(t, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B")
	enable := func(want string) {
		t.Helper()
		if got := tenantCommand(t, "", "enable-password-sign-in", "--tenant", tenant.Domain); got != want+"\n" {
			t.Fatalf("tenant enable-password-sign-in = %q, want %q", got, want)
		}
	}
	const already = "The password sign-in to the console of tenant TENANTAAAAAA is on already"
	enable(already)

	for _, id := range []uuid.UUID{tenant.ID, other.ID} {
		if _, err := pg.DB.ExecContext(t.Context(), `
			INSERT INTO tenant_console_sign_in_config (tenant_id, google_client_id, google_client_secret_encrypted, google_client_secret_hint, password_sign_in_disabled)
			VALUES ($1, '123-console.apps.googleusercontent.com', 'enc:v1:k1:nonce:ciphertext', '••••••••', true)
		`, id); err != nil {
			t.Fatalf("insert tenant_console_sign_in_config: %v", err)
		}
	}
	enable("Turned the password sign-in to the console of tenant TENANTAAAAAA on")
	if got := countPlatformRows(t, pg, `
		SELECT count(*) FROM tenant_console_sign_in_config
		JOIN tenants ON tenants.id = tenant_id
		WHERE (public_id = 'TENANTAAAAAA') <> password_sign_in_disabled AND google_client_id IS NOT NULL AND google_client_secret_encrypted = 'enc:v1:k1:nonce:ciphertext'
	`); got != 2 {
		t.Fatal("the password sign-in is still off, another tenant's changed, or a client was not kept")
	}
	enable(already)
	if got := platformActions(t, pg); got != "tenant_console_password_sign_in_enabled" {
		t.Fatalf("audit actions = %s", got)
	}
}
