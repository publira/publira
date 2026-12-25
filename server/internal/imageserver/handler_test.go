package imageserver

import (
	"bytes"
	"context"
	"database/sql"
	"image"
	"image/jpeg"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/tenantstatus"
)

// stubResolver answers one of the three tenant lookups and leaves the others
// empty, which is how the handler decides the site a request arrived on: a
// `domain` match is the storefront, an `admin_domain` match is the console,
// and an `image_domain` match is the image host.
type stubResolver struct {
	tenant  dbmodels.Tenant
	err     error
	console bool
	images  bool
}

func (s stubResolver) GetTenantByDomains(context.Context, []string) (dbmodels.Tenant, error) {
	if s.console || s.images {
		return dbmodels.Tenant{}, sql.ErrNoRows
	}
	return s.tenant, s.err
}

func (s stubResolver) GetAdminTenantByDomains(context.Context, []string) (dbmodels.Tenant, error) {
	if !s.console {
		return dbmodels.Tenant{}, sql.ErrNoRows
	}
	return s.tenant, s.err
}

func (s stubResolver) GetTenantByImageDomains(context.Context, []string) (dbmodels.Tenant, error) {
	if !s.images {
		return dbmodels.Tenant{}, sql.ErrNoRows
	}
	return s.tenant, s.err
}

type stubTenantQueries struct {
	public           dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow
	publicErr        error
	creator          dbmodels.GetCreatorImageByIDForTenantRow
	creatorKey       dbmodels.GetCreatorImageByIDForTenantParams
	userIcon         dbmodels.GetUserIconImageByIDForTenantRow
	userIconKey      dbmodels.GetUserIconImageByIDForTenantParams
	preset           dbmodels.GetReaderIconPresetImageForTenantRow
	presetKey        dbmodels.GetReaderIconPresetImageForTenantParams
	tenant           dbmodels.GetTenantImageVariantByTypeForTenantRow
	tenantErr        error
	tenantKey        tenantVariantKey
	tenantParams     *dbmodels.GetTenantImageVariantByTypeForTenantParams
	genre            dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow
	genreKey         genreVariantKey
	banner           dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow
	bannerKey        bannerVariantKey
	episodeEyeCatch  dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow
	episodeEyeKey    episodeEyeCatchVariantKey
	volumeCover      dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow
	volumeCoverKey   episodeEyeCatchVariantKey
	series           dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow
	seriesKey        dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams
	label            dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow
	labelKey         dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams
	userRef          dbmodels.GetUserByPublicIDForTenantRow
	userRefErr       error
	user             dbmodels.User
	userErr          error
	userAccess       dbmodels.GetEpisodeImageAccessByIDForUserRow
	userAccessErr    error
	userAccessParams *dbmodels.GetEpisodeImageAccessByIDForUserParams
	adminImage       dbmodels.GetEpisodeImageByIDForTenantRow
	adminImageErr    error
	adminImageTenant uuid.UUID
	roles            []string
	rolesErr         error
	preview          dbmodels.GetEpisodePreviewImageByIDForTenantRow
	previewErr       error
	signedOut        bool
}

// GetCreatorImageByIDForTenant answers only for the exact image and tenant
// the test stored, for the reason tenantVariantKey is matched exactly.
func (s stubTenantQueries) GetCreatorImageByIDForTenant(_ context.Context, arg dbmodels.GetCreatorImageByIDForTenantParams) (dbmodels.GetCreatorImageByIDForTenantRow, error) {
	if s.creator.ObjectKey == "" || arg != s.creatorKey {
		return dbmodels.GetCreatorImageByIDForTenantRow{}, sql.ErrNoRows
	}
	return s.creator, nil
}

// GetUserIconImageByIDForTenant answers only for the exact image and tenant
// the test elected, for the reason tenantVariantKey is matched exactly. An
// image the account does not elect is the real query's no rows, which is what
// an unset userIcon stands for.
func (s stubTenantQueries) GetUserIconImageByIDForTenant(_ context.Context, arg dbmodels.GetUserIconImageByIDForTenantParams) (dbmodels.GetUserIconImageByIDForTenantRow, error) {
	if s.userIcon.ObjectKey == "" || arg != s.userIconKey {
		return dbmodels.GetUserIconImageByIDForTenantRow{}, sql.ErrNoRows
	}
	return s.userIcon, nil
}

// GetReaderIconPresetImageForTenant answers only for the exact preset and
// tenant the test stored, as GetUserIconImageByIDForTenant does. A deleted
// preset is the real query's no rows, which is what an unset preset stands
// for.
func (s stubTenantQueries) GetReaderIconPresetImageForTenant(_ context.Context, arg dbmodels.GetReaderIconPresetImageForTenantParams) (dbmodels.GetReaderIconPresetImageForTenantRow, error) {
	if s.preset.ObjectKey == "" || arg != s.presetKey {
		return dbmodels.GetReaderIconPresetImageForTenantRow{}, sql.ErrNoRows
	}
	return s.preset, nil
}

// tenantVariantKey is the tuple the real query filters on. The stub answers
// only for an exact match so that a handler which dropped the tenant or the
// variant type from the lookup fails the test instead of being served a row.
type tenantVariantKey struct {
	tenantImageID uuid.UUID
	tenantID      uuid.UUID
	variantType   string
}

func (s stubTenantQueries) GetTenantImageVariantByTypeForTenant(_ context.Context, arg dbmodels.GetTenantImageVariantByTypeForTenantParams) (dbmodels.GetTenantImageVariantByTypeForTenantRow, error) {
	if s.tenantParams != nil {
		*s.tenantParams = arg
	}
	if s.tenantErr != nil {
		return dbmodels.GetTenantImageVariantByTypeForTenantRow{}, s.tenantErr
	}
	requested := tenantVariantKey{
		tenantImageID: arg.TenantImageID,
		tenantID:      arg.TenantID,
		variantType:   arg.VariantType,
	}
	if s.tenant.ObjectKey == "" || requested != s.tenantKey {
		return dbmodels.GetTenantImageVariantByTypeForTenantRow{}, sql.ErrNoRows
	}
	return s.tenant, nil
}

func (s stubTenantQueries) GetGenreImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetGenreImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow, error) {
	requested := genreVariantKey{
		genreImageID: arg.GenreImageID,
		tenantID:     arg.TenantID,
		variantType:  arg.VariantType,
		width:        arg.Width,
	}
	if s.genre.ObjectKey == "" || requested != s.genreKey {
		return dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.genre, nil
}

// genreVariantKey is the tuple the genre variant query filters on, matched
// exactly for the reason tenantVariantKey is.
type genreVariantKey struct {
	genreImageID uuid.UUID
	tenantID     uuid.UUID
	variantType  string
	width        int32
}

func (s stubTenantQueries) GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow, error) {
	requested := episodeEyeCatchVariantKey{
		imageID:     arg.EpisodeEyeCatchImageID,
		tenantID:    arg.TenantID,
		variantType: arg.VariantType,
		width:       arg.Width,
	}
	if s.episodeEyeCatch.ObjectKey == "" || requested != s.episodeEyeKey {
		return dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.episodeEyeCatch, nil
}

func (s stubTenantQueries) GetVolumeCoverImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow, error) {
	requested := episodeEyeCatchVariantKey{
		imageID:     arg.VolumeCoverImageID,
		tenantID:    arg.TenantID,
		variantType: arg.VariantType,
		width:       arg.Width,
	}
	if s.volumeCover.ObjectKey == "" || requested != s.volumeCoverKey {
		return dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.volumeCover, nil
}

// episodeEyeCatchVariantKey is the tuple the episode and volume cover variant
// queries filter on, matched exactly for the reason tenantVariantKey is.
type episodeEyeCatchVariantKey struct {
	imageID     uuid.UUID
	tenantID    uuid.UUID
	variantType string
	width       int32
}

func (s stubTenantQueries) GetCampaignBannerImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow, error) {
	requested := bannerVariantKey{
		imageID:     arg.CampaignBannerImageID,
		tenantID:    arg.TenantID,
		variantType: arg.VariantType,
		width:       arg.Width,
	}
	if s.banner.ObjectKey == "" || requested != s.bannerKey {
		return dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.banner, nil
}

// bannerVariantKey is the tuple the campaign banner variant query filters on,
// matched exactly for the reason genreVariantKey is.
type bannerVariantKey struct {
	imageID     uuid.UUID
	tenantID    uuid.UUID
	variantType string
	width       int32
}

// GetLabelImageVariantByTypeAndWidthForTenant answers only for the exact
// image, tenant, variant type, and width the test stored, for the reason
// tenantVariantKey is matched exactly.
func (s stubTenantQueries) GetLabelImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow, error) {
	if s.label.ObjectKey == "" || arg != s.labelKey {
		return dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.label, nil
}

// GetSeriesImageVariantByTypeAndWidthForTenant answers only for the exact
// image, tenant, variant type, and width the test stored, as the label stub
// does.
func (s stubTenantQueries) GetSeriesImageVariantByTypeAndWidthForTenant(_ context.Context, arg dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow, error) {
	if s.series.ObjectKey == "" || arg != s.seriesKey {
		return dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow{}, sql.ErrNoRows
	}
	return s.series, nil
}

func (s stubTenantQueries) GetEpisodeImageAccessByIDForUser(_ context.Context, arg dbmodels.GetEpisodeImageAccessByIDForUserParams) (dbmodels.GetEpisodeImageAccessByIDForUserRow, error) {
	if s.userAccessParams != nil {
		*s.userAccessParams = arg
	}
	return s.userAccess, s.userAccessErr
}

func (s stubTenantQueries) GetEpisodeImageByIDForTenant(_ context.Context, arg dbmodels.GetEpisodeImageByIDForTenantParams) (dbmodels.GetEpisodeImageByIDForTenantRow, error) {
	if s.adminImageErr != nil {
		return dbmodels.GetEpisodeImageByIDForTenantRow{}, s.adminImageErr
	}
	if s.adminImage.ObjectKey == "" || arg.ID != s.adminImage.ID || arg.TenantID != s.adminImageTenant {
		return dbmodels.GetEpisodeImageByIDForTenantRow{}, sql.ErrNoRows
	}
	return s.adminImage, nil
}

func (s stubTenantQueries) GetEpisodeImagePublicAccessByIDForTenant(context.Context, dbmodels.GetEpisodeImagePublicAccessByIDForTenantParams) (dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow, error) {
	return s.public, s.publicErr
}

// GetEpisodePreviewImageByIDForTenant answers for the one page it holds and
// for no other, which is what the real query does for a page past the opening
// ones: that page is no row at all.
func (s stubTenantQueries) GetEpisodePreviewImageByIDForTenant(_ context.Context, arg dbmodels.GetEpisodePreviewImageByIDForTenantParams) (dbmodels.GetEpisodePreviewImageByIDForTenantRow, error) {
	if s.previewErr != nil {
		return dbmodels.GetEpisodePreviewImageByIDForTenantRow{}, s.previewErr
	}
	if s.preview.ObjectKey == "" || arg.ID != s.preview.ID {
		return dbmodels.GetEpisodePreviewImageByIDForTenantRow{}, sql.ErrNoRows
	}
	return s.preview, nil
}

func (s stubTenantQueries) ListTenantUserRoles(context.Context, dbmodels.ListTenantUserRolesParams) ([]string, error) {
	if s.rolesErr != nil {
		return nil, s.rolesErr
	}
	return s.roles, nil
}

func (s stubTenantQueries) GetUserByPublicIDForTenant(context.Context, dbmodels.GetUserByPublicIDForTenantParams) (dbmodels.GetUserByPublicIDForTenantRow, error) {
	return s.userRef, s.userRefErr
}

func (s stubTenantQueries) GetUserByID(context.Context, dbmodels.GetUserByIDParams) (dbmodels.User, error) {
	return s.user, s.userErr
}

func (s stubTenantQueries) UserSessionSignedOut(context.Context, dbmodels.UserSessionSignedOutParams) (bool, error) {
	return s.signedOut, nil
}

type stubFactory struct {
	q TenantScopedQuerier
}

func (s stubFactory) ForTenant(context.Context, uuid.UUID) (TenantScopedQuerier, func(), error) {
	return s.q, func() {}, nil
}

type storedObject struct {
	data        []byte
	contentType string
}

type countingStore struct {
	mu      sync.Mutex
	gets    int
	objects map[string]storedObject
}

func (s *countingStore) GetObject(_ context.Context, key string) (ObjectResult, error) {
	s.mu.Lock()
	s.gets++
	obj, ok := s.objects[key]
	s.mu.Unlock()
	if !ok {
		return ObjectResult{}, ErrObjectNotFound
	}
	return ObjectResult{
		Body:          io.NopCloser(bytes.NewReader(obj.data)),
		ContentType:   obj.contentType,
		ContentLength: int64(len(obj.data)),
	}, nil
}

func (s *countingStore) getCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.gets
}

