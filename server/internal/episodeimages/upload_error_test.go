package episodeimages

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"math/rand/v2"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"github.com/publira/epub"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/storagetest"
)

func TestStorageUploadErrorPreservesContextErrors(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
	}{
		{name: "canceled", err: context.Canceled},
		{name: "deadline exceeded", err: context.DeadlineExceeded},
	} {
		got := storageUploadError(tc.err)
		if !errors.Is(got, tc.err) {
			t.Fatalf("%s error = %v, want %v", tc.name, got, tc.err)
		}
		if code := connect.CodeOf(got); code != connect.CodeUnknown {
			t.Fatalf("%s code = %v, want it left uncoded for connect to map", tc.name, code)
		}
	}

	// Any other failure stays uncoded too, so the handler logs it and answers
	// without its text.
	cause := errors.New("storage unavailable")
	if err := storageUploadError(cause); !errors.Is(err, cause) || connect.CodeOf(err) != connect.CodeUnknown {
		t.Fatalf("error = %v (code %v), want %v left uncoded", err, connect.CodeOf(err), cause)
	}
}

// A platform with no object store saved is a state the Platform Console
// resolves, so an upload says which state it is rather than failing as internal.
func TestStorageUploadErrorReportsMissingPlatformStorage(t *testing.T) {
	err := storageUploadError(fmt.Errorf("variant persistence failed: %w", storage.ErrNotConfigured))
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || connectErr.Code() != connect.CodeFailedPrecondition {
		t.Fatalf("error = %v, want %v", err, connect.CodeFailedPrecondition)
	}
	details := connectErr.Details()
	if len(details) != 1 {
		t.Fatalf("details = %d, want one ErrorInfo", len(details))
	}
	value, detailErr := connectproto.UnmarshalErrorDetail(details[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	info, ok := value.(*errdetails.ErrorInfo)
	if !ok || info.Reason != rpcerrors.ReasonStorageNotConfigured {
		t.Fatalf("detail = %#v, want reason %q", value, rpcerrors.ReasonStorageNotConfigured)
	}
}

// An upload carries at most MaxUploadBytes, whether as an archive or as images
// taken together, and a larger one is refused before anything is extracted.
func TestCollectInputsBoundsWhatOneUploadCarries(t *testing.T) {
	half := make([]byte, MaxUploadBytes/2)
	for _, tc := range []struct {
		name    string
		images  []*publiraadminv1.EpisodeImageUpload
		archive []byte
	}{
		{name: "archive", archive: make([]byte, MaxUploadBytes+1)},
		{name: "images", images: []*publiraadminv1.EpisodeImageUpload{{Data: half}, {Data: half}, {Data: []byte{0}}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := collectInputs(tc.images, tc.archive, "pages.zip", "application/zip", true, false)
			if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "at most") {
				t.Errorf("an upload of %d bytes: %v, want invalid_argument for its size", MaxUploadBytes+1, err)
			}
		})
	}

	inputs, err := collectInputs([]*publiraadminv1.EpisodeImageUpload{{Data: half}, {Data: half}}, nil, "", "", true, false)
	if err != nil || len(inputs) != 2 {
		t.Errorf("an upload of exactly %d bytes: %d inputs, %v, want both images", MaxUploadBytes, len(inputs), err)
	}
}

// pagePNG is a PNG header of the given size, its tail from fill.
func pagePNG(t *testing.T, size int, fill func([]byte)) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, 1, 1))
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	data := make([]byte, size)
	fill(data[copy(data, buf.Bytes()):])
	return data
}

