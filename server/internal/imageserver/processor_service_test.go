package imageserver

import (
	"bytes"
	"image"
	"net/http"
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
		"animation.gif": "image/gif",
		"animation.png": "image/png",
	} {
		t.Run(name, func(t *testing.T) {
			rec := deliver(t, delivery{Original: name, ContentType: contentType, Format: contentType, Width: 60}, url)
			if !bytes.Equal(rec.Body.Bytes(), readFixture(t, "originals/"+name)) {
				t.Fatal("the animation was changed")
			}
		})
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
