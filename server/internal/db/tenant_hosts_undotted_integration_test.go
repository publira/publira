package dbtest

import (
	"context"
	"database/sql"
	"os"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/platformtenants"
	"github.com/publira/publira/server/internal/testutil"
)

// The migration that brings every stored tenant host that no other host is
// the same as into the form the server writes one in.
const tenantHostsUndottedVersion = 20261224022857

// The migration before it.
const beforeTenantHostsUndottedVersion = 20261224011550

type tenantHosts struct {
	domain, admin, image string
}

func nullHost(s string) sql.NullString { return sql.NullString{String: s, Valid: s != ""} }

func seedTenantHosts(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, publicID string, h tenantHosts) {
	t.Helper()
	tenant := pg.SeedTenantOnOlderSchema(t, publicID, h.domain, publicID)
	mustExec(t, ctx, pg.DB, `UPDATE tenants SET admin_domain = $2, image_domain = $3 WHERE id = $1`,
		tenant.ID, nullHost(h.admin), nullHost(h.image))
}

func readTenantHosts(t *testing.T, ctx context.Context, db *sql.DB, publicID string) tenantHosts {
	t.Helper()
	var h tenantHosts
	if err := db.QueryRowContext(ctx,
		`SELECT domain, COALESCE(admin_domain, ''), COALESCE(image_domain, '') FROM tenants WHERE public_id = $1`, publicID).
		Scan(&h.domain, &h.admin, &h.image); err != nil {
		t.Fatalf("read the hosts of %s: %v", publicID, err)
	}
	return h
}

func TestTenantHostsUndottedMigration(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeTenantHostsUndottedVersion)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	cases := []struct {
		publicID    string
		name        string
		given, want tenantHosts
	}{
		{
			publicID: "UNDOTALL",
			name:     "every host dotted and in mixed case",
			given:    tenantHosts{"Shop.Example.com.", "Console.Shop.Example.com.", "images.shop.example.com."},
			want:     tenantHosts{"shop.example.com", "console.shop.example.com", "images.shop.example.com"},
		},
		{
			publicID: "UNDOTPORT",
			name:     "a dot before a port",
			given:    tenantHosts{domain: "LocalHost.:3081", image: "images.localhost.:3081"},
			want:     tenantHosts{domain: "localhost:3081", image: "images.localhost:3081"},
		},
		{
			publicID: "UNDOTPORTS",
			name:     "the same name on another port",
			given:    tenantHosts{domain: "localhost.:3082"},
			want:     tenantHosts{domain: "localhost:3082"},
		},
		{
			publicID: "UNDOTFORM",
			name:     "hosts in their form already",
			given:    tenantHosts{domain: "form.example.com", admin: "console.form.example.com"},
			want:     tenantHosts{domain: "form.example.com", admin: "console.form.example.com"},
		},
		{
			publicID: "UNDOTOWN",
			name:     "a domain and a console host that would become one",
			given:    tenantHosts{"own.example.com.", "own.example.com", "Images.own.example.com."},
			want:     tenantHosts{"own.example.com.", "own.example.com", "images.own.example.com"},
		},
		{
			publicID: "UNDOTOWNIMG",
			name:     "an image host that would become the implied console host",
			given:    tenantHosts{domain: "pictures.example.com.", image: "admin.pictures.example.com"},
			want:     tenantHosts{domain: "pictures.example.com.", image: "admin.pictures.example.com"},
		},
		{
			publicID: "UNDOTTAKEN",
			name:     "a host another tenant stores in its form",
			given:    tenantHosts{domain: "taken.example.com.", admin: "Console.Taken.example.com."},
			want:     tenantHosts{domain: "taken.example.com.", admin: "console.taken.example.com"},
		},
		{
			publicID: "UNDOTTAKER",
			name:     "the tenant that stores it",
			given:    tenantHosts{domain: "taken.example.com"},
			want:     tenantHosts{domain: "taken.example.com"},
		},
		{
			publicID: "UNDOTPORTA",
			name:     "a host another tenant stores without the dot before its port",
			given:    tenantHosts{domain: "ported.example.com.:8443"},
			want:     tenantHosts{domain: "ported.example.com.:8443"},
		},
		{
			publicID: "UNDOTPORTB",
			name:     "the tenant that stores it so",
			given:    tenantHosts{domain: "ported.example.com:8443"},
			want:     tenantHosts{domain: "ported.example.com:8443"},
		},
		{
			publicID: "UNDOTIMPLY",
			name:     "a domain whose implied console host another tenant serves images on",
			given:    tenantHosts{domain: "implied.example.com."},
			want:     tenantHosts{domain: "implied.example.com."},
		},
		{
			publicID: "UNDOTIMAGE",
			name:     "that image host",
			given:    tenantHosts{domain: "other.example.com.", image: "Admin.Implied.example.com"},
			want:     tenantHosts{domain: "other.example.com", image: "Admin.Implied.example.com"},
		},
		{
			publicID: "UNDOTNAME",
			name:     "a host with no name",
			given:    tenantHosts{domain: ".:3080"},
			want:     tenantHosts{domain: ".:3080"},
		},
	}
	for _, tc := range cases {
		seedTenantHosts(t, ctx, pg, tc.publicID, tc.given)
	}

	pg.MigrateTo(t, tenantHostsUndottedVersion)

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := readTenantHosts(t, ctx, pg.DB, tc.publicID); got != tc.want {
				t.Fatalf("hosts = %+v, want %+v", got, tc.want)
			}
		})
	}
}

