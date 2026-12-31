package imageserver

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// splitJPEG is a page stored on its side: shown upright it is 24x32, red above
// and blue below.
func splitJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 32, 24))
	for y := range 24 {
		for x := range 32 {
			c := color.RGBA{R: 255, A: 255}
			if x >= 16 {
				c = color.RGBA{B: 255, A: 255}
			}
			img.Set(x, y, c)
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, img, nil); err != nil {
		t.Fatal(err)
	}
	// An APP1 segment whose one entry is orientation 6: the first stored row is
	// the right side of the image.
	exif := "\xff\xe1\x00\x22Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00"
	return append([]byte("\xff\xd8"+exif), encoded.Bytes()[2:]...)
}

func assertScaledUpright(t *testing.T, data []byte) {
	t.Helper()
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode the rendition: %v", err)
	}
	if size := img.Bounds().Size(); size != image.Pt(12, 16) {
		t.Fatalf("size = %v, want 12x16", size)
	}
	if r, _, b, _ := img.At(6, 2).RGBA(); r < 0xc000 || b > 0x4000 {
		t.Errorf("the top is %v, want red", img.At(6, 2))
	}
	if r, _, b, _ := img.At(6, 13).RGBA(); r > 0x4000 || b < 0xc000 {
		t.Errorf("the bottom is %v, want blue", img.At(6, 13))
	}
}

// Without the image processing service, both sites deliver what is asked
// smaller scaled down, and an episode body encrypted as any other rendition is.
func TestImagesAreScaledWithoutTheService(t *testing.T) {
	assertImagesAreScaled(t, "", "image/avif,image/webp")
}

// assertImagesAreScaled asks both sites, which convert through the service at
// processorURL when it is given, for a JPEG scaled down.
func assertImagesAreScaled(t *testing.T, processorURL, accept string) {
	t.Helper()
	page := storedObject{data: splitJPEG(t), contentType: "image/jpeg"}
	onEveryRoute(t, processorURL, page, func(t *testing.T, get getRendition) {
		for _, want := range []string{"miss", "hit"} {
			contentType, status, body := get(t, "w=12", accept)
			if contentType != "image/jpeg" || status != want {
				t.Fatalf("a %s of %s, want a %s of image/jpeg", status, contentType, want)
			}
			assertScaledUpright(t, body)
		}
	})
}

// getRendition asks a route for its image, and answers the type, the cache
// status, and the bytes of what is delivered, decrypted when it is encrypted.
type getRendition func(t *testing.T, query, accept string) (contentType, cacheStatus string, body []byte)