func testJPEG() []byte {
	img := image.NewRGBA(image.Rect(0, 0, 32, 24))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90}); err != nil {
		panic(err)
	}
	return buf.Bytes()
}

// newTestServer builds the handler with the token manager an encrypted
// episode-body response needs, the way `publira server` does.
func newTestServer(t *testing.T, resolver ResolverQuerier, factory TenantScopedQuerierFactory, store ObjectStore) *Server {
	t.Helper()
	return newTestServerWithTokens(t, resolver, factory, store, auth.NewTokenManager([]byte(testMediaJWTSecret)))
}

// newTestServerWithTokens gives both sites the same stub queries, so what a
// test varies is the resolver: the site a request is answered as follows from
// which of the two tenant lookups answered it, not from how the handler was
// built.
func newTestServerWithTokens(t *testing.T, resolver ResolverQuerier, factory TenantScopedQuerierFactory, store ObjectStore, tokens *auth.TokenManager) *Server {
	t.Helper()
	site := SiteDB{Tenants: factory}
	return newTestServerWithSites(t, resolver, site, site, store, tokens)
}

func newTestServerWithSites(t *testing.T, resolver ResolverQuerier, public, admin SiteDB, store ObjectStore, tokens *auth.TokenManager) *Server {
	t.Helper()
	t.Setenv("PUBLIRA_REDIS_URL", "disabled")
	for _, site := range []*SiteDB{&public, &admin} {
		if site.Resolver == nil {
			site.Resolver = resolver
		}
		if site.Objects == nil {
			site.Objects = store
		}
	}
	srv, err := NewHandler(public, admin, nil, tokens, nil, 0, "")
	if err != nil {
		t.Fatalf("NewHandler: %v", err)
	}
	t.Cleanup(func() {
		if err := srv.Close(); err != nil {
			t.Errorf("Close: %v", err)
		}
	})
	return srv
}

func TestEpisodeImageConvertsToWebPAndCaches(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	jpegBytes := testJPEG()
	store := &countingStore{
		objects: map[string]storedObject{
			"episodes/page.jpg": {data: jpegBytes, contentType: "image/jpeg"},
		},
	}
	queries := stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID:              mediaID,
			ObjectKey:       "episodes/page.jpg",
			ContentType:     "image/jpeg",
			IsPublished:     true,
			HasPublicAccess: true,
		},
	}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: queries},
		store,
	)

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String(), nil)
	req.Host = "example.test"
	req.Header.Set("Accept", "image/webp,image/*,*/*;q=0.8")

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("first status = %d, body = %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get(imageContentTypeHeader); got != "image/webp" {
		t.Fatalf("first %s = %q, want image/webp", imageContentTypeHeader, got)
	}
	if got := rec.Header().Get(imageCacheHeader); got != "miss" {
		t.Fatalf("first %s = %q, want miss", imageCacheHeader, got)
	}
	if rec.Body.Len() == 0 {
		t.Fatal("first body is empty")
	}
	if store.getCount() != 1 {
		t.Fatalf("origin gets after miss = %d, want 1", store.getCount())
	}

	rec2 := httptest.NewRecorder()
	srv.ServeHTTP(rec2, req.Clone(context.Background()))
	if rec2.Code != http.StatusOK {
		t.Fatalf("second status = %d", rec2.Code)
	}
	if got := rec2.Header().Get(imageContentTypeHeader); got != "image/webp" {
		t.Fatalf("second %s = %q, want image/webp", imageContentTypeHeader, got)
	}
	if got := rec2.Header().Get(imageCacheHeader); got != "hit" {
		t.Fatalf("second %s = %q, want hit", imageCacheHeader, got)
	}
	if !bytes.Equal(rec.Body.Bytes(), rec2.Body.Bytes()) {
		t.Fatal("cached body differs from converted body")
	}
	if store.getCount() != 1 {
		t.Fatalf("origin gets after hit = %d, want 1", store.getCount())
	}
}

func TestEpisodeImageResizeQuery(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("33333333-3333-3333-3333-333333333333")
	jpegBytes := testJPEG()
	store := &countingStore{
		objects: map[string]storedObject{
			"episodes/page.jpg": {data: jpegBytes, contentType: "image/jpeg"},
		},
	}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
				ID:              mediaID,
				ObjectKey:       "episodes/page.jpg",
				ContentType:     "image/jpeg",
				IsPublished:     true,
				HasPublicAccess: true,
			},
		}},
		store,
	)

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String()+"?w=16", nil)
	req.Host = "example.test"
	req.Header.Set("Accept", "image/webp")

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get(imageContentTypeHeader); got != "image/webp" {
		t.Fatalf("%s = %q, want image/webp", imageContentTypeHeader, got)
	}
	if rec.Body.Len() == 0 {
		t.Fatal("resized body is empty")
	}
}

func TestEpisodeImageForbiddenWhenNotPublic(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("44444444-4444-4444-4444-444444444444")
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
				ID:              mediaID,
				ObjectKey:       "episodes/page.jpg",
				IsPublished:     true,
				HasPublicAccess: false,
			},
		}},
		&countingStore{objects: map[string]storedObject{}},
	)

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String(), nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
	}
}

const testMediaJWTSecret = "publira-image-server-unit-test-secret-32b"

// paidEpisodeQueries describes an episode the public rule denies, so only a
// credential naming an entitled reader can unlock the image.
func paidEpisodeQueries(mediaID, episodeID, userID uuid.UUID, credentialsVersion int32) stubTenantQueries {
	return stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID:              mediaID,
			ObjectKey:       "episodes/page.jpg",
			ContentType:     "image/jpeg",
			IsPublished:     true,
			HasPublicAccess: false,
		},
		userRef: dbmodels.GetUserByPublicIDForTenantRow{ID: userID, PublicID: "reader-public-id", Status: "active"},
		user: dbmodels.User{
			ID:                 userID,
			PublicID:           "reader-public-id",
			Status:             "active",
			CredentialsVersion: credentialsVersion,
		},
		userAccess: dbmodels.GetEpisodeImageAccessByIDForUserRow{
			ID:          mediaID,
			EpisodeID:   episodeID,
			ObjectKey:   "episodes/page.jpg",
			ContentType: "image/jpeg",
			IsPublished: true,
			HasAccess:   true,
		},
	}
}

