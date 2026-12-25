package imageproc_test

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"math"
	"testing"

	"github.com/publira/publira/server/internal/imageproc"
)

// --- helpers ---

func makeJPEG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			img.Set(x, y, color.RGBA{R: uint8(x % 255), G: uint8(y % 255), B: 180, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return buf.Bytes()
}

func makePNG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	img.Set(0, 0, color.RGBA{R: 255, G: 0, B: 0, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

// makeHalvedPNG encodes a PNG whose left half is red and right half blue, so
// a test can tell which part of it a crop kept.
func makeHalvedPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			if x < width/2 {
				img.Set(x, y, color.RGBA{R: 255, A: 255})
				continue
			}
			img.Set(x, y, color.RGBA{B: 255, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

// sampleCenter decodes an encoded image and reports the 8-bit color at its
// centre.
func sampleCenter(t *testing.T, encoded []byte) (r, g, b uint32) {
	t.Helper()
	img, _, err := image.Decode(bytes.NewReader(encoded))
	if err != nil {
		t.Fatalf("image.Decode: %v", err)
	}
	bounds := img.Bounds()
	cr, cg, cb, _ := img.At(bounds.Min.X+bounds.Dx()/2, bounds.Min.Y+bounds.Dy()/2).RGBA()
	return cr >> 8, cg >> 8, cb >> 8
}

// pngHeaderWithDeclaredSize builds a PNG holding nothing but an IHDR chunk.
// image.DecodeConfig reads only that chunk, so this reproduces an upload that
// declares huge dimensions while carrying no actual image data.
func pngHeaderWithDeclaredSize(width, height uint32) []byte {
	var ihdr bytes.Buffer
	ihdr.WriteString("IHDR")
	_ = binary.Write(&ihdr, binary.BigEndian, width)
	_ = binary.Write(&ihdr, binary.BigEndian, height)
	ihdr.Write([]byte{8, 6, 0, 0, 0}) // bit depth, color type, compression, filter, interlace

	var buf bytes.Buffer
	buf.Write([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'})
	_ = binary.Write(&buf, binary.BigEndian, uint32(13))
	buf.Write(ihdr.Bytes())
	_ = binary.Write(&buf, binary.BigEndian, crc32.ChecksumIEEE(ihdr.Bytes()))
	return buf.Bytes()
}

// webpHeaderWithDeclaredSize builds a WebP holding nothing but a VP8X chunk,
// the extended header whose canvas size image.DecodeConfig reports. Like
// pngHeaderWithDeclaredSize, it declares a canvas it carries no data for.
func webpHeaderWithDeclaredSize(width, height uint32) []byte {
	var vp8x bytes.Buffer
	vp8x.WriteString("VP8X")
	_ = binary.Write(&vp8x, binary.LittleEndian, uint32(10))
	vp8x.Write([]byte{0, 0, 0, 0}) // flags and reserved bits
	for _, edge := range []uint32{width - 1, height - 1} {
		vp8x.Write([]byte{byte(edge), byte(edge >> 8), byte(edge >> 16)})
	}

	var buf bytes.Buffer
	buf.WriteString("RIFF")
	_ = binary.Write(&buf, binary.LittleEndian, uint32(4+vp8x.Len()))
	buf.WriteString("WEBP")
	buf.Write(vp8x.Bytes())
	return buf.Bytes()
}

// metadataMarker stands in for what an upload's metadata would disclose, such
// as a GPS position or a camera serial number. A test plants it in the
// metadata of an upload and looks for it in what comes out.
const metadataMarker = "GPSLatitude=35.6812N GPSLongitude=139.7671E Serial=0123456789"

// withJPEGMetadata returns a copy of a JPEG carrying metadataMarker in an EXIF
// APP1 segment and an XMP APP1 segment right after its SOI marker, and again
// as data appended after its EOI marker.
func withJPEGMetadata(t *testing.T, encoded []byte) []byte {
	t.Helper()
	if len(encoded) < 2 || encoded[0] != 0xff || encoded[1] != 0xd8 {
		t.Fatal("not a JPEG: missing SOI marker")
	}
	segment := func(payload string) []byte {
		var seg bytes.Buffer
		seg.Write([]byte{0xff, 0xe1})
		_ = binary.Write(&seg, binary.BigEndian, uint16(2+len(payload)))
		seg.WriteString(payload)
		return seg.Bytes()
	}

	var buf bytes.Buffer
	buf.Write(encoded[:2])
	buf.Write(segment("Exif\x00\x00" + metadataMarker))
	buf.Write(segment("http://ns.adobe.com/xap/1.0/\x00" + metadataMarker))
	buf.Write(encoded[2:])
	buf.WriteString(metadataMarker)
	return buf.Bytes()
}

// withPNGMetadata returns a copy of a PNG carrying metadataMarker in a tEXt
// chunk and an eXIf chunk right after its IHDR chunk, and again as data
// appended after its IEND chunk.
func withPNGMetadata(t *testing.T, encoded []byte) []byte {
	t.Helper()
	const signatureAndIHDR = 8 + 4 + 4 + 13 + 4
	if len(encoded) < signatureAndIHDR || string(encoded[12:16]) != "IHDR" {
		t.Fatal("not a PNG: missing IHDR chunk")
	}
	chunk := func(kind, data string) []byte {
		var c bytes.Buffer
		_ = binary.Write(&c, binary.BigEndian, uint32(len(data)))
		c.WriteString(kind)
		c.WriteString(data)
		_ = binary.Write(&c, binary.BigEndian, crc32.ChecksumIEEE([]byte(kind+data)))
		return c.Bytes()
	}

	var buf bytes.Buffer
	buf.Write(encoded[:signatureAndIHDR])
	buf.Write(chunk("tEXt", "Comment\x00"+metadataMarker))
	buf.Write(chunk("eXIf", "MM\x00\x2a"+metadataMarker))
	buf.Write(encoded[signatureAndIHDR:])
	buf.WriteString(metadataMarker)
	return buf.Bytes()
}

// makeQuadrantJPEG encodes a JPEG whose top-left quarter is red, top-right
// green, bottom-left blue, and bottom-right white, so a test can tell how it
// was turned or mirrored.
func makeQuadrantJPEG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			var c color.RGBA
			switch {
			case x < width/2 && y < height/2:
				c = color.RGBA{R: 255, A: 255}
			case y < height/2:
				c = color.RGBA{G: 255, A: 255}
			case x < width/2:
				c = color.RGBA{B: 255, A: 255}
			default:
				c = color.RGBA{R: 255, G: 255, B: 255, A: 255}
			}
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return buf.Bytes()
}

// withJPEGOrientation returns a copy of a JPEG carrying an EXIF APP1 segment
// whose first IFD holds the orientation tag set to orientation.
func withJPEGOrientation(t *testing.T, encoded []byte, orientation uint16) []byte {
	t.Helper()
	if len(encoded) < 2 || encoded[0] != 0xff || encoded[1] != 0xd8 {
		t.Fatal("not a JPEG: missing SOI marker")
	}
	var tiff bytes.Buffer
	tiff.WriteString("MM")
	_ = binary.Write(&tiff, binary.BigEndian, uint16(42))
	_ = binary.Write(&tiff, binary.BigEndian, uint32(8)) // offset of the first IFD
	_ = binary.Write(&tiff, binary.BigEndian, uint16(1)) // one entry
	_ = binary.Write(&tiff, binary.BigEndian, uint16(0x0112))
	_ = binary.Write(&tiff, binary.BigEndian, uint16(3)) // SHORT
	_ = binary.Write(&tiff, binary.BigEndian, uint32(1)) // one value
	_ = binary.Write(&tiff, binary.BigEndian, orientation)
	_ = binary.Write(&tiff, binary.BigEndian, uint16(0)) // padding of the value field
	_ = binary.Write(&tiff, binary.BigEndian, uint32(0)) // no next IFD
	payload := append([]byte("Exif\x00\x00"), tiff.Bytes()...)

	var buf bytes.Buffer
	buf.Write(encoded[:2])
	buf.Write([]byte{0xff, 0xe1})
	_ = binary.Write(&buf, binary.BigEndian, uint16(2+len(payload)))
	buf.Write(payload)
	buf.Write(encoded[2:])
	return buf.Bytes()
}

// makeTurnedJPEG encodes a JPEG that a browser shows as a width x height image
// of the quarters makeQuadrantJPEG draws, whichever orientation it is stored in.
func makeTurnedJPEG(t *testing.T, width, height int, orientation uint16) []byte {
	t.Helper()
	upright := [2][2]color.RGBA{
		{{R: 255, A: 255}, {G: 255, A: 255}},
		{{B: 255, A: 255}, {R: 255, G: 255, B: 255, A: 255}},
	}
	if orientation >= 5 {
		width, height = height, width
	}
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for row := range 2 {
		for col := range 2 {
			// EXIF names the side of the upright image that the first stored
			// row and the first stored column are.
			var x, y int
			switch orientation {
			case 1: // top, left
				x, y = col, row
			case 2: // top, right
				x, y = 1-col, row
			case 3: // bottom, right
				x, y = 1-col, 1-row
			case 4: // bottom, left
				x, y = col, 1-row
			case 5: // left, top
				x, y = row, col
			case 6: // right, top
				x, y = 1-row, col
			case 7: // right, bottom
				x, y = 1-row, 1-col
			case 8: // left, bottom
				x, y = row, 1-col
			}
			quarter := image.Rect(col*width/2, row*height/2, (col+1)*width/2, (row+1)*height/2)
			draw.Draw(img, quarter, image.NewUniform(upright[y][x]), image.Point{}, draw.Src)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return withJPEGOrientation(t, buf.Bytes(), orientation)
}

// colorName names which of the quadrant colors c is closest to.
func colorName(c color.Color) string {
	r, g, b, _ := c.RGBA()
	r, g, b = r>>8, g>>8, b>>8
	switch {
	case r > 128 && g > 128 && b > 128:
		return "white"
	case r > 128:
		return "red"
	case g > 128:
		return "green"
	case b > 128:
		return "blue"
	}
	return "black"
}

// --- the checks every Build function shares ---

// builds lists every entry point that turns bytes into an image, with the
// byte limit it holds them to.
var builds = []struct {
	name     string
	maxBytes int
	build    func(raw []byte, contentType string) error
}{
	{"BuildVariants", imageproc.MaxUploadBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildVariants(raw, ct)
		return err
	}},
	{"BuildEyeCatchVariants", imageproc.EyeCatchMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildEyeCatchVariants(raw, ct)
		return err
	}},
	{"BuildEyeCatchAspectVariants", imageproc.EyeCatchMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildEyeCatchAspectVariants(raw, ct, "portrait", nil)
		return err
	}},
	{"BuildIcon", imageproc.IconMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildIcon(raw, ct)
		return err
	}},
	{"BuildUserIcon", imageproc.UserIconMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildUserIcon(raw, ct, nil)
		return err
	}},
	{"BuildCreatorIcon", imageproc.CreatorIconMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildCreatorIcon(raw, ct, nil)
		return err
	}},
	{"BuildLogo", imageproc.LogoMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildLogo(raw, ct)
		return err
	}},
	{"BuildBrandMark", imageproc.LogoMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildBrandMark(raw, ct, "badge")
		return err
	}},
	{"BuildSignInImage", imageproc.SignInImageMaxBytes, func(raw []byte, ct string) error {
		_, err := imageproc.BuildSignInImage(raw, ct)
		return err
	}},
	{"BuildEpisodePreview", imageproc.MaxUploadBytes, func(raw []byte, _ string) error {
		_, err := imageproc.BuildEpisodePreview(raw)
		return err
	}},
}

