package ownerimages

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
)

func originalFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile("../../../crates/image-codec/fixtures/originals/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func one(variant imageproc.Variant, err error) ([]imageproc.Variant, error) {
	return []imageproc.Variant{variant}, err
}

func decoded(t *testing.T, variant imageproc.Variant) image.Image {
	t.Helper()
	img, format, err := image.Decode(bytes.NewReader(variant.Data))
	if err != nil || "image/"+format != variant.ContentType {
		t.Fatalf("%s holds %q (%v), want %s", variant.Label, format, err, variant.ContentType)
	}
	if size := img.Bounds().Size(); size.X != variant.Width || size.Y != variant.Height {
		t.Fatalf("%s is %v, want %dx%d", variant.Label, size, variant.Width, variant.Height)
	}
	return img
}

// meanDifference is how far apart two images of one size are, per channel, of
// 255.
func meanDifference(a, b image.Image) float64 {
	var total float64
	size := a.Bounds().Size()
	for y := range size.Y {
		for x := range size.X {
			ar, ag, ab, aa := a.At(a.Bounds().Min.X+x, a.Bounds().Min.Y+y).RGBA()
			br, bg, bb, ba := b.At(b.Bounds().Min.X+x, b.Bounds().Min.Y+y).RGBA()
			for _, pair := range [][2]uint32{{ar, br}, {ag, bg}, {ab, bb}, {aa, ba}} {
				total += float64(max(pair[0], pair[1])-min(pair[0], pair[1])) / 257
			}
		}
	}
	return total / float64(size.X*size.Y*4)
}

// Each kind of image comes out of the service as it does out of this process:
// under the same names, in the same sizes and formats, and showing the same
// part of the upload.
func TestImageProcessorMakesWhatThisProcessMakes(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	for _, tc := range []struct {
		name, original, contentType string
		build                       func(context.Context, *Processor, []byte, string) ([]imageproc.Variant, error)
	}{
		{"whole eye catch", "cover.png", "image/png", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return p.EyeCatch(ctx, data, contentType)
		}},
		{"transparent eye catch", "cover-transparent.png", "image/png", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return p.EyeCatchAspect(ctx, data, contentType, "og", nil)
		}},
		{"eye catch cropped to the left edge of a turned JPEG", "cover-orientation-8.jpg", "image/jpeg", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return p.EyeCatchAspect(ctx, data, contentType, "landscape", &imageproc.CropRect{Y: 100, Width: 1600, Height: 900})
		}},
		{"icon", "transparent.png", "image/png", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.Icon(ctx, data, contentType))
		}},
		{"icon of a GIF", "still.gif", "image/gif", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.Icon(ctx, data, contentType))
		}},
		{"user icon cropped to the last pixel", "page-orientation-6.jpg", "image/jpeg", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.UserIcon(ctx, data, contentType, &imageproc.CropRect{Y: 600, Width: 1000, Height: 1000}))
		}},
		{"creator icon of an undeclared type", "photo.jpg", "", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.CreatorIcon(ctx, data, contentType, nil))
		}},
		{"logo", "transparent.webp", "image/webp", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.Logo(ctx, data, contentType))
		}},
		{"scaled logo", "page-orientation-6.jpg", "image/jpeg", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.Logo(ctx, data, contentType))
		}},
		{"brand mark", "strip.png", "image/png", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.BrandMark(ctx, data, contentType, "app_store_badge"))
		}},
		{"sign-in image", "page-orientation-6.jpg", "image/jpeg", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.SignInImage(ctx, data, contentType))
		}},
		{"scaled sign-in image", "cover-transparent.png", "image/png", func(ctx context.Context, p *Processor, data []byte, contentType string) ([]imageproc.Variant, error) {
			return one(p.SignInImage(ctx, data, contentType))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			original := originalFixture(t, tc.original)
			got, err := tc.build(t.Context(), processor, original, tc.contentType)
			if err != nil {
				t.Fatalf("through the service: %v", err)
			}
			want, err := tc.build(t.Context(), nil, original, tc.contentType)
			if err != nil {
				t.Fatalf("in this process: %v", err)
			}
			if len(got) != len(want) {
				t.Fatalf("variants = %d, want %d", len(got), len(want))
			}
			for i := range want {
				made, expected := decoded(t, got[i]), decoded(t, want[i])
				gotImage, wantImage := got[i], want[i]
				gotImage.Data, wantImage.Data = nil, nil
				if !reflect.DeepEqual(gotImage, wantImage) {
					t.Fatalf("variant = %+v, want %+v", gotImage, wantImage)
				}
				if difference := meanDifference(made, expected); difference > 3 {
					t.Errorf("%s differs by %.1f of 255 a channel", want[i].Label, difference)
				}
			}
		})
	}
}