// A browser <img> cannot send Authorization, so an entitled reader's paid body
// images arrive with the media token GetEpisodeDetail put in their URL. What
// the token buys is evaluated here against the same purchases and tickets the
// API read.
func TestEpisodeImageMediaToken(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	userID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))

	serveFrom := func(t *testing.T, queries stubTenantQueries, store *countingStore, token string) *httptest.ResponseRecorder {
		t.Helper()
		srv := newTestServerWithTokens(t,
			stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
			stubFactory{q: queries},
			store,
			tokens,
		)
		target := "/images/episodes/" + mediaID.String() +
			"?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/webp")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}
	pageStore := func() *countingStore {
		return &countingStore{objects: map[string]storedObject{
			"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
		}}
	}
	serve := func(t *testing.T, queries stubTenantQueries, token string) *httptest.ResponseRecorder {
		t.Helper()
		return serveFrom(t, queries, pageStore(), token)
	}
	// A refusal has to leave the origin untouched as well as answer 403: a body
	// read and then thrown away is one a later change could start sending.
	requireRefused := func(t *testing.T, queries stubTenantQueries, token string) {
		t.Helper()
		store := pageStore()
		rec := serveFrom(t, queries, store, token)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
		if got := store.getCount(); got != 0 {
			t.Errorf("origin gets = %d, want 0", got)
		}
	}

	issue := func(t *testing.T, scopedEpisodeID uuid.UUID, credentialsVersion int32, issuedAt time.Time) string {
		t.Helper()
		token, _, err := tokens.IssueMediaToken("reader-public-id", tenantID.String(), scopedEpisodeID.String(), credentialsVersion, issuedAt)
		if err != nil {
			t.Fatalf("IssueMediaToken() error = %v", err)
		}
		return token
	}

	// What the access query is asked about is the image on this tenant for the
	// reader the token names. A stub that answered whatever it was asked would
	// let a lookup keyed on the wrong reader or tenant pass unnoticed.
	readerAccess := dbmodels.GetEpisodeImageAccessByIDForUserParams{ID: mediaID, TenantID: tenantID, UserID: userID}

	t.Run("serves the body that a purchase or ticket unlocked", func(t *testing.T) {
		var asked dbmodels.GetEpisodeImageAccessByIDForUserParams
		queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		queries.userAccessParams = &asked
		rec := serve(t, queries, issue(t, episodeID, 4, time.Now()))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
		}
		if asked != readerAccess {
			t.Errorf("access asked for %+v, want %+v", asked, readerAccess)
		}
		if got := rec.Header().Get("Cache-Control"); got != "private, max-age=60" {
			t.Errorf("Cache-Control = %q, want %q", got, "private, max-age=60")
		}
		if rec.Body.Len() == 0 {
			t.Error("body is empty")
		}
	})

	t.Run("a token issued for another episode does not unlock this one", func(t *testing.T) {
		otherEpisodeID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
		rec := serve(t, paidEpisodeQueries(mediaID, episodeID, userID, 4), issue(t, otherEpisodeID, 4, time.Now()))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	// The tenant the request resolved to is the only one a media token is good
	// for, so a token another tenant's API issued unlocks nothing here even
	// when a reader with the same public id holds the episode on this one.
	t.Run("a token issued for another tenant does not unlock the body", func(t *testing.T) {
		otherTenantID := uuid.MustParse("99999999-9999-9999-9999-999999999999")
		token, _, err := tokens.IssueMediaToken("reader-public-id", otherTenantID.String(), episodeID.String(), 4, time.Now())
		if err != nil {
			t.Fatalf("IssueMediaToken() error = %v", err)
		}
		var asked dbmodels.GetEpisodeImageAccessByIDForUserParams
		queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		queries.userAccessParams = &asked
		requireRefused(t, queries, token)
		if asked != (dbmodels.GetEpisodeImageAccessByIDForUserParams{}) {
			t.Errorf("access asked for %+v, want no lookup for another tenant's token", asked)
		}
	})

	// The account is read again on every request rather than trusted from the
	// token, and its status is a refusal of its own: a token whose credentials
	// version still matches the row unlocks nothing for an account that is not
	// active.
	for _, status := range []string{"suspended", "inactive"} {
		t.Run("a token for an account that is "+status+" does not unlock the body", func(t *testing.T) {
			var asked dbmodels.GetEpisodeImageAccessByIDForUserParams
			queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
			queries.userRef.Status = status
			queries.user.Status = status
			queries.userAccessParams = &asked
			requireRefused(t, queries, issue(t, episodeID, 4, time.Now()))
			if asked != (dbmodels.GetEpisodeImageAccessByIDForUserParams{}) {
				t.Errorf("access asked for %+v, want no lookup for a %s account", asked, status)
			}
		})
	}

	// A refund or an expired ticket takes the grant away while the episode
	// stays published, and the token issued before it is still valid: the
	// grant read on this request is what has to stop the body.
	t.Run("a token for a reader without a purchase or ticket does not unlock a published episode", func(t *testing.T) {
		var asked dbmodels.GetEpisodeImageAccessByIDForUserParams
		queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		queries.userAccess.IsPublished = true
		queries.userAccess.HasAccess = false
		queries.userAccessParams = &asked
		requireRefused(t, queries, issue(t, episodeID, 4, time.Now()))
		if asked != readerAccess {
			t.Errorf("access asked for %+v, want %+v", asked, readerAccess)
		}
	})

	t.Run("an expired token stops working", func(t *testing.T) {
		issuedAt := time.Now().Add(-auth.MediaTokenTTL - time.Minute)
		rec := serve(t, paidEpisodeQueries(mediaID, episodeID, userID, 4), issue(t, episodeID, 4, issuedAt))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("a token from before a password change stops working", func(t *testing.T) {
		rec := serve(t, paidEpisodeQueries(mediaID, episodeID, userID, 4), issue(t, episodeID, 3, time.Now()))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	// IssueMediaToken will not mint this, so it is signed here directly: the
	// point is that image-server demands the tenant scope rather than trusting
	// the issuer to have set it.
	t.Run("a media token without a tenant does not unlock the body", func(t *testing.T) {
		claims := auth.AccessTokenClaims{
			EpisodeID:          episodeID.String(),
			CredentialsVersion: 4,
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    auth.JWTIssuer,
				Subject:   "reader-public-id",
				Audience:  jwt.ClaimStrings{auth.AudienceMedia},
				IssuedAt:  jwt.NewNumericDate(time.Now()),
				ExpiresAt: jwt.NewNumericDate(time.Now().Add(auth.MediaTokenTTL)),
			},
		}
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testMediaJWTSecret))
		if err != nil {
			t.Fatalf("SignedString: %v", err)
		}
		rec := serve(t, paidEpisodeQueries(mediaID, episodeID, userID, 4), token)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("an access token pasted into the query does not unlock the body", func(t *testing.T) {
		accessToken, _, err := tokens.Issue("reader-public-id", auth.AudiencePublic, tenantID.String(), "", 4, time.Now())
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		rec := serve(t, paidEpisodeQueries(mediaID, episodeID, userID, 4), accessToken)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})
}

// A free episode's image URLs carry a media token that names no reader, so it
// reaches image-server on the same code path an entitled reader's does. It must
// leave the decision exactly where a request with no token at all leaves it:
// with the public rule.
func TestEpisodeImageFreeEpisodeMediaTokenGrantsNothing(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))

	freeToken, _, err := tokens.IssueFreeEpisodeMediaToken(tenantID.String(), episodeID.String(), time.Now())
	if err != nil {
		t.Fatalf("IssueFreeEpisodeMediaToken() error = %v", err)
	}

	// The synthetic subject is not a public_id any row can hold, which is what
	// the real query answers with here.
	queriesFor := func(isPublished, hasPublicAccess bool) stubTenantQueries {
		return stubTenantQueries{
			public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
				ID:              mediaID,
				ObjectKey:       "episodes/page.jpg",
				ContentType:     "image/jpeg",
				IsPublished:     isPublished,
				HasPublicAccess: hasPublicAccess,
			},
			userRefErr: sql.ErrNoRows,
		}
	}

	serve := func(t *testing.T, queries stubTenantQueries, token string) *httptest.ResponseRecorder {
		t.Helper()
		srv := newTestServerWithTokens(t,
			stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
			stubFactory{q: queries},
			&countingStore{objects: map[string]storedObject{
				"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
			}},
			tokens,
		)
		target := "/images/episodes/" + mediaID.String()
		if token != "" {
			target += "?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
		}
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/webp")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	t.Run("a paid body is forbidden, with the free token exactly as without it", func(t *testing.T) {
		for name, token := range map[string]string{"with the token": freeToken, "without it": ""} {
			rec := serve(t, queriesFor(true, false), token)
			if rec.Code != http.StatusForbidden {
				t.Errorf("%s: status = %d, want %d", name, rec.Code, http.StatusForbidden)
			}
		}
	})

	t.Run("an unpublished body is forbidden", func(t *testing.T) {
		rec := serve(t, queriesFor(false, true), freeToken)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
		}
	})

	// A token issued for one episode is presented against another episode's
	// free page. It changes nothing, because the public rule is what answered.
	t.Run("a token issued for another episode changes nothing", func(t *testing.T) {
		other := uuid.MustParse("99999999-9999-9999-9999-999999999999")
		otherToken, _, issueErr := tokens.IssueFreeEpisodeMediaToken(tenantID.String(), other.String(), time.Now())
		if issueErr != nil {
			t.Fatalf("IssueFreeEpisodeMediaToken() error = %v", issueErr)
		}
		if rec := serve(t, queriesFor(true, false), otherToken); rec.Code != http.StatusForbidden {
			t.Errorf("paid body: status = %d, want %d", rec.Code, http.StatusForbidden)
		}
		if rec := serve(t, queriesFor(true, true), otherToken); rec.Code != http.StatusOK {
			t.Errorf("free body: status = %d, want %d", rec.Code, http.StatusOK)
		}
	})

	t.Run("a published free body is served, and stays shared-cacheable", func(t *testing.T) {
		rec := serve(t, queriesFor(true, true), freeToken)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "public, max-age=3600" {
			t.Errorf("Cache-Control = %q, want %q", got, "public, max-age=3600")
		}
	})
}