// TestEveryBuildRefusesADeclaredCanvasOverThePixelLimit holds each entry
// point to the pixel limit with a file that is a few dozen bytes yet declares
// 1.6 billion pixels. The file carries no pixel data, so a refusal for any
// other reason than ErrTooManyPixels — decoding it and failing — would mean
// the entry point had gone on to decode it.
func TestEveryBuildRefusesADeclaredCanvasOverThePixelLimit(t *testing.T) {
	uploads := []struct {
		name        string
		raw         []byte
		contentType string
	}{
		{"PNG", pngHeaderWithDeclaredSize(40_000, 40_000), "image/png"},
		{"WebP", webpHeaderWithDeclaredSize(40_000, 40_000), "image/webp"},
	}
	for _, b := range builds {
		for _, u := range uploads {
			t.Run(b.name+"/"+u.name, func(t *testing.T) {
				if err := b.build(u.raw, u.contentType); !errors.Is(err, imageproc.ErrTooManyPixels) {
					t.Fatalf("error = %v, want ErrTooManyPixels", err)
				}
			})
		}
	}
}

// TestEveryBuildRefusesAnUploadOverItsByteLimit holds each entry point to its
// byte limit with a decodable PNG followed by padding up to one byte past the
// limit. The image decoders stop at the end of the PNG, so only the byte limit
// can refuse it; at exactly the limit, the byte limit lets it through.
func TestEveryBuildRefusesAnUploadOverItsByteLimit(t *testing.T) {
	largest := 0
	for _, b := range builds {
		largest = max(largest, b.maxBytes)
	}
	// One buffer serves every limit: each upload is a prefix of it, so the
	// PNG is always at the start and only the padding after it differs.
	padded := make([]byte, largest+1)
	copy(padded, makePNG(t, 64, 64))

	for _, b := range builds {
		t.Run(b.name+"/over the limit", func(t *testing.T) {
			if err := b.build(padded[:b.maxBytes+1], "image/png"); !errors.Is(err, imageproc.ErrTooLarge) {
				t.Fatalf("error = %v, want ErrTooLarge", err)
			}
		})
		t.Run(b.name+"/at the limit", func(t *testing.T) {
			// What else the entry point asks of the image, such as a minimum
			// size, may still refuse it; the byte limit must not.
			if err := b.build(padded[:b.maxBytes], "image/png"); errors.Is(err, imageproc.ErrTooLarge) {
				t.Fatalf("error = %v, want an upload at the limit accepted by it", err)
			}
		})
	}
}

// --- TestBuildVariants ---

func TestBuildVariants_SmallImage_ReturnsOriginalOnly(t *testing.T) {
	// 200 px is no wider than any target width (480/960/1440), so the source
	// size is the only variant.
	raw := makePNG(t, 200, 150)
	variants, err := imageproc.BuildVariants(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildVariants: %v", err)
	}
	if len(variants) != 1 {
		t.Fatalf("got %d variants, want 1", len(variants))
	}
	v := variants[0]
	if v.Width != 200 || v.Height != 150 {
		t.Fatalf("size = %dx%d, want 200x150", v.Width, v.Height)
	}
	if v.ContentType != "image/png" {
		t.Fatalf("content_type = %q, want image/png", v.ContentType)
	}
	if v.Extension != ".png" {
		t.Fatalf("extension = %q, want .png", v.Extension)
	}
}

