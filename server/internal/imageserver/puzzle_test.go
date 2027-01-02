package imageserver

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// puzzleContract is what every client of the puzzle is tested against.
type puzzleContract struct {
	Images struct{ Layout, Page, Atlas string }
	// Layouts are puzzles with where each tile is in the page and in the atlas.
	Layouts []puzzleLayout
	// Encrypted are the headers of layouts as a tenant site delivers them.
	Encrypted []struct{ Name, Token, Subject, KeyID, Layout, Header string }
	Invalid   []struct{ Reason, Header string }
}

type puzzleLayout struct {
	Name, Header                           string
	Width, Height, AtlasWidth, AtlasHeight int
	Tiles                                  []struct{ X, Y, Width, Height, AtlasX, AtlasY int }
}

func readPuzzleContract(t *testing.T) puzzleContract {
	t.Helper()
	var contract puzzleContract
	if err := json.Unmarshal(readFixture(t, "puzzle/contract.json"), &contract); err != nil {
		t.Fatal(err)
	}
	return contract
}

func (c puzzleContract) layoutOfImages(t *testing.T) puzzleLayout {
	t.Helper()
	return c.layout(t, c.Images.Layout)
}

func (c puzzleContract) layout(t *testing.T, name string) puzzleLayout {
	t.Helper()
	i := slices.IndexFunc(c.Layouts, func(l puzzleLayout) bool { return l.Name == name })
	if i < 0 {
		t.Fatalf("no layout is named %q", name)
	}
	return c.Layouts[i]
}

// decryptPuzzle undoes [imageCipher.encryptPuzzle], and answers an empty header,
// which an image that is whole has, as it is.
func decryptPuzzle(t *testing.T, cipher *imageCipher, header, keyID string) string {
	t.Helper()
	encrypted, err := base64.RawURLEncoding.DecodeString(header)
	if err != nil {
		t.Fatalf("%s = %q: %v", imagePuzzleHeader, header, err)
	}
	// Encrypting it once more takes the encryption off.
	again, err := cipher.encryptPuzzle(string(encrypted), keyID)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := base64.RawURLEncoding.DecodeString(again)
	if err != nil {
		t.Fatal(err)
	}
	return string(plain)
}

// puzzle is what the service answers of the layout, worked out from where its
// tiles are.
func (l puzzleLayout) puzzle() *publiraimagev1.Puzzle {
	const bleed = 8
	puzzle := &publiraimagev1.Puzzle{Version: imageprocessor.PuzzleVersion, Width: uint32(l.Width), Height: uint32(l.Height), Bleed: bleed}
	// Only the last tile of a row or of a column is cut off, so another is whole
	// unless there is one alone, which a tile of the smallest size holds.
	tile := 16
	for _, t := range l.Tiles {
		tile = max(tile, t.Width, t.Height)
	}
	side := tile + 2*bleed
	puzzle.Tile, puzzle.Columns = uint32(tile), uint32(l.AtlasWidth/side)
	for _, t := range l.Tiles {
		puzzle.Slots = append(puzzle.Slots, uint32((t.AtlasY-bleed)/side*(l.AtlasWidth/side)+(t.AtlasX-bleed)/side))
	}
	return puzzle
}

// composePage puts a page together of its atlas as a client does, by the header
// alone.
func composePage(t *testing.T, header string, atlas image.Image) image.Image {
	t.Helper()
	var w, h, tile, bleed, columns int
	fields, list, _ := strings.Cut(header, ";slots=")
	if _, err := fmt.Sscanf(fields, "v1;w=%d;h=%d;tile=%d;bleed=%d;columns=%d", &w, &h, &tile, &bleed, &columns); err != nil {
		t.Fatalf("%s = %q: %v", imagePuzzleHeader, header, err)
	}
	var slots []int
	if err := json.Unmarshal([]byte("["+list+"]"), &slots); err != nil {
		t.Fatalf("%s = %q: %v", imagePuzzleHeader, header, err)
	}
	side, across := tile+2*bleed, (w+tile-1)/tile
	if size := atlas.Bounds().Size(); size != image.Pt(columns*side, (len(slots)+columns-1)/columns*side) {
		t.Fatalf("the atlas of %q is %v", header, size)
	}
	page := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			slot := slots[y/tile*across+x/tile]
			page.Set(x, y, atlas.At(slot%columns*side+bleed+x%tile, slot/columns*side+bleed+y%tile))
		}
	}
	return page
}

