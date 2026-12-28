package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/testutil"
)

const (
	// The migration that adds the constraints on the form of a tenant's hosts,
	// and the one that validates them.
	tenantHostChecksVersion         = 20261226231257
	validateTenantHostChecksVersion = 20261226231259

	// The migration before them.
	beforeTenantHostChecksVersion = 20261226215959
)

// validatedTenantHostChecks names the constraints on the form of a tenant's
// hosts that every row is known to satisfy.
func validatedTenantHostChecks(t *testing.T, ctx context.Context, db *sql.DB) []string {
	t.Helper()
	rows, err := db.QueryContext(ctx, `
		SELECT conname FROM pg_constraint
		WHERE conrelid = 'tenants'::regclass AND conname LIKE '%\_normalized\_check' AND convalidated
		ORDER BY conname`)
	if err != nil {
		t.Fatalf("read the constraints: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the constraints: %v", err)
	}
	return names
}

var allTenantHostChecks = []string{
	"tenants_admin_domain_normalized_check",
	"tenants_domain_normalized_check",
	"tenants_image_domain_normalized_check",
}

// The database refuses an upper-case ASCII letter and a trailing dot in each of
// a tenant's hosts, whoever writes it, and nothing else the server stores.
func TestDBTenantHostChecksRefuseAnotherForm(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if got := validatedTenantHostChecks(t, ctx, pg.DB); !slices.Equal(got, allTenantHostChecks) {
		t.Fatalf("validated constraints = %v, want %v", got, allTenantHostChecks)
	}

	tenant := pg.SeedTenant(t, "TENANTCHECKS", "checks.example.com", "Checks")
	for _, column := range []string{"domain", "admin_domain", "image_domain"} {
		constraint := "tenants_" + column + "_normalized_check"
		for _, tc := range []struct {
			name, host string
			refused    bool
		}{
			{name: "an upper-case letter", host: "Form.example.com", refused: true},
			{name: "a trailing dot", host: "form.example.com.", refused: true},
			{name: "a dot before a port", host: "form.example.com.:8443", refused: true},
			{name: "a lower-case host", host: "form.example.com"},
			{name: "a lower-case host with a port", host: "localhost:3080"},
			{name: "an internationalized name as it was typed", host: "bücher.example.com"},
		} {
			t.Run(column+" with "+tc.name, func(t *testing.T) {
				_, err := pg.DB.ExecContext(ctx, `UPDATE tenants SET `+column+` = $2 WHERE id = $1`, tenant.ID, tc.host)
				if !tc.refused {
					if err != nil {
						t.Fatalf("err = %v, want %q stored", err, tc.host)
					}
					return
				}
				var pgErr *pgconn.PgError
				if !errors.As(err, &pgErr) || pgErr.Code != "23514" || pgErr.ConstraintName != constraint {
					t.Fatalf("err = %v, want a violation of %s", err, constraint)
				}
			})
		}
	}

	t.Run("a new tenant", func(t *testing.T) {
		_, err := pg.DB.ExecContext(ctx, `
			INSERT INTO tenants (id, public_id, domain, name, default_locale, supported_locales)
			VALUES ($1, 'TENANTNEWONE', 'New.example.com', 'New', 'en', ARRAY['en'])`, uuid.Must(uuid.NewV7()))
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.ConstraintName != "tenants_domain_normalized_check" {
			t.Fatalf("err = %v, want a violation of tenants_domain_normalized_check", err)
		}
	})
	t.Run("no admin domain and no image domain", func(t *testing.T) {
		if _, err := pg.DB.ExecContext(ctx, `UPDATE tenants SET admin_domain = NULL, image_domain = NULL WHERE id = $1`, tenant.ID); err != nil {
			t.Fatalf("err = %v, want both cleared", err)
		}
	})
}

// unsettledHostsQuery is the query the upgrade page has an operator list the
// hosts to settle with.
func unsettledHostsQuery(t *testing.T) string {
	t.Helper()
	page, err := os.ReadFile("../../../docs/en/2-deployments/8-upgrading.md")
	if err != nil {
		t.Fatalf("read the upgrade page: %v", err)
	}
	m := regexp.MustCompile("(?s)```sql\n(WITH claims AS .*?)```").FindSubmatch(page)
	if m == nil {
		t.Fatal("the upgrade page has no query listing the hosts claimed twice")
	}
	return string(m[1])
}