// A process of the release before goes on writing hosts while the migration
// runs. One it is writing when the migration starts is counted, so the
// migration does not take the host it commits for another tenant.
func TestTenantHostsUndottedMigrationSeesAConcurrentUpdate(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforeTenantHostsUndottedVersion)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	seedTenantHosts(t, ctx, pg, "UNDOTLEGACY", tenantHosts{domain: "raced.example.com."})
	seedTenantHosts(t, ctx, pg, "UNDOTWRITER", tenantHosts{domain: "writer.example.com"})

	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('tenant_hosts', 0))`); err != nil {
		t.Fatalf("lock the tenant hosts: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE tenants SET domain = 'raced.example.com' WHERE public_id = 'UNDOTWRITER'`); err != nil {
		t.Fatalf("take the host: %v", err)
	}

	migrated := make(chan struct{})
	go func() {
		defer close(migrated)
		pg.MigrateTo(t, tenantHostsUndottedVersion)
	}()
	// golang-migrate holds an advisory lock of its own, so only one that is
	// waited for tells that the migration has reached the hosts' lock.
	for waiting := false; !waiting; time.Sleep(10 * time.Millisecond) {
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM pg_locks
				WHERE locktype = 'advisory' AND NOT granted
					AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
			)`).Scan(&waiting); err != nil {
			t.Fatalf("read the locks: %v", err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	<-migrated

	if got, want := readTenantHosts(t, ctx, pg.DB, "UNDOTLEGACY"), (tenantHosts{domain: "raced.example.com."}); got != want {
		t.Fatalf("hosts = %+v, want %+v kept as stored", got, want)
	}
}

// unsettledHostsQuery is the query the upgrade page has an operator list the
// hosts the migration left with.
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

// The way through an upgrade the page describes: the query lists what the
// migration left, tenant update gives all but one claim another host, and the
// list ends empty with every host in the form a constraint can require.
func TestTenantHostsClaimedTwiceAreSettledByTenantUpdate(t *testing.T) {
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
	// Two tenants on one image host, whose other hosts are in form.
	seedTenantHosts(t, ctx, pg, "SETTLEE", tenantHosts{domain: "e.example.com", image: "shared.example.com"})
	seedTenantHosts(t, ctx, pg, "SETTLEF", tenantHosts{domain: "f.example.com", image: "Shared.example.com."})
	seedTenantHosts(t, ctx, pg, "SETTLED", tenantHosts{domain: "Free.example.com.:8443"})
	pg.MigrateUp(t)
	pg.ApplyRoles(t)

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
	update := func(publicID string, p platformtenants.UpdateParams) {
		t.Helper()
		if err := pg.DB.QueryRowContext(ctx, `SELECT id FROM tenants WHERE public_id = $1`, publicID).Scan(&p.ID); err != nil {
			t.Fatalf("find %s: %v", publicID, err)
		}
		change, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate: %v", err)
		}
		tx, err := pg.OpenPlatformDB(t).BeginTx(ctx, nil)
		if err != nil {
			t.Fatalf("BeginTx: %v", err)
		}
		defer tx.Rollback() //nolint:errcheck
		if _, err := platformtenants.Update(ctx, tx, nil, auditlog.SystemPlatformActor, change); err != nil {
			t.Fatalf("update %s: %v", publicID, err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("Commit: %v", err)
		}
	}
	host := func(s string) *string { return &s }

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

	update("SETTLEA", platformtenants.UpdateParams{Domain: host("moved.example.com")})
	update("SETTLEC", platformtenants.UpdateParams{ImageDomain: host("images.own.example.com")})
	update("SETTLEE", platformtenants.UpdateParams{ImageDomain: host("images.e.example.com")})
	want = []row{
		{"SETTLEB", "admin domain", "admin.twin.example.com.", "admin.twin.example.com", ""},
		{"SETTLEF", "image domain", "Shared.example.com.", "shared.example.com", ""},
		{"SETTLEB", "domain", "twin.example.com.", "twin.example.com", ""},
	}
	if got := list(); !slices.Equal(got, want) {
		t.Fatalf("listed %+v once one claim gave the host up, want %+v", got, want)
	}

	update("SETTLEB", platformtenants.UpdateParams{Domain: host("twin.example.com")})
	update("SETTLEF", platformtenants.UpdateParams{ImageDomain: host("shared.example.com")})
	if got := list(); len(got) != 0 {
		t.Fatalf("listed %+v at the end, want none", got)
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

	// Every row on the way through satisfies the rule a constraint would hold
	// the columns to.
	mustExec(t, ctx, pg.DB, `ALTER TABLE tenants ADD CONSTRAINT hosts_in_form CHECK (
		domain !~ '[A-Z]|\.(:[0-9]+)?$'
		AND admin_domain !~ '[A-Z]|\.(:[0-9]+)?$'
		AND image_domain !~ '[A-Z]|\.(:[0-9]+)?$'
	)`)
}
