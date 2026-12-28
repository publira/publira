package imageserver

import (
	"context"
	"database/sql"
	"errors"
	"image"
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
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	masterVariantKey = "tenants/TENANT/pages/800w.jpg"
	masterKey        = "image-masters/TENANT/pages/master.jxl"
	browserAccept    = "image/avif,image/webp,*/*"
)

// masteredImage is a rendition of 800x600 cut from 1600x1200 of its master.
func masteredImage() storedImage {
	return storedImage{
		ObjectKey:         masterVariantKey,
		ContentType:       "image/jpeg",
		Width:             800,
		Height:            600,
		MasterObjectKey:   sql.NullString{String: masterKey, Valid: true},
		MasterContentType: sql.NullString{String: "image/jxl", Valid: true},
		MasterX:           sql.NullInt32{Int32: 10, Valid: true},
		MasterY:           sql.NullInt32{Int32: 20, Valid: true},
		MasterWidth:       sql.NullInt32{Int32: 1600, Valid: true},
		MasterHeight:      sql.NullInt32{Int32: 1200, Valid: true},
	}
}

func newMasterHandler(url string, logs *syncBuffer) (*Handler, *countingStore) {
	h, store := newProcessingHandler(url, logs)
	store.objects[masterVariantKey] = storedObject{data: testJPEG(), contentType: "image/jpeg"}
	store.objects[masterKey] = storedObject{data: []byte("master"), contentType: "image/jxl"}
	return h, store
}

func serveImage(h *Handler, image storedImage, query, accept string, cipher *imageCipher) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/images/series/x"+query, nil)
	req.Header.Set("Accept", accept)
	rec := httptest.NewRecorder()
	h.serveConverted(rec, req, false, image, publicImageCacheControl, cipher)
	return rec
}

func TestAClientThatShowsHDRGetsTheRenditionOfTheMaster(t *testing.T) {
	processor := &stubProcessor{}
	h, store := newMasterHandler(processor.start(t), &syncBuffer{})
	cipher := &imageCipher{rawToken: "token", subject: "reader"}
	keyIDs := map[string]string{}
	for _, status := range []string{"miss", "hit"} {
		for query, want := range map[string]struct{ body, contentType string }{
			"?w=400&q=70":       {"rendition", "image/webp"},
			"?w=400&q=70&hdr=1": {"hdr rendition", "image/avif"},
		} {
			rec := serveImage(h, masteredImage(), query, browserAccept, cipher)
			keyID := rec.Header().Get(imageKeyIDHeader)
			plain, err := cipher.xor(rec.Body.Bytes(), keyID)
			if err != nil {
				t.Fatal(err)
			}
			if rec.Code != http.StatusOK || string(plain) != want.body {
				t.Fatalf("%s: status = %d, body = %q, want %q", query, rec.Code, plain, want.body)
			}
			for name, value := range map[string]string{
				imageContentTypeHeader: want.contentType,
				imageCacheHeader:       status,
				"Cache-Control":        publicImageCacheControl,
				"Vary":                 "Accept",
			} {
				if got := rec.Header().Get(name); got != value {
					t.Errorf("%s: %s = %q, want %q", query, name, got, value)
				}
			}
			keyIDs[query] = keyID
		}
	}
	if keyIDs["?w=400&q=70"] == keyIDs["?w=400&q=70&hdr=1"] {
		t.Error("the two renditions have one key id")
	}
	// The tenant's erasure finds both by the tenant.
	for key := range h.cache.(*memoryCache).items {
		if !strings.HasPrefix(key, "TENANT:") {
			t.Errorf("cache key %q does not name the tenant", key)
		}
	}

	masters := processor.receivedMasters()
	if len(masters) != 1 || len(processor.received()) != 1 || store.getCount() != 2 {
		t.Fatalf("masters = %d, originals = %d, objects read = %d, want 1, 1, 2", len(masters), len(processor.received()), store.getCount())
	}
	req, part := masters[0], masters[0].GetPart()
	if string(req.GetMaster()) != "master" || req.GetContentType() != "image/jxl" ||
		part.GetX() != 10 || part.GetY() != 20 || part.GetWidth() != 1600 || part.GetHeight() != 1200 ||
		req.GetWidth() != 400 || req.GetHeight() != 300 || req.GetQuality() != 70 ||
		req.GetPolicyVersion() != imageprocessor.RenditionPolicyVersion {
		t.Fatalf("the service was asked for %v", req)
	}
}

