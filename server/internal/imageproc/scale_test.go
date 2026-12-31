package imageproc

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"strconv"
	"testing"

	xdraw "golang.org/x/image/draw"
)

func readOriginal(t *testing.T, name string) []byte {
	t.Helper()
	return readVariantFixture(t, "originals/"+name)
}

func scaleDown(t *testing.T, raw []byte, width, height int) (Variant, image.Image) {
	t.Helper()
	scaled, err := ScaleDown(raw, width, height, 0, MaxUploadBytes)
	if err != nil {
		t.Fatalf("ScaleDown: %v", err)
	}
	if got := DetectContentType(scaled.Data); got != scaled.ContentType {
		t.Fatalf("Content-Type = %q for bytes of %q", scaled.ContentType, got)
	}
	img, _, err := image.Decode(bytes.NewReader(scaled.Data))
	if err != nil {
		t.Fatalf("decode the scaled image: %v", err)
	}
	if size := img.Bounds().Size(); size != image.Pt(scaled.Width, scaled.Height) {
		t.Fatalf("size = %v, reported as %dx%d", size, scaled.Width, scaled.Height)
	}
	return scaled, img
}

func encodedPNG(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// channelDifference is how far apart two images of one size are, per channel, of
// 255.
func channelDifference(t *testing.T, a, b image.Image) float64 {
	t.Helper()
	size := a.Bounds().Size()
	if size != b.Bounds().Size() {
		t.Fatalf("sizes = %v and %v", size, b.Bounds().Size())
	}
	rgba := func(img image.Image) *image.RGBA {
		out := image.NewRGBA(image.Rectangle{Max: size})
		draw.Draw(out, out.Rect, img, img.Bounds().Min, draw.Src)
		return out
	}
	left, right := rgba(a), rgba(b)
	total := 0
	for i := range left.Pix {
		total += max(int(left.Pix[i])-int(right.Pix[i]), int(right.Pix[i])-int(left.Pix[i]))
	}
	return float64(total) / float64(len(left.Pix))
}

// scaledReference is src scaled by golang.org/x/image/draw and encoded as
// contentType, so that a JPEG is compared to one that lost as much.
func scaledReference(t *testing.T, src image.Image, size image.Point, contentType string) image.Image {
	t.Helper()
	scaled := image.NewRGBA(image.Rectangle{Max: size})
	xdraw.CatmullRom.Scale(scaled, scaled.Rect, src, src.Bounds(), draw.Src, nil)
	if contentType != "image/jpeg" {
		return scaled
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, scaled, &jpeg.Options{Quality: jpegQuality}); err != nil {
		t.Fatal(err)
	}
	img, err := jpeg.Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	return img
}

func TestScaleDown_KeepsTheFormatAndTheAspectRatio(t *testing.T) {
	for _, tc := range []struct {
		original      string
		width, height int
		contentType   string
		size          image.Point
	}{
		{"photo.jpg", 200, 0, "image/jpeg", image.Pt(200, 133)},
		{"photo.jpg", 0, 100, "image/jpeg", image.Pt(150, 100)},
		{"photo.jpg", 100, 40, "image/jpeg", image.Pt(60, 40)},
		{"photo-progressive.jpg", 160, 0, "image/jpeg", image.Pt(160, 107)},
		{"transparent.png", 100, 0, "image/png", image.Pt(100, 67)},
		{"palette.png", 100, 0, "image/png", image.Pt(100, 67)},
		{"still.gif", 60, 0, "image/png", image.Pt(60, 40)},
		{"transparent.gif", 0, 40, "image/png", image.Pt(60, 40)},
		{"photo.webp", 200, 0, "image/jpeg", image.Pt(200, 133)},
		{"transparent.webp", 100, 0, "image/png", image.Pt(100, 67)},
	} {
		t.Run(tc.original+" "+strconv.Itoa(tc.width)+"x"+strconv.Itoa(tc.height), func(t *testing.T) {
			raw := readOriginal(t, tc.original)
			scaled, got := scaleDown(t, raw, tc.width, tc.height)
			if scaled.ContentType != tc.contentType || got.Bounds().Size() != tc.size {
				t.Fatalf("%s of %v, want %s of %v", scaled.ContentType, got.Bounds().Size(), tc.contentType, tc.size)
			}
			src, _, err := image.Decode(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			if DetectContentType(raw) == "image/webp" {
				expandVideoRange(src)
			}
			want := scaledReference(t, src, tc.size, scaled.ContentType)
			if difference := channelDifference(t, got, want); difference > 1 {
				t.Fatalf("mean difference from the original = %.2f, want at most 1", difference)
			}
		})
	}
}

// photo.webp is photo.jpg encoded again, so a rendition of either shows the
// same colors.
func TestScaleDown_KeepsTheColorsOfALossyWebP(t *testing.T) {
	_, fromWebP := scaleDown(t, readOriginal(t, "photo.webp"), 200, 0)
	_, fromJPEG := scaleDown(t, readOriginal(t, "photo.jpg"), 200, 0)
	if difference := channelDifference(t, fromWebP, fromJPEG); difference > 1.5 {
		t.Fatalf("mean difference from the JPEG it was made of = %.2f, want at most 1.5", difference)
	}
}

func TestScaleDown_KeepsTransparency(t *testing.T) {
	for _, name := range []string{"transparent.png", "transparent.gif", "transparent.webp"} {
		_, got := scaleDown(t, readOriginal(t, name), 100, 0)
		clearPixels, solidPixels := 0, 0
		for y := range got.Bounds().Dy() {
			for x := range got.Bounds().Dx() {
				switch _, _, _, alpha := got.At(x, y).RGBA(); alpha {
				case 0:
					clearPixels++
				case 0xffff:
					solidPixels++
				}
			}
		}
		if clearPixels == 0 || solidPixels == 0 {
			t.Errorf("%s: %d transparent and %d opaque pixels, want some of each", name, clearPixels, solidPixels)
		}
	}
}

// A frame may cover a part of its canvas alone, which is the image that is shown.
func TestScaleDown_DrawsTheFrameOfAGIFOnItsCanvas(t *testing.T) {
	red := color.RGBA{R: 255, A: 255}
	frame := image.NewPaletted(image.Rect(40, 20, 80, 40), color.Palette{red})
	var buf bytes.Buffer
	canvas := image.Config{ColorModel: frame.Palette, Width: 80, Height: 60}
	if err := gif.EncodeAll(&buf, &gif.GIF{Image: []*image.Paletted{frame}, Delay: []int{0}, Config: canvas}); err != nil {
		t.Fatal(err)
	}
	_, got := scaleDown(t, buf.Bytes(), 40, 0)
	if size := got.Bounds().Size(); size != image.Pt(40, 30) {
		t.Fatalf("size = %v, want 40x30", size)
	}
	for at, want := range map[image.Point]color.RGBA{{X: 30, Y: 15}: red, {X: 10, Y: 15}: {}, {X: 30, Y: 5}: {}, {X: 30, Y: 25}: {}} {
		if c := color.RGBAModel.Convert(got.At(at.X, at.Y)); c != want {
			t.Errorf("the pixel at %v is %v, want %v", at, c, want)
		}
	}
}

// The size asked for is that of the image as it is shown.
func TestScaleDown_AppliesTheOrientation(t *testing.T) {
	// Which stored pixel of a w x h image is shown at x, y under an orientation:
	// EXIF names the sides of the shown image that the first stored row and the
	// first stored column are.
	storedAt := map[int]func(x, y, w, h int) (int, int){
		2: func(x, y, w, _ int) (int, int) { return w - 1 - x, y },
		3: func(x, y, w, h int) (int, int) { return w - 1 - x, h - 1 - y },
		4: func(x, y, _, h int) (int, int) { return x, h - 1 - y },
		5: func(x, y, _, _ int) (int, int) { return y, x },
		6: func(x, y, _, h int) (int, int) { return y, h - 1 - x },
		7: func(x, y, w, h int) (int, int) { return w - 1 - y, h - 1 - x },
		8: func(x, y, w, _ int) (int, int) { return w - 1 - y, x },
	}
	for name, orientation := range map[string]int{
		"orientation-2.jpg": 2, "orientation-3.jpg": 3, "orientation-4.jpg": 4, "orientation-5.jpg": 5,
		"orientation-6.jpg": 6, "orientation-7.jpg": 7, "orientation-8.jpg": 8, "orientation-6.png": 6,
	} {
		t.Run(name, func(t *testing.T) {
			raw := readOriginal(t, name)
			stored, _, err := image.Decode(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			w, h := stored.Bounds().Dx(), stored.Bounds().Dy()
			shown := image.NewRGBA(image.Rect(0, 0, w, h))
			if orientation >= 5 {
				shown = image.NewRGBA(image.Rect(0, 0, h, w))
			}
			for y := range shown.Rect.Dy() {
				for x := range shown.Rect.Dx() {
					fromX, fromY := storedAt[orientation](x, y, w, h)
					shown.Set(x, y, stored.At(fromX, fromY))
				}
			}

			scaled, got := scaleDown(t, raw, 50, 0)
			if got.Bounds().Dx() != 50 {
				t.Fatalf("width = %d, want 50", got.Bounds().Dx())
			}
			want := scaledReference(t, shown, got.Bounds().Size(), scaled.ContentType)
			if difference := channelDifference(t, got, want); difference > 2 {
				t.Errorf("mean difference from the image as shown = %.2f, want at most 2", difference)
			}
			if jpegOrientation(scaled.Data) != 1 || pngOrientation(scaled.Data) != 1 {
				t.Error("the scaled image still records a turn")
			}
		})
	}
}

func TestScaleDown_KeepsTheColorProfile(t *testing.T) {
	for _, name := range []string{"photo-display-p3.jpg", "gray-profile.jpg", "display-p3.png"} {
		t.Run(name, func(t *testing.T) {
			raw := readOriginal(t, name)
			want := readColorProfile(raw, DetectContentType(raw))
			if len(want.icc) == 0 && len(want.chunks) == 0 {
				t.Fatal("the fixture carries no profile")
			}
			scaled, img := scaleDown(t, raw, 50, 0)
			got := readColorProfile(scaled.Data, scaled.ContentType)
			if !bytes.Equal(got.icc, want.icc) || !bytes.Equal(got.chunks, want.chunks) {
				t.Fatalf("a profile of %d bytes and chunks of %d, want %d and %d", len(got.icc), len(got.chunks), len(want.icc), len(want.chunks))
			}
			if want.gray && !isGray(img) {
				t.Fatalf("a profile of gray samples on a %T", img)
			}
		})
	}
}

// One JPEG segment holds 64 KiB, and the profile of a press takes several.
func TestColorProfile_IsSplitOverSegmentsAndJoinedAgain(t *testing.T) {
	photo := readOriginal(t, "photo.jpg")
	icc := make([]byte, 3*iccSegmentMax+7)
	for i := range icc {
		icc[i] = byte(i * 31)
	}
	encoded, err := colorProfile{icc: icc}.intoJPEG(photo)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := jpeg.Decode(bytes.NewReader(encoded)); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got := jpegICC(encoded); !bytes.Equal(got, icc) {
		t.Fatalf("%d bytes came back of %d", len(got), len(icc))
	}
	if _, err := (colorProfile{icc: make([]byte, 255*iccSegmentMax+1)}).intoJPEG(photo); !errors.Is(err, errProfileTooLarge) {
		t.Fatalf("a profile past 255 segments: error = %v", err)
	}
	if jpegICC(bytes.Replace(encoded, []byte(iccSegmentName+"\x02"), []byte(iccSegmentName+"\x03"), 1)) != nil {
		t.Fatal("a profile with a segment missing was read")
	}
}

func TestScaleDown_KeepsAGrayImageGray(t *testing.T) {
	for _, name := range []string{"gray.jpg", "gray.png", "gray16.png"} {
		if _, got := scaleDown(t, readOriginal(t, name), 100, 0); !isGray(got) {
			t.Errorf("%s came out as a %T", name, got)
		}
	}
}

func TestScaleDown_LeavesWhatItMakesNothingOf(t *testing.T) {
	photo := readOriginal(t, "photo.jpg")
	size, err := jpeg.DecodeConfig(bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	hdr := encodedPNG(t, image.NewRGBA(image.Rect(0, 0, 80, 80)))
	hdr = append(append(bytes.Clone(hdr[:pngHeaderLen]), appendPNGChunk(nil, "cICP", []byte{9, 16, 0, 1})...), hdr[pngHeaderLen:]...)
	turned := webpWithOrientation(readOriginal(t, "photo.webp"), 6)

	for _, tc := range []struct {
		name          string
		raw           []byte
		width, height int
	}{
		{"an image of the size asked for", photo, size.Width, 0},
		{"a smaller image than asked for", photo, 4000, 4000},
		{"a GIF of the size asked for", readOriginal(t, "still.gif"), 120, 0},
		{"an animated GIF", readOriginal(t, "animation.gif"), 10, 0},
		{"an animated PNG", readOriginal(t, "animation.png"), 10, 0},
		{"an animated WebP", readOriginal(t, "animation.webp"), 10, 0},
		{"a WebP that records a turn", turned, 10, 0},
		{"a CMYK JPEG", readOriginal(t, "cmyk.jpg"), 10, 0},
		{"an HDR PNG", hdr, 10, 0},
		{"no image", []byte("not an image"), 10, 0},
	} {
		if _, err := ScaleDown(tc.raw, tc.width, tc.height, 0, MaxUploadBytes); !errors.Is(err, ErrDeliverAsStored) {
			t.Errorf("%s: error = %v, want ErrDeliverAsStored", tc.name, err)
		}
	}
}

// webpWithOrientation returns raw, a simple WebP, with an EXIF chunk after the
// image.
func webpWithOrientation(raw []byte, orientation byte) []byte {
	exif := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0}
	out := append(bytes.Clone(raw), "EXIF"...)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(exif)))
	out = append(out, exif...)
	binary.LittleEndian.PutUint32(out[4:], uint32(len(out)-8))
	return out
}

func TestScaleDown_NamesWhatIsWrongWithAnImage(t *testing.T) {
	photo := readOriginal(t, "photo.jpg")
	oversized := encodedPNG(t, image.NewGray(image.Rect(0, 0, 80, 80)))
	header := binary.BigEndian.AppendUint32(nil, 50_000)
	header = append(binary.BigEndian.AppendUint32(header, 50_000), 8, 0, 0, 0, 0)
	oversized = append(appendPNGChunk([]byte(pngSignature), "IHDR", header), oversized[pngHeaderLen:]...)
	for name, raw := range map[string][]byte{
		"a truncated JPEG":            photo[:len(photo)/2],
		"a canvas over the limit":     oversized,
		"a JPEG that is only a start": photo[:20],
	} {
		if _, err := ScaleDown(raw, 10, 0, 0, MaxUploadBytes); err == nil || errors.Is(err, ErrDeliverAsStored) {
			t.Errorf("%s: error = %v, want what is wrong with it", name, err)
		}
	}
	for _, name := range []string{"photo.jpg", "transparent.png"} {
		if _, err := ScaleDown(readOriginal(t, name), 200, 0, 0, 1000); !errors.Is(err, ErrScaledTooLarge) {
			t.Errorf("%s in 1000 bytes: error = %v, want ErrScaledTooLarge", name, err)
		}
	}
}

func TestScaleDown_EncodesAJPEGWithTheQualityAskedFor(t *testing.T) {
	photo := readOriginal(t, "photo.jpg")
	low, err := ScaleDown(photo, 200, 0, 10, MaxUploadBytes)
	if err != nil {
		t.Fatal(err)
	}
	high, err := ScaleDown(photo, 200, 0, 95, MaxUploadBytes)
	if err != nil {
		t.Fatal(err)
	}
	if len(low.Data)*2 > len(high.Data) {
		t.Fatalf("quality 10 is %d bytes and 95 is %d", len(low.Data), len(high.Data))
	}
}

// resample holds a few rows where golang.org/x/image/draw holds the image, and
// is otherwise the same scaling.
func TestResample_IsTheScalingUploadsAreStoredWith(t *testing.T) {
	src, err := png.Decode(bytes.NewReader(readOriginal(t, "transparent.png")))
	if err != nil {
		t.Fatal(err)
	}
	from := src.Bounds().Size()
	for _, to := range []image.Point{{X: 1, Y: 1}, {X: 7, Y: from.Y}, {X: from.X, Y: 3}, {X: from.X - 1, Y: from.Y - 1}, {X: 100, Y: 67}} {
		want := image.NewRGBA(image.Rectangle{Max: to})
		xdraw.CatmullRom.Scale(want, want.Rect, src, src.Bounds(), draw.Src, nil)
		got := resample(src, to.X, to.Y)
		for i := range want.Pix {
			if absDiff(got.Pix[i], want.Pix[i]) > 1 {
				t.Fatalf("%v: sample %d is %d, want %d", to, i, got.Pix[i], want.Pix[i])
			}
		}
	}
}

func absDiff(a, b uint8) uint8 { return max(a, b) - min(a, b) }
