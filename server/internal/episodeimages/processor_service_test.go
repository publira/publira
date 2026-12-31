package episodeimages

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"os"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/storagetest"
)

// storedRendition is what is kept of a rendition, apart from its bytes and the
// ids in its key.
type storedRendition struct {
	Label, Extension, ContentType string
	Width, Height                 int32
}

// renditionQuerier keeps the renditions of the pages written through it, in
// order.
type renditionQuerier struct {
	pageQuerier
	renditions *[]storedRendition
}

func (q renditionQuerier) CreateEpisodeImageVariant(ctx context.Context, arg dbmodels.CreateEpisodeImageVariantParams) (dbmodels.EpisodeImageVariant, error) {
	*q.renditions = append(*q.renditions, storedRendition{
		Label:       arg.Label,
		Extension:   arg.ObjectKey[strings.LastIndex(arg.ObjectKey, "."):],
		ContentType: arg.ContentType,
		Width:       arg.Width,
		Height:      arg.Height,
	})
	return q.pageQuerier.CreateEpisodeImageVariant(ctx, arg)
}

// decodingStore is a bucket that takes a rendition only as the image its
// content type names.
type decodingStore struct {
	*storagetest.Memory
	t *testing.T
}

func (s decodingStore) Upload(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	if _, format, err := image.Decode(bytes.NewReader(req.Data)); err != nil || "image/"+format != req.ContentType {
		s.t.Errorf("%s holds %q (%v), want %s", req.ObjectKey, format, err, req.ContentType)
	}
	return s.Memory.Upload(ctx, req)
}

func originalFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile("../../../crates/image-codec/fixtures/originals/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// pngStating is a PNG whose header states another size than its pixels have.
func pngStating(t *testing.T, width, height uint32) []byte {
	t.Helper()
	data := pageImage(t)
	// The signature takes 8 bytes and the length of the header 4. The header's
	// checksum covers its type and its 13 bytes, which start with the size.
	header := data[12:29]
	binary.BigEndian.PutUint32(header[4:], width)
	binary.BigEndian.PutUint32(header[8:], height)
	binary.BigEndian.PutUint32(data[29:], crc32.ChecksumIEEE(header))
	return data
}

// widePage is a page of three renditions.
func widePage(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 1000, 1500))
	for y := range 1500 {
		for x := range 1000 {
			img.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: uint8(x + y), A: 0xff})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// Every way a page reaches an episode stores the same renditions of it whether
// the service makes them or this process does.
func TestImageProcessorStoresWhatThisProcessStores(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	tenant := dbmodels.Tenant{ID: uuid.New(), PublicID: "TENANT"}
	episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "EPISODE", SeriesID: uuid.New()}
	wide, turned, still := widePage(t), originalFixture(t, "page-orientation-6.jpg"), originalFixture(t, "still.gif")

	upload := func(req UploadRequest) func(Service, *[]storedRendition) error {
		return func(s Service, renditions *[]storedRendition) error {
			req.Tenant, req.EpisodeID, req.SeriesID = tenant, episode.ID, episode.SeriesID
			s.Queries = renditionQuerier{pageQuerier{episode: episode}, renditions}
			_, _, err := s.Upload(t.Context(), req)
			return err
		}
	}
	for _, tc := range []struct {
		name  string
		pages int
		store func(Service, *[]storedRendition) error
	}{
		{"images", 4, upload(UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{
			{ContentType: "image/png", Data: wide},
			{ContentType: "image/jpeg", Data: turned},
			{ContentType: "image/gif", Data: still},
			{Data: originalFixture(t, "photo.webp")},
		}})},
		{"zip", 2, upload(UploadRequest{ArchiveData: zipOfPages(t, zip.Store, wide, wide), ArchiveFilename: "pages.zip"})},
		{"epub", 2, upload(UploadRequest{ArchiveData: epubOfPages(t, wide, wide), ArchiveFilename: "pages.epub"})},
		{"replacement", 1, func(s Service, renditions *[]storedRendition) error {
			staged, err := s.Stage(t.Context(), tenant, episode.PublicID, "image/jpeg", turned)
			if err != nil {
				return err
			}
			return staged.Insert(t.Context(), renditionQuerier{pageQuerier{}, renditions}, tenant.ID, episode.ID, 1)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got, want []storedRendition
			if err := tc.store(Service{Storage: decodingStore{storagetest.NewMemory(), t}, Processor: processor}, &got); err != nil {
				t.Fatalf("through the service: %v", err)
			}
			if err := tc.store(Service{Storage: decodingStore{storagetest.NewMemory(), t}}, &want); err != nil {
				t.Fatalf("in this process: %v", err)
			}
			if len(want) < tc.pages || !slices.Equal(got, want) {
				t.Fatalf("stored %+v, want %+v", got, want)
			}
		})
	}
}