func TestEveryOtherRequestGetsTheSDRRendition(t *testing.T) {
	withoutMaster := masteredImage()
	withoutMaster.MasterObjectKey = sql.NullString{}
	for _, tc := range []struct {
		name, query, accept string
		image               storedImage
	}{
		{"no signal", "", browserAccept, masteredImage()},
		{"HDR declined", "?hdr=0", browserAccept, masteredImage()},
		{"another value", "?hdr=high", browserAccept, masteredImage()},
		{"no AVIF", "?hdr=1", "image/webp,*/*", masteredImage()},
		{"no master", "?hdr=1", browserAccept, withoutMaster},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := &stubProcessor{}
			h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
			rec := serveImage(h, tc.image, tc.query, tc.accept, nil)
			if rec.Code != http.StatusOK || rec.Body.String() != "rendition" || rec.Header().Get("Cache-Control") != publicImageCacheControl {
				t.Fatalf("status = %d, headers = %v, body = %q", rec.Code, rec.Header(), rec.Body.String())
			}
			if n := len(processor.receivedMasters()); n != 0 {
				t.Fatalf("the service was sent %d masters, want 0", n)
			}
			// The signal does not split the entry of an image that has one rendition.
			rec = serveImage(h, tc.image, "", tc.accept, nil)
			if got := rec.Header().Get(imageCacheHeader); got != "hit" {
				t.Fatalf("%s without the signal = %q, want hit", imageCacheHeader, got)
			}
		})
	}
}

// A PNG is delivered as it is stored to a client that accepts AVIF and no WebP,
// so the conversion of the SDR rendition names no size.
func TestAMasterIsScaledDownWhereTheSDRImageIsNot(t *testing.T) {
	processor := &stubProcessor{}
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	image := masteredImage()
	image.ContentType = "image/png"
	rec := serveImage(h, image, "?hdr=1&w=400", formatAVIF, nil)
	masters := processor.receivedMasters()
	if rec.Code != http.StatusOK || len(masters) != 1 {
		t.Fatalf("status = %d, masters converted = %d, want 1", rec.Code, len(masters))
	}
	if width, height := masters[0].GetWidth(), masters[0].GetHeight(); width != 400 || height != 300 {
		t.Fatalf("size = %dx%d, want 400x300", width, height)
	}
}

func TestAMasterIsNotReadWithoutTheImageProcessingService(t *testing.T) {
	processed, store := newMasterHandler("http://unused.test", &syncBuffer{})
	h := &Handler{
		public:      processed.public,
		cache:       processed.cache,
		logger:      processed.logger,
		conversions: newConversionSlots(),
		proxy: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/webp")
			_, _ = w.Write([]byte("in-process"))
		}),
	}
	rec := serveImage(h, masteredImage(), "?hdr=1", browserAccept, nil)
	if rec.Code != http.StatusOK || rec.Body.String() != "in-process" || store.getCount() != 0 {
		t.Fatalf("status = %d, body = %q, objects read = %d", rec.Code, rec.Body.String(), store.getCount())
	}
}