func TestBuildVariants_LargeJPEG_GeneratesDerivatives(t *testing.T) {
	// 1600 px wide yields four variants: 480, 960, 1440, and 1600.
	raw := makeJPEG(t, 1600, 900)
	variants, err := imageproc.BuildVariants(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildVariants: %v", err)
	}
	if len(variants) != 4 {
		t.Fatalf("got %d variants, want 4", len(variants))
	}

	// The source is 16:9, so each height is round(900 * width / 1600).
	wantVariants := []struct{ width, height int }{
		{480, 270},
		{960, 540},
		{1440, 810},
		{1600, 900},
	}
	for i, v := range variants {
		if v.Width != wantVariants[i].width {
			t.Errorf("variants[%d].Width = %d, want %d", i, v.Width, wantVariants[i].width)
		}
		if v.Height != wantVariants[i].height {
			t.Errorf("variants[%d].Height = %d, want %d", i, v.Height, wantVariants[i].height)
		}
		if v.ContentType != "image/jpeg" {
			t.Errorf("variants[%d].ContentType = %q, want image/jpeg", i, v.ContentType)
		}
		if len(v.Data) == 0 {
			t.Errorf("variants[%d].Data is empty", i)
		}
	}
}

func TestBuildVariants_ExactlyAtTarget_NoSmallerVariant(t *testing.T) {
	// Exactly 480 px wide: equal to a target width, so nothing below 480 is
	// generated.
	raw := makeJPEG(t, 480, 360)
	variants, err := imageproc.BuildVariants(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildVariants: %v", err)
	}
	if len(variants) != 1 {
		t.Fatalf("got %d variants, want 1 (original only)", len(variants))
	}
	if variants[0].Width != 480 {
		t.Fatalf("Width = %d, want 480", variants[0].Width)
	}
}

func TestBuildVariants_PNG_KeepsLossless(t *testing.T) {
	// PNG stays PNG, keeping it lossless.
	raw := makePNG(t, 1000, 800)
	variants, err := imageproc.BuildVariants(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildVariants: %v", err)
	}
	for _, v := range variants {
		if v.ContentType != "image/png" {
			t.Errorf("variant w%d: ContentType = %q, want image/png", v.Width, v.ContentType)
		}
		if v.Extension != ".png" {
			t.Errorf("variant w%d: Extension = %q, want .png", v.Width, v.Extension)
		}
	}
}

func TestBuildVariants_EmptyData_Error(t *testing.T) {
	_, err := imageproc.BuildVariants(nil, "image/jpeg")
	if !errors.Is(err, imageproc.ErrNoData) {
		t.Fatalf("error = %v, want ErrNoData", err)
	}
}

func TestBuildVariants_CorruptData_Error(t *testing.T) {
	corrupt := []byte{0xff, 0xd8, 0xff, 0x00, 0xde, 0xad, 0xbe, 0xef}
	_, err := imageproc.BuildVariants(corrupt, "image/jpeg")
	if !errors.Is(err, imageproc.ErrNotDecodable) {
		t.Fatalf("error = %v, want ErrNotDecodable", err)
	}
}

func TestBuildVariants_WrongContentType_Error(t *testing.T) {
	raw := makePNG(t, 10, 10)
	_, err := imageproc.BuildVariants(raw, "text/plain")
	if !errors.Is(err, imageproc.ErrNotImage) {
		t.Fatalf("error = %v, want ErrNotImage", err)
	}
}

func TestBuildVariants_ContentTypeAutoDetect(t *testing.T) {
	// An empty content_type is detected from the bytes.
	raw := makePNG(t, 10, 10)
	variants, err := imageproc.BuildVariants(raw, "")
	if err != nil {
		t.Fatalf("BuildVariants with empty content_type: %v", err)
	}
	if len(variants) == 0 {
		t.Fatal("expected at least one variant")
	}
}

// TestBuildVariants_DropsTheUploadsMetadata holds every variant of an episode
// page, the one at the source width included, to the decoded pixels: the
// metadata an upload carries, and anything appended after its image data,
// must not reach what readers are served.
func TestBuildVariants_DropsTheUploadsMetadata(t *testing.T) {
	cases := []struct {
		name        string
		raw         []byte
		contentType string
	}{
		{"JPEG with derivatives", withJPEGMetadata(t, makeJPEG(t, 1000, 800)), "image/jpeg"},
		{"JPEG at the source width only", withJPEGMetadata(t, makeJPEG(t, 200, 150)), "image/jpeg"},
		{"PNG with derivatives", withPNGMetadata(t, makePNG(t, 1000, 800)), "image/png"},
		{"PNG at the source width only", withPNGMetadata(t, makePNG(t, 200, 150)), "image/png"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if !bytes.Contains(tc.raw, []byte(metadataMarker)) {
				t.Fatal("the fixture does not carry the metadata it is meant to")
			}
			if _, _, err := image.Decode(bytes.NewReader(tc.raw)); err != nil {
				t.Fatalf("the fixture is not decodable: %v", err)
			}

			variants, err := imageproc.BuildVariants(tc.raw, tc.contentType)
			if err != nil {
				t.Fatalf("BuildVariants: %v", err)
			}
			for _, v := range variants {
				if bytes.Contains(v.Data, []byte(metadataMarker)) {
					t.Errorf("variant %s carries the upload's metadata", v.Label)
				}
			}
		})
	}
}

// TestBuildVariants_AppliesTheJPEGOrientation holds every variant to the page
// as a browser shows it: the variants carry no EXIF, so a JPEG stored on its
// side has to be turned before it is encoded.
func TestBuildVariants_AppliesTheJPEGOrientation(t *testing.T) {
	// The upload is 600x300; orientations 5 to 8 show it as 300x600.
	cases := []struct {
		orientation       uint16
		width, height     int
		topLeft, topRight string
	}{
		{1, 600, 300, "red", "green"},
		{2, 600, 300, "green", "red"},
		{3, 600, 300, "white", "blue"},
		{4, 600, 300, "blue", "white"},
		{5, 300, 600, "red", "blue"},
		{6, 300, 600, "blue", "red"},
		{7, 300, 600, "white", "green"},
		{8, 300, 600, "green", "white"},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("orientation %d", tc.orientation), func(t *testing.T) {
			raw := withJPEGOrientation(t, makeQuadrantJPEG(t, 600, 300), tc.orientation)
			variants, err := imageproc.BuildVariants(raw, "image/jpeg")
			if err != nil {
				t.Fatalf("BuildVariants: %v", err)
			}
			for _, v := range variants {
				img, _, err := image.Decode(bytes.NewReader(v.Data))
				if err != nil {
					t.Fatalf("variant %s: image.Decode: %v", v.Label, err)
				}
				b := img.Bounds()
				if v.Width != b.Dx() || v.Height != b.Dy() {
					t.Errorf("variant %s: recorded %dx%d, encoded %dx%d", v.Label, v.Width, v.Height, b.Dx(), b.Dy())
				}
				if v.Label == fmt.Sprintf("w%d", tc.width) && (v.Width != tc.width || v.Height != tc.height) {
					t.Errorf("variant %s: size = %dx%d, want %dx%d", v.Label, v.Width, v.Height, tc.width, tc.height)
				}
				if got := colorName(img.At(b.Min.X+b.Dx()/4, b.Min.Y+b.Dy()/4)); got != tc.topLeft {
					t.Errorf("variant %s: top-left quarter is %s, want %s", v.Label, got, tc.topLeft)
				}
				if got := colorName(img.At(b.Min.X+b.Dx()*3/4, b.Min.Y+b.Dy()/4)); got != tc.topRight {
					t.Errorf("variant %s: top-right quarter is %s, want %s", v.Label, got, tc.topRight)
				}
			}
			if last := variants[len(variants)-1]; last.Width != tc.width || last.Height != tc.height {
				t.Errorf("source-width variant is %dx%d, want %dx%d", last.Width, last.Height, tc.width, tc.height)
			}
		})
	}
}