// What a page costs to extract must not depend on whether its episode is sold,
// so a free body is delivered as ciphertext on both paths that serve one: the
// public branch a reader with no credential takes, and the entitled branch a
// signed-in reader's bearer takes.
func TestEpisodeImageFreeEpisodeEncryption(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	userID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))

	// The free path's synthetic subject is a public_id no row can hold, so a
	// request carrying it resolves no reader and lands on the public branch.
	anonymousQueries := stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID:              mediaID,
			EpisodeID:       episodeID,
			ObjectKey:       "episodes/page.jpg",
			ContentType:     "image/jpeg",
			IsPublished:     true,
			HasPublicAccess: true,
		},
		userRefErr: sql.ErrNoRows,
	}

	serve := func(t *testing.T, queries stubTenantQueries, token, bearer string) *httptest.ResponseRecorder {
		t.Helper()
		srv := newTestServerWithTokens(t,
			stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
			stubFactory{q: queries},
			&countingStore{objects: map[string]storedObject{
				"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
			}},
			tokens,
		)
		target := "/images/episodes/" + mediaID.String()
		if token != "" {
			target += "?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
		}
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/webp")
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	issueFree := func(t *testing.T, at time.Time) string {
		t.Helper()
		token, _, err := tokens.IssueFreeEpisodeMediaToken(tenantID.String(), episodeID.String(), at)
		if err != nil {
			t.Fatalf("IssueFreeEpisodeMediaToken() error = %v", err)
		}
		return token
	}

	// The rendition behind the ciphertext is a WebP, so its container is what
	// says a decryption produced the page rather than more noise.
	isWebP := func(data []byte) bool {
		return len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP"
	}

	assertEncrypted := func(t *testing.T, rec *httptest.ResponseRecorder, cacheControl string) {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
			t.Errorf("Content-Type = %q, want application/octet-stream", got)
		}
		if got := rec.Header().Get(imageEncryptionHeader); got != imageEncryptionAlgorithm {
			t.Errorf("%s = %q, want %q", imageEncryptionHeader, got, imageEncryptionAlgorithm)
		}
		if got := rec.Header().Get(imageContentTypeHeader); got != "image/webp" {
			t.Errorf("%s = %q, want image/webp", imageContentTypeHeader, got)
		}
		if rec.Header().Get(imageKeyIDHeader) == "" {
			t.Errorf("%s is empty", imageKeyIDHeader)
		}
		if got := rec.Header().Get("Cache-Control"); got != cacheControl {
			t.Errorf("Cache-Control = %q, want %q", got, cacheControl)
		}
		if isWebP(rec.Body.Bytes()) {
			t.Error("the response body is the rendition itself, not ciphertext")
		}
	}

	decrypt := func(t *testing.T, rec *httptest.ResponseRecorder, rawToken, subject string) []byte {
		t.Helper()
		plain, err := (imageCipher{rawToken: rawToken, subject: subject}).xor(rec.Body.Bytes(), rec.Header().Get(imageKeyIDHeader))
		if err != nil {
			t.Fatalf("xor: %v", err)
		}
		return plain
	}

	t.Run("the material on the URL decrypts the response", func(t *testing.T) {
		token := issueFree(t, time.Now())
		rec := serve(t, anonymousQueries, token, "")
		assertEncrypted(t, rec, "public, max-age=3600")
		if !isWebP(decrypt(t, rec, token, auth.FreeEpisodeMediaSubject)) {
			t.Error("the response did not decrypt to the rendition")
		}
	})

	// The material rotates daily and stays valid for two windows, so a reader
	// holding yesterday's URL decodes what that URL was handed.
	t.Run("the previous window's material still decrypts the response", func(t *testing.T) {
		token := issueFree(t, time.Now().Add(-auth.FreeEpisodeMediaTokenWindow))
		rec := serve(t, anonymousQueries, token, "")
		assertEncrypted(t, rec, "public, max-age=3600")
		if !isWebP(decrypt(t, rec, token, auth.FreeEpisodeMediaSubject)) {
			t.Error("the response did not decrypt to the rendition")
		}
	})

	// Dropping or corrupting the material is not a way to ask for the page in
	// the clear: the response is encrypted under the current window's token,
	// which image-server derives for itself.
	for name, token := range map[string]string{
		"nothing is presented":     "",
		"the material is mangled":  "not-a-jwt",
		"the material has expired": issueFree(t, time.Now().Add(-3*auth.FreeEpisodeMediaTokenWindow)),
	} {
		t.Run("the response is still ciphertext when "+name, func(t *testing.T) {
			rec := serve(t, anonymousQueries, token, "")
			assertEncrypted(t, rec, "public, max-age=3600")
			if !isWebP(decrypt(t, rec, issueFree(t, time.Now()), auth.FreeEpisodeMediaSubject)) {
				t.Error("the response was not encrypted under the current window's material")
			}
		})
	}

	t.Run("a signed-in reader's bearer decrypts the same body", func(t *testing.T) {
		queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		queries.public.EpisodeID = episodeID
		queries.public.HasPublicAccess = true
		bearer, _, err := tokens.Issue("reader-public-id", auth.AudiencePublic, tenantID.String(), "", 4, time.Now())
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		rec := serve(t, queries, "", bearer)
		assertEncrypted(t, rec, "private, max-age=60")
		if !isWebP(decrypt(t, rec, bearer, "reader-public-id")) {
			t.Error("the response did not decrypt to the rendition")
		}
	})

	t.Run("a bearer whose session signed out decrypts nothing", func(t *testing.T) {
		queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		queries.public.EpisodeID = episodeID
		queries.public.HasPublicAccess = false
		queries.signedOut = true
		bearer, _, err := tokens.Issue("reader-public-id", auth.AudiencePublic, tenantID.String(), "", 4, time.Now())
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		if rec := serve(t, queries, "", bearer); rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	// The console renders bodies with an <img>, which cannot decrypt, so its
	// responses are not encrypted, and it serves a body to staff alone: the
	// public rule, and the reader credentials it stands beside, are the
	// storefront's.
	t.Run("the console host serves a free body to no one but staff", func(t *testing.T) {
		readerQueries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
		readerQueries.public.EpisodeID = episodeID
		readerQueries.public.HasPublicAccess = true
		bearer, _, err := tokens.Issue("reader-public-id", auth.AudiencePublic, tenantID.String(), "", 4, time.Now())
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		readerMedia, _, err := tokens.IssueMediaToken("reader-public-id", tenantID.String(), episodeID.String(), 4, time.Now())
		if err != nil {
			t.Fatalf("IssueMediaToken() error = %v", err)
		}

		for _, tc := range []struct {
			name          string
			queries       stubTenantQueries
			token, bearer string
		}{
			{"a request with no credential", anonymousQueries, "", ""},
			{"a request with the free material", anonymousQueries, issueFree(t, time.Now()), ""},
			{"a signed-in reader's bearer", readerQueries, "", bearer},
			{"a reader's media token", readerQueries, readerMedia, ""},
		} {
			t.Run(tc.name, func(t *testing.T) {
				srv := newTestServerWithTokens(t,
					stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, console: true},
					stubFactory{q: tc.queries},
					&countingStore{objects: map[string]storedObject{
						"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
					}},
					tokens,
				)
				target := "/images/episodes/" + mediaID.String()
				if tc.token != "" {
					target += "?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(tc.token)
				}
				req := httptest.NewRequest(http.MethodGet, target, nil)
				req.Host = "admin.example.test"
				req.Header.Set("Accept", "image/webp")
				if tc.bearer != "" {
					req.Header.Set("Authorization", "Bearer "+tc.bearer)
				}
				rec := httptest.NewRecorder()
				srv.ServeHTTP(rec, req)
				if rec.Code != http.StatusForbidden {
					t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
				}
				if isWebP(rec.Body.Bytes()) {
					t.Error("the refusal carries the rendition")
				}
			})
		}
	})

	// The material names no reader, so it cannot be spent as one: the public
	// rule is still what decides whether the body is served at all.
	t.Run("the material unlocks nothing on its own", func(t *testing.T) {
		paid := anonymousQueries
		paid.public.HasPublicAccess = false
		unpublished := anonymousQueries
		unpublished.public.IsPublished = false

		for name, queries := range map[string]stubTenantQueries{"a paid body": paid, "an unpublished body": unpublished} {
			for material, token := range map[string]string{"with the material": issueFree(t, time.Now()), "without it": ""} {
				if rec := serve(t, queries, token, ""); rec.Code != http.StatusForbidden {
					t.Errorf("%s %s: status = %d, want %d", name, material, rec.Code, http.StatusForbidden)
				}
			}
		}
	})
}

func TestEpisodeImageMediaTokenEncryptsAfterSharedConversionCache(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	userID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))
	store := &countingStore{objects: map[string]storedObject{
		"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}
	srv := newTestServerWithTokens(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: paidEpisodeQueries(mediaID, episodeID, userID, 4)},
		store,
		tokens,
	)

	issue := func(t *testing.T, at time.Time) string {
		t.Helper()
		token, _, err := tokens.IssueMediaToken("reader-public-id", tenantID.String(), episodeID.String(), 4, at)
		if err != nil {
			t.Fatalf("IssueMediaToken: %v", err)
		}
		return token
	}
	serve := func(t *testing.T, token string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String()+"?t="+url.QueryEscape(token), nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/webp")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	firstToken := issue(t, time.Now())
	first := serve(t, firstToken)
	if first.Code != http.StatusOK {
		t.Fatalf("first status = %d, body = %q", first.Code, first.Body.String())
	}
	if got := first.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Fatalf("first Content-Type = %q, want application/octet-stream", got)
	}
	if got := first.Header().Get(imageEncryptionHeader); got != imageEncryptionAlgorithm {
		t.Fatalf("first %s = %q, want %q", imageEncryptionHeader, got, imageEncryptionAlgorithm)
	}
	if got := first.Header().Get(imageContentTypeHeader); got != "image/webp" {
		t.Fatalf("first %s = %q, want image/webp", imageContentTypeHeader, got)
	}
	keyID := first.Header().Get(imageKeyIDHeader)
	if keyID == "" {
		t.Fatalf("first %s is empty", imageKeyIDHeader)
	}
	if got := first.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("first X-Content-Type-Options = %q, want nosniff", got)
	}
	firstPlain, err := (imageCipher{rawToken: firstToken, subject: "reader-public-id"}).xor(first.Body.Bytes(), keyID)
	if err != nil {
		t.Fatalf("first decrypt: %v", err)
	}
	if bytes.Equal(firstPlain, first.Body.Bytes()) {
		t.Fatal("first response was not encrypted")
	}

	secondToken := issue(t, time.Now().Add(time.Second))
	second := serve(t, secondToken)
	if second.Code != http.StatusOK {
		t.Fatalf("second status = %d, body = %q", second.Code, second.Body.String())
	}
	if got := second.Header().Get(imageCacheHeader); got != "hit" {
		t.Fatalf("second %s = %q, want hit", imageCacheHeader, got)
	}
	if got := second.Header().Get(imageKeyIDHeader); got != keyID {
		t.Fatalf("second %s = %q, want %q", imageKeyIDHeader, got, keyID)
	}
	if bytes.Equal(first.Body.Bytes(), second.Body.Bytes()) {
		t.Fatal("different media tokens produced identical ciphertext")
	}
	secondPlain, err := (imageCipher{rawToken: secondToken, subject: "reader-public-id"}).xor(second.Body.Bytes(), keyID)
	if err != nil {
		t.Fatalf("second decrypt: %v", err)
	}
	if !bytes.Equal(firstPlain, secondPlain) {
		t.Fatal("different encrypted responses did not decrypt to one cached rendition")
	}
	if got := store.getCount(); got != 1 {
		t.Fatalf("origin gets = %d, want 1", got)
	}
}

