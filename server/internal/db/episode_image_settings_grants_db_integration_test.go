package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/testutil"
)

// Whether a tenant's episode pages are shuffled is set from the tenant console.
// The storefront reads it, and RLS confines it to its own tenant, which is exactly
// the tenant whose pages a write from it would have delivered whole.
func TestDBEpisodeImageSettingsAreReadOnlyToThePublicRole(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	public := pg.OpenPublicDB(t)
	var count int
	if err := public.QueryRowContext(ctx, "SELECT count(*) FROM tenant_episode_image_settings").Scan(&count); err != nil {
		t.Fatalf("read tenant_episode_image_settings as publira_public: %v", err)
	}
	assertRefused(t, ctx, public, "publira_public",
		"INSERT INTO tenant_episode_image_settings (tenant_id) VALUES (gen_random_uuid())")
	assertRefused(t, ctx, public, "publira_public",
		"UPDATE tenant_episode_image_settings SET pages_shuffled = false")
	assertRefused(t, ctx, public, "publira_public", "DELETE FROM tenant_episode_image_settings")
}