// Artwork in a wide gamut comes with its master, and an image of branding made
// of the same upload without one.
func TestImageProcessorKeepsTheMasterOfArtwork(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	crop := &imageproc.CropRect{Width: 1600, Height: 900}
	for _, tc := range []struct {
		name  string
		build func() ([]imageproc.Variant, error)
		kept  bool
	}{
		{"eye catch", func() ([]imageproc.Variant, error) {
			return processor.EyeCatchAspect(t.Context(), wideGamutCover(t), "image/png", "landscape", crop)
		}, true},
		{"eye catch in sRGB", func() ([]imageproc.Variant, error) {
			return processor.EyeCatchAspect(t.Context(), originalFixture(t, "cover.png"), "image/png", "landscape", crop)
		}, false},
		{"sign-in image", func() ([]imageproc.Variant, error) {
			return one(processor.SignInImage(t.Context(), wideGamutCover(t), "image/png"))
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			variants, err := tc.build()
			if err != nil {
				t.Fatal(err)
			}
			for _, variant := range variants {
				if (variant.Master != nil) != tc.kept || variant.Master != variants[0].Master {
					t.Fatalf("%s has the master %v, want one kept: %t", variant.Label, variant.Master != nil, tc.kept)
				}
				if tc.kept && variant.MasterPart != *crop {
					t.Errorf("%s shows %+v of its master, want %+v", variant.Label, variant.MasterPart, *crop)
				}
			}
		})
	}
}

// wideGamutCover is cover.png with its samples taken for Display P3.
func wideGamutCover(t *testing.T) []byte {
	t.Helper()
	cover := originalFixture(t, "cover.png")
	// The signature and the header take 33 bytes. What follows says that the
	// colours have the primaries of Display P3 and the curve of sRGB.
	chunk := []byte("cICP\x0c\x0d\x00\x01")
	var cicp []byte
	cicp = binary.BigEndian.AppendUint32(cicp, 4)
	cicp = append(cicp, chunk...)
	cicp = binary.BigEndian.AppendUint32(cicp, crc32.ChecksumIEEE(chunk))
	return slices.Concat(cover[:33], cicp, cover[33:])
}

// pngStating is a PNG whose header states another size than its pixels have.
func pngStating(t *testing.T, width, height uint32) []byte {
	t.Helper()
	data := blankPNG(t, 8, 8)
	// The signature takes 8 bytes and the length of the header 4. The header's
	// checksum covers its type and its 13 bytes, which start with the size.
	header := data[12:29]
	binary.BigEndian.PutUint32(header[4:], width)
	binary.BigEndian.PutUint32(header[8:], height)
	binary.BigEndian.PutUint32(data[29:], crc32.ChecksumIEEE(header))
	return data
}

// An upload that cannot be stored is refused as it is without the service.
func TestImageProcessorRefusesWhatThisProcessRefuses(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	photo := originalFixture(t, "photo.jpg")
	for _, tc := range []struct {
		name, contentType string
		data              []byte
		crop              *imageproc.CropRect
	}{
		{"no image", "image/jpeg", []byte("not an image"), nil},
		{"cut short in its header", "image/jpeg", photo[:200], nil},
		{"cut short in its pixels", "image/jpeg", photo[:len(photo)/2], nil},
		{"too many pixels", "image/png", pngStating(t, 10_000, 10_000), nil},
		{"too many bytes", "image/png", make([]byte, imageproc.UserIconMaxBytes+1), nil},
		{"too small", "image/png", blankPNG(t, 127, 400), nil},
		{"a crop one pixel past the image", "image/png", blankPNG(t, 300, 200), &imageproc.CropRect{X: 101, Width: 200, Height: 200}},
		{"an empty crop", "image/png", blankPNG(t, 300, 200), &imageproc.CropRect{Width: 200}},
		{"too small a crop", "image/png", blankPNG(t, 300, 200), &imageproc.CropRect{Width: 200, Height: 127}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, got := processor.UserIcon(t.Context(), tc.data, tc.contentType, tc.crop)
			_, want := (*Processor)(nil).UserIcon(t.Context(), tc.data, tc.contentType, tc.crop)
			if got == nil || want == nil || !strings.HasPrefix(got.Error(), want.Error()) {
				t.Fatalf("error = %v, want %v", got, want)
			}
		})
	}
}

// An animation in a format this process does not read is found by the service. A
// logo may be small enough for the fixtures to pass every other check.
func TestImageProcessorRefusesAnAnimation(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	for name, contentType := range map[string]string{
		"animation.gif":        "image/gif",
		"animation.png":        "image/png",
		"animation.webp":       "image/webp",
		"../hdr/sequence.avif": "image/avif",
		"../hdr/animation.jxl": "image/jxl",
	} {
		if _, err := processor.Logo(t.Context(), originalFixture(t, name), contentType); !errors.Is(err, imageproc.ErrAnimated) {
			t.Errorf("%s: error = %v, want ErrAnimated", name, err)
		}
	}
}