func unpublishedPaidEpisodeQueries(mediaID, episodeID, userID uuid.UUID, credentialsVersion int32, tenantID uuid.UUID, roles []string) stubTenantQueries {
	q := paidEpisodeQueries(mediaID, episodeID, userID, credentialsVersion)
	q.public.IsPublished = false
	q.public.HasPublicAccess = false
	q.userAccess.IsPublished = false
	q.userAccess.HasAccess = false
	q.adminImage = dbmodels.GetEpisodeImageByIDForTenantRow{
		ID:          mediaID,
		EpisodeID:   episodeID,
		ObjectKey:   "episodes/page.jpg",
		ContentType: "image/jpeg",
	}
	q.adminImageTenant = tenantID
	q.roles = roles
	q.userRef = dbmodels.GetUserByPublicIDForTenantRow{ID: userID, PublicID: "admin-public-id", Status: "active"}
	q.user = dbmodels.User{
		ID:                 userID,
		PublicID:           "admin-public-id",
		Status:             "active",
		CredentialsVersion: credentialsVersion,
	}
	return q
}

// An image requested on the console host accepts a distinct audience so a
// copied preview URL cannot be replayed on the storefront, and tenant staff
// can see draft / paid bodies the public rule would 403.
func TestEpisodeImageAdminMediaToken(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	userID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))

	// The site is the resolver's answer, so a request reaches the staff
	// preview rules by arriving on a host the console lookup matches and
	// nothing else.
	consoleHost := stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, console: true}
	storefrontHost := stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}}

	serve := func(t *testing.T, queries stubTenantQueries, token string, resolver ResolverQuerier) *httptest.ResponseRecorder {
		t.Helper()
		srv := newTestServerWithTokens(t,
			resolver,
			stubFactory{q: queries},
			&countingStore{objects: map[string]storedObject{
				"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
			}},
			tokens,
		)
		target := "/images/episodes/" + mediaID.String() +
			"?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Host = "admin.example.test"
		req.Header.Set("Accept", "image/webp")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	issue := func(t *testing.T, scopedEpisodeID uuid.UUID, credentialsVersion int32, issuedAt time.Time) string {
		t.Helper()
		token, _, err := tokens.IssueAdminMediaToken("admin-public-id", tenantID.String(), scopedEpisodeID.String(), credentialsVersion, issuedAt)
		if err != nil {
			t.Fatalf("IssueAdminMediaToken() error = %v", err)
		}
		return token
	}

	staffQueries := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 4, tenantID, []string{auth.RoleTenantEditor})

	for _, role := range []string{auth.RoleTenantAdmin, auth.RoleTenantEditor, auth.RoleTenantAuditor} {
		t.Run("serves a draft paid body to "+role, func(t *testing.T) {
			queries := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 4, tenantID, []string{role})
			rec := serve(t, queries, issue(t, episodeID, 4, time.Now()), consoleHost)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
			}
			if got := rec.Header().Get("Cache-Control"); got != "private, max-age=60" {
				t.Errorf("Cache-Control = %q, want %q", got, "private, max-age=60")
			}
			// The console renders bodies with an <img>, which cannot decrypt.
			if got := rec.Header().Get(imageEncryptionHeader); got != "" {
				t.Errorf("%s = %q, want no header", imageEncryptionHeader, got)
			}
			if got := rec.Header().Get("Content-Type"); got != "image/webp" {
				t.Errorf("Content-Type = %q, want image/webp", got)
			}
			if rec.Body.Len() == 0 {
				t.Error("body is empty")
			}
		})
	}

	t.Run("a published free body is refused without a staff token", func(t *testing.T) {
		queries := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 4, tenantID, []string{auth.RoleTenantEditor})
		queries.public.IsPublished = true
		queries.public.HasPublicAccess = true
		if rec := serve(t, queries, "", consoleHost); rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("the storefront host ignores an admin-media token", func(t *testing.T) {
		rec := serve(t, staffQueries, issue(t, episodeID, 4, time.Now()), storefrontHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("a reader media token does not unlock a draft on the console host", func(t *testing.T) {
		token, _, err := tokens.IssueMediaToken("admin-public-id", tenantID.String(), episodeID.String(), 4, time.Now())
		if err != nil {
			t.Fatalf("IssueMediaToken() error = %v", err)
		}
		rec := serve(t, staffQueries, token, consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("a token issued for another episode does not unlock this one", func(t *testing.T) {
		otherEpisodeID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
		rec := serve(t, staffQueries, issue(t, otherEpisodeID, 4, time.Now()), consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("an expired token stops working", func(t *testing.T) {
		issuedAt := time.Now().Add(-auth.MediaTokenTTL - time.Minute)
		rec := serve(t, staffQueries, issue(t, episodeID, 4, issuedAt), consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("a token from before a password change stops working", func(t *testing.T) {
		rec := serve(t, staffQueries, issue(t, episodeID, 3, time.Now()), consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("a user without a tenant staff role does not unlock the body", func(t *testing.T) {
		queries := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 4, tenantID, nil)
		rec := serve(t, queries, issue(t, episodeID, 4, time.Now()), consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("another tenant's image is not found", func(t *testing.T) {
		otherTenantID := uuid.MustParse("99999999-9999-9999-9999-999999999999")
		queries := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 4, otherTenantID, []string{auth.RoleTenantAdmin})
		rec := serve(t, queries, issue(t, episodeID, 4, time.Now()), consoleHost)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
		}
	})

	t.Run("an admin access token pasted into the query does not unlock the body", func(t *testing.T) {
		accessToken, _, err := tokens.Issue("admin-public-id", auth.AudienceAdmin, tenantID.String(), auth.RoleTenantEditor, 4, time.Now())
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		rec := serve(t, staffQueries, accessToken, consoleHost)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})
}

// recordingFactory names the login whose pool a request was answered from.
type recordingFactory struct {
	login string
	q     TenantScopedQuerier
	used  *string
}

func (f recordingFactory) ForTenant(context.Context, uuid.UUID) (TenantScopedQuerier, func(), error) {
	*f.used = f.login
	return f.q, func() {}, nil
}

// The two pools are two PostgreSQL logins, and the host a request arrived on
// is what picks between them. One process serving both sites is only as
// separated as this choice: a console host answered as publira_public would
// read the console's rows through the storefront's login. The object store is
// resolved on the same login, so the original is read from the site's own
// store as well.
func TestTenantScopedQueriesFollowTheHostTheRequestArrivedOn(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	queries := stubTenantQueries{
		creator: dbmodels.GetCreatorImageByIDForTenantRow{
			ObjectKey:   "creators/avatar.jpg",
			ContentType: "image/jpeg",
		},
		creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
	}

	for name, resolver := range map[string]stubResolver{
		"publira_public": {tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		"publira_admin":  {tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, console: true},
	} {
		t.Run("a request is answered as "+name, func(t *testing.T) {
			used := ""
			stores := map[string]*countingStore{}
			for _, login := range []string{"publira_public", "publira_admin"} {
				stores[login] = &countingStore{objects: map[string]storedObject{
					"creators/avatar.jpg": {data: testJPEG(), contentType: "image/jpeg"},
				}}
			}
			srv := newTestServerWithSites(t,
				resolver,
				SiteDB{Tenants: recordingFactory{login: "publira_public", q: queries, used: &used}, Objects: stores["publira_public"]},
				SiteDB{Tenants: recordingFactory{login: "publira_admin", q: queries, used: &used}, Objects: stores["publira_admin"]},
				nil,
				auth.NewTokenManager([]byte(testMediaJWTSecret)),
			)

			req := httptest.NewRequest(http.MethodGet, "/images/creators/"+mediaID.String(), nil)
			req.Host = "example.test"
			req.Header.Set("Accept", "image/webp")
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
			}
			if used != name {
				t.Errorf("answered as %q, want %q", used, name)
			}
			for login, store := range stores {
				if gets, want := store.getCount(), login == name; (gets > 0) != want {
					t.Errorf("%s store read %d times, want reads = %v", login, gets, want)
				}
			}
		})
	}
}

// A server that serves one site is given no SiteDB for the other, and a host
// of that other site is not found rather than answered as the login it has.
// A console URL carried to a storefront-only server is therefore refused, staff
// preview and all, and a storefront URL to a console-only one.
func TestAHostOfASiteTheServerIsNotGivenIsNotFound(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	queries := stubTenantQueries{
		creator: dbmodels.GetCreatorImageByIDForTenantRow{
			ObjectKey:   "creators/avatar.jpg",
			ContentType: "image/jpeg",
		},
		creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
	}
	storefront := stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}}
	console := stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, console: true}
	images := stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}, images: true}

	for _, tc := range []struct {
		name     string
		resolver stubResolver
		served   string
		want     int
	}{
		{"a storefront host on a storefront-only server", storefront, "storefront", http.StatusOK},
		{"a console host on a storefront-only server", console, "storefront", http.StatusNotFound},
		{"an image host on a storefront-only server", images, "storefront", http.StatusOK},
		{"a console host on a console-only server", console, "console", http.StatusOK},
		{"a storefront host on a console-only server", storefront, "console", http.StatusNotFound},
		{"an image host on a console-only server", images, "console", http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("PUBLIRA_REDIS_URL", "disabled")
			site := SiteDB{
				Resolver: tc.resolver,
				Tenants:  stubFactory{q: queries},
				Objects: &countingStore{objects: map[string]storedObject{
					"creators/avatar.jpg": {data: testJPEG(), contentType: "image/jpeg"},
				}},
			}
			var public, admin SiteDB
			if tc.served == "storefront" {
				public = site
			} else {
				admin = site
			}
			srv, err := NewHandler(public, admin, nil, auth.NewTokenManager([]byte(testMediaJWTSecret)), nil, 0, "")
			if err != nil {
				t.Fatalf("NewHandler: %v", err)
			}
			t.Cleanup(func() { _ = srv.Close() })

			req := httptest.NewRequest(http.MethodGet, "/images/creators/"+mediaID.String(), nil)
			req.Host = "example.test"
			req.Header.Set("Accept", "image/webp")
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d; body = %q", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestCreatorImageConvertsToWebP(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	jpegBytes := testJPEG()
	store := &countingStore{
		objects: map[string]storedObject{
			"creators/avatar.jpg": {data: jpegBytes, contentType: "image/jpeg"},
		},
	}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			creator: dbmodels.GetCreatorImageByIDForTenantRow{
				ObjectKey:   "creators/avatar.jpg",
				ContentType: "image/jpeg",
			},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}},
		store,
	)

	req := httptest.NewRequest(http.MethodGet, "/images/creators/"+mediaID.String(), nil)
	req.Host = "example.test"
	req.Header.Set("Accept", "image/webp")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "image/webp" {
		t.Fatalf("Content-Type = %q, want image/webp", got)
	}
}

// A genre eye-catch is addressed by image, ratio, and width, the way a label's
// is, and only the variant stored under all three is served.
func TestGenreImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
	queries := stubTenantQueries{
		genre: dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/genres/GENRE0000001/portrait_600w.jpg",
			ContentType: "image/jpeg",
		},
		genreKey: genreVariantKey{
			genreImageID: mediaID,
			tenantID:     tenantID,
			variantType:  "portrait",
			width:        600,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/genres/GENRE0000001/portrait_600w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: queries},
		store,
	)

	cases := []struct {
		path string
		want int
	}{
		{path: "/images/genres/" + mediaID.String() + "/portrait/600", want: http.StatusOK},
		// The version query only keeps a cached response from being reused. The
		// route still answers the ratio it names, whatever version is asked for.
		{path: "/images/genres/" + mediaID.String() + "/portrait/600?v=11111111-1111-4111-8111-111111111111", want: http.StatusOK},
		{path: "/images/genres/" + mediaID.String() + "/portrait/900", want: http.StatusNotFound},
		{path: "/images/genres/" + mediaID.String() + "/square/600", want: http.StatusNotFound},
		{path: "/images/genres/" + mediaID.String() + "/portrait/wide", want: http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A series eye-catch is addressed by image, ratio, and width on the tenant the
// host resolved to, and only the variant stored under all four is served:
// another width, another ratio, or the same image asked for on another
// tenant's host is not found.
func TestSeriesImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	otherTenantID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	mediaID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
	queries := stubTenantQueries{
		series: dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/series/SERIES000001/portrait_600w.jpg",
			ContentType: "image/jpeg",
		},
		seriesKey: dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams{
			SeriesImageID: mediaID,
			TenantID:      tenantID,
			VariantType:   "portrait",
			Width:         600,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/series/SERIES000001/portrait_600w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}

	for _, tc := range []struct {
		name     string
		tenantID uuid.UUID
		path     string
		want     int
	}{
		{"the stored variant", tenantID, "/images/series/" + mediaID.String() + "/portrait/600", http.StatusOK},
		{"another width", tenantID, "/images/series/" + mediaID.String() + "/portrait/900", http.StatusNotFound},
		{"another ratio", tenantID, "/images/series/" + mediaID.String() + "/square/600", http.StatusNotFound},
		{"the variant on another tenant's host", otherTenantID, "/images/series/" + mediaID.String() + "/portrait/600", http.StatusNotFound},
		{"a malformed width", tenantID, "/images/series/" + mediaID.String() + "/portrait/wide", http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := newTestServer(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tc.tenantID, Domain: "example.test"}},
				stubFactory{q: queries},
				store,
			)
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A label's image is addressed by image, ratio, and width on the tenant the
// host resolved to, the way a series' is, and only the variant stored under
// all four is served.
func TestLabelImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	otherTenantID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	mediaID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
	queries := stubTenantQueries{
		label: dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/labels/LABEL0000001/portrait_600w.jpg",
			ContentType: "image/jpeg",
		},
		labelKey: dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams{
			LabelImageID: mediaID,
			TenantID:     tenantID,
			VariantType:  "portrait",
			Width:        600,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/labels/LABEL0000001/portrait_600w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}

	for _, tc := range []struct {
		name     string
		tenantID uuid.UUID
		path     string
		want     int
	}{
		{"the stored variant", tenantID, "/images/labels/" + mediaID.String() + "/portrait/600", http.StatusOK},
		{"another width", tenantID, "/images/labels/" + mediaID.String() + "/portrait/900", http.StatusNotFound},
		{"another ratio", tenantID, "/images/labels/" + mediaID.String() + "/square/600", http.StatusNotFound},
		{"the variant on another tenant's host", otherTenantID, "/images/labels/" + mediaID.String() + "/portrait/600", http.StatusNotFound},
		{"a malformed width", tenantID, "/images/labels/" + mediaID.String() + "/portrait/wide", http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := newTestServer(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tc.tenantID, Domain: "example.test"}},
				stubFactory{q: queries},
				store,
			)
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// An episode eye-catch is addressed by image, ratio, and width, the way a
// series' is, and only the variant stored under all three is served. It is a
// route of its own, apart from the pages of the body under /images/episodes.
func TestEpisodeEyeCatchImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
	queries := stubTenantQueries{
		episodeEyeCatch: dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/episode-eye-catches/EPISODE00001/portrait_600w.jpg",
			ContentType: "image/jpeg",
		},
		episodeEyeKey: episodeEyeCatchVariantKey{
			imageID:     mediaID,
			tenantID:    tenantID,
			variantType: "portrait",
			width:       600,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/episode-eye-catches/EPISODE00001/portrait_600w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: queries},
		store,
	)

	cases := []struct {
		path string
		want int
	}{
		{path: "/images/episode-eye-catches/" + mediaID.String() + "/portrait/600", want: http.StatusOK},
		// The version query only keeps a cached response from being reused. The
		// route still answers the ratio it names, whatever version is asked for.
		{path: "/images/episode-eye-catches/" + mediaID.String() + "/portrait/600?v=11111111-1111-4111-8111-111111111111", want: http.StatusOK},
		{path: "/images/episode-eye-catches/" + mediaID.String() + "/portrait/900", want: http.StatusNotFound},
		{path: "/images/episode-eye-catches/" + mediaID.String() + "/square/600", want: http.StatusNotFound},
		{path: "/images/episode-eye-catches/" + mediaID.String() + "/portrait/wide", want: http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A volume cover is addressed by image, ratio, and width, the way an episode
// eye-catch is, and only the variant stored under all three is served.
func TestVolumeCoverImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	queries := stubTenantQueries{
		volumeCover: dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/volume-covers/VOLUME000001/portrait_600w.jpg",
			ContentType: "image/jpeg",
		},
		volumeCoverKey: episodeEyeCatchVariantKey{
			imageID:     mediaID,
			tenantID:    tenantID,
			variantType: "portrait",
			width:       600,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/volume-covers/VOLUME000001/portrait_600w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: queries},
		store,
	)

	cases := []struct {
		path string
		want int
	}{
		{path: "/images/volume-covers/" + mediaID.String() + "/portrait/600", want: http.StatusOK},
		{path: "/images/volume-covers/" + mediaID.String() + "/portrait/600?v=11111111-1111-4111-8111-111111111111", want: http.StatusOK},
		{path: "/images/volume-covers/" + mediaID.String() + "/portrait/900", want: http.StatusNotFound},
		{path: "/images/volume-covers/" + mediaID.String() + "/square/600", want: http.StatusNotFound},
		{path: "/images/volume-covers/" + mediaID.String() + "/portrait/wide", want: http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

// A campaign banner image is addressed by image, ratio, and width, the way a
// genre eye-catch is, and only the variant stored under all three is served.
func TestCampaignBannerImageServesTheStoredVariant(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("99999999-9999-9999-9999-999999999999")
	queries := stubTenantQueries{
		banner: dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow{
			ObjectKey:   "tenants/acme/campaign-banners/BANNER000001/landscape_800w.jpg",
			ContentType: "image/jpeg",
		},
		bannerKey: bannerVariantKey{
			imageID:     mediaID,
			tenantID:    tenantID,
			variantType: "landscape",
			width:       800,
		},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/campaign-banners/BANNER000001/landscape_800w.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: queries},
		store,
	)

	cases := []struct {
		path string
		want int
	}{
		{path: "/images/campaign-banners/" + mediaID.String() + "/landscape/800", want: http.StatusOK},
		{path: "/images/campaign-banners/" + mediaID.String() + "/landscape/800?v=11111111-1111-4111-8111-111111111111", want: http.StatusOK},
		{path: "/images/campaign-banners/" + mediaID.String() + "/landscape/1200", want: http.StatusNotFound},
		{path: "/images/campaign-banners/" + mediaID.String() + "/square/800", want: http.StatusNotFound},
		{path: "/images/campaign-banners/" + mediaID.String() + "/landscape/wide", want: http.StatusBadRequest},
		{path: "/images/campaign-banners/not-a-uuid/landscape/800", want: http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestTenantImageServesStoredIcon(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	store := &countingStore{
		objects: map[string]storedObject{
			"tenants/acme/icons/icon.png": {data: testJPEG(), contentType: "image/png"},
		},
	}
	var params dbmodels.GetTenantImageVariantByTypeForTenantParams
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			tenant: dbmodels.GetTenantImageVariantByTypeForTenantRow{
				ObjectKey:   "tenants/acme/icons/icon.png",
				ContentType: "image/png",
			},
			tenantKey: tenantVariantKey{
				tenantImageID: mediaID,
				tenantID:      tenantID,
				variantType:   "icon",
			},
			tenantParams: &params,
		}},
		store,
	)

	req := httptest.NewRequest(http.MethodGet, "/images/tenants/"+mediaID.String()+"/icon", nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "public, max-age=3600" {
		t.Fatalf("Cache-Control = %q, want public, max-age=3600", got)
	}
	if params.TenantImageID != mediaID {
		t.Fatalf("tenant_image_id = %s, want %s", params.TenantImageID, mediaID)
	}
	if params.TenantID != tenantID {
		t.Fatalf("tenant_id = %s, want %s", params.TenantID, tenantID)
	}
	if params.VariantType != "icon" {
		t.Fatalf("variant_type = %q, want icon", params.VariantType)
	}
}

// A reader's icon is served on either of the tenant's hosts, under the public
// cache rule a creator's icon is, and only while the account elects it: an
// image of another tenant, or one its reader replaced or removed, is not found.
func TestUserImageServesTheElectedIcon(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	otherTenantID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	mediaID := uuid.MustParse("99999999-9999-9999-9999-999999999999")
	supersededID := uuid.MustParse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
	queries := stubTenantQueries{
		userIcon: dbmodels.GetUserIconImageByIDForTenantRow{
			ObjectKey:   "tenants/acme/users/READER000001/icon-original.jpg",
			ContentType: "image/jpeg",
		},
		userIconKey: dbmodels.GetUserIconImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/users/READER000001/icon-original.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}

	for name, console := range map[string]bool{"storefront": false, "console": true} {
		t.Run(name, func(t *testing.T) {
			for _, tc := range []struct {
				name     string
				tenantID uuid.UUID
				path     string
				want     int
			}{
				{"the elected icon", tenantID, "/images/users/" + mediaID.String(), http.StatusOK},
				{"an icon the account no longer elects", tenantID, "/images/users/" + supersededID.String(), http.StatusNotFound},
				{"the icon on another tenant's host", otherTenantID, "/images/users/" + mediaID.String(), http.StatusNotFound},
				{"a malformed id", tenantID, "/images/users/not-a-uuid", http.StatusBadRequest},
			} {
				t.Run(tc.name, func(t *testing.T) {
					srv := newTestServer(t,
						stubResolver{tenant: dbmodels.Tenant{ID: tc.tenantID, Domain: "example.test"}, console: console},
						stubFactory{q: queries},
						store,
					)
					req := httptest.NewRequest(http.MethodGet, tc.path, nil)
					req.Host = "example.test"
					req.Header.Set("Accept", "image/webp")
					rec := httptest.NewRecorder()
					srv.ServeHTTP(rec, req)
					if rec.Code != tc.want {
						t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
					}
					if tc.want != http.StatusOK {
						return
					}
					if got := rec.Header().Get("Cache-Control"); got != "public, max-age=3600" {
						t.Fatalf("Cache-Control = %q, want public, max-age=3600", got)
					}
					if got := rec.Header().Get("Content-Type"); got != "image/webp" {
						t.Fatalf("Content-Type = %q, want image/webp", got)
					}
				})
			}
		})
	}
}

// A tenant's reader icon preset is served on either of the tenant's hosts,
// under the public cache rule a reader's own icon is, and only while it
// exists: a deleted preset, or one of another tenant, is not found.
func TestReaderIconPresetImageServesAPresetTheTenantHolds(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	otherTenantID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	presetID := uuid.MustParse("99999999-9999-9999-9999-999999999999")
	deletedID := uuid.MustParse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
	queries := stubTenantQueries{
		preset: dbmodels.GetReaderIconPresetImageForTenantRow{
			ObjectKey:   "tenants/acme/reader-icon-presets/preset-original.jpg",
			ContentType: "image/jpeg",
		},
		presetKey: dbmodels.GetReaderIconPresetImageForTenantParams{ReaderIconPresetID: presetID, TenantID: tenantID},
	}
	store := &countingStore{objects: map[string]storedObject{
		"tenants/acme/reader-icon-presets/preset-original.jpg": {data: testJPEG(), contentType: "image/jpeg"},
	}}

	for name, console := range map[string]bool{"storefront": false, "console": true} {
		t.Run(name, func(t *testing.T) {
			for _, tc := range []struct {
				name     string
				tenantID uuid.UUID
				path     string
				want     int
			}{
				{"a preset the tenant holds", tenantID, "/images/reader-icon-presets/" + presetID.String(), http.StatusOK},
				{"a deleted preset", tenantID, "/images/reader-icon-presets/" + deletedID.String(), http.StatusNotFound},
				{"the preset on another tenant's host", otherTenantID, "/images/reader-icon-presets/" + presetID.String(), http.StatusNotFound},
				{"a malformed id", tenantID, "/images/reader-icon-presets/not-a-uuid", http.StatusBadRequest},
			} {
				t.Run(tc.name, func(t *testing.T) {
					srv := newTestServer(t,
						stubResolver{tenant: dbmodels.Tenant{ID: tc.tenantID, Domain: "example.test"}, console: console},
						stubFactory{q: queries},
						store,
					)
					req := httptest.NewRequest(http.MethodGet, tc.path, nil)
					req.Host = "example.test"
					rec := httptest.NewRecorder()
					srv.ServeHTTP(rec, req)
					if rec.Code != tc.want {
						t.Fatalf("status = %d, want %d (body %q)", rec.Code, tc.want, rec.Body.String())
					}
					if tc.want != http.StatusOK {
						return
					}
					if got := rec.Header().Get("Cache-Control"); got != "public, max-age=3600" {
						t.Fatalf("Cache-Control = %q, want public, max-age=3600", got)
					}
				})
			}
		})
	}
}

// The route is keyed by variant_type, so a tenant that stored only an icon must
// not have it served as its logo.
func TestTenantImageUnknownVariantTypeReturnsNotFound(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	var params dbmodels.GetTenantImageVariantByTypeForTenantParams
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			tenant: dbmodels.GetTenantImageVariantByTypeForTenantRow{
				ObjectKey:   "tenants/acme/icons/icon.png",
				ContentType: "image/png",
			},
			tenantKey: tenantVariantKey{
				tenantImageID: mediaID,
				tenantID:      tenantID,
				variantType:   "icon",
			},
			tenantParams: &params,
		}},
		&countingStore{objects: map[string]storedObject{
			"tenants/acme/icons/icon.png": {data: testJPEG(), contentType: "image/png"},
		}},
	)

	req := httptest.NewRequest(http.MethodGet, "/images/tenants/"+mediaID.String()+"/logo", nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if params.VariantType != "logo" {
		t.Fatalf("variant_type = %q, want logo", params.VariantType)
	}
}

// The image belongs to the tenant the host resolved to, so another tenant's
// media_id must not be served even when the object exists in the store.
func TestTenantImageOfAnotherTenantReturnsNotFound(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	otherTenantID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	mediaID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			tenant: dbmodels.GetTenantImageVariantByTypeForTenantRow{
				ObjectKey:   "tenants/acme/icons/icon.png",
				ContentType: "image/png",
			},
			tenantKey: tenantVariantKey{
				tenantImageID: mediaID,
				tenantID:      otherTenantID,
				variantType:   "icon",
			},
		}},
		&countingStore{objects: map[string]storedObject{
			"tenants/acme/icons/icon.png": {data: testJPEG(), contentType: "image/png"},
		}},
	)

	req := httptest.NewRequest(http.MethodGet, "/images/tenants/"+mediaID.String()+"/icon", nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestTenantImageMissingReturnsNotFound(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("88888888-8888-8888-8888-888888888888")
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{}},
		&countingStore{objects: map[string]storedObject{}},
	)

	req := httptest.NewRequest(http.MethodGet, "/images/tenants/"+mediaID.String()+"/icon", nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

func TestRewriteOriginRequestDropsClientOriginContentType(t *testing.T) {
	t.Parallel()

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/x", nil)
	req.Header.Set(originContentTypeHeader, "text/html")

	cleared := rewriteOriginRequest(req, false, "obj", "")
	if got := cleared.Header.Get(originContentTypeHeader); got != "" {
		t.Fatalf("empty fallback left client header %q", got)
	}

	replaced := rewriteOriginRequest(req, false, "obj", "image/jpeg")
	if got := replaced.Header.Get(originContentTypeHeader); got != "image/jpeg" {
		t.Fatalf("header = %q, want image/jpeg", got)
	}
}

func TestEpisodeImageMissingObjectIsNotPubliclyCacheable(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
				ID:              mediaID,
				ObjectKey:       "episodes/missing.jpg",
				ContentType:     "image/jpeg",
				IsPublished:     true,
				HasPublicAccess: true,
			},
		}},
		&countingStore{objects: map[string]storedObject{}},
	)

	req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String(), nil)
	req.Host = "example.test"
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
}

func TestServeConvertedRejectsOversizeConversion(t *testing.T) {
	t.Parallel()

	h := &Handler{
		cache:        newMemoryCache(time.Hour, defaultMemoryMaxBytes),
		maxConverted: 8,
		conversions:  newConversionSlots(),
		logger:       slog.Default(),
		proxy: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "image/webp")
			_, _ = w.Write([]byte("0123456789"))
		}),
	}
	req := httptest.NewRequest(http.MethodGet, "/images/episodes/x", nil)
	rec := httptest.NewRecorder()
	h.serveConverted(rec, req, false, "obj", "image/jpeg", "public, max-age=3600", nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	if n := len(h.cache.(*memoryCache).items); n != 0 {
		t.Fatalf("cached entries = %d, want 0", n)
	}
}

// A body that is public only because a free window is open must not be cached
// past the window: the copy in a browser or a shared cache would be a paid page
// still readable, and the token that fetched it still decrypts what is cached.
func TestEpisodeImageBoundsPublicCachingToTheFreeWindow(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	store := &countingStore{
		objects: map[string]storedObject{
			"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
		},
	}

	cases := []struct {
		name      string
		freeUntil sql.NullTime
		want      string
	}{
		{
			name: "free by price keeps the full hour",
			want: "public, max-age=3600",
		},
		{
			name:      "a window shorter than the hour shortens the response",
			freeUntil: sql.NullTime{Time: time.Now().Add(90 * time.Second), Valid: true},
			want:      "public, max-age=90",
		},
		{
			name:      "a window longer than the hour stays at the ceiling",
			freeUntil: sql.NullTime{Time: time.Now().Add(6 * time.Hour), Valid: true},
			want:      "public, max-age=3600",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := newTestServer(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
				stubFactory{q: stubTenantQueries{
					public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
						ID:              mediaID,
						ObjectKey:       "episodes/page.jpg",
						ContentType:     "image/jpeg",
						IsPublished:     true,
						HasPublicAccess: true,
						FreeUntil:       tc.freeUntil,
					},
					userRefErr: sql.ErrNoRows,
				}},
				store,
			)

			req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String(), nil)
			req.Host = "example.test"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
			}
			// The remaining seconds are counted against the clock, so the
			// second it took to get here is allowed to have passed.
			got := rec.Header().Get("Cache-Control")
			if got != tc.want && got != previousSecond(tc.want) {
				t.Fatalf("Cache-Control = %q, want %q", got, tc.want)
			}
		})
	}
}

