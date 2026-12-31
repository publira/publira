package ownerimages

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func stubProcessor(t *testing.T, width, height uint32) (*imageprocessortest.Stub, *Processor) {
	t.Helper()
	stub, url := imageprocessortest.StartStub(t, width, height)
	processor := NewProcessor(url)
	processor.uploads.RetryBackoff = time.Millisecond
	return stub, processor
}

func blankPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestProcessorNamesTheVariantsTheServiceMakes(t *testing.T) {
	_, processor := stubProcessor(t, 2000, 2000)
	variants, err := processor.EyeCatchAspect(t.Context(), blankPNG(t, 8, 8), "image/png", "square", nil)
	if err != nil {
		t.Fatalf("EyeCatchAspect: %v", err)
	}
	if len(variants) != 3 {
		t.Fatalf("variants = %d, want 3", len(variants))
	}
	last := variants[2]
	if last.VariantType != "square" || last.Label != "square_1200w" || last.Extension != ".png" || last.ContentType != "image/png" ||
		last.Width != imageprocessortest.StubSize+2 || last.Height != imageprocessortest.StubSize || string(last.Data) != imageprocessortest.StubImage {
		t.Fatalf("variant = %+v", last)
	}
}

// What the header alone tells is wrong with an upload costs no conversion, and
// what the bytes alone tell costs no request.
func TestProcessorRefusesAnUploadBeforeItIsConverted(t *testing.T) {
	for _, tc := range []struct {
		name        string
		data        []byte
		contentType string
		crop        *imageproc.CropRect
		want        error
		inspected   int
	}{
		{"no data", nil, "image/png", nil, imageproc.ErrNoData, 0},
		{"another type", blankPNG(t, 8, 8), "text/plain", nil, imageproc.ErrNotImage, 0},
		{"too large", make([]byte, imageproc.UserIconMaxBytes+1), "image/png", nil, imageproc.ErrTooLarge, 0},
		{"a crop past the image", blankPNG(t, 8, 8), "image/png", &imageproc.CropRect{X: 101, Width: 200, Height: 200}, imageproc.ErrInvalidCrop, 1},
		{"a crop before the image", blankPNG(t, 8, 8), "image/png", &imageproc.CropRect{X: -1, Width: 200, Height: 200}, imageproc.ErrInvalidCrop, 1},
		{"too small a crop", blankPNG(t, 8, 8), "image/png", &imageproc.CropRect{Width: 100, Height: 200}, imageproc.ErrInvalidCrop, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stub, processor := stubProcessor(t, 300, 200)
			_, err := processor.UserIcon(t.Context(), tc.data, tc.contentType, tc.crop)
			if !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
			if inspected, crops := stub.Requests(); inspected != tc.inspected || crops != 0 {
				t.Fatalf("requests = %d and %d, want %d and none", inspected, crops, tc.inspected)
			}
		})
	}
}

func TestProcessorTellsARefusedUploadFromAFailedService(t *testing.T) {
	refused := func(code connect.Code, reason string) error {
		return rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
	}
	for _, tc := range []struct {
		name     string
		err      error
		want     error
		requests int
	}{
		{"malformed", refused(connect.CodeInvalidArgument, "MALFORMED_IMAGE"), imageproc.ErrNotDecodable, 1},
		{"animated", refused(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), imageproc.ErrAnimated, 1},
		{"too large", refused(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), imageproc.ErrTooManyPixels, 1},
		{"renditions too large", connect.NewError(connect.CodeResourceExhausted, "refused"), imageprocessor.ErrRenditionsTooLarge, 1},
		{"overloaded throughout", refused(connect.CodeUnavailable, "OVERLOADED"), imageprocessor.ErrNoRenditions, uploadTries},
		{"internal", connect.NewError(connect.CodeInternal, "panicked"), imageprocessor.ErrNoRenditions, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stub, processor := stubProcessor(t, 300, 200)
			stub.Fail(nil, tc.err)
			if _, err := processor.Logo(t.Context(), blankPNG(t, 8, 8), "image/png"); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
			if inspected, crops := stub.Requests(); inspected != 1 || crops != tc.requests {
				t.Fatalf("requests = %d and %d, want 1 and %d", inspected, crops, tc.requests)
			}

			stub, processor = stubProcessor(t, 300, 200)
			stub.Fail(tc.err, nil)
			if _, err := processor.Logo(t.Context(), blankPNG(t, 8, 8), "image/png"); !errors.Is(err, tc.want) {
				t.Fatalf("error of the inspection = %v, want %v", err, tc.want)
			}
			if inspected, crops := stub.Requests(); inspected != tc.requests || crops != 0 {
				t.Fatalf("requests = %d and %d, want %d and none", inspected, crops, tc.requests)
			}
		})
	}
}
