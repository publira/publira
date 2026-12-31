package imageserver

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"net/http"
	"net/http/httptest"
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
	Invalid []struct{ Reason, Header string }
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
	i := slices.IndexFunc(c.Layouts, func(l puzzleLayout) bool { return l.Name == c.Images.Layout })
	if i < 0 {
		t.Fatalf("no layout is named %q", c.Images.Layout)
	}
	return c.Layouts[i]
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

func servePage(h *Handler, image storedImage, query, accept string, cipher *imageCipher) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/images/episodes/x"+query, nil)
	req.Header.Set("Accept", accept)
	rec := httptest.NewRecorder()
	h.serveRendition(rec, req, false, image, publicImageCacheControl, cipher, asksForPuzzle(req))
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

// Whatever a client gets, the header is that of the body it comes with, and the
// body without its encryption is the atlas alone.
func TestAPuzzleIsDeliveredWithItsAtlas(t *testing.T) {
	layout := readPuzzleContract(t).layoutOfImages(t)
	processor := puzzling(layout.puzzle())
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	keyIDs := map[string]bool{}
	for _, status := range []string{"miss", "hit"} {
		for query, want := range map[string]struct{ body, contentType, puzzle string }{
			"?w=400":                {"rendition", formatWebP, ""},
			"?w=400&hdr=1":          {"hdr rendition", formatAVIF, ""},
			"?w=400&puzzle=1":       {"atlas", formatWebP, layout.Header},
			"?w=400&hdr=1&puzzle=1": {"hdr atlas", formatAVIF, layout.Header},
		} {
			rec := servePage(h, masteredImage(), query, browserAccept, cipher)
			keyID := rec.Header().Get(imageKeyIDHeader)
			plain, err := cipher.xor(rec.Body.Bytes(), keyID)
			if err != nil {
				t.Fatal(err)
			}
			if rec.Code != http.StatusOK || string(plain) != want.body {
				t.Fatalf("%s: status = %d, body = %q, want %q", query, rec.Code, plain, want.body)
			}
			for name, value := range map[string]string{
				imagePuzzleHeader:      want.puzzle,
				imageContentTypeHeader: want.contentType,
				imageEncryptionHeader:  imageEncryptionAlgorithm,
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

func TestAPageStaysWholeForAClientThatDoesNotAsk(t *testing.T) {
	for _, query := range []string{"", "?puzzle=", "?puzzle=0", "?puzzle=2", "?puzzle=true"} {
		processor := puzzling(answeredPuzzle())
		h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
		rec := servePage(h, masteredImage(), query, browserAccept, nil)
		if rec.Body.String() != "rendition" || rec.Header().Get(imagePuzzleHeader) != "" {
			t.Errorf("%q: body = %q, puzzle = %q", query, rec.Body.String(), rec.Header().Get(imagePuzzleHeader))
		}
		// Nor does the parameter split the entry of the page.
		if got := servePage(h, masteredImage(), "", browserAccept, nil).Header().Get(imageCacheHeader); got != "hit" {
			t.Errorf("%q: %s of the page = %q, want hit", query, imageCacheHeader, got)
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

// Without a puzzle to deliver, the page leaves as it does for a client that asks
// for none, encrypted and without the header.
func TestAPuzzleThatIsNotMadeLeavesThePageProtected(t *testing.T) {
	refusal := func(code connect.Code, reason string) error {
		return rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
	}
	for _, tc := range []struct {
		name         string
		err          error
		body         string
		cacheControl string
		// puzzled is how many puzzles the service is asked for.
		puzzled int
	}{
		{"an atlas past a limit", refusal(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), "rendition", publicImageCacheControl, 2},
		{"a format it is not made in", refusal(connect.CodeInvalidArgument, "UNSUPPORTED_CONVERSION"), "rendition", publicImageCacheControl, 2},
		{"an animation", refusal(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), "page", publicImageCacheControl, 1},
		{"colors no rendition holds", refusal(connect.CodeInvalidArgument, "DELIVER_AS_STORED"), "page", publicImageCacheControl, 1},
		{"an overloaded service", refusal(connect.CodeUnavailable, "OVERLOADED"), "page", noStore, 1},
		{"a puzzle that cannot be composed", nil, "page", noStore, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := &stubProcessor{}
			processor.convert = func(_ context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				if req.GetPuzzle() != nil && tc.err != nil {
					return nil, tc.err
				}
				answer := &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: formatWebP}
				if req.GetPuzzle() != nil {
					answer.Puzzle = &publiraimagev1.Puzzle{Version: 1}
				}
				return answer, nil
			}
			h, store := newProcessingHandler(processor.start(t), &syncBuffer{})
			store.objects[processedKey] = storedObject{data: []byte("page"), contentType: formatPNG}
			cipher := &imageCipher{rawToken: "token", subject: "reader"}
			rec := servePage(h, storedImage{ObjectKey: processedKey, ContentType: formatPNG}, "?puzzle=1", browserAccept, cipher)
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
			if got := rec.Header().Get("Cache-Control"); got != tc.cacheControl {
				t.Errorf("Cache-Control = %q, want %q", got, tc.cacheControl)
			}
			puzzled := 0
			for _, req := range processor.received() {
				if req.GetPuzzle() != nil {
					puzzled++
				}
			}
			if puzzled != tc.puzzled {
				t.Errorf("puzzles asked for = %d, want %d", puzzled, tc.puzzled)
			}
		})
	}
}

// A service of the previous release reads no puzzle in the request, and answers
// with the page whole.
func TestAnOlderServiceLeavesThePageWhole(t *testing.T) {
	h, _ := newMasterHandler((&stubProcessor{}).start(t), &syncBuffer{})
	for query, body := range map[string]string{"?puzzle=1": "rendition", "?puzzle=1&hdr=1": "hdr rendition"} {
		rec := servePage(h, masteredImage(), query, browserAccept, nil)
		if rec.Code != http.StatusOK || rec.Body.String() != body || rec.Header().Get(imagePuzzleHeader) != "" {
			t.Errorf("%s: status = %d, body = %q, puzzle = %q", query, rec.Code, rec.Body.String(), rec.Header().Get(imagePuzzleHeader))
		}
	}
}

func TestAPageStaysWholeWithoutTheImageProcessingService(t *testing.T) {
	processed, _ := newMasterHandler("http://unused.test", &syncBuffer{})
	h := &Handler{public: processed.public, cache: processed.cache, logger: processed.logger, conversions: newConversionSlots()}
	rec := servePage(h, masteredImage(), "?puzzle=1", browserAccept, nil)
	if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), testJPEG()) || rec.Header().Get(imagePuzzleHeader) != "" {
		t.Fatalf("status = %d with %d bytes, puzzle = %q", rec.Code, rec.Body.Len(), rec.Header().Get(imagePuzzleHeader))
	}
}

// Only the page of an episode is cut into tiles, for whoever may read it.
func TestOnlyAPageAReaderMayOpenIsAPuzzle(t *testing.T) {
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

	page := "/images/episodes/" + mediaID.String() + "?puzzle=1"
	for _, tc := range []struct {
		name, path   string
		queries      stubTenantQueries
		console      bool
		status       int
		puzzle       bool
		encrypted    bool
		cacheControl string
	}{
		{"free page", page, free, false, http.StatusOK, true, true, publicImageCacheControl},
		{"unlocked page", page + "&t=" + readerToken, granted, false, http.StatusOK, true, true, "private, max-age=60"},
		{"page in the console", page + "&t=" + staffToken, staff, true, http.StatusOK, true, false, "private, max-age=60"},
		{"locked page", page + "&t=" + readerToken, refused, false, http.StatusForbidden, false, false, noStore},
		{"locked page without a credential", page, granted, false, http.StatusForbidden, false, false, noStore},
		{"icon of a creator", "/images/creators/" + mediaID.String() + "?puzzle=1", stubTenantQueries{
			creator:    dbmodels.GetCreatorImageByIDForTenantRow{ObjectKey: processedKey, ContentType: formatJPEG},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}, false, http.StatusOK, false, false, publicImageCacheControl},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := puzzling(answeredPuzzle())
			store := &countingStore{objects: map[string]storedObject{processedKey: {data: testJPEG(), contentType: formatJPEG}}}
			srv := newTestServerWithProcessor(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}, console: tc.console},
				stubFactory{q: tc.queries}, store, nil, processor.start(t),
			)
			rec := getImageAccepting(srv, tc.path, browserAccept)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, body = %q, want %d", rec.Code, rec.Body.String(), tc.status)
			}
			if got := rec.Header().Get(imagePuzzleHeader) != ""; got != tc.puzzle {
				t.Errorf("a puzzle was delivered = %v, want %v", got, tc.puzzle)
			}
			if got := rec.Header().Get(imageEncryptionHeader) != ""; got != tc.encrypted {
				t.Errorf("the body is encrypted = %v, want %v", got, tc.encrypted)
			}
			if got := rec.Header().Get("Cache-Control"); tc.status == http.StatusOK && got != tc.cacheControl {
				t.Errorf("Cache-Control = %q, want %q", got, tc.cacheControl)
			}
			if tc.status != http.StatusOK && (store.getCount() != 0 || len(processor.received()) != 0) {
				t.Error("a page its reader may not open was read")
			}
		})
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
	deliver := func(query, accept, contentType string) (string, image.Image) {
		rec := servePage(h, storedImage{ObjectKey: processedKey, ContentType: contentType}, query, accept, cipher)
		plain, err := cipher.xor(rec.Body.Bytes(), rec.Header().Get(imageKeyIDHeader))
		if err != nil {
			t.Fatal(err)
		}
		return rec.Header().Get(imagePuzzleHeader), decodeImage(t, plain)
	}

	page := readFixture(t, "puzzle/"+readPuzzleContract(t).Images.Page)
	store.objects[processedKey] = storedObject{data: page, contentType: formatPNG}
	header, atlas := deliver("?puzzle=1", "*/*", formatPNG)
	assertSamePixels(t, composePage(t, header, atlas), decodeImage(t, page))

	store.objects[processedKey] = storedObject{data: readFixture(t, "originals/photo.jpg"), contentType: formatJPEG}
	for _, accept := range []string{"*/*", formatWebP} {
		header, atlas := deliver("?w=200&q=95&puzzle=1", accept, formatJPEG)
		noHeader, whole := deliver("?w=200&q=95", accept, formatJPEG)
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