// previousSecond is cacheControl one second shorter, the only other value a
// response composed a moment later may carry.
func previousSecond(cacheControl string) string {
	const prefix = "public, max-age="
	seconds, err := strconv.Atoi(strings.TrimPrefix(cacheControl, prefix))
	if err != nil {
		return cacheControl
	}
	return prefix + strconv.Itoa(seconds-1)
}

func TestFreeWindowCacheControl(t *testing.T) {
	now := time.Date(2026, 9, 8, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		name      string
		freeUntil time.Time
		want      string
	}{
		{name: "the seconds left in the window", freeUntil: now.Add(2 * time.Minute), want: "public, max-age=120"},
		{name: "never past the public ceiling", freeUntil: now.Add(48 * time.Hour), want: "public, max-age=3600"},
		{name: "a window that closed leaves nothing cacheable", freeUntil: now.Add(-time.Second), want: "public, max-age=0"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := freeWindowCacheControl(tc.freeUntil, now); got != tc.want {
				t.Fatalf("freeWindowCacheControl = %q, want %q", got, tc.want)
			}
		})
	}
}

// The API withholds the body of a rated episode from a reader the tenant's age
// rule stops. The pages have to be withheld here too, or the body is behind a
// link rather than behind the rule.

// The path that names no reader cannot tell an adult from anyone else, and its
// response is a shared cache entry that could not be told apart either. A
// rating the rule covers is refused there whatever the price says.
func TestEpisodeImageRefusesARatedBodyOnThePublicPath(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("99999999-9999-9999-9999-999999999999")

	cases := []struct {
		name       string
		rating     string
		rule       string
		wantStatus int
	}{
		{
			name:       "a rated body under a tenant that verifies it",
			rating:     ageverification.RatingR18,
			rule:       ageverification.R18,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "the same body under a tenant that verifies nothing",
			rating:     ageverification.RatingR18,
			rule:       ageverification.None,
			wantStatus: http.StatusOK,
		},
		{
			name:       "an r15 body the r18 rule does not cover",
			rating:     ageverification.RatingR15,
			rule:       ageverification.R18,
			wantStatus: http.StatusOK,
		},
		{
			name:       "an r15 body the wider rule does cover",
			rating:     ageverification.RatingR15,
			rule:       ageverification.R15AndR18,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "an unrated body",
			rating:     ageverification.RatingAll,
			rule:       ageverification.R15AndR18,
			wantStatus: http.StatusOK,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := newTestServer(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}},
				stubFactory{q: stubTenantQueries{
					public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
						ID:              mediaID,
						ObjectKey:       "episodes/page.jpg",
						ContentType:     "image/jpeg",
						IsPublished:     true,
						HasPublicAccess: true,
						AgeRating:       sql.NullString{String: tc.rating, Valid: true},
						AgeVerification: sql.NullString{String: tc.rule, Valid: true},
					},
				}},
				&countingStore{objects: map[string]storedObject{
					"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
				}},
			)

			req := httptest.NewRequest(http.MethodGet, "/images/episodes/"+mediaID.String(), nil)
			req.Host = "example.test"
			req.Header.Set("Accept", "image/webp")
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body = %q)", rec.Code, tc.wantStatus, rec.Body.String())
			}
		})
	}
}