// The upgrade of an install that still holds hosts claimed twice. It stops
// before the constraints are added, naming the tenants and leaving every other
// write to them working, and goes through once the steps on the upgrade page
// have emptied the list. The updates stand for the tenant update of the release
// the install runs.
func TestDBTenantHostChecksWaitForHostsClaimedTwiceToBeSettled(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeTenantHostsUndottedVersion)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	// Two tenants on one domain, neither in its form.
	seedTenantHosts(t, ctx, pg, "SETTLEA", tenantHosts{domain: "Twin.example.com"})
	seedTenantHosts(t, ctx, pg, "SETTLEB", tenantHosts{domain: "twin.example.com.", image: "Images.Twin.example.com."})
	// One tenant whose site and images would answer on one host.
	seedTenantHosts(t, ctx, pg, "SETTLEC", tenantHosts{domain: "own.example.com", image: "own.example.com."})
	// A tenant whose hosts nothing else claims.
	seedTenantHosts(t, ctx, pg, "SETTLED", tenantHosts{domain: "Free.example.com.:8443"})
	// Two tenants on one image host, whose other hosts are in form.
	seedTenantHosts(t, ctx, pg, "SETTLEE", tenantHosts{domain: "e.example.com", image: "shared.example.com"})
	seedTenantHosts(t, ctx, pg, "SETTLEF", tenantHosts{domain: "f.example.com", image: "Shared.example.com."})

	err := pg.TryMigrateTo(t, validateTenantHostChecksVersion)
	if err == nil {
		t.Fatal("migrated past hosts claimed twice, want a refusal")
	}
	if want := "tenants with a host in upper case or with a trailing dot: SETTLEA, SETTLEB, SETTLEC, SETTLEF."; !strings.Contains(err.Error(), want) {
		t.Fatalf("err = %v, want it to say %q", err, want)
	}
	var version int
	var dirty bool
	if err := pg.DB.QueryRowContext(ctx, `SELECT version, dirty FROM schema_migrations`).Scan(&version, &dirty); err != nil {
		t.Fatalf("read the version: %v", err)
	}
	if version != tenantHostChecksVersion || !dirty {
		t.Fatalf("version = %d, dirty = %t, want %d refused", version, dirty, tenantHostChecksVersion)
	}
	mustExec(t, ctx, pg.DB, `UPDATE tenants SET status = 'suspended' WHERE public_id = 'SETTLEA'`)

	query := unsettledHostsQuery(t)
	type row struct{ publicID, field, stored, host, claimedBy string }
	list := func() []row {
		t.Helper()
		rows, err := pg.DB.QueryContext(ctx, query)
		if err != nil {
			t.Fatalf("list the hosts: %v", err)
		}
		defer rows.Close() //nolint:errcheck
		var got []row
		for rows.Next() {
			var r row
			var name string
			var claimedBy sql.NullString
			if err := rows.Scan(&r.publicID, &name, &r.field, &r.stored, &r.host, &claimedBy); err != nil {
				t.Fatalf("scan: %v", err)
			}
			r.claimedBy = claimedBy.String
			got = append(got, r)
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("list the hosts: %v", err)
		}
		return got
	}

	want := []row{
		{"SETTLEA", "admin domain", "admin.Twin.example.com", "admin.twin.example.com", "SETTLEB (admin domain)"},
		{"SETTLEB", "admin domain", "admin.twin.example.com.", "admin.twin.example.com", "SETTLEA (admin domain)"},
		{"SETTLEC", "image domain", "own.example.com.", "own.example.com", "SETTLEC (domain)"},
		{"SETTLEF", "image domain", "Shared.example.com.", "shared.example.com", "SETTLEE (image domain)"},
		{"SETTLEA", "domain", "Twin.example.com", "twin.example.com", "SETTLEB (domain)"},
		{"SETTLEB", "domain", "twin.example.com.", "twin.example.com", "SETTLEA (domain)"},
	}
	if got := list(); !slices.Equal(got, want) {
		t.Fatalf("listed %+v, want %+v", got, want)
	}

	mustExec(t, ctx, pg.DB, `UPDATE tenants SET domain = 'moved.example.com' WHERE public_id = 'SETTLEA'`)
	mustExec(t, ctx, pg.DB, `UPDATE tenants SET image_domain = 'images.own.example.com' WHERE public_id = 'SETTLEC'`)
	mustExec(t, ctx, pg.DB, `UPDATE tenants SET image_domain = 'images.e.example.com' WHERE public_id = 'SETTLEE'`)
	want = []row{
		{"SETTLEB", "admin domain", "admin.twin.example.com.", "admin.twin.example.com", ""},
		{"SETTLEF", "image domain", "Shared.example.com.", "shared.example.com", ""},
		{"SETTLEB", "domain", "twin.example.com.", "twin.example.com", ""},
	}
	if got := list(); !slices.Equal(got, want) {
		t.Fatalf("listed %+v once one claim gave the host up, want %+v", got, want)
	}

	mustExec(t, ctx, pg.DB, `UPDATE tenants SET domain = 'twin.example.com' WHERE public_id = 'SETTLEB'`)
	mustExec(t, ctx, pg.DB, `UPDATE tenants SET image_domain = 'shared.example.com' WHERE public_id = 'SETTLEF'`)
	if got := list(); len(got) != 0 {
		t.Fatalf("listed %+v at the end, want none", got)
	}

	mustExec(t, ctx, pg.DB, `UPDATE schema_migrations SET version = $1, dirty = false`, beforeTenantHostChecksVersion)
	pg.MigrateTo(t, validateTenantHostChecksVersion)

	if got := validatedTenantHostChecks(t, ctx, pg.DB); !slices.Equal(got, allTenantHostChecks) {
		t.Fatalf("validated constraints = %v, want %v", got, allTenantHostChecks)
	}
	for publicID, want := range map[string]tenantHosts{
		"SETTLEA": {domain: "moved.example.com"},
		"SETTLEB": {domain: "twin.example.com", image: "images.twin.example.com"},
		"SETTLEC": {domain: "own.example.com", image: "images.own.example.com"},
		"SETTLED": {domain: "free.example.com:8443"},
		"SETTLEE": {domain: "e.example.com", image: "images.e.example.com"},
		"SETTLEF": {domain: "f.example.com", image: "shared.example.com"},
	} {
		if got := readTenantHosts(t, ctx, pg.DB, publicID); got != want {
			t.Errorf("hosts of %s = %+v, want %+v", publicID, got, want)
		}
	}
}
