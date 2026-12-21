package imageserver

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// roleResolver answers each role's lookup from the hosts stored in that role,
// one candidate at a time in the order given, the way the queries do.
type roleResolver struct {
	storefront, console, images map[string]dbmodels.Tenant
	calls                       *[]string
}

func (s roleResolver) lookup(hosts map[string]dbmodels.Tenant, domains []string) (dbmodels.Tenant, error) {
	*s.calls = append(*s.calls, domains...)
	for _, domain := range domains {
		if tenant, ok := hosts[domain]; ok {
			return tenant, nil
		}
	}
	return dbmodels.Tenant{}, sql.ErrNoRows
}

func (s roleResolver) GetTenantByDomains(_ context.Context, domains []string) (dbmodels.Tenant, error) {
	return s.lookup(s.storefront, domains)
}

func (s roleResolver) GetAdminTenantByDomains(_ context.Context, domains []string) (dbmodels.Tenant, error) {
	return s.lookup(s.console, domains)
}

func (s roleResolver) GetTenantByImageDomains(_ context.Context, domains []string) (dbmodels.Tenant, error) {
	return s.lookup(s.images, domains)
}

// The host as the request spelled it is looked up in every role before its
// undotted form is looked up in any, so a row still holding the dotted
// spelling keeps its requests whichever role the undotted one is in.
func TestADottedHostIsLookedUpAsSpelledInEveryRoleFirst(t *testing.T) {
	legacy := dbmodels.Tenant{PublicID: "TENANTLGCY01"}
	normalized := dbmodels.Tenant{PublicID: "TENANTNORM01"}
	var calls []string
	resolver := roleResolver{
		storefront: map[string]dbmodels.Tenant{"shop.example": normalized},
		console:    map[string]dbmodels.Tenant{},
		images:     map[string]dbmodels.Tenant{"shop.example.": legacy},
		calls:      &calls,
	}
	h := &Handler{public: SiteDB{Resolver: resolver}, admin: SiteDB{Resolver: resolver}}

	for _, tt := range []struct {
		host      string
		want      dbmodels.Tenant
		kind      hostKind
		wantCalls []string
	}{
		{host: "shop.example.", want: legacy, kind: imageHost, wantCalls: []string{"shop.example.", "shop.example.", "shop.example."}},
		{host: "shop.example", want: normalized, kind: storefrontHost, wantCalls: []string{"shop.example"}},
	} {
		t.Run(tt.host, func(t *testing.T) {
			calls = nil
			r := httptest.NewRequest(http.MethodGet, "/images/x", nil)
			r.Host = tt.host
			tenant, kind, err := h.resolveTenantFromHost(r.Context(), r)
			if err != nil {
				t.Fatalf("resolveTenantFromHost: %v", err)
			}
			if tenant.PublicID != tt.want.PublicID || kind != tt.kind {
				t.Fatalf("resolved %s as %d, want %s as %d", tenant.PublicID, kind, tt.want.PublicID, tt.kind)
			}
			if !slices.Equal(calls, tt.wantCalls) {
				t.Fatalf("looked up %v, want %v", calls, tt.wantCalls)
			}
		})
	}
}