// The credentialed path names the account, so the rule is checked against the
// birth date on it. A grant is not proof of an age: the reader below has
// bought the episode either way.
func TestEpisodeImageChecksTheReaderAgainstTheAgeRule(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	episodeID := uuid.MustParse("66666666-6666-6666-6666-666666666666")
	userID := uuid.MustParse("77777777-7777-7777-7777-777777777777")
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))
	today := ageverification.Today(time.Now(), time.UTC)

	cases := []struct {
		name       string
		birthDate  sql.NullTime
		wantStatus int
	}{
		{
			name:       "an account that has given no birth date",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "a reader a day short of eighteen",
			birthDate:  sql.NullTime{Time: today.AddDate(-18, 0, 1), Valid: true},
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "a reader eighteen today",
			birthDate:  sql.NullTime{Time: today.AddDate(-18, 0, 0), Valid: true},
			wantStatus: http.StatusOK,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			queries := paidEpisodeQueries(mediaID, episodeID, userID, 4)
			queries.user.BirthDate = tc.birthDate
			queries.userAccess.AgeRating = sql.NullString{String: ageverification.RatingR18, Valid: true}
			queries.userAccess.AgeVerification = sql.NullString{String: ageverification.R18, Valid: true}

			srv := newTestServerWithTokens(t,
				stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}},
				stubFactory{q: queries},
				&countingStore{objects: map[string]storedObject{
					"episodes/page.jpg": {data: testJPEG(), contentType: "image/jpeg"},
				}},
				tokens,
			)

			token, _, issueErr := tokens.IssueMediaToken("reader-public-id", tenantID.String(), episodeID.String(), 4, time.Now())
			if issueErr != nil {
				t.Fatalf("IssueMediaToken: %v", issueErr)
			}
			target := "/images/episodes/" + mediaID.String() +
				"?" + auth.MediaTokenQueryParam + "=" + url.QueryEscape(token)
			req := httptest.NewRequest(http.MethodGet, target, nil)
			req.Host = "example.test"
			req.Header.Set("Accept", "image/webp")
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body = %q)", rec.Code, tc.wantStatus, rec.Body.String())
			}
		})
	}
}