func TestAMasterThatIsNotConvertedLeavesTheSDRRendition(t *testing.T) {
	type answer = func(context.Context, *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error)
	failing := func(code connect.Code, reason string) answer {
		return func(context.Context, *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error) {
			if reason == "" {
				return nil, connect.NewError(code, "failed")
			}
			return nil, rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
		}
	}
	const refusedLog = `level=ERROR msg="the image processing service refused a master"`
	const failedLog = `level=ERROR msg="failed to convert a master through the image processing service"`
	for _, tc := range []struct {
		name         string
		master       answer
		missing      bool
		cacheControl string
		log          string
	}{
		{"malformed", failing(connect.CodeInvalidArgument, "MALFORMED_IMAGE"), false, publicImageCacheControl, refusedLog},
		{"past a limit", failing(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), false, publicImageCacheControl, refusedLog},
		{"overloaded", failing(connect.CodeUnavailable, "OVERLOADED"), false, noStore, failedLog},
		{"another policy", failing(connect.CodeFailedPrecondition, "POLICY_VERSION_MISMATCH"), false, noStore, failedLog},
		{"the service of the previous release", failing(connect.CodeUnimplemented, ""), false, noStore, failedLog},
		{"too slow", func(ctx context.Context, _ *publiraimagev1.ConvertMasterRequest) (*publiraimagev1.ConvertMasterResponse, error) {
			<-ctx.Done()
			return nil, ctx.Err()
		}, false, noStore, failedLog},
		{"missing", nil, true, noStore, failedLog},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs := &syncBuffer{}
			h, store := newMasterHandler((&stubProcessor{master: tc.master}).start(t), logs)
			h.processorTimeout = 2 * time.Second
			if tc.missing {
				delete(store.objects, masterKey)
			}
			for _, status := range []string{"miss", "hit"} {
				rec := serveImage(h, masteredImage(), "?hdr=1", browserAccept, nil)
				if rec.Code != http.StatusOK || rec.Body.String() != "rendition" {
					t.Fatalf("status = %d, body = %q, want the SDR rendition", rec.Code, rec.Body.String())
				}
				if got := rec.Header().Get("Cache-Control"); got != tc.cacheControl {
					t.Errorf("Cache-Control = %q, want %q", got, tc.cacheControl)
				}
				if got := rec.Header().Get(imageCacheHeader); got != status {
					t.Errorf("%s = %q, want %q", imageCacheHeader, got, status)
				}
			}
			if got := cachedEntries(h); got != 1 {
				t.Errorf("cached entries = %d, want the SDR rendition alone", got)
			}
			if len(h.conversions) != 0 {
				t.Error("the conversion slot was not given back")
			}
			if got := logs.String(); !strings.Contains(got, tc.log) {
				t.Errorf("logs = %q, want %q", got, tc.log)
			}
		})
	}
}

