package imageserver

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// A request for a fully qualified name, trailing dot and all, reaches the
// tenant whose host is stored without it, in every role a host can have, and
// on the schema and data an install has before any stored host is rewritten:
// a host stored with its dot is still matched as it is, ahead of the same host
// without it in any role.
func TestDBDottedHostsResolveTheTenantStoredWithoutTheDot(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	shop := pg.SeedTenant(t, "TENANTSHOP01", "shop.example", "Shop")
	derived := pg.SeedTenant(t, "TENANTDERV01", "derived.example", "Derived")
	local := pg.SeedTenant(t, "TENANTLOCL01", "local.example:3080", "Local")
	// Before hosts were normalized, one tenant kept the dotted spelling of an
	// image domain that another tenant now holds, undotted, as its domain.
	legacy := pg.SeedTenant(t, "TENANTLGCY01", "legacy-owner.example", "Legacy")
	undotted := pg.SeedTenant(t, "TENANTUNDT01", "legacy.example", "Undotted")
	for _, update := range []struct {
		query string
		args  []any
	}{
		{`UPDATE tenants SET admin_domain = $2, image_domain = $3 WHERE id = $1`, []any{shop.ID, "console.shop.example", "images.shop.example"}},
		{`UPDATE tenants SET admin_domain = NULL WHERE id = $1`, []any{derived.ID}},
		{`UPDATE tenants SET image_domain = $2 WHERE id = $1`, []any{legacy.ID, "legacy.example."}},
	} {
		if _, err := pg.DB.ExecContext(ctx, update.query, update.args...); err != nil {
			t.Fatalf("set hosts: %v", err)
		}
	}

	h := &Handler{
		public: SiteDB{Resolver: dbmodels.New(pg.OpenPublicDB(t))},
		admin:  SiteDB{Resolver: dbmodels.New(pg.OpenAdminDB(t))},
	}

	for _, tt := range []struct {
		name   string
		host   string
		tenant testutil.Tenant
		kind   hostKind
	}{
		{name: "a storefront host", host: "shop.example.", tenant: shop, kind: storefrontHost},
		{name: "an explicit console host", host: "console.shop.example.", tenant: shop, kind: consoleHost},
		{name: "a console host derived from the domain", host: "admin.derived.example.", tenant: derived, kind: consoleHost},
		{name: "an image host", host: "images.shop.example.", tenant: shop, kind: imageHost},
		{name: "a host with an explicit port", host: "local.example.:3080", tenant: local, kind: storefrontHost},
		{name: "a host stored with its dot wins in another role", host: "legacy.example.", tenant: legacy, kind: imageHost},
		{name: "the undotted spelling keeps its own tenant", host: "legacy.example", tenant: undotted, kind: storefrontHost},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/images/x", nil)
			r.Host = tt.host
			tenant, kind, err := h.resolveTenantFromHost(ctx, r)
			if err != nil {
				t.Fatalf("resolveTenantFromHost: %v", err)
			}
			if tenant.ID != tt.tenant.ID || kind != tt.kind {
				t.Fatalf("resolved %s as %d, want %s as %d", tenant.PublicID, kind, tt.tenant.PublicID, tt.kind)
			}
		})
	}

	for _, host := range []string{"unknown.example.", "local.example.:8080"} {
		t.Run("an unknown host "+host, func(t *testing.T) {
			r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/images/x", nil)
			r.Host = host
			if tenant, _, err := h.resolveTenantFromHost(ctx, r); !errors.Is(err, sql.ErrNoRows) {
				t.Fatalf("resolveTenantFromHost = %s, %v, want sql.ErrNoRows", tenant.PublicID, err)
			}
		})
	}
}
