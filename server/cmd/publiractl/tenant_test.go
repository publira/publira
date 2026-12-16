package main

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/testutil"
)

func TestTenantCreateWritesTheTenantAsTheSystemActor(t *testing.T) {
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
func TestTenantCreateNamesTheRefusedFlag(t *testing.T) {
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
func TestTenantCreateStartsOnTheTimeZoneGiven(t *testing.T) {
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
func TestTenantCreateOffersTheLanguagesGiven(t *testing.T) {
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
func TestTenantDeleteMarksASuspendedTenantForTheWorker(t *testing.T) {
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
