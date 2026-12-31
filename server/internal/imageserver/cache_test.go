package imageserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestMemoryCacheRoundTrip(t *testing.T) {
	t.Parallel()

	c := newMemoryCache(time.Hour, defaultMemoryMaxBytes)
	ctx := context.Background()
	want := CacheEntry{ContentType: "image/webp", Data: []byte("webp-bytes")}

	if _, ok := c.Get(ctx, "missing"); ok {
		t.Fatal("Get(missing) = true, want false")
	}
	c.Set(ctx, "k", want)
	got, ok := c.Get(ctx, "k")
	if !ok {
		t.Fatal("Get after Set = false, want true")
	}
	if got.ContentType != want.ContentType || string(got.Data) != string(want.Data) {
		t.Fatalf("Get = %+v, want %+v", got, want)
	}
}

func TestMemoryCacheExpires(t *testing.T) {
	t.Parallel()

	c := newMemoryCache(10*time.Millisecond, defaultMemoryMaxBytes)
	ctx := context.Background()
	c.Set(ctx, "k", CacheEntry{ContentType: "image/webp", Data: []byte("x")})
	time.Sleep(20 * time.Millisecond)
	if _, ok := c.Get(ctx, "k"); ok {
		t.Fatal("Get after TTL = true, want false")
	}
}

func TestMemoryCacheEvictsWhenOverMax(t *testing.T) {
	t.Parallel()

	c := newMemoryCache(time.Hour, 32)
	ctx := context.Background()
	c.Set(ctx, "a", CacheEntry{ContentType: "t", Data: []byte("1234567890")})
	c.Set(ctx, "b", CacheEntry{ContentType: "t", Data: []byte("1234567890")})
	c.Set(ctx, "c", CacheEntry{ContentType: "t", Data: []byte("1234567890")})

	if c.bytes > c.maxBytes {
		t.Fatalf("bytes = %d, want <= %d", c.bytes, c.maxBytes)
	}
	if _, ok := c.Get(ctx, "c"); !ok {
		t.Fatal("newest entry missing after eviction")
	}
}

func TestCacheKeyIncludesAcceptAndTransform(t *testing.T) {
	t.Parallel()

	reqA := httptest.NewRequest(http.MethodGet, "/images/episodes/x?w=400", nil)
	reqA.Header.Set("Accept", "image/webp")
	reqB := httptest.NewRequest(http.MethodGet, "/images/episodes/x?w=400", nil)
	reqB.Header.Set("Accept", "image/avif")
	reqC := httptest.NewRequest(http.MethodGet, "/images/episodes/x?w=800", nil)
	reqC.Header.Set("Accept", "image/webp")

	keyA := cacheKey("RENDITIONS", "", "obj", reqA)
	keyB := cacheKey("RENDITIONS", "", "obj", reqB)
	keyC := cacheKey("RENDITIONS", "", "obj", reqC)
	if keyA == keyB {
		t.Fatal("Accept change must change cache key")
	}
	if keyA == keyC {
		t.Fatal("w change must change cache key")
	}
	if cacheKey("RENDITIONS", "", "obj", reqA) != keyA {
		t.Fatal("cache key must be stable")
	}
}

// An upgrade that changed these would convert every cached image again.
func TestCacheKeysOutliveAnUpgrade(t *testing.T) {
	t.Parallel()

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/x?w=400&fit=scale-down&q=image/webp%3D80&hdr=1", nil)
	req.Header.Set("Accept", "image/webp")
	for name, key := range map[string][2]string{
		"through the service": {cacheKey("RENDITIONS", "store", "obj", req), "79845adbc75ab8e5e08ed966aba870d06f215d2238f0a01f9203b6c85b102258"},
		"preview":             {previewCacheKey("RENDITIONS", "store", "obj"), "1a326e801b496a68163b66a314ad95b8f09b373cef98468eb9a8fd2c96b57e81"},
	} {
		if key[0] != key[1] {
			t.Errorf("%s: key = %s, want %s", name, key[0], key[1])
		}
	}
}

func TestJoinSplitCachePayload(t *testing.T) {
	t.Parallel()

	for _, entry := range []CacheEntry{
		{ContentType: "image/avif", Data: []byte{0, 1, 2, 0, 3}},
		{ContentType: "image/avif", Data: []byte{0, 1, 2, 0, 3}, Puzzle: "v1;slots=1,0"},
	} {
		got, ok := splitCachePayload(joinCachePayload(entry))
		if !ok {
			t.Fatal("splitCachePayload = false")
		}
		if !reflect.DeepEqual(got, entry) {
			t.Fatalf("entry = %+v, want %+v", got, entry)
		}
	}
	// What the previous release wrote.
	if got, ok := splitCachePayload([]byte("image/webp\x00data")); !ok || got.ContentType != "image/webp" || string(got.Data) != "data" || got.Puzzle != "" {
		t.Fatalf("entry = %+v, %v", got, ok)
	}
	if _, ok := splitCachePayload([]byte("no-separator")); ok {
		t.Fatal("splitCachePayload(invalid) = true")
	}
}

// The cache lifetime is an hour while the variable is unset, and a value that
// is neither a positive duration nor a positive number of seconds is refused
// with the variable's name and the value rather than replaced by the hour.
func TestCacheTTLFromEnv(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  time.Duration
	}{
		{"", time.Hour},
		{"  ", time.Hour},
		{"6h", 6 * time.Hour},
		{"90", 90 * time.Second},
	} {
		t.Run("accepts "+tc.value, func(t *testing.T) {
			t.Setenv(CacheTTLEnv, tc.value)
			got, err := CacheTTLFromEnv()
			if err != nil || got != tc.want {
				t.Fatalf("CacheTTLFromEnv() = %v, %v; want %v, nil", got, err, tc.want)
			}
		})
	}
	for _, value := range []string{"6 hours", "0", "0s", "-1h", "-30", "1.5", "9223372037"} {
		t.Run("refuses "+value, func(t *testing.T) {
			t.Setenv(CacheTTLEnv, value)
			_, err := CacheTTLFromEnv()
			if err == nil {
				t.Fatalf("CacheTTLFromEnv() error = nil for %q, want a refusal", value)
			}
			if msg := err.Error(); !strings.HasPrefix(msg, CacheTTLEnv+" ") || !strings.Contains(msg, `"`+value+`"`) {
				t.Fatalf("CacheTTLFromEnv() error = %q, want the variable and the value named", msg)
			}
		})
	}
}