// onEveryRoute stores original as an image of both sites, and as an episode page,
// whose body the storefront encrypts, and calls check for the route of each.
func onEveryRoute(t *testing.T, processorURL string, original storedObject, check func(*testing.T, getRendition)) {
	t.Helper()
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	creatorID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	mediaID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	const key = "images/source"
	queries := stubTenantQueries{
		creator:    dbmodels.GetCreatorImageByIDForTenantRow{ObjectKey: key, ContentType: original.contentType},
		creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: creatorID, TenantID: tenantID},
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID:              mediaID,
			EpisodeID:       episodeID,
			ObjectKey:       key,
			ContentType:     original.contentType,
			IsPublished:     true,
			HasPublicAccess: true,
		},
	}
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))
	token, _, err := tokens.IssueFreeEpisodeMediaToken(tenantID.String(), episodeID.String(), time.Now())
	if err != nil {
		t.Fatal(err)
	}

	for name, console := range map[string]bool{"storefront": false, "console": true} {
		srv := newTestServerWithProcessor(t,
			stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, console: console},
			stubFactory{q: queries},
			&countingStore{objects: map[string]storedObject{key: original}},
			nil,
			processorURL,
		)
		t.Run(name, func(t *testing.T) {
			check(t, func(t *testing.T, query, accept string) (string, string, []byte) {
				t.Helper()
				rec := getImageAccepting(srv, "/images/creators/"+creatorID.String()+"?"+query, accept)
				if rec.Code != http.StatusOK {
					t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
				}
				return rec.Header().Get("Content-Type"), rec.Header().Get(imageCacheHeader), rec.Body.Bytes()
			})
		})
		if console {
			continue
		}
		t.Run("episode page", func(t *testing.T) {
			// Another image than the one above, whose renditions would be hits.
			srv := newTestServerWithProcessor(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
				stubFactory{q: queries},
				&countingStore{objects: map[string]storedObject{key: original}},
				nil,
				processorURL,
			)
			check(t, func(t *testing.T, query, accept string) (string, string, []byte) {
				t.Helper()
				rec := getImageAccepting(srv, "/images/episodes/"+mediaID.String()+"?"+query+"&"+auth.MediaTokenQueryParam+"="+url.QueryEscape(token), accept)
				if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/octet-stream" {
					t.Fatalf("status = %d, headers = %v, want an encrypted image", rec.Code, rec.Header())
				}
				plain, err := (imageCipher{rawToken: token, subject: auth.FreeEpisodeMediaSubject}).xor(rec.Body.Bytes(), rec.Header().Get(imageKeyIDHeader))
				if err != nil {
					t.Fatal(err)
				}
				return rec.Header().Get(imageContentTypeHeader), rec.Header().Get(imageCacheHeader), plain
			})
		})
	}
}

// scaledDelivery is what a client that names neither WebP nor AVIF is delivered,
// with the image processing service and without it.
type scaledDelivery struct {
	original, contentType, delivered string
	width                            int
	stored                           bool
}

func scaledDeliveries() []scaledDelivery {
	return []scaledDelivery{
		{"photo.jpg", "image/jpeg", "image/jpeg", 100, false},
		{"transparent.png", "image/png", "image/png", 100, false},
		{"photo.webp", "image/webp", "image/jpeg", 100, false},
		{"transparent.webp", "image/webp", "image/png", 100, false},
		{"photo.jpg", "image/jpeg", "image/jpeg", 0, true},
		{"photo.jpg", "image/jpeg", "image/jpeg", 4000, true},
		{"still.gif", "image/gif", "image/png", 60, false},
		{"transparent.gif", "image/gif", "image/png", 60, false},
		{"still.gif", "image/gif", "image/gif", 0, true},
		{"still.gif", "image/gif", "image/gif", 4000, true},
		{"animation.gif", "image/gif", "image/gif", 60, true},
		{"animation.png", "image/png", "image/png", 60, true},
		{"animation.webp", "image/webp", "image/webp", 60, true},
		{"cmyk.jpg", "image/jpeg", "image/jpeg", 60, true},
	}
}

func TestWhatIsDeliveredWithoutTheService(t *testing.T) {
	for _, tc := range scaledDeliveries() {
		body := deliver(t, delivery{Original: tc.original, ContentType: tc.contentType, Format: tc.delivered, Width: tc.width}, "").Body.Bytes()
		if stored := bytes.Equal(body, readFixture(t, "originals/"+tc.original)); stored != tc.stored {
			t.Errorf("%s at w=%d: delivered as stored = %v, want %v", tc.original, tc.width, stored, tc.stored)
		}
	}
}

func TestAGIFIsScaledWithoutTheService(t *testing.T) {
	assertAGIFIsScaled(t, "", "image/avif,image/webp")
}