func decodeImage(t *testing.T, data []byte) image.Image {
	t.Helper()
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode %d bytes: %v", len(data), err)
	}
	return decoded
}

// servePage serves a page of a tenant that has them delivered as puzzles.
func servePage(h *Handler, image storedImage, query, accept string, cipher *imageCipher) *httptest.ResponseRecorder {
	return servePageAs(h, image, query, accept, cipher, true)
}

func servePageAs(h *Handler, image storedImage, query, accept string, cipher *imageCipher, puzzle bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/images/episodes/x"+query, nil)
	req.Header.Set("Accept", accept)
	rec := httptest.NewRecorder()
	h.serveRendition(rec, req, false, image, publicImageCacheControl, cipher, puzzle)
	return rec
}

// puzzling answers every request for a puzzle with one, and every other whole.
func puzzling(puzzle *publiraimagev1.Puzzle) *stubProcessor {
	return &stubProcessor{
		convert: func(_ context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
			if req.GetPuzzle() == nil {
				return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: formatWebP}, nil
			}
			return &publiraimagev1.ConvertImageResponse{Image: []byte("atlas"), ContentType: formatWebP, Puzzle: puzzle}, nil
		},
		master: func(_ context.Context, req *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error) {
			if req.GetPuzzle() == nil {
				return &publiraimagev1.ConvertMasterResponse{Image: []byte("hdr rendition"), ContentType: formatAVIF}, nil
			}
			return &publiraimagev1.ConvertMasterResponse{Image: []byte("hdr atlas"), ContentType: formatAVIF, Puzzle: puzzle}, nil
		},
	}
}

func TestThePuzzleHeaderIsTheOneOfTheContract(t *testing.T) {
	for _, layout := range readPuzzleContract(t).Layouts {
		processor := puzzling(layout.puzzle())
		h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
		rec := servePage(h, masteredImage(), "?puzzle=1", browserAccept, nil)
		if got := rec.Header().Get(imagePuzzleHeader); got != layout.Header {
			t.Errorf("%s: %s = %q, want %q", layout.Name, imagePuzzleHeader, got, layout.Header)
		}
	}
}

func TestTheEncryptedPuzzleHeaderIsTheOneOfTheContract(t *testing.T) {
	contract := readPuzzleContract(t)
	if len(contract.Encrypted) == 0 {
		t.Fatal("the contract has no encrypted header")
	}
	for _, encrypted := range contract.Encrypted {
		cipher := imageCipher{rawToken: encrypted.Token, subject: encrypted.Subject}
		got, err := cipher.encryptPuzzle(contract.layout(t, encrypted.Layout).Header, encrypted.KeyID)
		if err != nil || got != encrypted.Header {
			t.Errorf("%s: header = %q, error = %v, want %q", encrypted.Name, got, err, encrypted.Header)
		}
	}
}

// Under one key, whoever guesses the text of a puzzle would read the start of its
// image as well.
func TestThePuzzleIsNotEncryptedWithTheKeyOfItsImage(t *testing.T) {
	text := readPuzzleContract(t).layoutOfImages(t).Header
	for _, cipher := range []imageCipher{
		{rawToken: "token", subject: "reader"},
		{rawToken: "token", subject: "reader", aes: true},
	} {
		encrypted, err := cipher.encryptPuzzle(text, "key")
		if err != nil {
			t.Fatal(err)
		}
		asImage, err := cipher.encryptImage([]byte(text), "key")
		if err != nil {
			t.Fatal(err)
		}
		if encrypted == base64.RawURLEncoding.EncodeToString(asImage) {
			t.Errorf("%s: the puzzle and the image are encrypted with one key", cipher.algorithm())
		}
	}
}

// How a seed shuffles the tiles is no secret, so a response that names the seed
// tells the order of the tiles however well its puzzle is encrypted.
func TestAnEncryptedPageDoesNotTellTheOrderOfItsTiles(t *testing.T) {
	layout := readPuzzleContract(t).layoutOfImages(t)
	processor := puzzling(layout.puzzle())
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	var headers []http.Header
	for _, query := range []string{"?w=400", "?w=400&hdr=1"} {
		headers = append(headers, servePage(h, masteredImage(), query, browserAccept, cipher).Header())
	}
	seeds := []uint64{
		processor.received()[0].GetPuzzle().GetSeed(),
		processor.receivedMasters()[0].GetPuzzle().GetSeed(),
	}
	_, slots, _ := strings.Cut(layout.Header, "slots=")
	for i, header := range headers {
		for name, values := range header {
			for _, value := range values {
				if strings.Contains(value, slots) || strings.Contains(value, fmt.Sprintf("%016x", seeds[i])) {
					t.Errorf("%s = %q tells the order of the tiles", name, value)
				}
			}
		}
	}
}

