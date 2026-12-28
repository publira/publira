package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/tenantapikeys"
	"github.com/publira/publira/server/internal/testutil"
)

// The tenant console's role asks whether a key is live before its connection
// names a tenant, so the answer has to reach past row-level security, and only
// for the key whose digest it is given.
func TestDBTenantAPIKeyIsLiveAnswersTheConsoleRoleWithNoTenantSet(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, mustPublicID(t), "keys.example.com", "Key Tenant")
	store := func(revoked bool) tenantapikeys.Key {
		t.Helper()
		key, err := tenantapikeys.New()
		if err != nil {
			t.Fatalf("tenantapikeys.New: %v", err)
		}
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO tenant_api_keys (id, tenant_id, name, prefix, key_hash, scopes, revoked_at)
			VALUES ($1, $2, 'Data warehouse', $3, $4, ARRAY['catalog:read'], CASE WHEN $5 THEN now() END)
		`, uuid.Must(uuid.NewV7()), tenant.ID, key.Prefix, key.Hash, revoked); err != nil {
			t.Fatalf("store an API key: %v", err)
		}
		return key
	}
	live := store(false)
	revoked := store(true)
	unstored, err := tenantapikeys.New()
	if err != nil {
		t.Fatalf("tenantapikeys.New: %v", err)
	}

	queries := dbmodels.New(pg.OpenAdminDB(t))
	for _, tc := range []struct {
		name   string
		prefix string
		hash   []byte
		want   bool
	}{
		{name: "a stored key", prefix: live.Prefix, hash: live.Hash, want: true},
		{name: "a revoked key", prefix: revoked.Prefix, hash: revoked.Hash},
		{name: "a stored prefix with another secret", prefix: live.Prefix, hash: tenantapikeys.Hash(live.Key + "x")},
		{name: "a key nobody stored", prefix: unstored.Prefix, hash: unstored.Hash},
	} {
		got, err := queries.TenantApiKeyIsLive(ctx, dbmodels.TenantApiKeyIsLiveParams{Prefix: tc.prefix, KeyHash: tc.hash})
		if err != nil {
			t.Fatalf("%s: TenantApiKeyIsLive as publira_admin: %v", tc.name, err)
		}
		if got != tc.want {
			t.Errorf("%s: TenantApiKeyIsLive = %v, want %v", tc.name, got, tc.want)
		}
	}
}