// The store is resolved for each read, and a converted result is cached under
// the configuration it was read from: a save moves the next request to the new
// store rather than answering it from the previous one's cache, and a platform
// left with no store answers 503 even for an image converted before.
func TestResolvingStoreReadsFromTheStoreResolvedForEachRequest(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	var current ObjectStore
	version := ""
	srv := newTestServer(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			creator: dbmodels.GetCreatorImageByIDForTenantRow{
				ObjectKey:   "creators/avatar.jpg",
				ContentType: "image/jpeg",
			},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}},
		ResolvingStore{Resolve: func(context.Context) (ObjectStore, string, error) {
			if current == nil {
				return nil, "", storage.ErrNotConfigured
			}
			return current, version, nil
		}},
	)
	serve := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/images/creators/"+mediaID.String(), nil)
		req.Host = "example.test"
		req.Header.Set("Accept", "image/jpeg")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}
	newStore := func() *countingStore {
		return &countingStore{objects: map[string]storedObject{
			"creators/avatar.jpg": {data: testJPEG(), contentType: "image/jpeg"},
		}}
	}

	if rec := serve(); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status without storage = %d, want %d", rec.Code, http.StatusServiceUnavailable)
	}

	first := newStore()
	current, version = first, "1"
	for range 2 {
		if rec := serve(); rec.Code != http.StatusOK {
			t.Fatalf("status once storage is saved = %d, body = %q", rec.Code, rec.Body.String())
		}
	}
	if first.getCount() != 1 {
		t.Fatalf("gets from the first store = %d, want one read and one cache hit", first.getCount())
	}

	second := newStore()
	current, version = second, "2"
	if rec := serve(); rec.Code != http.StatusOK {
		t.Fatalf("status after the store changed = %d, body = %q", rec.Code, rec.Body.String())
	}
	if second.getCount() != 1 {
		t.Fatalf("gets from the second store = %d, want the request read from it rather than the cache", second.getCount())
	}

	current = nil
	if rec := serve(); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status once storage is gone = %d, want %d rather than a cached image", rec.Code, http.StatusServiceUnavailable)
	}
}

// switchingResolver answers whatever state the test has last put the tenant
// in, the way the tenants row does once SuspendTenant or ResumeTenant commits.
type switchingResolver struct {
	tenant  *dbmodels.Tenant
	console bool
}

func (s switchingResolver) GetTenantByDomains(context.Context, []string) (dbmodels.Tenant, error) {
	if s.console {
		return dbmodels.Tenant{}, sql.ErrNoRows
	}
	return *s.tenant, nil
}

func (s switchingResolver) GetAdminTenantByDomains(context.Context, []string) (dbmodels.Tenant, error) {
	if !s.console {
		return dbmodels.Tenant{}, sql.ErrNoRows
	}
	return *s.tenant, nil
}

func (switchingResolver) GetTenantByImageDomains(context.Context, []string) (dbmodels.Tenant, error) {
	return dbmodels.Tenant{}, sql.ErrNoRows
}

// suspensionCheckingFactory opens the tenant's rows, and fails the test when it
// is asked to while the tenant is suspended.
type suspensionCheckingFactory struct {
	t      *testing.T
	tenant *dbmodels.Tenant
	q      TenantScopedQuerier
}

func (f suspensionCheckingFactory) ForTenant(context.Context, uuid.UUID) (TenantScopedQuerier, func(), error) {
	if tenantstatus.IsSuspended(*f.tenant) {
		f.t.Error("a suspended tenant's rows were read")
	}
	return f.q, func() {}, nil
}

// Every image route, on either of a suspended tenant's hosts, is refused
// before it reads anything of the tenant's, and with nothing a cache in front
// of it may keep, and the same image is served again once the tenant is
// resumed.
func TestImageRoutesRefuseASuspendedTenantUntilResumed(t *testing.T) {
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555").String()
	paths := []string{
		"/images/creators/" + mediaID,
		"/images/episodes/" + mediaID,
		"/images/episodes/" + mediaID + "/preview",
		"/images/episode-eye-catches/" + mediaID + "/square/320",
		"/images/genres/" + mediaID + "/square/320",
		"/images/labels/" + mediaID + "/square/320",
		"/images/series/" + mediaID + "/square/320",
		"/images/tenants/" + mediaID + "/icon",
		"/images/users/" + mediaID,
	}
	get := func(srv *Server, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Host = "example.test"
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	for name, console := range map[string]bool{"storefront": false, "console": true} {
		t.Run(name, func(t *testing.T) {
			tenant := dbmodels.Tenant{ID: tenantID, Domain: "example.test", Status: tenantstatus.Suspended}
			sites := SiteDB{Tenants: suspensionCheckingFactory{t: t, tenant: &tenant, q: stubTenantQueries{
				creator: dbmodels.GetCreatorImageByIDForTenantRow{
					ObjectKey:   "creators/avatar.jpg",
					ContentType: "image/jpeg",
				},
				creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: uuid.MustParse(mediaID), TenantID: tenantID},
			}}}
			srv := newTestServerWithSites(t,
				switchingResolver{tenant: &tenant, console: console},
				sites, sites,
				&countingStore{objects: map[string]storedObject{
					"creators/avatar.jpg": {data: testJPEG(), contentType: "image/jpeg"},
				}},
				auth.NewTokenManager([]byte(testMediaJWTSecret)),
			)

			for _, path := range paths {
				rec := get(srv, path)
				if rec.Code != http.StatusForbidden {
					t.Fatalf("GET %s: status = %d, want %d (body %q)", path, rec.Code, http.StatusForbidden, rec.Body.String())
				}
				if got := rec.Header().Get("Cache-Control"); got != "no-store" {
					t.Fatalf("GET %s: Cache-Control = %q, want no-store", path, got)
				}
			}

			tenant.Status = tenantstatus.Active
			if rec := get(srv, paths[0]); rec.Code != http.StatusOK {
				t.Fatalf("GET %s after the tenant is resumed: status = %d (body %q)", paths[0], rec.Code, rec.Body.String())
			}
		})
	}
}