// Whatever a client gets, the header is that of the body it comes with, and the
// body without its encryption is the atlas alone.
func TestAPuzzleIsDeliveredWithItsAtlas(t *testing.T) {
	layout := readPuzzleContract(t).layoutOfImages(t)
	processor := puzzling(layout.puzzle())
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	keyIDs := map[string]bool{}
	for _, status := range []string{"miss", "hit"} {
		for _, want := range []struct {
			query, body, contentType string
			shuffled                 bool
		}{
			{"?w=400", "rendition", formatWebP, false},
			{"?w=400&hdr=1", "hdr rendition", formatAVIF, false},
			{"?w=400", "atlas", formatWebP, true},
			{"?w=400&hdr=1", "hdr atlas", formatAVIF, true},
		} {
			query, header := want.query, ""
			if want.shuffled {
				header = layout.Header
			}
			rec := servePageAs(h, masteredImage(), query, browserAccept, cipher, want.shuffled)
			keyID := rec.Header().Get(imageKeyIDHeader)
			plain, err := cipher.xor(rec.Body.Bytes(), keyID)
			if err != nil {
				t.Fatal(err)
			}
			if rec.Code != http.StatusOK || string(plain) != want.body {
				t.Fatalf("%s: status = %d, body = %q, want %q", query, rec.Code, plain, want.body)
			}
			if got := decryptPuzzle(t, cipher, rec.Header().Get(imagePuzzleHeader), keyID); got != header {
				t.Errorf("%s: %s = %q, want %q", query, imagePuzzleHeader, got, header)
			}
			for name, value := range map[string]string{
				imageContentTypeHeader: want.contentType,
				imageEncryptionHeader:  xorEncryption,
				imageCacheHeader:       status,
				"Content-Type":         "application/octet-stream",
				"Cache-Control":        publicImageCacheControl,
				"Vary":                 "Accept",
			} {
				if got := rec.Header().Get(name); got != value {
					t.Errorf("%s: %s = %q, want %q", query, name, got, value)
				}
			}
			keyIDs[keyID] = true
		}
	}
	if len(keyIDs) != 4 {
		t.Errorf("four renditions have %d key ids", len(keyIDs))
	}
	if converted, masters := len(processor.received()), len(processor.receivedMasters()); converted != 2 || masters != 2 {
		t.Errorf("originals converted = %d, masters = %d, want 2 each", converted, masters)
	}
}

func TestAnAtlasIsMadeAgainAsItWas(t *testing.T) {
	seeds := map[uint64]bool{}
	for range 2 {
		processor := puzzling(answeredPuzzle())
		h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
		for _, query := range []string{"?puzzle=1&w=400", "?puzzle=1&w=300", "?puzzle=1&w=400&hdr=1"} {
			servePage(h, masteredImage(), query, browserAccept, nil)
		}
		for _, req := range processor.received() {
			seeds[req.GetPuzzle().GetSeed()] = true
		}
		for _, req := range processor.receivedMasters() {
			seeds[req.GetPuzzle().GetSeed()] = true
		}
	}
	if len(seeds) != 3 {
		t.Errorf("three renditions have %d orders of tiles between them, want one each", len(seeds))
	}
}

func answeredPuzzle() *publiraimagev1.Puzzle {
	return &publiraimagev1.Puzzle{Version: 1, Width: 40, Height: 20, Tile: 16, Bleed: 8, Columns: 3, Slots: []uint32{1, 2, 3, 4, 5, 0}}
}

// What the query says of a puzzle decides neither what is delivered nor which
// entry of the cache it is.
func TestTheQueryDoesNotDecideWhetherAPageIsAPuzzle(t *testing.T) {
	for shuffled, body := range map[bool]string{false: "rendition", true: "atlas"} {
		processor := puzzling(answeredPuzzle())
		h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
		for i, query := range []string{"", "?puzzle=1", "?puzzle=", "?puzzle=0", "?puzzle=2", "?puzzle=true", "?puzzle=2&puzzle=1"} {
			rec := servePageAs(h, masteredImage(), query, browserAccept, nil, shuffled)
			if rec.Body.String() != body || (rec.Header().Get(imagePuzzleHeader) != "") != shuffled {
				t.Errorf("shuffled = %v, %q: body = %q, puzzle = %q", shuffled, query, rec.Body.String(), rec.Header().Get(imagePuzzleHeader))
			}
			if got := rec.Header().Get(imageCacheHeader); i > 0 && got != "hit" {
				t.Errorf("shuffled = %v, %q: %s = %q, want hit", shuffled, query, imageCacheHeader, got)
			}
		}
	}
}