// TestEveryBuildOfAnUploadStoresItUpright uploads one image stored in each of
// the eight orientations. Its two sides differ, and a crop lies where the
// stored pixels have another color or none, so a builder that read the image as
// it is stored would refuse it or store another part of it.
func TestEveryBuildOfAnUploadStoresItUpright(t *testing.T) {
	one := func(variant imageproc.Variant, err error) ([]imageproc.Variant, error) {
		return []imageproc.Variant{variant}, err
	}
	whole := [4]string{"red", "green", "blue", "white"}
	bottomLeft := [4]string{"blue", "blue", "blue", "blue"}
	cases := []struct {
		name          string
		width, height int
		build         func(raw []byte) ([]imageproc.Variant, error)
		// The size of the largest variant, and the colors of the quarters of
		// every one: top left, top right, bottom left, bottom right.
		wantWidth, wantHeight int
		quarters              [4]string
	}{
		{"BuildVariants", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return imageproc.BuildVariants(raw, "image/jpeg")
		}, 300, 600, whole},
		// Exactly the smallest upload, whose sides are held to different limits.
		{"BuildEyeCatchVariants", 2400, 3200, func(raw []byte) ([]imageproc.Variant, error) {
			return imageproc.BuildEyeCatchVariants(raw, "image/jpeg")
		}, 1600, 900, whole},
		{"BuildEyeCatchAspectVariants", 1200, 1600, func(raw []byte) ([]imageproc.Variant, error) {
			return imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "portrait", nil)
		}, 1200, 1600, whole},
		{"BuildEyeCatchAspectVariants with a crop", 2400, 3600, func(raw []byte) ([]imageproc.Variant, error) {
			return imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "portrait", &imageproc.CropRect{X: 0, Y: 2000, Width: 1200, Height: 1600})
		}, 1200, 1600, bottomLeft},
		{"BuildIcon", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildIcon(raw, "image/jpeg"))
		}, 300, 300, whole},
		{"BuildUserIcon", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildUserIcon(raw, "image/jpeg", nil))
		}, 300, 300, whole},
		{"BuildUserIcon with a crop", 600, 1000, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildUserIcon(raw, "image/jpeg", &imageproc.CropRect{X: 0, Y: 700, Width: 300, Height: 300}))
		}, 300, 300, bottomLeft},
		{"BuildCreatorIcon", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildCreatorIcon(raw, "image/jpeg", nil))
		}, 300, 300, whole},
		{"BuildCreatorIcon with a crop", 600, 1000, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildCreatorIcon(raw, "image/jpeg", &imageproc.CropRect{X: 0, Y: 700, Width: 300, Height: 300}))
		}, 300, 300, bottomLeft},
		{"BuildLogo", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildLogo(raw, "image/jpeg"))
		}, 300, 600, whole},
		{"BuildBrandMark", 300, 600, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildBrandMark(raw, "image/jpeg", "badge"))
		}, 300, 600, whole},
		{"BuildSignInImage", 600, 1000, func(raw []byte) ([]imageproc.Variant, error) {
			return one(imageproc.BuildSignInImage(raw, "image/jpeg"))
		}, 600, 1000, whole},
	}
	for _, tc := range cases {
		for orientation := uint16(1); orientation <= 8; orientation++ {
			t.Run(fmt.Sprintf("%s/orientation %d", tc.name, orientation), func(t *testing.T) {
				t.Parallel()
				variants, err := tc.build(makeTurnedJPEG(t, tc.width, tc.height, orientation))
				if err != nil {
					t.Fatal(err)
				}
				var widest imageproc.Variant
				for _, v := range variants {
					if v.Width > widest.Width {
						widest = v
					}
					img, _, err := image.Decode(bytes.NewReader(v.Data))
					if err != nil {
						t.Fatalf("variant %s: image.Decode: %v", v.Label, err)
					}
					b := img.Bounds()
					if v.Width != b.Dx() || v.Height != b.Dy() {
						t.Errorf("variant %s: recorded %dx%d, encoded %dx%d", v.Label, v.Width, v.Height, b.Dx(), b.Dy())
					}
					left, right := b.Min.X+b.Dx()/4, b.Min.X+b.Dx()*3/4
					top, bottom := b.Min.Y+b.Dy()/4, b.Min.Y+b.Dy()*3/4
					got := [4]string{
						colorName(img.At(left, top)), colorName(img.At(right, top)),
						colorName(img.At(left, bottom)), colorName(img.At(right, bottom)),
					}
					if got != tc.quarters {
						t.Errorf("variant %s: quarters are %v, want %v", v.Label, got, tc.quarters)
					}
				}
				if widest.Width != tc.wantWidth || widest.Height != tc.wantHeight {
					t.Errorf("largest variant is %dx%d, want %dx%d", widest.Width, widest.Height, tc.wantWidth, tc.wantHeight)
				}
			})
		}
	}
}

// TestACropOutsideTheUprightImageIsRefused asks for a part that the pixels hold
// as they are stored, 600x300, and the upright image, 300x600, does not.
func TestACropOutsideTheUprightImageIsRefused(t *testing.T) {
	raw := makeTurnedJPEG(t, 300, 600, 6)
	crop := &imageproc.CropRect{X: 300, Y: 0, Width: 300, Height: 300}
	if _, err := imageproc.BuildUserIcon(raw, "image/jpeg", crop); !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Errorf("BuildUserIcon: error = %v, want ErrInvalidCrop", err)
	}
	if _, err := imageproc.BuildCreatorIcon(raw, "image/jpeg", crop); !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Errorf("BuildCreatorIcon: error = %v, want ErrInvalidCrop", err)
	}
	if _, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "portrait", crop); !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Errorf("BuildEyeCatchAspectVariants: error = %v, want ErrInvalidCrop", err)
	}
}

// TestBuildEyeCatchVariants_HoldsTheUprightSidesToTheMinimum stores an image
// that is 3200x2400 upright in pixels that would pass as 2400x3200.
func TestBuildEyeCatchVariants_HoldsTheUprightSidesToTheMinimum(t *testing.T) {
	if _, err := imageproc.BuildEyeCatchVariants(makeTurnedJPEG(t, 3200, 2400, 6), "image/jpeg"); err == nil {
		t.Fatal("an upload 2400 pixels high was accepted")
	}
}

// TestBuildVariants_KeepsAPalettePNGAPalette holds the source-width variant
// of a palette PNG to a palette: drawn onto RGBA, a tall page of a few colors
// can grow past MaxUploadBytes, the most a stored page is read back with.
func TestBuildVariants_KeepsAPalettePNGAPalette(t *testing.T) {
	src := image.NewPaletted(image.Rect(0, 0, 300, 200), color.Palette{color.White, color.Black})
	for x := range 300 {
		src.SetColorIndex(x, x%200, 1)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, src); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}

	variants, err := imageproc.BuildVariants(buf.Bytes(), "image/png")
	if err != nil {
		t.Fatalf("BuildVariants: %v", err)
	}
	if len(variants) != 1 {
		t.Fatalf("got %d variants, want 1", len(variants))
	}
	img, err := png.Decode(bytes.NewReader(variants[0].Data))
	if err != nil {
		t.Fatalf("png.Decode: %v", err)
	}
	if _, ok := img.(*image.Paletted); !ok {
		t.Fatalf("source-width variant decodes as %T, want *image.Paletted", img)
	}
}

func TestBuildEyeCatchVariants_GeneratesExpectedVariants(t *testing.T) {
	raw := makeJPEG(t, 2400, 3200)
	variants, err := imageproc.BuildEyeCatchVariants(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildEyeCatchVariants: %v", err)
	}
	if len(variants) != 12 {
		t.Fatalf("got %d variants, want 12", len(variants))
	}

	hasPortrait1200 := false
	hasSquare1200 := false
	hasLandscape1600 := false
	hasOG1200 := false
	for _, variant := range variants {
		switch variant.Label {
		case "portrait_1200w":
			hasPortrait1200 = variant.Width == 1200 && variant.Height == 1600
		case "square_1200w":
			hasSquare1200 = variant.Width == 1200 && variant.Height == 1200
		case "landscape_1600w":
			hasLandscape1600 = variant.Width == 1600 && variant.Height == 900
		case "og_1200w":
			hasOG1200 = variant.Width == 1200 && variant.Height == 630
		}
	}
	if !hasPortrait1200 || !hasSquare1200 || !hasLandscape1600 || !hasOG1200 {
		t.Fatalf(
			"missing expected variants: portrait=%v square=%v landscape=%v og=%v",
			hasPortrait1200,
			hasSquare1200,
			hasLandscape1600,
			hasOG1200,
		)
	}
}