// masterQuerier keeps the rows of the renditions written through it.
type masterQuerier struct {
	pageQuerier
	rows *[]dbmodels.CreateEpisodeImageVariantParams
}

func (q masterQuerier) CreateEpisodeImageVariant(ctx context.Context, arg dbmodels.CreateEpisodeImageVariantParams) (dbmodels.EpisodeImageVariant, error) {
	*q.rows = append(*q.rows, arg)
	return q.pageQuerier.CreateEpisodeImageVariant(ctx, arg)
}

// A page in HDR or a wide gamut is stored with its master, in every format the
// service reads one in and whichever way it is uploaded, and a page in sRGB
// without one.
func TestImageProcessorStoresTheMasterOfAPage(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	tenant := dbmodels.Tenant{ID: uuid.New(), PublicID: "TENANT"}
	episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "EPISODE", SeriesID: uuid.New()}
	hdr := func(name string) []byte { return originalFixture(t, "../hdr/"+name) }
	image := func(contentType string, data []byte) UploadRequest {
		return UploadRequest{Images: []*publiraadminv1.EpisodeImageUpload{{ContentType: contentType, Data: data}}}
	}
	var pages bytes.Buffer
	archive := zip.NewWriter(&pages)
	entry, err := archive.Create("page.avif")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write(hdr("hlg-10bit.avif")); err != nil {
		t.Fatal(err)
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name          string
		request       UploadRequest
		width, height int32
		kept          bool
	}{
		{"HEIC", image("image/heic", hdr("pq-10bit.heic")), 64, 48, true},
		{"undeclared HEIC", image("", hdr("pq-10bit.heic")), 64, 48, true},
		{"turned HEIC", image("image/heic", hdr("hlg-10bit-turned.heic")), 48, 64, true},
		{"AVIF", image("image/avif", hdr("hlg-10bit.avif")), 64, 48, true},
		{"JPEG XL", image("image/jxl", hdr("pq-10bit.jxl")), 64, 48, true},
		{"PNG", image("image/png", hdr("pq-10bit.png")), 64, 48, true},
		{"AVIF in a ZIP", UploadRequest{ArchiveData: pages.Bytes(), ArchiveFilename: "pages.zip"}, 64, 48, true},
		{"HEIC in sRGB", image("image/heic", hdr("srgb.heic")), 64, 48, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var rows []dbmodels.CreateEpisodeImageVariantParams
			bucket := storagetest.NewMemory()
			tc.request.Tenant, tc.request.EpisodeID, tc.request.SeriesID = tenant, episode.ID, episode.SeriesID
			service := Service{Queries: masterQuerier{pageQuerier{episode: episode}, &rows}, Storage: bucket, Processor: processor}
			if _, _, err := service.Upload(t.Context(), tc.request); err != nil {
				t.Fatalf("Upload: %v", err)
			}
			if len(rows) != 1 || rows[0].Width != tc.width || rows[0].Height != tc.height {
				t.Fatalf("rows = %+v, want one of %dx%d", rows, tc.width, tc.height)
			}
			row, keys := rows[0], bucket.Keys()
			if row.MasterObjectKey.Valid != tc.kept {
				t.Fatalf("the row names the master %q, want one kept: %t", row.MasterObjectKey.String, tc.kept)
			}
			if !tc.kept {
				if len(keys) != 1 {
					t.Fatalf("stored %v, want the rendition alone", keys)
				}
				return
			}
			assertPageKeys(t, []string{row.ObjectKey, strings.Replace(row.MasterObjectKey.String, "image-masters/", "tenants/", 1)}, tenant.PublicID, episode.PublicID)
			if len(keys) != 2 || !strings.HasPrefix(row.MasterObjectKey.String, "image-masters/") || !slices.Contains(keys, row.MasterObjectKey.String) || row.MasterObjectKey.String == row.ObjectKey {
				t.Fatalf("stored %v, want the rendition and the master %q", keys, row.MasterObjectKey.String)
			}
			if !imageproc.NeedsService(row.MasterContentType.String) {
				t.Errorf("the master is in %q", row.MasterContentType.String)
			}
			if row.MasterX.Int32 != 0 || row.MasterY.Int32 != 0 || row.MasterWidth.Int32 != tc.width || row.MasterHeight.Int32 != tc.height {
				t.Errorf("the page shows %+v %+v %+v %+v of its master, want all of it", row.MasterX, row.MasterY, row.MasterWidth, row.MasterHeight)
			}
		})
	}
}