// Whole, an original in a format every client shows is delivered as it is stored
// where nothing smaller was asked for.
func TestAPuzzleIsMadeOfAPageAtItsOwnSize(t *testing.T) {
	for _, tc := range []struct {
		contentType, accept string
		format              publiraimagev1.OutputFormat
	}{
		{formatJPEG, "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG},
		{formatPNG, "*/*", publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG},
		{formatWebP, formatWebP, publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP},
		{formatAVIF, formatAVIF, publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF},
	} {
		processor := puzzling(answeredPuzzle())
		h, store := newMasterHandler(processor.start(t), &syncBuffer{})
		store.objects[masterVariantKey] = storedObject{data: []byte("page"), contentType: tc.contentType}
		// The type is known to the row, or to the object store alone.
		for _, row := range []string{tc.contentType, ""} {
			rec := servePage(h, storedImage{ObjectKey: masterVariantKey, ContentType: row}, "?puzzle=1", tc.accept, nil)
			if rec.Body.String() != "atlas" || rec.Header().Get(imagePuzzleHeader) == "" {
				t.Errorf("%s as %q: body = %q, puzzle = %q", tc.contentType, row, rec.Body.String(), rec.Header().Get(imagePuzzleHeader))
			}
		}
		for _, req := range processor.received() {
			if req.GetFormat() != tc.format || req.GetPuzzle() == nil {
				t.Errorf("%s: the service was asked for %v, puzzle %v", tc.contentType, req.GetFormat(), req.GetPuzzle())
			}
		}
	}
}

func refusal(code connect.Code, reason string) error {
	return rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
}

// An image no atlas is made of leaves as it does while pages are whole, encrypted
// and without the header.
func TestAPageNoAtlasIsMadeOfLeavesProtected(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		body string
		// puzzled is how many puzzles the service is asked for.
		puzzled int
	}{
		{"past a limit at every size", refusal(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), "rendition", 3},
		{"malformed", refusal(connect.CodeInvalidArgument, "MALFORMED_IMAGE"), "rendition", 2},
		{"an animation", refusal(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), "page", 1},
		{"colors no rendition holds", refusal(connect.CodeInvalidArgument, "DELIVER_AS_STORED"), "rendition", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := puzzling(nil)
			whole := processor.convert
			processor.convert = func(ctx context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				if req.GetPuzzle() != nil {
					return nil, tc.err
				}
				return whole(ctx, req)
			}
			h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
			store.objects[processedKey] = storedObject{data: []byte("page"), contentType: formatPNG}
			cipher := &imageCipher{rawToken: "token", subject: "reader"}
			rec := servePage(h, storedImage{ObjectKey: processedKey, ContentType: formatPNG, Width: 800, Height: 600}, "?puzzle=1", "image/avif,image/webp", cipher)
			plain, err := cipher.xor(rec.Body.Bytes(), rec.Header().Get(imageKeyIDHeader))
			if err != nil {
				t.Fatal(err)
			}
			if rec.Code != http.StatusOK || string(plain) != tc.body {
				t.Fatalf("status = %d, body = %q, want %q", rec.Code, plain, tc.body)
			}
			if got := rec.Header().Get(imagePuzzleHeader); got != "" {
				t.Errorf("%s = %q on a page that is whole", imagePuzzleHeader, got)
			}
			if got := rec.Header().Get("Cache-Control"); got != publicImageCacheControl {
				t.Errorf("Cache-Control = %q, want %q", got, publicImageCacheControl)
			}
			if got := puzzlesAskedFor(processor); got != tc.puzzled {
				t.Errorf("puzzles asked for = %d, want %d", got, tc.puzzled)
			}
		})
	}
}

func puzzlesAskedFor(processor *stubProcessor) int {
	puzzled := 0
	for _, req := range processor.received() {
		if req.GetPuzzle() != nil {
			puzzled++
		}
	}
	return puzzled
}