func zipOfPages(t *testing.T, method uint16, pages ...[]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for index, page := range pages {
		entry, err := writer.CreateHeader(&zip.FileHeader{Name: fmt.Sprintf("%04d.png", index), Method: method})
		if err != nil {
			t.Fatalf("writer.CreateHeader: %v", err)
		}
		if _, err := entry.Write(page); err != nil {
			t.Fatalf("entry.Write: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("writer.Close: %v", err)
	}
	return buf.Bytes()
}

func epubOfPages(t *testing.T, pages ...[]byte) []byte {
	t.Helper()
	doc := &epub.Document{Title: "Episode", Direction: "rtl", Layout: epub.LayoutPrePaginated}
	for _, page := range pages {
		if _, _, err := doc.AddPageWithAsset(bytes.NewReader(page), int64(len(page)), "right"); err != nil {
			t.Fatalf("doc.AddPageWithAsset: %v", err)
		}
	}
	var buf bytes.Buffer
	if err := epub.Encode(&buf, doc); err != nil {
		t.Fatalf("epub.Encode: %v", err)
	}
	return buf.Bytes()
}

// A small archive of pages that are all one run of zeros is what the limit on
// the upload does not see: the pages here add up to more than the bound, in an
// archive a fraction of the size of one of them.
func TestCollectInputsRefusesAnArchiveThatUnpacksPastTheBound(t *testing.T) {
	page := pagePNG(t, imageproc.MaxUploadBytes, func([]byte) {})
	pages := make([][]byte, maxArchiveUnpackedBytes/imageproc.MaxUploadBytes+1)
	for index := range pages {
		pages[index] = page
	}

	for _, tc := range []struct {
		name     string
		archive  []byte
		filename string
	}{
		{name: "zip", archive: zipOfPages(t, zip.Deflate, pages...), filename: "pages.zip"},
		{name: "epub", archive: epubOfPages(t, pages...), filename: "pages.epub"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if len(tc.archive) >= imageproc.MaxUploadBytes {
				t.Fatalf("the archive is %d bytes, want it smaller than one of its pages", len(tc.archive))
			}
			_, err := collectInputs(nil, tc.archive, tc.filename, "", true, false)
			if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "unpacks to more than") {
				t.Errorf("collectInputs: %v, want invalid_argument for what it unpacks to", err)
			}
		})
	}
}

// Pages that do not compress reach the archive at their own size, so the
// largest archive an upload may carry unpacks to about that and stays inside.
func TestCollectInputsTakesIncompressiblePagesAtTheUploadLimit(t *testing.T) {
	source := rand.NewChaCha8([32]byte{})
	const pageCount = (MaxUploadBytes - 1<<20) / imageproc.MaxUploadBytes
	pages := make([][]byte, pageCount)
	for index := range pages {
		pages[index] = pagePNG(t, imageproc.MaxUploadBytes, func(tail []byte) { _, _ = source.Read(tail) })
	}

	for _, tc := range []struct {
		name     string
		archive  []byte
		filename string
	}{
		{name: "zip", archive: zipOfPages(t, zip.Store, pages...), filename: "pages.zip"},
		{name: "epub", archive: epubOfPages(t, pages...), filename: "pages.epub"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if len(tc.archive) > MaxUploadBytes {
				t.Fatalf("the archive is %d bytes, want it within MaxUploadBytes", len(tc.archive))
			}
			inputs, err := collectInputs(nil, tc.archive, tc.filename, "", true, false)
			if err != nil || len(inputs) != pageCount {
				t.Errorf("collectInputs: %d inputs, %v, want all %d pages", len(inputs), err, pageCount)
			}
		})
	}
}

