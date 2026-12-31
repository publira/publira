package imageserver

import (
	"bytes"
	"image"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
)

// The service, reached through the image routes, delivers what they deliver
// without it.
func TestImageProcessorDeliversWhatImageDeliveryMakes(t *testing.T) {
	url := imageprocessortest.Start(t)
	for _, d := range readDeliveries(t) {
		t.Run(d.Delivered, func(t *testing.T) {
			body := deliver(t, d, url).Body.Bytes()
			if d.Format == formatAVIF {
				// Nothing here decodes an AVIF; the tests of crates/image-codec do.
				if len(body) < 12 || string(body[4:12]) != "ftypavif" {
					t.Fatalf("%d bytes that are not an AVIF", len(body))
				}
				return
			}
			got := decodeWebP(t, body)
			if size := got.Bounds().Size(); size != image.Pt(d.Size[0], d.Size[1]) {
				t.Fatalf("size = %v, want %v", size, d.Size)
			}
			// The two resize by different arithmetic; crates/image-codec holds
			// its conversions to the same bound.
			want := decodeWebP(t, readFixture(t, "delivered/"+d.Delivered))
			if difference := meanDifference(got, want); difference > 2.5 {
				t.Fatalf("mean difference from the fixture = %.2f, want at most 2.5", difference)
			}
		})
	}
}

// A client that names neither WebP nor AVIF is delivered the same with the
// service as without it.
func TestImageProcessorDeliversWhatEveryClientShows(t *testing.T) {
	url := imageprocessortest.Start(t)
	assertImagesAreScaled(t, url, "*/*")
	assertAGIFIsScaled(t, url, "*/*")
	for _, tc := range scaledDeliveries() {
		d := delivery{Original: tc.original, ContentType: tc.contentType, Format: tc.delivered, Width: tc.width, Accept: "*/*"}
		body := deliver(t, d, url).Body.Bytes()
		if stored := bytes.Equal(body, readFixture(t, "originals/"+tc.original)); stored != tc.stored {
			t.Errorf("%s at w=%d: delivered as stored = %v, want %v", tc.original, tc.width, stored, tc.stored)
		}
		if tc.stored {
			continue
		}
		got, _, err := image.Decode(bytes.NewReader(body))
		if err != nil {
			t.Fatalf("%s: decode the rendition: %v", tc.original, err)
		}
		want, _, err := image.Decode(bytes.NewReader(deliver(t, d, "").Body.Bytes()))
		if err != nil {
			t.Fatal(err)
		}
		if got.Bounds() != want.Bounds() {
			t.Fatalf("%s: %v, want %v", tc.original, got.Bounds(), want.Bounds())
		}
		if difference := meanDifference(got, want); difference > 2.5 {
			t.Errorf("%s: mean difference from the image scaled without the service = %.2f, want at most 2.5", tc.original, difference)
		}
	}
}

// A WebP asked for smaller stays one for a client that shows it.
func TestImageProcessorScalesAWebP(t *testing.T) {
	url := imageprocessortest.Start(t)
	for _, name := range []string{"photo.webp", "transparent.webp"} {
		d := delivery{Original: name, ContentType: formatWebP, Format: formatWebP, Width: 100}
		scaled := decodeWebP(t, deliver(t, d, url).Body.Bytes())
		if size := scaled.Bounds().Size(); size != image.Pt(100, 67) {
			t.Errorf("%s: size = %v, want 100x67", name, size)
		}
		d.Width = 0
		if !bytes.Equal(deliver(t, d, url).Body.Bytes(), readFixture(t, "originals/"+name)) {
			t.Errorf("%s asked for at no size was changed", name)
		}
	}
}

