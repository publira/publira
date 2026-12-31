package imageproc

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"slices"
	"testing"
)

// gifOf is a GIF of frames that all show the same picture.
func gifOf(t *testing.T, frames int, localColors bool) []byte {
	t.Helper()
	palette := color.Palette{color.Black, color.White, color.Transparent}
	animation := gif.GIF{Config: image.Config{ColorModel: palette, Width: 40, Height: 30}}
	if localColors {
		animation.Config.ColorModel = nil
	}
	for range frames {
		animation.Image = append(animation.Image, image.NewPaletted(image.Rect(0, 0, 40, 30), palette))
		animation.Delay = append(animation.Delay, 10)
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, &animation); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// pngOf is a PNG that states frames and holds the first image alone, which is
// one of the frames or stands beside them.
func pngOf(t *testing.T, frames uint32, isFrame bool) []byte {
	t.Helper()
	still := encodedPNG(t, image.NewGray(image.Rect(0, 0, 40, 30)))
	control := binary.BigEndian.AppendUint32(nil, frames)
	chunks := appendPNGChunk(nil, "acTL", append(control, 0, 0, 0, 0))
	if isFrame {
		frame := make([]byte, 26)
		binary.BigEndian.PutUint32(frame[4:], 40)
		binary.BigEndian.PutUint32(frame[8:], 30)
		chunks = appendPNGChunk(chunks, "fcTL", frame)
	}
	return slices.Insert(still, pngHeaderLen, chunks...)
}

func TestCheckUploadCountsTheFrames(t *testing.T) {
	gifOfOne := gifOf(t, 1, false)
	for _, tc := range []struct {
		name     string
		data     []byte
		animated bool
	}{
		{"a GIF of one frame", gifOfOne, false},
		{"a GIF of one frame, cut short", gifOfOne[:len(gifOfOne)-4], false},
		{"a GIF of one frame and no more than its header", gifOfOne[:13], false},
		{"a GIF of two frames", gifOf(t, 2, false), true},
		{"a GIF of two frames with colors of their own", gifOf(t, 2, true), true},
		{"a PNG of one frame", pngOf(t, 1, true), false},
		{"a PNG of two frames", pngOf(t, 2, true), true},
		{"a PNG with an image beside its one frame", pngOf(t, 1, false), true},
		{"a PNG that states no frame", pngOf(t, 0, false), false},
		{"a still GIF", readOriginal(t, "still.gif"), false},
		{"a still PNG", readOriginal(t, "transparent.png"), false},
		{"a still WebP", readOriginal(t, "photo.webp"), false},
		{"a still JPEG", readOriginal(t, "photo.jpg"), false},
		{"an animated GIF", readOriginal(t, "animation.gif"), true},
		{"an animated PNG", readOriginal(t, "animation.png"), true},
		{"an animated WebP", readOriginal(t, "animation.webp"), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// The declared type decides nothing.
			for _, contentType := range []string{"", "image/jpeg"} {
				var want error
				if tc.animated {
					want = ErrAnimated
				}
				if err := CheckUpload(tc.data, contentType, MaxUploadBytes); !errors.Is(err, want) {
					t.Errorf("declared as %q: error = %v, want %v", contentType, err, want)
				}
			}
		})
	}
}

// Every function that makes what is stored of an upload refuses an animation,
// before its size is held to anything.
func TestEveryBuildRefusesAnAnimation(t *testing.T) {
	one := func(build func([]byte, string) (Variant, error)) func([]byte) error {
		return func(raw []byte) error { _, err := build(raw, "image/png"); return err }
	}
	for name, build := range map[string]func([]byte) error{
		"BuildVariants":         func(raw []byte) error { _, err := BuildVariants(raw, "image/png"); return err },
		"BuildEyeCatchVariants": func(raw []byte) error { _, err := BuildEyeCatchVariants(raw, "image/png"); return err },
		"BuildEyeCatchAspectVariants": func(raw []byte) error {
			_, err := BuildEyeCatchAspectVariants(raw, "image/png", "square", nil)
			return err
		},
		"BuildIcon":        one(BuildIcon),
		"BuildUserIcon":    func(raw []byte) error { _, err := BuildUserIcon(raw, "image/png", nil); return err },
		"BuildCreatorIcon": func(raw []byte) error { _, err := BuildCreatorIcon(raw, "image/png", nil); return err },
		"BuildLogo":        one(BuildLogo),
		"BuildBrandMark":   func(raw []byte) error { _, err := BuildBrandMark(raw, "image/png", "x_share"); return err },
		"BuildSignInImage": one(BuildSignInImage),
	} {
		t.Run(name, func(t *testing.T) {
			for _, original := range []string{"animation.gif", "animation.png", "animation.webp"} {
				if err := build(readOriginal(t, original)); !errors.Is(err, ErrAnimated) {
					t.Errorf("%s: error = %v, want ErrAnimated", original, err)
				}
			}
		})
	}
}

func TestBuildVariantsTakesAFileOfOneFrame(t *testing.T) {
	for name, raw := range map[string][]byte{"GIF": gifOf(t, 1, false), "PNG": pngOf(t, 1, true)} {
		variants, err := BuildVariants(raw, "")
		if err != nil || len(variants) != 1 || variants[0].Width != 40 || variants[0].Height != 30 {
			t.Errorf("%s: variants = %d, %v, want the page at its own size", name, len(variants), err)
		}
	}
}

// An earlier release stored an animation it was given, and its preview is still
// made.
func TestBuildEpisodePreviewReadsAStoredAnimation(t *testing.T) {
	for _, name := range []string{"animation.gif", "animation.png"} {
		if _, err := BuildEpisodePreview(readOriginal(t, name)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
