package tenanterasure_test

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imagecachekey"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/ratelimit"
	"github.com/publira/publira/server/internal/redisurl"
	"github.com/publira/publira/server/internal/tenanterasure"
	"github.com/publira/publira/server/internal/testutil"
)

// The erasure deletes what the image routes and the rate limits keep for the
// tenant in the shared Redis, found by the tenant's IDs, and nothing they keep
// for another tenant or for a client.
//
// It is serial because the limiter over the shared counters takes its Redis
// from the environment.
func TestRedisCacheErasesOnlyTheTenantsEntries(t *testing.T) {
	url := testutil.StartValkey(t)
	t.Setenv(redisurl.Env, url)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	cache, err := tenanterasure.NewRedisCache(url)
	if err != nil {
		t.Fatalf("NewRedisCache: %v", err)
	}
	t.Cleanup(func() { _ = cache.Close() })
	limiter, closeLimiter, err := ratelimit.OpenShared()
	if err != nil {
		t.Fatalf("OpenShared: %v", err)
	}
	t.Cleanup(func() { _ = closeLimiter() })

	// charge keeps its counters for a day, because one of a shorter window can
	// expire before the test has looked for it.
	charge := func(subject string) {
		t.Helper()
		if _, err := limiter.Allow(ctx, subject, ratelimit.Rule{Limit: 1, Window: 24 * time.Hour}); err != nil {
			t.Fatalf("charge %s: %v", subject, err)
		}
	}
	// write stores renditions of the tenant's images and tenantCounters counters
	// charged on its behalf.
	const tenantCounters = 4
	write := func(tenant dbmodels.Tenant, renditions int) {
		t.Helper()
		pipe := cache.Client.Pipeline()
		for i := range renditions {
			entry := imagecachekey.Entry("tenants/"+tenant.PublicID+"/series/SR01/cover.jpg", fmt.Sprintf("%064x", i))
			pipe.Set(ctx, imagecachekey.RedisPrefix+entry, "1", time.Hour)
		}
		if _, err := pipe.Exec(ctx); err != nil {
			t.Fatalf("store the renditions of %s: %v", tenant.PublicID, err)
		}
		charge("comment.post:" + tenant.ID.String() + ":" + uuid.NewString())
		charge("mail.address:" + tenant.ID.String() + ":digest")
		charge("api_key.request:" + tenant.ID.String() + ":" + uuid.NewString())
		if err := loginguard.Lift(ctx, limiter, tenant.ID.String(), "reader@example.com"); err != nil {
			t.Fatalf("lift the sign-in limit: %v", err)
		}
	}
	stored := func() []string {
		t.Helper()
		keys, err := cache.Client.Keys(ctx, "*").Result()
		if err != nil {
			t.Fatalf("list the keys: %v", err)
		}
		slices.Sort(keys)
		return keys
	}

	deleted := dbmodels.Tenant{ID: uuid.Must(uuid.NewV7()), PublicID: "ErasTNNT" + uuid.NewString()[:4]}
	kept := dbmodels.Tenant{ID: uuid.Must(uuid.NewV7()), PublicID: "KeptTNNT" + uuid.NewString()[:4]}
	write(kept, 1)
	charge("contact.message:client:203.0.113.7-" + uuid.NewString())
	want := stored()

	// More than one SCAN answers, so the erasure has to follow the cursor.
	write(deleted, 2*tenanterasure.ScanCount)
	written := len(stored()) - len(want)
	if expected := 2*tenanterasure.ScanCount + tenantCounters; written != expected {
		t.Fatalf("the deleted tenant has %d entries of its own, want %d", written, expected)
	}

	erased, err := cache.EraseTenant(ctx, deleted)
	if err != nil {
		t.Fatalf("EraseTenant: %v", err)
	}
	if erased != written {
		t.Errorf("erased %d entries, want %d", erased, written)
	}
	got := stored()
	if left := without(got, want); len(left) > 0 {
		t.Errorf("%d entries of the deleted tenant are left, such as %s", len(left), left[0])
	}
	if lost := without(want, got); len(lost) > 0 {
		t.Errorf("entries that are not the deleted tenant's were erased: %q", lost)
	}
}

// without is the keys that are not among the sorted others.
func without(keys, others []string) []string {
	return slices.DeleteFunc(slices.Clone(keys), func(key string) bool {
		_, found := slices.BinarySearch(others, key)
		return found
	})
}