// The page whole must not be what a client gets by asking for a format, a size, or
// a quality that no atlas of the page is made in.
func TestNoRequestIsRefusedItsWayToThePageWhole(t *testing.T) {
	const pixels = 6000 * 6600
	for _, tc := range []struct {
		name, contentType, query, accept string
		refuses                          func(*publiraimagev1.ConvertImageRequest) error
	}{
		{
			"an AVIF with transparency", formatPNG, "", formatAVIF,
			func(req *publiraimagev1.ConvertImageRequest) error {
				if req.GetFormat() == publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF {
					return refusal(connect.CodeInvalidArgument, "UNSUPPORTED_CONVERSION")
				}
				return nil
			},
		},
		{
			"an AVIF of an AVIF in HDR", formatAVIF, "", "image/avif,image/webp",
			func(req *publiraimagev1.ConvertImageRequest) error {
				if req.GetFormat() == publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF {
					return refusal(connect.CodeInvalidArgument, "DELIVER_AS_STORED")
				}
				return nil
			},
		},
		{
			"a JPEG of one in CMYK", formatJPEG, "?w=400", "*/*",
			func(req *publiraimagev1.ConvertImageRequest) error {
				if req.GetFormat() == publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG {
					return refusal(connect.CodeInvalidArgument, "DELIVER_AS_STORED")
				}
				return nil
			},
		},
		{
			"an atlas of too many pixels", formatJPEG, "", browserAccept,
			func(req *publiraimagev1.ConvertImageRequest) error {
				if width, height := int(req.GetWidth()), int(req.GetHeight()); width == 0 || width*height > maxFallbackPixels {
					return refusal(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE")
				}
				return nil
			},
		},
		{
			"an atlas of too many bytes", formatJPEG, "?w=400&q=100", browserAccept,
			func(req *publiraimagev1.ConvertImageRequest) error {
				if req.GetQuality() == 100 {
					return refusal(connect.CodeResourceExhausted, "OUTPUT_TOO_LARGE")
				}
				return nil
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := puzzling(answeredPuzzle())
			answer := processor.convert
			processor.convert = func(ctx context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				if err := tc.refuses(req); err != nil {
					return nil, err
				}
				return answer(ctx, req)
			}
			h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
			store.objects[processedKey] = storedObject{data: []byte("page"), contentType: tc.contentType}
			image := storedImage{ObjectKey: processedKey, ContentType: tc.contentType, Width: 6000, Height: pixels / 6000}
			for range 2 {
				rec := servePage(h, image, tc.query, tc.accept, nil)
				if rec.Code != http.StatusOK || rec.Body.String() != "atlas" || rec.Header().Get(imagePuzzleHeader) == "" {
					t.Fatalf("status = %d, body = %q, puzzle = %q", rec.Code, rec.Body.String(), rec.Header().Get(imagePuzzleHeader))
				}
				if got := rec.Header().Get("Cache-Control"); got != publicImageCacheControl {
					t.Errorf("Cache-Control = %q, want %q", got, publicImageCacheControl)
				}
			}
			for _, req := range processor.received() {
				if req.GetPuzzle() == nil {
					t.Error("the service was asked for the page whole")
				}
			}
		})
	}
}

func TestASmallerPuzzleKeepsTheShapeOfThePage(t *testing.T) {
	for _, tc := range []struct {
		width, height int32
		query         string
		w, h          int
	}{
		{6000, 6000, "", 4000, 4000},
		{6000, 6000, "?w=300&q=90", 300, 300},
		{800, 40000, "", 565, 28284},
		{800, 1200, "", 800, 1200},
	} {
		asked := httptest.NewRequest(http.MethodGet, "/images/episodes/x"+tc.query, nil)
		q := smallerPuzzle(asked, storedImage{Width: tc.width, Height: tc.height}).URL.Query()
		if w, h := restatedInt(q, "w"), restatedInt(q, "h"); w != tc.w || h != tc.h || q.Has("q") {
			t.Errorf("%dx%d%s: %v, want %dx%d", tc.width, tc.height, tc.query, q, tc.w, tc.h)
		}
	}
}

// A failure that says nothing about the image must not hand out the page whole.
func TestAPuzzleThatFailsIsAnError(t *testing.T) {
	whole := func(*publiraimagev1.Puzzle) (*publiraimagev1.ConvertImageResponse, error) {
		return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: formatWebP}, nil
	}
	for name, answer := range map[string]func(*publiraimagev1.Puzzle) (*publiraimagev1.ConvertImageResponse, error){
		"an overloaded service": func(*publiraimagev1.Puzzle) (*publiraimagev1.ConvertImageResponse, error) {
			return nil, refusal(connect.CodeUnavailable, "OVERLOADED")
		},
		"a failing service": func(*publiraimagev1.Puzzle) (*publiraimagev1.ConvertImageResponse, error) {
			return nil, connect.NewError(connect.CodeInternal, "failed")
		},
		"a puzzle that cannot be composed": func(*publiraimagev1.Puzzle) (*publiraimagev1.ConvertImageResponse, error) {
			return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: formatWebP, Puzzle: &publiraimagev1.Puzzle{Version: 1}}, nil
		},
		"a service that knows no puzzle": whole,
	} {
		t.Run(name, func(t *testing.T) {
			failing := true
			processor := puzzling(answeredPuzzle())
			working, workingMaster := processor.convert, processor.master
			processor.convert = func(ctx context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				if failing {
					return answer(nil)
				}
				return working(ctx, req)
			}
			processor.master = func(ctx context.Context, req *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error) {
				if failing {
					made, err := answer(nil)
					return &publiraimagev1.ConvertMasterResponse{Image: made.GetImage(), ContentType: made.GetContentType(), Puzzle: made.GetPuzzle()}, err
				}
				return workingMaster(ctx, req)
			}
			h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
			for _, query := range []string{"?puzzle=1", "?puzzle=1&hdr=1", ""} {
				rec := servePage(h, masteredImage(), query, browserAccept, &imageCipher{rawToken: "token", subject: "reader"})
				if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Cache-Control") != noStore || rec.Header().Get(imagePuzzleHeader) != "" {
					t.Errorf("%q: status = %d, Cache-Control = %q, body = %q", query, rec.Code, rec.Header().Get("Cache-Control"), rec.Body.String())
				}
			}
			// The failure is over with the next request.
			failing = false
			if rec := servePage(h, masteredImage(), "?puzzle=1", browserAccept, nil); rec.Body.String() != "atlas" {
				t.Errorf("after the failure: status = %d, body = %q", rec.Code, rec.Body.String())
			}
		})
	}
	t.Run("an unreachable service", func(t *testing.T) {
		h, _ := newMasterHandler("http://127.0.0.1:1", &syncBuffer{})
		if rec := servePage(h, masteredImage(), "?puzzle=1", browserAccept, nil); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Cache-Control") != noStore {
			t.Errorf("status = %d, Cache-Control = %q", rec.Code, rec.Header().Get("Cache-Control"))
		}
	})
}

