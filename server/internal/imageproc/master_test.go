package imageproc

import (
	"os"
	"testing"
)

func TestDetectContentTypeKnowsTheFormatsOfTheService(t *testing.T) {
	for name, want := range map[string]string{
		"hdr/pq-10bit.heic":   "image/heic",
		"hdr/hlg-10bit.avif":  "image/avif",
		"hdr/pq-10bit.jxl":    "image/jxl",
		"hdr/pq-10bit.png":    "image/png",
		"originals/photo.jpg": "image/jpeg",
	} {
		data, err := os.ReadFile("../../../crates/image-codec/fixtures/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if got := DetectContentType(data); got != want {
			t.Errorf("%s is %q, want %q", name, got, want)
		}
	}
	if got := DetectContentType([]byte("\x00\x00\x00\x0cJXL \r\n\x87\nftyp")); got != "image/jxl" {
		t.Errorf("a JPEG XL container is %q", got)
	}
	for _, other := range []string{"", "\x00\x00\x00\x18ftyp", "\x00\x00\x00\x18ftypisom"} {
		if got := DetectContentType([]byte(other)); NeedsService(got) {
			t.Errorf("%q is %q", other, got)
		}
	}
}