// An AVIF is delivered in a format the client accepts, at the size it asks for,
// and as it is stored only to a client that shows one.
func TestImageProcessorConvertsAnAVIF(t *testing.T) {
	url := imageprocessortest.Start(t)
	isAVIF := func(data []byte) bool { return len(data) >= 12 && string(data[4:12]) == "ftypavif" }
	type size struct {
		query string
		image.Point
	}
	for _, tc := range []struct {
		original string
		// What a client that shows neither WebP nor AVIF gets.
		compatible    string
		whole, scaled image.Point
		// reference is the same picture in a format this package decodes.
		reference, referenceType string
	}{
		{"originals/photo.avif", formatJPEG, image.Pt(480, 320), image.Pt(100, 67), "photo.jpg", formatJPEG},
		{"originals/transparent.avif", formatPNG, image.Pt(240, 160), image.Pt(100, 67), "transparent.png", formatPNG},
		{"originals/orientation-6.avif", formatJPEG, image.Pt(80, 120), image.Pt(50, 75), "orientation-6.jpg", formatJPEG},
		{"hdr/hlg-10bit.avif", formatJPEG, image.Pt(64, 48), image.Pt(32, 24), "", ""},
	} {
		stored := storedObject{data: readFixture(t, tc.original), contentType: formatAVIF}
		t.Run(tc.original, func(t *testing.T) {
			onEveryRoute(t, url, stored, func(t *testing.T, get getRendition) {
				smaller := "w=" + strconv.Itoa(tc.scaled.X)
				for _, want := range []size{{"", tc.whole}, {smaller, tc.scaled}} {
					for accept, format := range map[string]string{formatWebP: formatWebP, "*/*": tc.compatible} {
						contentType, _, body := get(t, want.query, accept)
						if contentType != format {
							t.Fatalf("%q for %q: %s, want %s", want.query, accept, contentType, format)
						}
						img, _, err := image.Decode(bytes.NewReader(body))
						if err != nil {
							t.Fatalf("%q for %q: decode the rendition: %v", want.query, accept, err)
						}
						if img.Bounds().Size() != want.Point {
							t.Errorf("%q for %q: size = %v, want %v", want.query, accept, img.Bounds().Size(), want.Point)
						}
						if tc.compatible == formatPNG {
							assertPartlyTransparent(t, img)
						}
						if tc.reference == "" || want.query == "" {
							continue
						}
						// Of the same format, because this package reads the colors of a WebP
						// in another range than those of a JPEG.
						d := delivery{Original: tc.reference, ContentType: tc.referenceType, Format: format, Width: tc.scaled.X, Accept: accept}
						reference, _, err := image.Decode(bytes.NewReader(deliver(t, d, url).Body.Bytes()))
						if err != nil {
							t.Fatal(err)
						}
						if difference := meanDifference(img, reference); difference > 4 {
							t.Errorf("%q for %q: mean difference from %s = %.2f, want at most 4", want.query, accept, tc.reference, difference)
						}
					}
				}

				contentType, _, body := get(t, smaller, "image/avif,image/webp")
				if contentType != formatAVIF || !isAVIF(body) || bytes.Equal(body, stored.data) {
					t.Errorf("a client that shows AVIF got %d bytes of %s, want an AVIF made smaller", len(body), contentType)
				}
				for _, query := range []string{"", "w=4000"} {
					if _, _, body := get(t, query, "image/avif,image/webp"); !bytes.Equal(body, stored.data) {
						t.Errorf("%q: the AVIF was changed for a client that shows it", query)
					}
				}
			})
		})
	}
}

// The Accept alone decides between AVIF and WebP, on a storefront's routes and a
// console's, and of a page whose body is encrypted.
func TestImageProcessorConvertsEveryOriginalByTheAccept(t *testing.T) {
	url := imageprocessortest.Start(t)
	for name, original := range map[string]struct {
		contentType   string
		isTransparent bool
	}{
		"transparent.png":  {formatPNG, true},
		"display-p3.png":   {formatPNG, false},
		"transparent.gif":  {"image/gif", true},
		"still.gif":        {"image/gif", false},
		"transparent.webp": {formatWebP, true},
		"photo.webp":       {formatWebP, false},
	} {
		for _, site := range []struct {
			name      string
			adminHost bool
			cipher    *imageCipher
		}{
			{name: "storefront"},
			{name: "console", adminHost: true},
			{name: "encrypted", cipher: &imageCipher{rawToken: "token", subject: "reader"}},
		} {
			t.Run(name+" "+site.name, func(t *testing.T) {
				h, store := newProcessingHandler(url, &syncBuffer{})
				h.admin = h.public
				store.objects[processedKey] = storedObject{data: readFixture(t, "originals/"+name), contentType: original.contentType}
				for accept, want := range map[string]string{
					"image/avif,image/webp,*/*": formatAVIF,
					"image/webp,image/avif,*/*": formatWebP,
					"image/webp":                formatWebP,
				} {
					req := httptest.NewRequest(http.MethodGet, "/images/creators/x?w=60&q=90", nil)
					req.Header.Set("Accept", accept)
					rec := httptest.NewRecorder()
					h.serveConverted(rec, req, site.adminHost, storedImage{ObjectKey: processedKey, ContentType: original.contentType}, publicImageCacheControl, site.cipher)
					contentType, body := rec.Header().Get("Content-Type"), rec.Body.Bytes()
					if site.cipher != nil {
						contentType = rec.Header().Get(imageContentTypeHeader)
						plain, err := site.cipher.xor(body, rec.Header().Get(imageKeyIDHeader))
						if err != nil {
							t.Fatal(err)
						}
						body = plain
					}
					if rec.Code != http.StatusOK || contentType != want {
						t.Fatalf("%s: status = %d in %q, want 200 in %q", accept, rec.Code, contentType, want)
					}
					if want == formatWebP {
						if size := decodeWebP(t, body).Bounds().Size(); size != image.Pt(60, 40) {
							t.Errorf("%s: size = %v, want 60x40", accept, size)
						}
						continue
					}
					picture, _, err := image.Decode(bytes.NewReader(imageprocessortest.PNG(t, contentType, body)))
					if err != nil {
						t.Fatalf("%s: decode the rendition: %v", accept, err)
					}
					if size := picture.Bounds().Size(); size != image.Pt(60, 40) {
						t.Errorf("%s: size = %v, want 60x40", accept, size)
					}
					if got := hasTransparentPixel(picture); got != original.isTransparent {
						t.Errorf("%s: the AVIF is transparent = %v, want %v", accept, got, original.isTransparent)
					}
				}
			})
		}
	}
}