// The setting decides what every host delivers of the page of an episode, to
// whoever may read it, and of no other image. A URL that is not the one the APIs
// hand out under the setting is answered the same, and kept by no cache.
func TestTheSettingDecidesWhetherAPageIsAPuzzle(t *testing.T) {
	tenantID, mediaID := uuid.New(), uuid.New()
	episodeID, userID := uuid.New(), uuid.New()
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))
	free := stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID: mediaID, EpisodeID: episodeID, ObjectKey: processedKey, ContentType: formatJPEG, IsPublished: true, HasPublicAccess: true,
		},
		userErr: sql.ErrNoRows,
	}
	withKey := func(q stubTenantQueries) stubTenantQueries {
		q.public.ObjectKey, q.userAccess.ObjectKey, q.adminImage.ObjectKey = processedKey, processedKey, processedKey
		return q
	}
	granted := withKey(paidEpisodeQueries(mediaID, episodeID, userID, 1))
	refused := granted
	refused.userAccess.HasAccess = false
	staff := withKey(unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 1, tenantID, []string{auth.RoleTenantAdmin}))
	readerToken, _, err := tokens.IssueMediaToken(granted.user.PublicID, tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	staffToken, _, err := tokens.IssueAdminMediaToken("admin-public-id", tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}

	page := "/images/episodes/" + mediaID.String()
	const private = "private, max-age=60"
	for _, tc := range []struct {
		name, path, token string
		queries           stubTenantQueries
		resolver          stubResolver
		status            int
		encrypted         bool
		cacheControl      string
		// whole is an image the setting is not about.
		whole bool
	}{
		{"free page", page, "", free, stubResolver{}, http.StatusOK, true, publicImageCacheControl, false},
		{"free page on the image host", page, "", free, stubResolver{images: true}, http.StatusOK, true, publicImageCacheControl, false},
		{"unlocked page", page, readerToken, granted, stubResolver{}, http.StatusOK, true, private, false},
		{"unlocked page on the image host", page, readerToken, granted, stubResolver{images: true}, http.StatusOK, true, private, false},
		{"page in the console", page, staffToken, staff, stubResolver{console: true}, http.StatusOK, false, private, false},
		{"locked page", page, readerToken, refused, stubResolver{}, http.StatusForbidden, false, noStore, false},
		{"locked page without a credential", page, "", granted, stubResolver{}, http.StatusForbidden, false, noStore, false},
		{"icon of a creator", "/images/creators/" + mediaID.String(), "", stubTenantQueries{
			creator:    dbmodels.GetCreatorImageByIDForTenantRow{ObjectKey: processedKey, ContentType: formatJPEG},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}, stubResolver{}, http.StatusOK, false, publicImageCacheControl, true},
	} {
		for _, shuffled := range []bool{false, true} {
			for _, asks := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/shuffled=%v/asks=%v", tc.name, shuffled, asks), func(t *testing.T) {
					q := url.Values{}
					if asks {
						q.Set("puzzle", "1")
					}
					if tc.token != "" {
						q.Set("t", tc.token)
					}
					processor := puzzling(answeredPuzzle())
					store := &countingStore{objects: map[string]storedObject{processedKey: {data: testJPEG(), contentType: formatJPEG}}}
					resolver, queries := tc.resolver, tc.queries
					resolver.tenant = dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}
					queries.shuffled = shuffled
					srv := newTestServerWithProcessor(t, resolver, stubFactory{q: queries}, store, nil, processor.start(t))
					rec := getImageAccepting(srv, tc.path+"?"+q.Encode(), browserAccept)
					if rec.Code != tc.status {
						t.Fatalf("status = %d, body = %q, want %d", rec.Code, rec.Body.String(), tc.status)
					}
					if got, want := rec.Header().Get(imagePuzzleHeader) != "", shuffled && !tc.whole && tc.status == http.StatusOK; got != want {
						t.Errorf("a puzzle was delivered = %v, want %v", got, want)
					}
					if got := rec.Header().Get(imageEncryptionHeader) != ""; got != tc.encrypted {
						t.Errorf("the body is encrypted = %v, want %v", got, tc.encrypted)
					}
					cacheControl := tc.cacheControl
					if asks != shuffled && !tc.whole {
						cacheControl = noStore
					}
					if got := rec.Header().Get("Cache-Control"); tc.status == http.StatusOK && got != cacheControl {
						t.Errorf("Cache-Control = %q, want %q", got, cacheControl)
					}
					if tc.status != http.StatusOK && (store.getCount() != 0 || len(processor.received()) != 0) {
						t.Error("a page its reader may not open was read")
					}
				})
			}
		}
	}
}

