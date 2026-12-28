package imageserver

import (
	"context"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"testing"
)

const (
	// benchmarkAddrEnv is where TestServeImageDelivery listens, and
	// benchmarkOriginalsEnv the directory of the originals it delivers.
	benchmarkAddrEnv      = "PUBLIRA_TEST_IMAGE_DELIVERY_ADDR"
	benchmarkOriginalsEnv = "PUBLIRA_TEST_IMAGE_DELIVERY_ORIGINALS"
)

// noCache makes every request the cache miss the benchmark measures.
type noCache struct{}

func (noCache) Get(context.Context, string) (CacheEntry, bool) { return CacheEntry{}, false }
func (noCache) Set(context.Context, string, CacheEntry)        {}

// dirStore reads each object from a directory when it is asked for, so that the
// memory of the process is that of its conversions.
type dirStore string

func (s dirStore) GetObject(_ context.Context, key string) (ObjectResult, error) {
	file, err := os.Open(filepath.Join(string(s), filepath.Base(key)))
	if err != nil {
		return ObjectResult{}, err
	}
	return ObjectResult{Body: file, ContentType: mime.TypeByExtension(path.Ext(key))}, nil
}

// TestServeImageDelivery is the process scripts/images/bench-image-delivery.ts
// compares the image processing service with: image delivery as `publira
// server` answers a cache miss, converting through Manael, without the
// database and the object store that would be measured along with it. It
// serves until it is killed.
func TestServeImageDelivery(t *testing.T) {
	addr, originals := os.Getenv(benchmarkAddrEnv), os.Getenv(benchmarkOriginalsEnv)
	if addr == "" {
		t.Skipf("%s names no address to serve the benchmark on", benchmarkAddrEnv)
	}
	h := &Handler{
		public:       SiteDB{Objects: dirStore(originals)},
		logger:       slog.Default(),
		cache:        noCache{},
		conversions:  newConversionSlots(),
		maxConverted: defaultMaxConvertedBytes,
	}
	origin, proxy, err := startOriginAndProxy(h)
	if err != nil {
		t.Fatal(err)
	}
	defer origin.Close() //nolint:errcheck
	h.proxy = proxy

	mux := http.NewServeMux()
	mux.HandleFunc("GET /readyz", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("GET /images/{original}", func(w http.ResponseWriter, r *http.Request) {
		original := r.PathValue("original")
		h.serveConverted(w, r, false, storedImage{ObjectKey: original, ContentType: mime.TypeByExtension(path.Ext(original))}, publicImageCacheControl, nil)
	})
	t.Fatal(http.ListenAndServe(addr, mux)) // The benchmark is the only caller, so the server needs no timeouts.
}