func TestBuildEyeCatchVariants_RejectsTooSmallImage(t *testing.T) {
	raw := makeJPEG(t, 1200, 1600)
	_, err := imageproc.BuildEyeCatchVariants(raw, "image/jpeg")
	if err == nil {
		t.Fatal("want error for too small image, got nil")
	}
}

// --- TestBuildEyeCatchAspectVariants ---

func TestBuildEyeCatchAspectVariants_GeneratesOneRatioOnly(t *testing.T) {
	raw := makeJPEG(t, 3200, 1800)
	variants, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "landscape", nil)
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants: %v", err)
	}
	if len(variants) != 3 {
		t.Fatalf("got %d variants, want 3", len(variants))
	}
	want := map[string][2]int{
		"landscape_800w":  {800, 450},
		"landscape_1200w": {1200, 675},
		"landscape_1600w": {1600, 900},
	}
	for _, variant := range variants {
		if variant.VariantType != "landscape" {
			t.Fatalf("variant %q has variant_type %q, want landscape", variant.Label, variant.VariantType)
		}
		size, ok := want[variant.Label]
		if !ok {
			t.Fatalf("unexpected variant %q", variant.Label)
		}
		if variant.Width != size[0] || variant.Height != size[1] {
			t.Fatalf("variant %q is %dx%d, want %dx%d", variant.Label, variant.Width, variant.Height, size[0], size[1])
		}
		delete(want, variant.Label)
	}
	if len(want) != 0 {
		t.Fatalf("missing variants: %v", want)
	}
}

func TestBuildEyeCatchAspectVariants_CropsSourceToTheRequestedRatio(t *testing.T) {
	// A 1:1 source asked for as og (1200:630) has to come back at that ratio,
	// or delivery would hand the OG slot a square image.
	raw := makeJPEG(t, 2000, 2000)
	variants, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "og", nil)
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants: %v", err)
	}
	for _, variant := range variants {
		wantHeight := int(math.Round(float64(variant.Width) * 630 / 1200))
		if variant.Height != wantHeight {
			t.Fatalf("variant %q is %dx%d, want %dx%d", variant.Label, variant.Width, variant.Height, variant.Width, wantHeight)
		}
	}
}

func TestBuildEyeCatchAspectVariants_RejectsSourceBelowTheRatioMinimum(t *testing.T) {
	// Tall enough for portrait, one pixel short of the width its largest
	// delivered size needs.
	raw := makeJPEG(t, 1199, 3200)
	_, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "portrait", nil)
	if err == nil {
		t.Fatal("want error for a source below the portrait minimum, got nil")
	}
}

func TestBuildEyeCatchAspectVariants_AcceptsSourceBelowTheWholeEyeCatchMinimum(t *testing.T) {
	// Filling a whole eye-catch needs 2400x3200 because all four ratios come
	// out of that one image. A portrait upload only has to cover the portrait
	// sizes.
	raw := makeJPEG(t, 1200, 1600)
	variants, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "portrait", nil)
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants: %v", err)
	}
	if len(variants) != 3 {
		t.Fatalf("got %d variants, want 3", len(variants))
	}
}

func TestBuildEyeCatchAspectVariants_RejectsUnknownRatio(t *testing.T) {
	raw := makeJPEG(t, 2400, 3200)
	_, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "banner", nil)
	if err == nil {
		t.Fatal("want error for an unknown ratio, got nil")
	}
}

func TestBuildEyeCatchAspectVariants_CutsAtTheGivenRectangle(t *testing.T) {
	// The source is red on the left and blue on the right, and the rectangle
	// names the red half. A centre crop of this 2.5:1 source lands its own
	// centre just inside the blue half, so red here can only have come from
	// the rectangle.
	raw := makeHalvedPNG(t, 4000, 1600)
	variants, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/png", "landscape", &imageproc.CropRect{
		X:      0,
		Y:      0,
		Width:  2000,
		Height: 1600,
	})
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants: %v", err)
	}
	for _, variant := range variants {
		r, _, b := sampleCenter(t, variant.Data)
		if r < 200 || b > 40 {
			t.Fatalf("variant %q centre is r=%d b=%d, want the red left half", variant.Label, r, b)
		}
	}
}

func TestBuildEyeCatchAspectVariants_RectangleCoveringTheWholeSourceMatchesTheCentreCrop(t *testing.T) {
	// A rectangle naming the whole upload has nothing left to choose, so it
	// has to deliver exactly what an upload with no rectangle delivers.
	raw := makeHalvedPNG(t, 4000, 1600)
	centre, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/png", "landscape", nil)
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants without a rectangle: %v", err)
	}
	whole, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/png", "landscape", &imageproc.CropRect{
		X:      0,
		Y:      0,
		Width:  4000,
		Height: 1600,
	})
	if err != nil {
		t.Fatalf("BuildEyeCatchAspectVariants with a whole-source rectangle: %v", err)
	}
	if len(whole) != len(centre) {
		t.Fatalf("got %d variants, want %d", len(whole), len(centre))
	}
	for i, variant := range whole {
		if variant.Label != centre[i].Label || !bytes.Equal(variant.Data, centre[i].Data) {
			t.Fatalf("variant %d (%q) differs from the centre crop %q", i, variant.Label, centre[i].Label)
		}
	}
}

func TestBuildEyeCatchAspectVariants_TheCentreRectangleDeliversWhatNoRectangleDoes(t *testing.T) {
	// A console that draws a frame opens it on the centre of the upload and
	// posts that rectangle, so these are the rectangles it sends when an editor
	// touches nothing: the centre of a 2400x3200 source, one per ratio. Each has
	// to deliver what an upload with no rectangle at all delivers, or a frame
	// nobody touched would store a different image from the one it showed.
	raw := makeJPEG(t, 2400, 3200)
	for _, tt := range []struct {
		ratio string
		crop  imageproc.CropRect
	}{
		{"portrait", imageproc.CropRect{X: 0, Y: 0, Width: 2400, Height: 3200}},
		{"square", imageproc.CropRect{X: 0, Y: 400, Width: 2400, Height: 2400}},
		{"landscape", imageproc.CropRect{X: 0, Y: 925, Width: 2400, Height: 1350}},
		{"og", imageproc.CropRect{X: 0, Y: 970, Width: 2400, Height: 1260}},
	} {
		t.Run(tt.ratio, func(t *testing.T) {
			centre, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", tt.ratio, nil)
			if err != nil {
				t.Fatalf("BuildEyeCatchAspectVariants without a rectangle: %v", err)
			}
			framed, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", tt.ratio, &tt.crop)
			if err != nil {
				t.Fatalf("BuildEyeCatchAspectVariants with the centre rectangle: %v", err)
			}
			if len(framed) != len(centre) {
				t.Fatalf("got %d variants, want %d", len(framed), len(centre))
			}
			for i, variant := range framed {
				if variant.Label != centre[i].Label || !bytes.Equal(variant.Data, centre[i].Data) {
					t.Fatalf("variant %d (%q) differs from the centre crop %q", i, variant.Label, centre[i].Label)
				}
			}
		})
	}
}