// assertAGIFIsScaled asks every route for a GIF scaled down, which is a PNG that
// keeps its transparency.
func assertAGIFIsScaled(t *testing.T, processorURL, accept string) {
	t.Helper()
	stored := storedObject{data: readFixture(t, "originals/transparent.gif"), contentType: formatGIF}
	onEveryRoute(t, processorURL, stored, func(t *testing.T, get getRendition) {
		contentType, _, body := get(t, "w=60", accept)
		img, _, err := image.Decode(bytes.NewReader(body))
		if err != nil {
			t.Fatalf("decode the rendition: %v", err)
		}
		if contentType != formatPNG || img.Bounds().Size() != image.Pt(60, 40) {
			t.Fatalf("%s of %v, want image/png of 60x40", contentType, img.Bounds().Size())
		}
		assertPartlyTransparent(t, img)
	})
}

func assertPartlyTransparent(t *testing.T, img image.Image) {
	t.Helper()
	alphas := map[uint32]bool{}
	for y := range img.Bounds().Dy() {
		for x := range img.Bounds().Dx() {
			_, _, _, alpha := img.At(x, y).RGBA()
			alphas[alpha] = true
		}
	}
	if !alphas[0] || !alphas[0xffff] {
		t.Errorf("%d alphas, want transparent and opaque pixels among them", len(alphas))
	}
}

// Every client is delivered the same rendition, however it asks for it.
func TestScaledRenditionsAreOneCacheEntryPerSizeAndQuality(t *testing.T) {
	srv, store, path := newCreatorImageServer(t)
	for _, tc := range []struct {
		imageRequest
		want string
	}{
		{imageRequest{"image/avif,image/webp", "?w=16"}, "miss"},
		{imageRequest{"image/webp", "?w=016"}, "hit"},
		{imageRequest{"*/*", "?w=16&fit=cover&utm=x"}, "hit"},
		{imageRequest{"", "?w=16&q=webp:50"}, "hit"},
		{imageRequest{"", "?w=16&q=50"}, "miss"},
		{imageRequest{"image/webp", "?w=16&q=jpeg:50"}, "hit"},
		{imageRequest{"image/webp", ""}, "miss"},
		{imageRequest{"", "?q=50"}, "hit"},
	} {
		rec := getImageAccepting(srv, path+tc.query, tc.accept)
		if got := rec.Header().Get(imageCacheHeader); rec.Code != http.StatusOK || got != tc.want {
			t.Errorf("%+v: status = %d, %s = %q, want %q", tc.imageRequest, rec.Code, imageCacheHeader, got, tc.want)
		}
	}
	if got := store.getCount(); got != 3 {
		t.Errorf("originals read = %d, want 3", got)
	}
}

// The type decides what is scaled, and only the object store knows it when the
// row names none.
func TestAnOriginalOfAnUnnamedTypeIsScaled(t *testing.T) {
	h := newScalingHandler(&countingStore{objects: map[string]storedObject{
		processedKey: {data: splitJPEG(t), contentType: "image/jpeg"},
	}}, 1)
	rec := serveProcessedKey(t.Context(), h, "?w=12", "", nil)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("status = %d, headers = %v", rec.Code, rec.Header())
	}
	assertScaledUpright(t, rec.Body.Bytes())
}

// What cannot be scaled is delivered as it is stored, and is not decoded again
// for the next request.
func TestAnImageThatCannotBeScaledIsDeliveredAsStored(t *testing.T) {
	truncated := testJPEG()[:200]
	h := newScalingHandler(&countingStore{objects: map[string]storedObject{
		processedKey: {data: truncated, contentType: "image/jpeg"},
	}}, 1)
	for _, want := range []string{"miss", "hit"} {
		rec := serveProcessedKey(t.Context(), h, "?w=12", "image/jpeg", nil)
		if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), truncated) || rec.Header().Get("Cache-Control") != publicImageCacheControl {
			t.Fatalf("status = %d with %d bytes, headers = %v, want the original", rec.Code, rec.Body.Len(), rec.Header())
		}
		if got := rec.Header().Get(imageCacheHeader); got != want {
			t.Fatalf("%s = %q, want %q", imageCacheHeader, got, want)
		}
	}
	if len(h.conversions) != 0 {
		t.Error("the conversion slot was not given back")
	}
}