// Every route whose images have a master hands it on, on both hosts.
func TestImageRoutesDeliverTheMastersOfTheirImages(t *testing.T) {
	tenantID, mediaID, episodeID, userID := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))
	stored := masteredImage()
	free := stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID: mediaID, EpisodeID: episodeID, IsPublished: true, HasPublicAccess: true,
			ObjectKey: stored.ObjectKey, ContentType: stored.ContentType, Width: stored.Width, Height: stored.Height,
			MasterObjectKey: stored.MasterObjectKey, MasterContentType: stored.MasterContentType,
			MasterX: stored.MasterX, MasterY: stored.MasterY, MasterWidth: stored.MasterWidth, MasterHeight: stored.MasterHeight,
		},
		genre:           dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow(stored),
		genreKey:        genreVariantKey{genreImageID: mediaID, tenantID: tenantID, variantType: "landscape", width: 800},
		banner:          dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow(stored),
		bannerKey:       bannerVariantKey{imageID: mediaID, tenantID: tenantID, variantType: "landscape", width: 800},
		episodeEyeCatch: dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow(stored),
		episodeEyeKey:   episodeEyeCatchVariantKey{imageID: mediaID, tenantID: tenantID, variantType: "landscape", width: 800},
		volumeCover:     dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow(stored),
		volumeCoverKey:  episodeEyeCatchVariantKey{imageID: mediaID, tenantID: tenantID, variantType: "landscape", width: 800},
		series:          dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow(stored),
		seriesKey:       dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams{SeriesImageID: mediaID, TenantID: tenantID, VariantType: "landscape", Width: 800},
		label:           dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow(stored),
		labelKey:        dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams{LabelImageID: mediaID, TenantID: tenantID, VariantType: "landscape", Width: 800},
	}
	granted := paidEpisodeQueries(mediaID, episodeID, userID, 1)
	granted.userAccess = dbmodels.GetEpisodeImageAccessByIDForUserRow{
		ID: mediaID, EpisodeID: episodeID, IsPublished: true, HasAccess: true,
		ObjectKey: stored.ObjectKey, ContentType: stored.ContentType, Width: stored.Width, Height: stored.Height,
		MasterObjectKey: stored.MasterObjectKey, MasterContentType: stored.MasterContentType,
		MasterX: stored.MasterX, MasterY: stored.MasterY, MasterWidth: stored.MasterWidth, MasterHeight: stored.MasterHeight,
	}
	staff := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 1, tenantID, []string{"tenant_admin"})
	staff.adminImage = dbmodels.GetEpisodeImageByIDForTenantRow{
		ID: mediaID, EpisodeID: episodeID,
		ObjectKey: stored.ObjectKey, ContentType: stored.ContentType, Width: stored.Width, Height: stored.Height,
		MasterObjectKey: stored.MasterObjectKey, MasterContentType: stored.MasterContentType,
		MasterX: stored.MasterX, MasterY: stored.MasterY, MasterWidth: stored.MasterWidth, MasterHeight: stored.MasterHeight,
	}
	readerToken, _, err := tokens.IssueMediaToken("reader-public-id", tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	staffToken, _, err := tokens.IssueAdminMediaToken("admin-public-id", tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}

	page := "/images/episodes/" + mediaID.String() + "?hdr=1"
	variant := func(route string) string {
		return "/images/" + route + "/" + mediaID.String() + "/landscape/800?hdr=1"
	}
	for _, tc := range []struct {
		name, path string
		queries    stubTenantQueries
		console    bool
	}{
		{"free page", page, free, false},
		{"unlocked page", page + "&t=" + readerToken, granted, false},
		{"page in the console", page + "&t=" + staffToken, staff, true},
		{"genre", variant("genres"), free, false},
		{"campaign banner", variant("campaign-banners"), free, false},
		{"episode eye catch", variant("episode-eye-catches"), free, false},
		{"volume cover", variant("volume-covers"), free, false},
		{"series", variant("series"), free, false},
		{"label", variant("labels"), free, false},
		{"label in the console", variant("labels"), free, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			processor := &stubProcessor{}
			store := &countingStore{objects: map[string]storedObject{masterKey: {data: []byte("master"), contentType: "image/jxl"}}}
			srv := newTestServerWithProcessor(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}, console: tc.console},
				stubFactory{q: tc.queries}, store, nil, processor.start(t),
			)
			rec := getImageAccepting(srv, tc.path, browserAccept)
			masters := processor.receivedMasters()
			if rec.Code != http.StatusOK || len(masters) != 1 {
				t.Fatalf("status = %d, body = %q, masters converted = %d, want 1", rec.Code, rec.Body.String(), len(masters))
			}
			part := masters[0].GetPart()
			got := []uint32{part.GetX(), part.GetY(), part.GetWidth(), part.GetHeight(), masters[0].GetWidth(), masters[0].GetHeight()}
			if want := []uint32{10, 20, 1600, 1200, 800, 600}; !slices.Equal(got, want) {
				t.Fatalf("part and size = %v, want %v", got, want)
			}
		})
	}
}