func hasTransparentPixel(img image.Image) bool {
	bounds := img.Bounds()
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			if _, _, _, alpha := img.At(x, y).RGBA(); alpha == 0 {
				return true
			}
		}
	}
	return false
}

// The preview the service renders is the one this process does without it, at
// the size the API reports.
func TestImageProcessorRendersTheEpisodePreview(t *testing.T) {
	url := imageprocessortest.Start(t)
	page := pageJPEG(t)
	rec := getPreview(newPreviewServer(t, pageStore(page), url), "?w=1200&h=1800&q=100")
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != imageproc.EpisodePreviewContentType {
		t.Fatalf("status = %d, headers = %v", rec.Code, rec.Header())
	}
	got, _, err := image.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode the preview: %v", err)
	}
	width, height := imageproc.EpisodePreviewSize(600, 900)
	if size := got.Bounds().Size(); size != image.Pt(width, height) {
		t.Fatalf("size = %v, want %dx%d", size, width, height)
	}
	inProcess, err := imageproc.BuildEpisodePreview(page)
	if err != nil {
		t.Fatal(err)
	}
	want, _, err := image.Decode(bytes.NewReader(inProcess.Data))
	if err != nil {
		t.Fatal(err)
	}
	if difference := meanDifference(got, want); difference > 2.5 {
		t.Fatalf("mean difference from the preview of this process = %.2f, want at most 2.5", difference)
	}
}

func TestImageProcessorLeavesWhatItDoesNotConvertAsStored(t *testing.T) {
	url := imageprocessortest.Start(t)
	for name, contentType := range map[string]string{
		"animation.gif":  "image/gif",
		"animation.png":  "image/png",
		"animation.webp": "image/webp",
		// Under fixtures/hdr.
		"../hdr/sequence.avif": "image/avif",
	} {
		for _, accept := range []string{formatWebP, "image/avif,image/webp"} {
			t.Run(name+" for "+accept, func(t *testing.T) {
				rec := deliver(t, delivery{Original: name, ContentType: contentType, Format: contentType, Width: 30, Accept: accept}, url)
				if !bytes.Equal(rec.Body.Bytes(), readFixture(t, "originals/"+name)) {
					t.Fatal("the animation was changed")
				}
			})
		}
	}

	t.Run("malformed", func(t *testing.T) {
		logs := &syncBuffer{}
		h, store := newProcessingHandler(url, logs)
		data := testJPEG()[:200]
		store.objects[processedKey] = storedObject{data: data, contentType: "image/jpeg"}
		rec := serveProcessedKey(t.Context(), h, "", "image/jpeg", nil)
		if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), data) {
			t.Fatalf("status = %d with %d bytes, want the original", rec.Code, rec.Body.Len())
		}
		if got := rec.Header().Get("Cache-Control"); got != publicImageCacheControl || cachedEntries(h) != 0 {
			t.Fatalf("Cache-Control = %q with %d cached, want the refusal of the image\n%s", got, cachedEntries(h), logs.String())
		}
	})
}