// A page that cannot be stored is refused as it is without the service.
func TestImageProcessorRefusesWhatThisProcessRefuses(t *testing.T) {
	processor := NewProcessor(imageprocessortest.Start(t))
	for _, tc := range []struct {
		name, contentType string
		data              []byte
	}{
		{"cut short", "image/jpeg", originalFixture(t, "photo.jpg")[:200]},
		{"no image", "image/jpeg", []byte("not an image")},
		{"animated GIF", "image/gif", originalFixture(t, "animation.gif")},
		{"animated PNG", "image/png", originalFixture(t, "animation.png")},
		{"animated WebP", "image/webp", originalFixture(t, "animation.webp")},
		{"too many pixels", "image/png", pngStating(t, 10_000, 10_000)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := stagePage(t.Context(), processor, storagetest.NewMemory(), tc.contentType, tc.data)
			want := stagePage(t.Context(), nil, storagetest.NewMemory(), tc.contentType, tc.data)
			if connect.CodeOf(got) != connect.CodeInvalidArgument || !strings.HasPrefix(got.Error(), want.Error()) {
				t.Fatalf("error = %v, want %v", got, want)
			}
		})
	}
}

// contentTypeViolation is the field err lays on a content type, and empty where
// it names none.
func contentTypeViolation(t *testing.T, err error) string {
	t.Helper()
	connectErr, ok := errors.AsType[*connect.Error](err)
	if !ok {
		return ""
	}
	for _, detail := range connectErr.Details() {
		value, err := connectproto.UnmarshalErrorDetail(detail)
		if err != nil {
			t.Fatal(err)
		}
		if badRequest, ok := value.(*errdetails.BadRequest); ok {
			return badRequest.FieldViolations[0].Field
		}
	}
	return ""
}

// Without the service, a page in a format only the service reads is refused by
// its content type, declared or not, before a page sent ahead of it is stored.
func TestPageInAFormatOfTheServiceIsRefusedByItsContentTypeWithoutIt(t *testing.T) {
	episode := dbmodels.GetEpisodeSeriesByIDForTenantRow{ID: uuid.New(), PublicID: "EPISODE", SeriesID: uuid.New()}
	for _, tc := range []struct {
		name, contentType string
		data              []byte
		violates          bool
	}{
		{"HEIC", "image/heic", originalFixture(t, "../hdr/pq-10bit.heic"), true},
		{"AVIF", "image/avif", originalFixture(t, "../hdr/hlg-10bit.avif"), true},
		{"JPEG XL", "image/jxl", originalFixture(t, "../hdr/pq-10bit.jxl"), true},
		{"undeclared HEIC", "", originalFixture(t, "../hdr/pq-10bit.heic"), true},
		{"HEIC declared as JPEG", "image/jpeg", originalFixture(t, "../hdr/pq-10bit.heic"), true},
		{"damaged HEIC", "image/heic", []byte("not an image"), true},
		{"damaged JPEG", "image/jpeg", []byte("not an image"), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bucket := storagetest.NewMemory()
			_, stored, err := Service{Queries: pageQuerier{episode: episode}, Storage: bucket}.Upload(t.Context(), UploadRequest{
				Tenant: dbmodels.Tenant{ID: uuid.New(), PublicID: "TENANT"}, EpisodeID: episode.ID,
				Images: []*publiraadminv1.EpisodeImageUpload{
					{ContentType: "image/png", Data: pageImage(t)},
					{ContentType: tc.contentType, Data: tc.data},
				},
			})
			replaceErr := stagePage(t.Context(), nil, storagetest.NewMemory(), tc.contentType, tc.data)
			if connect.CodeOf(err) != connect.CodeInvalidArgument || connect.CodeOf(replaceErr) != connect.CodeInvalidArgument {
				t.Fatalf("errors = %v and %v, want invalid_argument", err, replaceErr)
			}
			uploadField, replaceField := contentTypeViolation(t, err), contentTypeViolation(t, replaceErr)
			if !tc.violates {
				if uploadField != "" || replaceField != "" {
					t.Fatalf("violations = %q and %q, want none", uploadField, replaceField)
				}
				return
			}
			if uploadField != "images[1].content_type" || replaceField != "content_type" {
				t.Fatalf("violations = %q and %q", uploadField, replaceField)
			}
			if stored != uuid.Nil || len(bucket.Keys()) != 0 {
				t.Fatalf("stored %v on %s, want nothing", bucket.Keys(), stored)
			}
		})
	}
}

// An image declared as another format than it is in is read as what it is.
func TestPageDeclaredInAFormatOfTheServiceIsReadByItsBytes(t *testing.T) {
	if err := stagePage(t.Context(), nil, storagetest.NewMemory(), "image/heic", pageImage(t)); err != nil {
		t.Fatalf("Stage: %v", err)
	}
}