// The page of a real row is delivered from the master its widest rendition
// names.
func TestDBEpisodePageIsDeliveredFromItsMaster(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEFREE1", Title: "Free", Status: testutil.EpisodeStatusPublished,
	})
	page := pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	if _, err := pg.DB.ExecContext(t.Context(), `
		UPDATE episode_image_variants
		SET width = 800, height = 600, master_object_key = $2, master_content_type = 'image/jxl',
			master_x = 0, master_y = 0, master_width = 1600, master_height = 1200
		WHERE episode_image_id = $1
	`, page, masterKey); err != nil {
		t.Fatalf("name the master of the page: %v", err)
	}

	// Not a server of newTestServerWithProcessor, which sets an environment
	// variable and so keeps a test from running in parallel.
	processor := &stubProcessor{}
	h, _ := newMasterHandler(processor.start(t), &syncBuffer{})
	publicDB := pg.OpenPublicDB(t)
	h.public.Resolver = dbmodels.New(publicDB)
	h.public.Tenants = NewDBTenantScopedFactory(publicDB, nil)
	h.admin = h.public
	h.tokens = testutil.TokenManager()
	h.reads = readguard.NewDefault()
	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+page.String()+"?w=400&hdr=1", nil)
	req.SetPathValue("media_id", page.String())
	req.Host = tenant.Domain
	req.Header.Set("Accept", browserAccept)
	rec := httptest.NewRecorder()
	h.handleGetEpisodeImage(rec, req)

	masters := processor.receivedMasters()
	if rec.Code != http.StatusOK || len(masters) != 1 {
		t.Fatalf("status = %d, body = %q, masters converted = %d, want 1", rec.Code, rec.Body.String(), len(masters))
	}
	if got := masters[0]; got.GetPart().GetWidth() != 1600 || got.GetWidth() != 400 || got.GetHeight() != 300 {
		t.Fatalf("the service was asked for %v", got)
	}
}

// The service follows the policy version the cache keys name, and its rendition of
// a master is scaled down to the size an SDR one is.
func TestImageProcessorConvertsAMaster(t *testing.T) {
	h, store := newMasterHandler(imageprocessortest.Start(t), &syncBuffer{})
	h.processorTimeout = imageprocessor.RequestTimeout
	master := readFixture(t, "hdr/hlg-10bit.png")
	store.objects[masterKey] = storedObject{data: master, contentType: "image/png"}
	img := masteredImage()
	img.MasterContentType.String = "image/png"
	img.MasterX.Int32, img.MasterY.Int32, img.MasterWidth.Int32, img.MasterHeight.Int32 = 8, 4, 40, 31
	// testJPEG has this size.
	img.Width, img.Height = 32, 24

	for _, query := range []string{"", "&w=16", "&w=15", "&h=7", "&w=30&h=5"} {
		hdr := serveImage(h, img, "?hdr=1"+query, browserAccept, nil)
		if hdr.Code != http.StatusOK || hdr.Header().Get("Content-Type") != formatAVIF || hdr.Header().Get("Cache-Control") != publicImageCacheControl {
			t.Fatalf("%q: status = %d, headers = %v", query, hdr.Code, hdr.Header())
		}
		sdr := serveImage(h, img, "?hdr=0"+query, "image/webp", nil)
		size := decodeWebP(t, sdr.Body.Bytes()).Bounds().Size()
		if got := avifSize(t, hdr.Body.Bytes()); got != size {
			t.Errorf("%q: size = %v, want %v", query, got, size)
		}
	}
}

// avifSize reads the size an AVIF states in its image spatial extents property.
func avifSize(t *testing.T, avif []byte) image.Point {
	t.Helper()
	_, box, ok := strings.Cut(string(avif), "ispe")
	if !ok || len(box) < 12 {
		t.Fatalf("%d bytes without a size", len(avif))
	}
	side := func(at int) int { return int(box[at+2])<<8 | int(box[at+3]) }
	return image.Pt(side(4), side(8))
}