// Without the service nothing makes an atlas, so a tenant that has its pages
// shuffled from before gets them whole, and the operator is told.
func TestAPageStaysWholeWithoutTheImageProcessingService(t *testing.T) {
	tenantID, mediaID := uuid.New(), uuid.New()
	for shuffled, warnings := range map[bool]int{false: 0, true: 1} {
		logs := &syncBuffer{}
		store := &countingStore{objects: map[string]storedObject{processedKey: {data: testJPEG(), contentType: formatJPEG}}}
		srv := newTestServerWithProcessor(t,
			stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}},
			stubFactory{q: stubTenantQueries{
				public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
					ID: mediaID, ObjectKey: processedKey, ContentType: formatJPEG, IsPublished: true, HasPublicAccess: true,
				},
				userErr:  sql.ErrNoRows,
				shuffled: shuffled,
			}}, store, slog.New(slog.NewTextHandler(logs, nil)), "")
		for query, cacheControl := range map[string]string{"": publicImageCacheControl, "?puzzle=1": noStore} {
			rec := getImageAccepting(srv, "/images/episodes/"+mediaID.String()+query, browserAccept)
			if rec.Code != http.StatusOK || rec.Body.Len() != len(testJPEG()) || rec.Header().Get(imagePuzzleHeader) != "" {
				t.Errorf("shuffled = %v, %q: status = %d with %d bytes, puzzle = %q", shuffled, query, rec.Code, rec.Body.Len(), rec.Header().Get(imagePuzzleHeader))
			}
			if got := rec.Header().Get("Cache-Control"); got != cacheControl {
				t.Errorf("shuffled = %v, %q: Cache-Control = %q, want %q", shuffled, query, got, cacheControl)
			}
		}
		if got := strings.Count(logs.String(), "level=WARN"); got != warnings {
			t.Errorf("shuffled = %v: warnings = %d, want %d: %s", shuffled, got, warnings, logs.String())
		}
	}
}