func TestBuildEyeCatchAspectVariants_RejectsARectangleOutsideTheSource(t *testing.T) {
	raw := makeJPEG(t, 3200, 1800)
	for _, tt := range []struct {
		name string
		crop imageproc.CropRect
	}{
		{"past the right edge", imageproc.CropRect{X: 1600, Y: 0, Width: 1601, Height: 900}},
		{"past the bottom edge", imageproc.CropRect{X: 0, Y: 900, Width: 1600, Height: 901}},
		{"negative origin", imageproc.CropRect{X: -1, Y: 0, Width: 1600, Height: 900}},
		{"empty", imageproc.CropRect{X: 0, Y: 0, Width: 0, Height: 0}},
	} {
		_, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "landscape", &tt.crop)
		if !errors.Is(err, imageproc.ErrInvalidCrop) {
			t.Fatalf("%s: error = %v, want ErrInvalidCrop", tt.name, err)
		}
	}
}

func TestBuildEyeCatchAspectVariants_RejectsARectangleBelowTheRatioMinimum(t *testing.T) {
	// The upload is large enough on its own; the selection taken out of it is
	// not, so the rectangle is what the error is about.
	raw := makeJPEG(t, 3200, 1800)
	_, err := imageproc.BuildEyeCatchAspectVariants(raw, "image/jpeg", "landscape", &imageproc.CropRect{
		X:      0,
		Y:      0,
		Width:  1599,
		Height: 900,
	})
	if !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("error = %v, want ErrInvalidCrop", err)
	}
}

func TestEyeCatchAspects_CoverEveryDeliveredRatio(t *testing.T) {
	aspects := imageproc.EyeCatchAspects()
	byType := make(map[string]imageproc.EyeCatchAspect, len(aspects))
	for _, aspect := range aspects {
		byType[aspect.VariantType] = aspect
	}
	want := map[string][2]int{
		"portrait":  {1200, 1600},
		"square":    {1200, 1200},
		"landscape": {1600, 900},
		"og":        {1200, 630},
	}
	if len(byType) != len(want) {
		t.Fatalf("got %d aspects, want %d", len(byType), len(want))
	}
	for variantType, minimum := range want {
		aspect, ok := byType[variantType]
		if !ok {
			t.Fatalf("aspect %q is missing", variantType)
		}
		if aspect.MinWidth != minimum[0] || aspect.MinHeight != minimum[1] {
			t.Fatalf("aspect %q minimum is %dx%d, want %dx%d", variantType, aspect.MinWidth, aspect.MinHeight, minimum[0], minimum[1])
		}
	}
	if _, ok := imageproc.LookupEyeCatchAspect("banner"); ok {
		t.Fatal("LookupEyeCatchAspect resolved an unknown ratio")
	}
}

// --- TestBuildIcon ---

func TestBuildIcon_CropsNonSquareSourceToSquarePNG(t *testing.T) {
	raw := makeJPEG(t, 400, 200)
	variant, err := imageproc.BuildIcon(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildIcon: %v", err)
	}
	if variant.Width != 200 || variant.Height != 200 {
		t.Fatalf("size = %dx%d, want 200x200", variant.Width, variant.Height)
	}
	if variant.ContentType != "image/png" {
		t.Fatalf("content_type = %q, want image/png", variant.ContentType)
	}
	if variant.Extension != ".png" {
		t.Fatalf("extension = %q, want .png", variant.Extension)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(variant.Data))
	if err != nil {
		t.Fatalf("DecodeConfig: %v", err)
	}
	if cfg.Width != 200 || cfg.Height != 200 {
		t.Fatalf("encoded size = %dx%d, want 200x200", cfg.Width, cfg.Height)
	}
}

func TestBuildIcon_ScalesOversizedSourceDown(t *testing.T) {
	raw := makePNG(t, 2000, 2000)
	variant, err := imageproc.BuildIcon(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildIcon: %v", err)
	}
	if variant.Width != imageproc.IconMaxDimension || variant.Height != imageproc.IconMaxDimension {
		t.Fatalf("size = %dx%d, want %dx%d", variant.Width, variant.Height, imageproc.IconMaxDimension, imageproc.IconMaxDimension)
	}
}

func TestBuildIcon_RejectsTooSmallImage(t *testing.T) {
	raw := makePNG(t, 16, 16)
	if _, err := imageproc.BuildIcon(raw, "image/png"); err == nil {
		t.Fatal("want error for an image below the minimum dimension")
	}
}

func TestBuildIcon_RejectsNonImageContentType(t *testing.T) {
	raw := makePNG(t, 64, 64)
	if _, err := imageproc.BuildIcon(raw, "application/pdf"); !errors.Is(err, imageproc.ErrNotImage) {
		t.Fatalf("error = %v, want ErrNotImage", err)
	}
}

func TestBuildIcon_RejectsEmptyData(t *testing.T) {
	if _, err := imageproc.BuildIcon(nil, "image/png"); !errors.Is(err, imageproc.ErrNoData) {
		t.Fatalf("error = %v, want ErrNoData", err)
	}
}

// --- TestBuildLogo ---

func TestBuildLogo_KeepsAspectRatioAndEncodesPNG(t *testing.T) {
	raw := makeJPEG(t, 400, 200)
	variant, err := imageproc.BuildLogo(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildLogo: %v", err)
	}
	if variant.Width != 400 || variant.Height != 200 {
		t.Fatalf("size = %dx%d, want 400x200", variant.Width, variant.Height)
	}
	if variant.ContentType != "image/png" {
		t.Fatalf("content_type = %q, want image/png", variant.ContentType)
	}
	if variant.Extension != ".png" {
		t.Fatalf("extension = %q, want .png", variant.Extension)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(variant.Data))
	if err != nil {
		t.Fatalf("DecodeConfig: %v", err)
	}
	if cfg.Width != 400 || cfg.Height != 200 {
		t.Fatalf("encoded size = %dx%d, want 400x200", cfg.Width, cfg.Height)
	}
}

func TestBuildLogo_ScalesLongestEdgeDownKeepingAspectRatio(t *testing.T) {
	raw := makePNG(t, 4000, 1000)
	variant, err := imageproc.BuildLogo(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildLogo: %v", err)
	}
	if variant.Width != imageproc.LogoMaxDimension {
		t.Fatalf("width = %d, want %d", variant.Width, imageproc.LogoMaxDimension)
	}
	if variant.Height != imageproc.LogoMaxDimension/4 {
		t.Fatalf("height = %d, want %d", variant.Height, imageproc.LogoMaxDimension/4)
	}
}

func TestBuildLogo_ScalesTallSourceByItsHeight(t *testing.T) {
	raw := makePNG(t, 1000, 4000)
	variant, err := imageproc.BuildLogo(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildLogo: %v", err)
	}
	if variant.Height != imageproc.LogoMaxDimension {
		t.Fatalf("height = %d, want %d", variant.Height, imageproc.LogoMaxDimension)
	}
	if variant.Width != imageproc.LogoMaxDimension/4 {
		t.Fatalf("width = %d, want %d", variant.Width, imageproc.LogoMaxDimension/4)
	}
}

func TestBuildLogo_RejectsShortEdgeBelowMinimum(t *testing.T) {
	raw := makePNG(t, 400, 16)
	if _, err := imageproc.BuildLogo(raw, "image/png"); err == nil {
		t.Fatal("want error for an image whose short edge is below the minimum")
	}
}

func TestBuildLogo_RejectsShortEdgeThatFallsBelowMinimumAfterScaling(t *testing.T) {
	// Both edges clear 32 px on upload, but bringing the longest edge within
	// 1024 px leaves the short edge at 2 px.
	raw := makePNG(t, 20_000, 40)
	if _, err := imageproc.BuildLogo(raw, "image/png"); err == nil {
		t.Fatal("want error for an image whose short edge falls below the minimum after scaling")
	}
}

func TestBuildLogo_RejectsNonImageContentType(t *testing.T) {
	raw := makePNG(t, 400, 200)
	if _, err := imageproc.BuildLogo(raw, "application/pdf"); !errors.Is(err, imageproc.ErrNotImage) {
		t.Fatalf("error = %v, want ErrNotImage", err)
	}
}

