package imageserver

import (
	"bytes"
	"context"
	"image"
	"net/http"
	"os"
	"os/exec"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/imageproc"
)

// processorBinaryEnv names the image processing service these tests start,
// which `cargo build` leaves in image-server/target. They are skipped without
// it, since building it takes a Rust toolchain.
const processorBinaryEnv = "PUBLIRA_TEST_IMAGE_PROCESSOR"

func startImageProcessor(t *testing.T) string {
	t.Helper()
	binary := os.Getenv(processorBinaryEnv)
	if binary == "" {
		t.Skipf("%s names no image processing service to test against", processorBinaryEnv)
	}
	address := unusedAddress(t)
	cmd := exec.CommandContext(t.Context(), binary)
	cmd.Env = append(os.Environ(), "PUBLIRA_IMAGE_PROCESSOR_ADDR="+address, "PUBLIRA_TRACING_ENABLED=false")
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatalf("start the image processing service: %v", err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	})

	url := "http://" + address
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url+"/readyz", nil)
		if err != nil {
			t.Fatal(err)
		}
		if res, err := http.DefaultClient.Do(req); err == nil {
			_ = res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return url
			}
		}
		select {
		case <-ctx.Done():
			t.Fatal("the image processing service did not become ready")
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// The service, reached through the image routes, delivers what they deliver
// without it.
func TestImageProcessorDeliversWhatImageDeliveryMakes(t *testing.T) {
	url := startImageProcessor(t)
	for _, d := range readDeliveries(t) {
		t.Run(d.Delivered, func(t *testing.T) {
			body := deliver(t, d, url).Body.Bytes()
			if d.Format == formatAVIF {
				// Nothing here decodes an AVIF; the tests of image-server/ do.
				if len(body) < 12 || string(body[4:12]) != "ftypavif" {
					t.Fatalf("%d bytes that are not an AVIF", len(body))
				}
				return
			}
			got := decodeWebP(t, body)
			if size := got.Bounds().Size(); size != image.Pt(d.Size[0], d.Size[1]) {
				t.Fatalf("size = %v, want %v", size, d.Size)
			}
			// The two resize by different arithmetic; image-server/ holds its
			// conversions to the same bound.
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
	url := startImageProcessor(t)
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
	url := startImageProcessor(t)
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