// A refused page is answered with the file it came in, which is what tells it
// from the other pages of an upload, however they were sent.
func TestUploadNamesThePageItRefuses(t *testing.T) {
	still, animation := pageImage(t), originalFixture(t, "animation.png")
	cutOff := still[:len(still)/2]
	large := make([]byte, imageproc.MaxUploadBytes+1)
	const animated, refused = rpcerrors.ReasonImageAnimated, rpcerrors.ReasonImageRefused
	episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "EPISODE", SeriesID: uuid.New()}
	for _, tc := range []struct {
		name   string
		req    UploadRequest
		reason string
		want   string
	}{
		{"images", UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "01.png", ContentType: "image/png", Data: still},
			{Filename: "02.png", ContentType: "image/png", Data: animation},
		}}, animated, "02.png"},
		{"zip", UploadRequest{ArchiveData: zipOfPages(t, zip.Deflate, still, animation), ArchiveFilename: "pages.zip"}, animated, "0001.png"},
		{"epub", UploadRequest{ArchiveData: epubOfPages(t, still, animation), ArchiveFilename: "pages.epub"}, animated, ""},
		{"a name in another encoding", UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "\x83\x79.png", ContentType: "image/png", Data: animation},
		}}, animated, "\uFFFDy.png"},
		{"a cut off image", UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "01.png", ContentType: "image/png", Data: still},
			{Filename: "02.png", ContentType: "image/png", Data: cutOff},
		}}, refused, "02.png"},
		{"an empty image", UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{
			{Filename: "01.png", ContentType: "image/png"},
		}}, refused, "01.png"},
		{"a cut off image in a zip", UploadRequest{ArchiveData: zipOfPages(t, zip.Deflate, still, cutOff), ArchiveFilename: "pages.zip"}, refused, "0001.png"},
		{"an empty image in a zip", UploadRequest{ArchiveData: zipOfPages(t, zip.Deflate, still, nil), ArchiveFilename: "pages.zip"}, refused, "0001.png"},
		{"a too large image in a zip", UploadRequest{ArchiveData: zipOfPages(t, zip.Deflate, still, large), ArchiveFilename: "pages.zip"}, refused, "0001.png"},
		{"a cut off image in an epub", UploadRequest{ArchiveData: epubOfPages(t, still, cutOff), ArchiveFilename: "pages.epub"}, refused, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.req.SeriesID, tc.req.EpisodeID = episode.SeriesID, episode.ID
			if tc.req.ArchiveFilename == "pages.epub" {
				inputs, err := collectInputs(nil, tc.req.ArchiveData, tc.req.ArchiveFilename, "", true, false)
				if err != nil || len(inputs) != 2 {
					t.Fatalf("collectInputs: %d inputs, %v", len(inputs), err)
				}
				tc.want = inputs[1].Filename
			}
			_, _, err := Service{Queries: pageQuerier{episode: episode}, Storage: storagetest.NewMemory()}.Upload(t.Context(), tc.req)
			connectErr, ok := errors.AsType[*connect.Error](err)
			if !ok || connectErr.Code() != connect.CodeInvalidArgument || len(connectErr.Details()) != 1 {
				t.Fatalf("error = %v, want invalid_argument with one detail", err)
			}
			value, err := connectproto.UnmarshalErrorDetail(connectErr.Details()[0])
			if err != nil {
				t.Fatal(err)
			}
			info, ok := value.(*errdetails.ErrorInfo)
			if !ok || info.Reason != tc.reason || info.Metadata[rpcerrors.MetadataFilename] != tc.want {
				t.Fatalf("detail = %v, want %s of %q", value, tc.reason, tc.want)
			}
		})
	}
}

// The console refuses an upload over its own limit before it sends one, with a
// message that states the number, so the number is this one: a console over it
// would refuse nothing and leave the RPC to answer with a generic error.
func TestMaxUploadBytesIsTheConsoles(t *testing.T) {
	source, err := os.ReadFile("../../../apps/web-admin/lib/episode-pages-upload.ts")
	if err != nil {
		t.Fatalf("read the console's upload limit: %v", err)
	}
	match := regexp.MustCompile(`EPISODE_PAGES_UPLOAD_MAX_BYTES = (\d+) \* 1024 \* 1024;`).FindSubmatch(source)
	if match == nil {
		t.Fatal("the console's source states no EPISODE_PAGES_UPLOAD_MAX_BYTES in mebibytes")
	}
	mebibytes, err := strconv.Atoi(string(match[1]))
	if err != nil {
		t.Fatalf("parse %q: %v", match[1], err)
	}
	if got := mebibytes << 20; got != MaxUploadBytes {
		t.Errorf("EPISODE_PAGES_UPLOAD_MAX_BYTES is %d bytes, want MaxUploadBytes, %d", got, MaxUploadBytes)
	}
}