func TestBuildLogo_RejectsEmptyData(t *testing.T) {
	if _, err := imageproc.BuildLogo(nil, "image/png"); !errors.Is(err, imageproc.ErrNoData) {
		t.Fatalf("error = %v, want ErrNoData", err)
	}
}

// --- TestBuildBrandMark ---

func TestBuildBrandMark_KeepsAWideBadgeTheLogoWouldRefuse(t *testing.T) {
	// A badge cut to the height it is drawn at, whose short edge the logo's
	// floor would refuse.
	raw := makePNG(t, 120, 20)
	if _, err := imageproc.BuildLogo(raw, "image/png"); err == nil {
		t.Fatal("BuildLogo accepted a 120x20 image; the test no longer shows what the brand mark lifts")
	}

	variant, err := imageproc.BuildBrandMark(raw, "image/png", "app_store_badge")
	if err != nil {
		t.Fatalf("BuildBrandMark: %v", err)
	}
	if variant.VariantType != "app_store_badge" {
		t.Fatalf("variant_type = %q, want app_store_badge", variant.VariantType)
	}
	if variant.Width != 120 || variant.Height != 20 {
		t.Fatalf("size = %dx%d, want 120x20", variant.Width, variant.Height)
	}
}

func TestBuildBrandMark_EncodesPNGWithinTheLogoLongestEdge(t *testing.T) {
	raw := makeJPEG(t, 3000, 1000)
	variant, err := imageproc.BuildBrandMark(raw, "image/jpeg", "google_play_badge")
	if err != nil {
		t.Fatalf("BuildBrandMark: %v", err)
	}
	if variant.ContentType != "image/png" || variant.Extension != ".png" {
		t.Fatalf("content_type = %q, extension = %q, want image/png and .png", variant.ContentType, variant.Extension)
	}
	if variant.Width != imageproc.LogoMaxDimension || variant.Height != 341 {
		t.Fatalf("size = %dx%d, want %dx341", variant.Width, variant.Height, imageproc.LogoMaxDimension)
	}
}

func TestBuildBrandMark_RejectsWhatTheLogoRejectsBeyondTheFloor(t *testing.T) {
	cases := map[string]struct {
		raw         []byte
		contentType string
		want        error
	}{
		"empty data":           {raw: nil, contentType: "image/png", want: imageproc.ErrNoData},
		"non-image type":       {raw: makePNG(t, 120, 40), contentType: "application/pdf", want: imageproc.ErrNotImage},
		"oversized byte count": {raw: make([]byte, imageproc.LogoMaxBytes+1), contentType: "image/png", want: imageproc.ErrTooLarge},
		"oversized canvas":     {raw: pngHeaderWithDeclaredSize(40_000, 40_000), contentType: "image/png", want: imageproc.ErrTooManyPixels},
		"undecodable":          {raw: []byte("not an image"), contentType: "image/png", want: imageproc.ErrNotDecodable},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := imageproc.BuildBrandMark(tc.raw, tc.contentType, "x_share"); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}

// --- TestBuildSignInImage ---

func TestBuildSignInImage_KeepsJPEGAndAspectRatio(t *testing.T) {
	raw := makeJPEG(t, 900, 1200)
	variant, err := imageproc.BuildSignInImage(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildSignInImage: %v", err)
	}
	if variant.VariantType != imageproc.TenantVariantTypeSignIn {
		t.Fatalf("variant_type = %q, want %q", variant.VariantType, imageproc.TenantVariantTypeSignIn)
	}
	if variant.Width != 900 || variant.Height != 1200 {
		t.Fatalf("size = %dx%d, want 900x1200", variant.Width, variant.Height)
	}
	if variant.ContentType != "image/jpeg" || variant.Extension != ".jpg" {
		t.Fatalf("format = %q %q, want image/jpeg .jpg", variant.ContentType, variant.Extension)
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(variant.Data))
	if err != nil {
		t.Fatalf("DecodeConfig: %v", err)
	}
	if format != "jpeg" || cfg.Width != 900 || cfg.Height != 1200 {
		t.Fatalf("encoded = %s %dx%d, want jpeg 900x1200", format, cfg.Width, cfg.Height)
	}
}

func TestBuildSignInImage_StoresAnythingButJPEGAsPNG(t *testing.T) {
	raw := makePNG(t, 600, 800)
	variant, err := imageproc.BuildSignInImage(raw, "image/png")
	if err != nil {
		t.Fatalf("BuildSignInImage: %v", err)
	}
	if variant.ContentType != "image/png" || variant.Extension != ".png" {
		t.Fatalf("format = %q %q, want image/png .png", variant.ContentType, variant.Extension)
	}
}

func TestBuildSignInImage_ScalesLongestEdgeDownKeepingAspectRatio(t *testing.T) {
	raw := makeJPEG(t, 3000, 5120)
	variant, err := imageproc.BuildSignInImage(raw, "image/jpeg")
	if err != nil {
		t.Fatalf("BuildSignInImage: %v", err)
	}
	if variant.Height != imageproc.SignInImageMaxDimension {
		t.Fatalf("height = %d, want %d", variant.Height, imageproc.SignInImageMaxDimension)
	}
	if variant.Width != 1500 {
		t.Fatalf("width = %d, want 1500", variant.Width)
	}
}

func TestBuildSignInImage_RejectsShortEdgeBelowMinimum(t *testing.T) {
	raw := makePNG(t, 1200, 400)
	if _, err := imageproc.BuildSignInImage(raw, "image/png"); err == nil {
		t.Fatal("want error for an image whose short edge is below the minimum")
	}
}

func TestBuildSignInImage_RejectsShortEdgeThatFallsBelowMinimumAfterScaling(t *testing.T) {
	// Both edges clear 512 px on upload, but bringing the longest edge within
	// 2560 px leaves the short edge at 256 px.
	raw := makePNG(t, 6000, 600)
	if _, err := imageproc.BuildSignInImage(raw, "image/png"); err == nil {
		t.Fatal("want error for an image whose short edge falls below the minimum after scaling")
	}
}

func TestBuildSignInImage_RejectsNonImageContentType(t *testing.T) {
	raw := makePNG(t, 600, 800)
	if _, err := imageproc.BuildSignInImage(raw, "application/pdf"); !errors.Is(err, imageproc.ErrNotImage) {
		t.Fatalf("error = %v, want ErrNotImage", err)
	}
}

func TestBuildSignInImage_RejectsEmptyData(t *testing.T) {
	if _, err := imageproc.BuildSignInImage(nil, "image/png"); !errors.Is(err, imageproc.ErrNoData) {
		t.Fatalf("error = %v, want ErrNoData", err)
	}
}

// --- TestBuildUserIcon ---

func TestBuildUserIcon_CropsNonSquareJPEGToSquareJPEG(t *testing.T) {
	raw := makeJPEG(t, 400, 200)
	variant, err := imageproc.BuildUserIcon(raw, "image/jpeg", nil)
	if err != nil {
		t.Fatalf("BuildUserIcon: %v", err)
	}
	if variant.Width != 200 || variant.Height != 200 {
		t.Fatalf("size = %dx%d, want 200x200", variant.Width, variant.Height)
	}
	if variant.ContentType != "image/jpeg" || variant.Extension != ".jpg" {
		t.Fatalf("format = %q %q, want image/jpeg .jpg", variant.ContentType, variant.Extension)
	}
	if variant.Label != "original" {
		t.Fatalf("label = %q, want original", variant.Label)
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(variant.Data))
	if err != nil {
		t.Fatalf("DecodeConfig: %v", err)
	}
	if format != "jpeg" || cfg.Width != 200 || cfg.Height != 200 {
		t.Fatalf("encoded = %s %dx%d, want jpeg 200x200", format, cfg.Width, cfg.Height)
	}
}

func TestBuildUserIcon_StoresAnythingButJPEGAsPNG(t *testing.T) {
	raw := makePNG(t, 300, 300)
	variant, err := imageproc.BuildUserIcon(raw, "image/png", nil)
	if err != nil {
		t.Fatalf("BuildUserIcon: %v", err)
	}
	if variant.ContentType != "image/png" || variant.Extension != ".png" {
		t.Fatalf("format = %q %q, want image/png .png", variant.ContentType, variant.Extension)
	}
	if _, format, err := image.DecodeConfig(bytes.NewReader(variant.Data)); err != nil || format != "png" {
		t.Fatalf("encoded format = %q (%v), want png", format, err)
	}
}

func TestBuildUserIcon_ScalesOversizedSourceDown(t *testing.T) {
	raw := makePNG(t, 2000, 1600)
	variant, err := imageproc.BuildUserIcon(raw, "image/png", nil)
	if err != nil {
		t.Fatalf("BuildUserIcon: %v", err)
	}
	if variant.Width != imageproc.UserIconMaxDimension || variant.Height != imageproc.UserIconMaxDimension {
		t.Fatalf("size = %dx%d, want %dx%d", variant.Width, variant.Height, imageproc.UserIconMaxDimension, imageproc.UserIconMaxDimension)
	}
}

func TestBuildUserIcon_CutsAtTheGivenRectangle(t *testing.T) {
	raw := makeHalvedPNG(t, 600, 300)
	variant, err := imageproc.BuildUserIcon(raw, "image/png", &imageproc.CropRect{X: 300, Y: 0, Width: 300, Height: 300})
	if err != nil {
		t.Fatalf("BuildUserIcon: %v", err)
	}
	if variant.Width != 300 || variant.Height != 300 {
		t.Fatalf("size = %dx%d, want 300x300", variant.Width, variant.Height)
	}
	if r, _, b := sampleCenter(t, variant.Data); r != 0 || b != 255 {
		t.Fatalf("centre = (r %d, b %d), want the blue right half", r, b)
	}
}

func TestBuildUserIcon_FitsASquareInsideAnOffSquareRectangle(t *testing.T) {
	raw := makePNG(t, 600, 600)
	variant, err := imageproc.BuildUserIcon(raw, "image/png", &imageproc.CropRect{X: 10, Y: 10, Width: 300, Height: 296})
	if err != nil {
		t.Fatalf("BuildUserIcon: %v", err)
	}
	if variant.Width != 296 || variant.Height != 296 {
		t.Fatalf("size = %dx%d, want 296x296", variant.Width, variant.Height)
	}
}

func TestBuildUserIcon_RejectsARectangleOutsideTheSource(t *testing.T) {
	raw := makePNG(t, 300, 300)
	_, err := imageproc.BuildUserIcon(raw, "image/png", &imageproc.CropRect{X: 100, Y: 100, Width: 300, Height: 300})
	if !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("err = %v, want ErrInvalidCrop", err)
	}
}