func TestAPageIsNotDeliveredWithoutItsSetting(t *testing.T) {
	mediaID := uuid.New()
	store := &countingStore{objects: map[string]storedObject{processedKey: {data: testJPEG(), contentType: formatJPEG}}}
	srv := newTestServerWithProcessor(t,
		stubResolver{tenant: dbmodels.Tenant{ID: uuid.New(), Domain: "example.test", Timezone: "UTC"}},
		stubFactory{q: stubTenantQueries{
			public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
				ID: mediaID, ObjectKey: processedKey, ContentType: formatJPEG, IsPublished: true, HasPublicAccess: true,
			},
			userErr:     sql.ErrNoRows,
			shuffledErr: errors.New("the settings cannot be read"),
		}}, store, nil, puzzling(answeredPuzzle()).start(t))
	if rec := getImageAccepting(srv, "/images/episodes/"+mediaID.String(), browserAccept); rec.Code != http.StatusInternalServerError || store.getCount() != 0 {
		t.Errorf("status = %d with %d objects read, want 500 with none", rec.Code, store.getCount())
	}
}

func TestTheAtlasOfTheContractIsComposedByItsHeader(t *testing.T) {
	contract := readPuzzleContract(t)
	atlas := decodeImage(t, readFixture(t, "puzzle/"+contract.Images.Atlas))
	page := decodeImage(t, readFixture(t, "puzzle/"+contract.Images.Page))
	assertSamePixels(t, composePage(t, contract.layoutOfImages(t).Header, atlas), page)
}

// What a tenant site delivers is composed into the page by its header, once it is
// decrypted: into the same pixels where nothing is lost, and into what the page
// looks like whole where something is.
func TestImageProcessorMakesAPuzzleOfAPage(t *testing.T) {
	h, store := newProcessingHandler(imageprocessortest.Start(t), &syncBuffer{})
	h.processorTimeout = imageprocessor.RequestTimeout
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	deliver := func(query, accept, contentType string, puzzle bool) (string, image.Image) {
		rec := servePageAs(h, storedImage{ObjectKey: processedKey, ContentType: contentType}, query, accept, cipher, puzzle)
		keyID := rec.Header().Get(imageKeyIDHeader)
		plain, err := cipher.xor(rec.Body.Bytes(), keyID)
		if err != nil {
			t.Fatal(err)
		}
		return decryptPuzzle(t, cipher, rec.Header().Get(imagePuzzleHeader), keyID), decodeImage(t, plain)
	}

	page := readFixture(t, "puzzle/"+readPuzzleContract(t).Images.Page)
	store.objects[processedKey] = storedObject{data: page, contentType: formatPNG}
	header, atlas := deliver("", "*/*", formatPNG, true)
	assertSamePixels(t, composePage(t, header, atlas), decodeImage(t, page))

	store.objects[processedKey] = storedObject{data: readFixture(t, "originals/photo.jpg"), contentType: formatJPEG}
	for _, accept := range []string{"*/*", formatWebP} {
		header, atlas := deliver("?w=200&q=95", accept, formatJPEG, true)
		noHeader, whole := deliver("?w=200&q=95", accept, formatJPEG, false)
		if noHeader != "" {
			t.Fatalf("%s: %s = %q on a page that is whole", accept, imagePuzzleHeader, noHeader)
		}
		got := composePage(t, header, atlas)
		if got.Bounds().Size() != whole.Bounds().Size() {
			t.Fatalf("%s: size = %v, want %v", accept, got.Bounds(), whole.Bounds())
		}
		if difference := meanDifference(got, whole); difference > 3 {
			t.Errorf("%s: mean difference from the page whole = %.2f", accept, difference)
		}
	}
}

func assertSamePixels(t *testing.T, got, want image.Image) {
	t.Helper()
	if got.Bounds() != want.Bounds() {
		t.Fatalf("size = %v, want %v", got.Bounds(), want.Bounds())
	}
	for y := range want.Bounds().Dy() {
		for x := range want.Bounds().Dx() {
			if a, b := color.NRGBAModel.Convert(got.At(x, y)), color.NRGBAModel.Convert(want.At(x, y)); a != b {
				t.Fatalf("(%d, %d) = %v, want %v", x, y, a, b)
			}
		}
	}
}
