package dbtest

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// The migration that brings every stored tenant host into the form a request
// names it in.
const tenantHostsNormalizedVersion = 20261217061919

// The migration before it.
const beforeTenantHostsNormalizedVersion = 20261217023636

// Every host is lowered and keeps its trailing dot, except those of a tenant
// that would then serve a host another tenant serves, or one host as two of
// its own, which stay as stored.
func TestDBTenantHostsNormalizedMigration(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	// Behind the migration under test, so the rows seeded below are rows it
	// finds rather than rows written through it.
	pg.MigrateTo(t, beforeTenantHostsNormalizedVersion)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := pg.DB

	type hosts struct {
		domain      string
		adminDomain sql.NullString
		imageDomain sql.NullString
	}
	host := func(s string) sql.NullString { return sql.NullString{String: s, Valid: true} }
	seed := func(publicID string, h hosts) {
		t.Helper()
		tenant := pg.SeedTenantOnOlderSchema(t, publicID, h.domain, publicID)
		mustExec(t, ctx, db, `UPDATE tenants SET admin_domain = $2, image_domain = $3 WHERE id = $1`,
			tenant.ID, h.adminDomain, h.imageDomain)
	}

	cases := []struct {
		publicID string
		name     string
		given    hosts
		want     hosts
	}{
		{
			publicID: "HOSTSUPPER",
			name:     "every host in upper case, some with a trailing dot",
			given:    hosts{domain: "Shop.Example.com.", adminDomain: host("Console.Shop.Example.com"), imageDomain: host("Images.Shop.Example.com.")},
			want:     hosts{domain: "shop.example.com.", adminDomain: host("console.shop.example.com"), imageDomain: host("images.shop.example.com.")},
		},
		{
			publicID: "HOSTSOWN",
			name:     "a domain that would become its own console host",
			given:    hosts{domain: "Own.example.com", adminDomain: host("own.example.com")},
			want:     hosts{domain: "Own.example.com", adminDomain: host("own.example.com")},
		},
		{
			publicID: "HOSTSOWNIMG",
			name:     "an image host that would become its own domain",
			given:    hosts{domain: "pictures.example.com", imageDomain: host("Pictures.example.com.")},
			want:     hosts{domain: "pictures.example.com", imageDomain: host("Pictures.example.com.")},
		},
		{
			publicID: "HOSTSPORT",
			name:     "a host with a port",
			given:    hosts{domain: "LocalHost:3081"},
			want:     hosts{domain: "localhost:3081"},
		},
		{
			publicID: "HOSTSFORM",
			name:     "a host in its form already",
			given:    hosts{domain: "taken.example.com"},
			want:     hosts{domain: "taken.example.com"},
		},
		{
			publicID: "HOSTSTAKEN",
			name:     "a host another tenant stores in its form",
			given:    hosts{domain: "Taken.example.com"},
			want:     hosts{domain: "Taken.example.com"},
		},
		{
			publicID: "HOSTSTWINA",
			name:     "a host another tenant stores in another form",
			given:    hosts{domain: "Twin.example.com"},
			want:     hosts{domain: "Twin.example.com"},
		},
		{
			publicID: "HOSTSTWINB",
			name:     "the other form of that host",
			given:    hosts{domain: "twin.EXAMPLE.com"},
			want:     hosts{domain: "twin.EXAMPLE.com"},
		},
		{
			publicID: "HOSTSIMPLY",
			name:     "a tenant whose console host is implied",
			given:    hosts{domain: "implied.example.com"},
			want:     hosts{domain: "implied.example.com"},
		},
		{
			publicID: "HOSTSCONSOL",
			name:     "a host that is another tenant's implied console host",
			given:    hosts{domain: "Admin.Implied.example.com", adminDomain: host("console.prefixed.example.com")},
			want:     hosts{domain: "Admin.Implied.example.com", adminDomain: host("console.prefixed.example.com")},
		},
		{
			publicID: "HOSTSIMAGE",
			name:     "an implied console host that is another tenant's image host",
			given:    hosts{domain: "Example.com"},
			want:     hosts{domain: "Example.com"},
		},
	}
	for _, tc := range cases {
		seed(tc.publicID, tc.given)
	}
	// The image host the console host Example.com implies would become.
	seed("HOSTSADMIN", hosts{domain: "other.example.com", imageDomain: host("admin.example.com")})

	pg.MigrateTo(t, tenantHostsNormalizedVersion)

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got hosts
			if err := db.QueryRowContext(ctx, `SELECT domain, admin_domain, image_domain FROM tenants WHERE public_id = $1`, tc.publicID).
				Scan(&got.domain, &got.adminDomain, &got.imageDomain); err != nil {
				t.Fatalf("read %s: %v", tc.publicID, err)
			}
			if got != tc.want {
				t.Fatalf("hosts = %+v, want %+v", got, tc.want)
			}
		})
	}
}