func TestBuildUserIcon_RejectsARectangleBelowTheMinimum(t *testing.T) {
	raw := makePNG(t, 600, 600)
	_, err := imageproc.BuildUserIcon(raw, "image/png", &imageproc.CropRect{X: 0, Y: 0, Width: 600, Height: imageproc.UserIconMinDimension - 1})
	if !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("err = %v, want ErrInvalidCrop for a selection the source could have covered", err)
	}
}

func TestBuildUserIcon_RejectsTooSmallImage(t *testing.T) {
	raw := makePNG(t, imageproc.UserIconMinDimension-1, 600)
	_, err := imageproc.BuildUserIcon(raw, "image/png", nil)
	if err == nil {
		t.Fatal("want error for an image below the minimum dimension")
	}
	if errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("err = %v, want the image blamed rather than a crop that was never given", err)
	}
}

func TestBuildUserIcon_RejectsNonImageContentType(t *testing.T) {
	raw := makePNG(t, 300, 300)
	if _, err := imageproc.BuildUserIcon(raw, "application/pdf", nil); !errors.Is(err, imageproc.ErrNotImage) {
		t.Fatalf("error = %v, want ErrNotImage", err)
	}
}

func TestBuildUserIcon_RejectsEmptyData(t *testing.T) {
	if _, err := imageproc.BuildUserIcon(nil, "image/png", nil); !errors.Is(err, imageproc.ErrNoData) {
		t.Fatalf("error = %v, want ErrNoData", err)
	}
}

// --- TestBuildCreatorIcon ---

func TestBuildCreatorIcon_CropsNonSquareJPEGToSquareJPEG(t *testing.T) {
	raw := makeJPEG(t, 400, 300)
	variant, err := imageproc.BuildCreatorIcon(raw, "image/jpeg", nil)
	if err != nil {
		t.Fatalf("BuildCreatorIcon: %v", err)
	}
	if variant.Width != 300 || variant.Height != 300 {
		t.Fatalf("size = %dx%d, want 300x300", variant.Width, variant.Height)
	}
	if variant.ContentType != "image/jpeg" || variant.Extension != ".jpg" {
		t.Fatalf("format = %q %q, want image/jpeg .jpg", variant.ContentType, variant.Extension)
	}
}

func TestBuildCreatorIcon_StoresAnythingButJPEGAsPNG(t *testing.T) {
	raw := makePNG(t, 300, 300)
	variant, err := imageproc.BuildCreatorIcon(raw, "image/png", nil)
	if err != nil {
		t.Fatalf("BuildCreatorIcon: %v", err)
	}
	if variant.ContentType != "image/png" || variant.Extension != ".png" {
		t.Fatalf("format = %q %q, want image/png .png", variant.ContentType, variant.Extension)
	}
	if _, format, err := image.DecodeConfig(bytes.NewReader(variant.Data)); err != nil || format != "png" {
		t.Fatalf("encoded format = %q (%v), want png", format, err)
	}
}

func TestBuildCreatorIcon_ScalesOversizedSourceDown(t *testing.T) {
	raw := makePNG(t, 2000, 1600)
	variant, err := imageproc.BuildCreatorIcon(raw, "image/png", nil)
	if err != nil {
		t.Fatalf("BuildCreatorIcon: %v", err)
	}
	if variant.Width != imageproc.CreatorIconMaxDimension || variant.Height != imageproc.CreatorIconMaxDimension {
		t.Fatalf("size = %dx%d, want %dx%d", variant.Width, variant.Height, imageproc.CreatorIconMaxDimension, imageproc.CreatorIconMaxDimension)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(variant.Data))
	if err != nil {
		t.Fatalf("image.DecodeConfig: %v", err)
	}
	if cfg.Width != imageproc.CreatorIconMaxDimension || cfg.Height != imageproc.CreatorIconMaxDimension {
		t.Fatalf("encoded size = %dx%d, want %dx%d", cfg.Width, cfg.Height, imageproc.CreatorIconMaxDimension, imageproc.CreatorIconMaxDimension)
	}
}

func TestBuildCreatorIcon_RejectsTooSmallImage(t *testing.T) {
	raw := makePNG(t, 400, 200)
	_, err := imageproc.BuildCreatorIcon(raw, "image/png", nil)
	if err == nil {
		t.Fatal("want error for an image whose square is below the minimum")
	}
	if errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("error = %v, want one that blames the image rather than a crop", err)
	}
}

func TestBuildCreatorIcon_RejectsARectangleBelowTheMinimum(t *testing.T) {
	raw := makeHalvedPNG(t, 600, 400)
	_, err := imageproc.BuildCreatorIcon(raw, "image/png", &imageproc.CropRect{X: 0, Y: 0, Width: 200, Height: 200})
	if !errors.Is(err, imageproc.ErrInvalidCrop) {
		t.Fatalf("error = %v, want an ErrInvalidCrop", err)
	}
}
