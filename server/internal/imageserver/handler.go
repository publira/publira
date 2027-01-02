package imageserver

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/episodeimagesettings"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/requestmeta"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/tracing"
)

// requiredMinimumAgeForImage answers how old the tenant's rule makes a reader
// prove they are before this episode's pages may leave. Both columns are
// nullable: an unclassified series has no listing row and a tenant that has
// saved nothing has no config row, and neither asks anything.
//
// The rule is applied here rather than in the queries because the API applies
// the same one to the same episode. A body the API withholds whose pages this
// server still serves is not withheld at all, and two spellings of the mapping
// is how the two would come to disagree.
func requiredMinimumAgeForImage(ageRating, ageVerification sql.NullString) (int, error) {
	if !ageRating.Valid || ageRating.String == ageverification.RatingAll {
		return 0, nil
	}
	rule := ageverification.None
	if ageVerification.Valid {
		rule = ageVerification.String
	}
	return ageverification.RequiredMinimumAge(rule, ageRating.String)
}

// readerClearsMinimumAge reports whether the reader behind this row is old
// enough on the tenant's own calendar day. An account that has given no birth
// date has proven nothing and does not clear it.
func readerClearsMinimumAge(tenant dbmodels.Tenant, minimumAge int, birthDate sql.NullTime) (bool, error) {
	if minimumAge <= 0 {
		return true, nil
	}
	if !birthDate.Valid {
		return false, nil
	}
	// The platform default is out of reach here — this server holds no
	// platform-settings reader — and it is not needed: tenants.timezone is NOT
	// NULL with a non-blank CHECK, so the last-resort constant only guards a
	// row written before those constraints existed.
	location, err := time.LoadLocation(tenanttz.Resolve(tenant.Timezone, nil))
	if err != nil {
		return false, err
	}
	return ageverification.AgeOn(birthDate.Time, ageverification.Today(time.Now(), location)) >= minimumAge, nil
}

// publicImageCacheControl is what a body anyone may read is served with. An
// episode that is free by price stays free, so its pages can be held for the
// full hour.
const publicImageCacheControl = "public, max-age=3600"

// privateImageCacheControl is what a body served on somebody's own credential,
// or on a previewed media token, is served with: no shared cache may hold it.
const privateImageCacheControl = "private, max-age=60"

// publicImageMaxAgeSeconds is the ceiling above; freeWindowCacheControl never
// exceeds it.
const publicImageMaxAgeSeconds = 3600

// freeWindowCacheControl bounds a public response to what is left of the free
// window that made it public. A window shorter than the default hour shortens
// the response with it, and one that closed between the query and here leaves
// nothing cacheable at all.
func freeWindowCacheControl(freeUntil, now time.Time) string {
	remaining := int(freeUntil.Sub(now).Seconds())
	if remaining < 0 {
		remaining = 0
	}
	if remaining > publicImageMaxAgeSeconds {
		remaining = publicImageMaxAgeSeconds
	}
	return "public, max-age=" + strconv.Itoa(remaining)
}

type ResolverQuerier interface {
	GetTenantByDomains(ctx context.Context, domains []string) (dbmodels.Tenant, error)
	GetAdminTenantByDomains(ctx context.Context, domains []string) (dbmodels.Tenant, error)
	GetTenantByImageDomains(ctx context.Context, domains []string) (dbmodels.Tenant, error)
}

type TenantScopedQuerier interface {
	GetCreatorImageByIDForTenant(ctx context.Context, arg dbmodels.GetCreatorImageByIDForTenantParams) (dbmodels.GetCreatorImageByIDForTenantRow, error)
	GetUserIconImageByIDForTenant(ctx context.Context, arg dbmodels.GetUserIconImageByIDForTenantParams) (dbmodels.GetUserIconImageByIDForTenantRow, error)
	GetReaderIconPresetImageForTenant(ctx context.Context, arg dbmodels.GetReaderIconPresetImageForTenantParams) (dbmodels.GetReaderIconPresetImageForTenantRow, error)
	GetTenantImageVariantByTypeForTenant(ctx context.Context, arg dbmodels.GetTenantImageVariantByTypeForTenantParams) (dbmodels.GetTenantImageVariantByTypeForTenantRow, error)
	GetGenreImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetGenreImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetGenreImageVariantByTypeAndWidthForTenantRow, error)
	GetCampaignBannerImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantRow, error)
	GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantRow, error)
	GetLabelImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetLabelImageVariantByTypeAndWidthForTenantRow, error)
	GetSeriesImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantRow, error)
	GetVolumeCoverImageVariantByTypeAndWidthForTenant(ctx context.Context, arg dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantParams) (dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantRow, error)
	GetEpisodeImageAccessByIDForUser(ctx context.Context, arg dbmodels.GetEpisodeImageAccessByIDForUserParams) (dbmodels.GetEpisodeImageAccessByIDForUserRow, error)
	GetEpisodeImageByIDForTenant(ctx context.Context, arg dbmodels.GetEpisodeImageByIDForTenantParams) (dbmodels.GetEpisodeImageByIDForTenantRow, error)
	GetEpisodeImagePublicAccessByIDForTenant(ctx context.Context, arg dbmodels.GetEpisodeImagePublicAccessByIDForTenantParams) (dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow, error)
	episodeimagesettings.Querier
	GetPreviewedEpisodeImageAccess(ctx context.Context, arg dbmodels.GetPreviewedEpisodeImageAccessParams) (dbmodels.GetPreviewedEpisodeImageAccessRow, error)
	GetEpisodePreviewImageByIDForTenant(ctx context.Context, arg dbmodels.GetEpisodePreviewImageByIDForTenantParams) (dbmodels.GetEpisodePreviewImageByIDForTenantRow, error)
	GetUserByPublicID(ctx context.Context, arg dbmodels.GetUserByPublicIDParams) (dbmodels.User, error)
	ListTenantUserRoles(ctx context.Context, arg dbmodels.ListTenantUserRolesParams) ([]string, error)
	UserSessionSignedOut(ctx context.Context, arg dbmodels.UserSessionSignedOutParams) (bool, error)
}

// TenantScopedQuerierFactory opens the queries an image route reads its row
// with, on a connection bound to the tenant. The function it returns gives
// that connection back and may be called more than once.
//
// A route calls it as soon as the row is read, before the object is fetched
// and converted, which needs nothing from this connection and takes far
// longer than the read.
type TenantScopedQuerierFactory interface {
	ForTenant(ctx context.Context, tenantID uuid.UUID) (TenantScopedQuerier, func(), error)
}

type ObjectResult struct {
	Body          io.ReadCloser
	ContentType   string
	ContentLength int64
}

var ErrObjectNotFound = errors.New("object not found")

type ObjectStore interface {
	GetObject(ctx context.Context, key string) (ObjectResult, error)
}

// VersionedStore is an ObjectStore whose configuration can change. A converted
// result is cached under the version it was read from, so a change of store is
// not answered from the cache of the previous one.
type VersionedStore interface {
	ObjectStore
	Version(ctx context.Context) (string, error)
}

// SiteDB is how one of a tenant's two host names reaches the database. The
// pool belongs to that site's PostgreSQL login — publira_public for the
// storefront, publira_admin for the console — and Tenants opens the
// tenant-scoped queries on it. Resolver finds the tenant whose host name of
// this site a request arrived on, and Objects is the store the site's images
// are read from, resolved from the platform's settings; both read as that same
// login, so a site is answered without reading anything as the other one.
//
// Reads opens the tenant-scoped queries of the routes that read no credential,
// the images anyone may be shown, and may answer them on a read replica of the
// same login. The episode body route reads a reader's grant and opens Tenants
// whatever Reads is, and so does the preview route for a request carrying a
// previewed media token. A nil Reads is Tenants.
type SiteDB struct {
	Pool     *sql.DB
	Resolver ResolverQuerier
	Tenants  TenantScopedQuerierFactory
	Reads    TenantScopedQuerierFactory
	Objects  ObjectStore
}

type Handler struct {
	public SiteDB
	admin  SiteDB
	logger *slog.Logger
	tokens *auth.TokenManager
	cache  ImageCache
	// processor converts, and renders the episode previews, when it is set.
	// Without it this process scales the images itself.
	processor *imageprocessor.Client
	// processorTimeout bounds a request that processor converts for.
	processorTimeout time.Duration
	// conversions holds one token per conversion running now.
	conversions chan struct{}
	// reads bounds how fast one client may fetch the images of a tenant's
	// site and image hosts.
	reads *readguard.Guard
	// tenantURLScheme is the scheme the tenants' origins are built on.
	tenantURLScheme tenantorigin.Scheme
	// unshuffled holds the tenants deliversPuzzle has warned of.
	unshuffled sync.Map
}

type imageCredential struct {
	claims   *auth.AccessTokenClaims
	rawToken string
}

// NewHandler builds the handler both of a tenant's host names are served by.
// Which of the two a request arrived on is decided per request by
// resolveTenantFromHost, and that answer picks the pool the request is
// answered from as well as the rules the episode body route applies.
//
// The handler carries the image routes and nothing else: the health probes
// belong to the listener it is mounted on, which names a check per pool that
// listener serves, and the image routes may be one of several things on it.
//
// reads is the read limit every host's images are charged to; a nil one
// counts in this process alone, against the built-in policy. cacheTTL is how
// long a converted image is kept, as CacheTTLFromEnv reads it; zero keeps it
// for the default hour.
//
// processorURL is the address of the image processing service, as
// imageprocessor.URLFromEnv reads it. Images are converted and episode previews
// rendered there alone when it is given. When it is empty, images are scaled
// down and previews rendered in this process, which makes no WebP or AVIF.
//
// tenantURLScheme is the scheme the tenants' hosts are served on, as
// tenantorigin.SchemeFromEnv reads it.
func NewHandler(public, admin SiteDB, logger *slog.Logger, tokens *auth.TokenManager, reads *readguard.Guard, cacheTTL time.Duration, processorURL string, tenantURLScheme tenantorigin.Scheme) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	if reads == nil {
		reads = readguard.NewDefault()
	}
	h := &Handler{
		public:          public,
		admin:           admin,
		tenantURLScheme: tenantURLScheme,
		logger:          logger,
		tokens:          tokens,
		cache:           newImageCache(cacheTTL, logger),
		reads:           reads,
		conversions:     newConversionSlots(),
	}
	if processorURL != "" {
		h.processor = imageprocessor.NewClient(processorURL, maxProcessorRequests, maxConvertedBytes)
		h.processorTimeout = imageprocessor.RequestTimeout
		h.conversions = make(chan struct{}, maxProcessorRequests)
	}
	mux := http.NewServeMux()
	for _, route := range h.routes() {
		mux.HandleFunc(route.pattern, route.handle)
	}
	return &Server{mux: mux}
}

// route is one image route: the pattern it is registered under and what
// answers it.
type route struct {
	pattern string
	handle  http.HandlerFunc
}

// routes is every image route. NewHandler registers it, and the tests that
// cover every route read it.
func (h *Handler) routes() []route {
	return []route{
		{"GET /images/campaign-banners/{media_id}/{variant_type}/{width}", h.handleGetCampaignBannerImage},
		{"GET /images/creators/{media_id}", h.handleGetCreatorImage},
		{"GET /images/episodes/{media_id}", h.handleGetEpisodeImage},
		{"GET /images/episodes/{media_id}/preview", h.handleGetEpisodePreviewImage},
		{"GET /images/episode-eye-catches/{media_id}/{variant_type}/{width}", h.handleGetEpisodeEyeCatchImage},
		{"GET /images/genres/{media_id}/{variant_type}/{width}", h.handleGetGenreImage},
		{"GET /images/labels/{media_id}/{variant_type}/{width}", h.handleGetLabelImage},
		{"GET /images/series/{media_id}/{variant_type}/{width}", h.handleGetSeriesImage},
		{"GET /images/tenants/{media_id}/{variant_type}", h.handleGetTenantImage},
		{"GET /images/users/{media_id}", h.handleGetUserImage},
		{"GET /images/volume-covers/{media_id}/{variant_type}/{width}", h.handleGetVolumeCoverImage},
		{"GET /images/reader-icon-presets/{media_id}", h.handleGetReaderIconPresetImage},
	}
}

// logRequestError logs, at ERROR, a read a request could not finish — of the
// database, the bucket, or the read limit — unless the request had ended by
// then. A client that went away, or ran out of time, is not a failure of the
// server: the RPC handlers return such an error without logging it, and a
// reader who leaves a page before its images have loaded would otherwise
// leave one ERROR record per image behind.
//
// The request's context is consulted as well as err, because what a read
// reports once its caller has left depends on where it was cut off: a
// canceled query or object fetch wraps the context's error, while a write to
// a peer that has hung up reports a broken pipe.
func (h *Handler) logRequestError(ctx context.Context, msg string, err error, args ...any) {
	if requestEnded(ctx, err) {
		return
	}
	h.logger.ErrorContext(ctx, msg, append([]any{"error", err}, args...)...)
}

func requestEnded(ctx context.Context, err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil
}

func (h *Handler) handleGetEpisodeImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.tenantQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	if adminHost {
		// The console host serves a body to staff alone, through the
		// admin-media token the admin API puts on every page it lists, and that
		// token is honoured here alone, so it cannot unlock a body on the
		// storefront, where the response would be a shared cache entry. The
		// console renders bodies with an <img>, which cannot decrypt, so its
		// responses are not encrypted; the public rule stays with the
		// storefront, whose responses are.
		claims, ok := h.adminEpisodeImageClaims(r, tenant.ID)
		if !ok {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		access, err := h.grantedAdminEpisodeImage(ctx, tenantQueries, tenant.ID, mediaID, claims)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.Error(w, "image not found", http.StatusNotFound)
				return
			}
			h.logRequestError(ctx, "failed to evaluate admin image access", err, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		if access == nil {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		puzzle, err := h.deliversPuzzle(ctx, tenantQueries, tenant.ID)
		if err != nil {
			h.logRequestError(ctx, "failed to read the episode image settings", err, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		cleanup()
		h.serveRendition(w, r, adminHost, storedImage{
			ObjectKey:         access.ObjectKey,
			ContentType:       access.ContentType,
			Width:             access.Width,
			Height:            access.Height,
			MasterObjectKey:   access.MasterObjectKey,
			MasterContentType: access.MasterContentType,
			MasterX:           access.MasterX,
			MasterY:           access.MasterY,
			MasterWidth:       access.MasterWidth,
			MasterHeight:      access.MasterHeight,
		}, pageCacheControl(r, puzzle, privateImageCacheControl), nil, puzzle)
		return
	}

	var image storedImage
	cacheControl := publicImageCacheControl
	var cipher *imageCipher
	previewedEpisodeID := h.previewedEpisodeID(r, tenant.ID)

	if credential, ok := h.episodeImageCredential(r, tenant.ID); ok {
		access, err := h.grantedEpisodeImage(ctx, tenantQueries, tenant, mediaID, credential.claims, previewedEpisodeID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.Error(w, "image not found", http.StatusNotFound)
				return
			}
			h.logRequestError(ctx, "failed to evaluate token image access", err, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		if access != nil {
			image = storedImage{
				ObjectKey:         access.ObjectKey,
				ContentType:       access.ContentType,
				Width:             access.Width,
				Height:            access.Height,
				MasterObjectKey:   access.MasterObjectKey,
				MasterContentType: access.MasterContentType,
				MasterX:           access.MasterX,
				MasterY:           access.MasterY,
				MasterWidth:       access.MasterWidth,
				MasterHeight:      access.MasterHeight,
			}
			cacheControl = privateImageCacheControl
			cipher = &imageCipher{rawToken: credential.rawToken, subject: credential.claims.Subject}
		}
	}

	if image.ObjectKey == "" {
		publicAccess, err := tenantQueries.GetEpisodeImagePublicAccessByIDForTenant(ctx, dbmodels.GetEpisodeImagePublicAccessByIDForTenantParams{
			ID:       mediaID,
			TenantID: tenant.ID,
		})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				http.Error(w, "image not found", http.StatusNotFound)
				return
			}
			h.logRequestError(ctx, "failed to evaluate public image access", err, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		if err := applyPreview(ctx, tenantQueries, tenant.ID, mediaID, publicAccess.EpisodeID, previewedEpisodeID, uuid.NullUUID{}, &publicAccess.IsPublished, &publicAccess.HasPublicAccess); err != nil {
			h.logRequestError(ctx, "failed to evaluate previewed image access", err, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		if !publicAccess.IsPublished || !publicAccess.HasPublicAccess {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		minimumAge, ageErr := requiredMinimumAgeForImage(publicAccess.AgeRating, publicAccess.AgeVerification)
		if ageErr != nil {
			h.logger.ErrorContext(ctx, "failed to resolve the tenant age rule for an image", "error", ageErr, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		if minimumAge > 0 {
			// This path names no reader, so it cannot tell one who has proven
			// an age from one who has not — and its response is a shared cache
			// entry, which could not be told apart either. A body the rule
			// covers therefore leaves only through the credentialed path
			// above, and the API hands a reader who clears the rule the
			// per-reader token that reaches it.
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		image = storedImage{
			ObjectKey:         publicAccess.ObjectKey,
			ContentType:       publicAccess.ContentType,
			Width:             publicAccess.Width,
			Height:            publicAccess.Height,
			MasterObjectKey:   publicAccess.MasterObjectKey,
			MasterContentType: publicAccess.MasterContentType,
			MasterX:           publicAccess.MasterX,
			MasterY:           publicAccess.MasterY,
			MasterWidth:       publicAccess.MasterWidth,
			MasterHeight:      publicAccess.MasterHeight,
		}
		if publicAccess.FreeUntil.Valid {
			// The body is public only while the window is open, so the
			// response must not outlive it: a copy still in a browser or a
			// shared cache afterwards is a paid page being read for free, and
			// the token that came with it still decrypts what is cached.
			cacheControl = freeWindowCacheControl(publicAccess.FreeUntil.Time, time.Now())
		}
		if previewedEpisodeID.Valid {
			cacheControl = privateImageCacheControl
		}
		// A free body leaves as ciphertext too, so what a page costs to
		// extract does not depend on whether its episode is sold.
		freeCipher, cipherErr := h.freeEpisodeImageCipher(r, tenant.ID, publicAccess.EpisodeID)
		if cipherErr != nil {
			h.logger.ErrorContext(ctx, "failed to derive free episode image cipher", "error", cipherErr, "media_id", mediaID.String())
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return
		}
		cipher = freeCipher
	}
	cipher.aes = asksForAES(r)

	puzzle, err := h.deliversPuzzle(ctx, tenantQueries, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to read the episode image settings", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	// The rows are read; the conversion below runs without the connection.
	cleanup()
	h.serveRendition(w, r, adminHost, image, pageCacheControl(r, puzzle, cacheControl), cipher, puzzle)
}

// freeEpisodeImageCipher picks the key material a free body's response is
// encrypted under. Its reader may hold no credential at all, so the key comes
// from the deterministic per-episode, per-window media token the API puts on
// the image URL: the reader derives it from the `t` they were handed, and
// image-server recomputes the same token rather than trusting what the URL
// carried.
//
// Only the URL is read here, never the Authorization header, so the response
// stays a pure function of the request URL — which is what lets an encrypted
// free body keep one shared cache entry. A presented token is used when it is
// this tenant's and this episode's and has not expired, so a reader still
// holding the previous window's URL decodes what they were handed. Anything
// else — nothing presented, a malformed value, an expired one, another
// episode's — is encrypted under the current window's token, so dropping `t`
// yields ciphertext the request cannot read rather than a plaintext page.
func (h *Handler) freeEpisodeImageCipher(r *http.Request, tenantID uuid.UUID, episodeID uuid.UUID) (*imageCipher, error) {
	if rawToken := strings.TrimSpace(r.URL.Query().Get(auth.MediaTokenQueryParam)); rawToken != "" && h.tokens != nil {
		claims, err := h.tokens.Verify(rawToken, auth.AudienceMedia)
		if err == nil && claims.TenantID == tenantID.String() && claims.EpisodeID == episodeID.String() {
			return &imageCipher{rawToken: rawToken, subject: claims.Subject}, nil
		}
	}
	token, _, err := h.tokens.IssueFreeEpisodeMediaToken(tenantID.String(), episodeID.String(), time.Now())
	if err != nil {
		return nil, err
	}
	return &imageCipher{rawToken: token, subject: auth.FreeEpisodeMediaSubject}, nil
}

// episodeImageCredential resolves whatever credential the request carries into
// the user it speaks for. API clients send Authorization: Bearer, but a browser
// <img> cannot set a header, so an entitled reader's URL carries an
// AudienceMedia token in the query instead. Both only name a user: the grant
// itself is still read from the database by grantedEpisodeImage.
func (h *Handler) episodeImageCredential(r *http.Request, tenantID uuid.UUID) (*imageCredential, bool) {
	if h.tokens == nil {
		return nil, false
	}

	rawToken, audience := "", ""
	if token, ok := requestmeta.AccessTokenFromRequest(r); ok {
		rawToken, audience = token, auth.AudiencePublic
	} else if token := strings.TrimSpace(r.URL.Query().Get(auth.MediaTokenQueryParam)); token != "" {
		rawToken, audience = token, auth.AudienceMedia
	}
	if rawToken == "" {
		return nil, false
	}

	claims, err := h.tokens.Verify(rawToken, audience)
	if err != nil {
		return nil, false
	}
	if claims.TenantID != "" && claims.TenantID != tenantID.String() {
		return nil, false
	}
	// An absent tenant means "not tenant-scoped", which a media token must
	// never be: skipping the check above would make one URL work against every
	// tenant's image-server. Both scopes are demanded here rather than trusted
	// from the issuer.
	if audience == auth.AudienceMedia {
		if strings.TrimSpace(claims.TenantID) == "" || strings.TrimSpace(claims.EpisodeID) == "" {
			return nil, false
		}
	}
	return &imageCredential{claims: claims, rawToken: rawToken}, true
}

// previewedEpisodeID is the episode the request's media token opens under a
// preview grant, and is not valid for a request with no such token. That one
// episode is read as it will be once it is public, and every other rule still
// applies to it.
//
// It reads the token from the URL alone: the API puts one on every image URL it
// answers under a grant, and no other credential carries the claim.
func (h *Handler) previewedEpisodeID(r *http.Request, tenantID uuid.UUID) uuid.NullUUID {
	rawToken := strings.TrimSpace(r.URL.Query().Get(auth.MediaTokenQueryParam))
	if rawToken == "" || h.tokens == nil {
		return uuid.NullUUID{}
	}
	claims, err := h.tokens.Verify(rawToken, auth.AudienceMedia)
	if err != nil || !claims.Previewed || claims.TenantID != tenantID.String() {
		return uuid.NullUUID{}
	}
	episodeID, err := uuid.Parse(claims.EpisodeID)
	if err != nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: episodeID, Valid: true}
}

// applyPreview replaces isPublished and hasAccess, what an image query answered
// of the page mediaID for this moment, with what the page opens to userID once
// its episode is public, when that episode is the one the request previews. An
// invalid userID is a guest.
func applyPreview(ctx context.Context, tenantQueries TenantScopedQuerier, tenantID, mediaID, episodeID uuid.UUID, previewedEpisodeID, userID uuid.NullUUID, isPublished, hasAccess *bool) error {
	if !previewedEpisodeID.Valid || previewedEpisodeID.UUID != episodeID {
		return nil
	}
	access, err := tenantQueries.GetPreviewedEpisodeImageAccess(ctx, dbmodels.GetPreviewedEpisodeImageAccessParams{
		TenantID: tenantID,
		ImageID:  mediaID,
		UserID:   userID,
	})
	if err != nil {
		return err
	}
	*isPublished, *hasAccess = access.IsShown, access.HasAccess
	return nil
}

// grantedEpisodeImage evaluates a verified credential against one image. A nil
// row with a nil error means the credential unlocks nothing here — an unknown,
// disabled, or password-rotated user, a session signed out of, an unpublished episode, no grant, or a
// media token issued for a different episode — and the caller falls back to
// the public rule, which is the same one the API applies.
func (h *Handler) grantedEpisodeImage(
	ctx context.Context,
	tenantQueries TenantScopedQuerier,
	tenant dbmodels.Tenant,
	mediaID uuid.UUID,
	claims *auth.AccessTokenClaims,
	previewedEpisodeID uuid.NullUUID,
) (*dbmodels.GetEpisodeImageAccessByIDForUserRow, error) {
	user, err := h.activeUserForClaims(ctx, tenantQueries, tenant.ID, claims)
	if err != nil {
		return nil, err
	}
	if user == nil {
		return nil, nil
	}

	access, err := tenantQueries.GetEpisodeImageAccessByIDForUser(ctx, dbmodels.GetEpisodeImageAccessByIDForUserParams{
		ID:       mediaID,
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		return nil, err
	}
	// A media token unlocks the episode it was issued for and no other. The
	// URL is readable by anyone it reaches, so this is what keeps a shared
	// link from covering the reader's whole library until it expires.
	if claims.EpisodeID != "" && claims.EpisodeID != access.EpisodeID.String() {
		return nil, nil
	}
	if err := applyPreview(ctx, tenantQueries, tenant.ID, mediaID, access.EpisodeID, previewedEpisodeID, uuid.NullUUID{UUID: user.ID, Valid: true}, &access.IsPublished, &access.HasAccess); err != nil {
		return nil, err
	}
	if !access.IsPublished || !access.HasAccess {
		return nil, nil
	}
	// The token names the reader, so the rule is checked against the account it
	// names rather than against whoever is holding the URL. A grant is not
	// proof of an age: a purchased body is withheld from a reader the rule
	// stops, the same way the API withholds it.
	minimumAge, err := requiredMinimumAgeForImage(access.AgeRating, access.AgeVerification)
	if err != nil {
		return nil, err
	}
	clears, err := readerClearsMinimumAge(tenant, minimumAge, user.BirthDate)
	if err != nil {
		return nil, err
	}
	if !clears {
		return nil, nil
	}
	return &access, nil
}

// adminEpisodeImageClaims is the console host's counterpart of
// episodeImageCredential. Only AudienceAdminMedia on the query is accepted: an
// admin access token in the URL would be a session, and a reader media token
// unlocks a body on the storefront alone.
func (h *Handler) adminEpisodeImageClaims(r *http.Request, tenantID uuid.UUID) (*auth.AccessTokenClaims, bool) {
	if h.tokens == nil {
		return nil, false
	}
	rawToken := strings.TrimSpace(r.URL.Query().Get(auth.MediaTokenQueryParam))
	if rawToken == "" {
		return nil, false
	}
	claims, err := h.tokens.Verify(rawToken, auth.AudienceAdminMedia)
	if err != nil {
		return nil, false
	}
	if claims.TenantID != tenantID.String() {
		return nil, false
	}
	if strings.TrimSpace(claims.EpisodeID) == "" {
		return nil, false
	}
	return claims, true
}

// grantedAdminEpisodeImage evaluates a verified admin-media token against one
// image. Tenant staff see the body regardless of publish state or price; a
// nil row with a nil error means the credential is not staff (or is scoped
// to a different episode), and the body is refused.
func (h *Handler) grantedAdminEpisodeImage(
	ctx context.Context,
	tenantQueries TenantScopedQuerier,
	tenantID uuid.UUID,
	mediaID uuid.UUID,
	claims *auth.AccessTokenClaims,
) (*dbmodels.GetEpisodeImageByIDForTenantRow, error) {
	user, err := h.activeUserForClaims(ctx, tenantQueries, tenantID, claims)
	if err != nil {
		return nil, err
	}
	if user == nil {
		return nil, nil
	}
	roles, err := tenantQueries.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: user.ID})
	if err != nil {
		return nil, err
	}
	if !auth.IsTenantStaff(roles) {
		return nil, nil
	}

	access, err := tenantQueries.GetEpisodeImageByIDForTenant(ctx, dbmodels.GetEpisodeImageByIDForTenantParams{
		ID:       mediaID,
		TenantID: tenantID,
	})
	if err != nil {
		return nil, err
	}
	if claims.EpisodeID != access.EpisodeID.String() {
		return nil, nil
	}
	return &access, nil
}

func (h *Handler) activeUserForClaims(
	ctx context.Context,
	tenantQueries TenantScopedQuerier,
	tenantID uuid.UUID,
	claims *auth.AccessTokenClaims,
) (*dbmodels.User, error) {
	// An access token sent as a bearer names a session, which may have been
	// signed out of; a media token names none and lives minutes.
	if sessionID, _, ok := claims.SessionID(); ok {
		signedOut, err := tenantQueries.UserSessionSignedOut(ctx, dbmodels.UserSessionSignedOutParams{TenantID: tenantID, Jti: sessionID})
		if err != nil {
			return nil, err
		}
		if signedOut {
			return nil, nil
		}
	}
	user, err := tenantQueries.GetUserByPublicID(ctx, dbmodels.GetUserByPublicIDParams{TenantID: tenantID, PublicID: claims.Subject})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if user.Status != "active" || user.CredentialsVersion != claims.CredentialsVersion {
		return nil, nil
	}
	tracing.SetEndUser(ctx, user.PublicID)
	return &user, nil
}

func (h *Handler) handleGetCreatorImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetCreatorImageByIDForTenant(ctx, dbmodels.GetCreatorImageByIDForTenantParams{
		ID:       mediaID,
		TenantID: tenant.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load creator image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage{ObjectKey: imageRow.ObjectKey, ContentType: imageRow.ContentType}, "public, max-age=3600", nil)
}

// handleGetUserImage serves a reader's icon, resolved against the tenant whose
// host the request arrived on. Only the image the account elects is served,
// so an icon its reader replaced or removed stops being served the moment they
// do, rather than when the orphan sweep reclaims it. Renditions are not stored
// per size: the stored image is scaled down when the request carries its `w`
// parameter.
//
// The response is shared-cacheable, as a creator's icon is: an icon is shown
// to every reader of a page beside what its account wrote, so it is not one
// reader's to keep private.
func (h *Handler) handleGetUserImage(w http.ResponseWriter, r *http.Request) {
	h.serveReaderIcon(w, r, "user image", func(ctx context.Context, q TenantScopedQuerier, mediaID, tenantID uuid.UUID) (string, string, error) {
		row, err := q.GetUserIconImageByIDForTenant(ctx, dbmodels.GetUserIconImageByIDForTenantParams{
			ID:       mediaID,
			TenantID: tenantID,
		})
		return row.ObjectKey, row.ContentType, err
	})
}

// handleGetReaderIconPresetImage serves one of the tenant's reader icon
// presets, as handleGetUserImage serves an upload: an account that shows the
// preset carries this URL as its icon. A deleted preset stops being served at
// once, rather than when the orphan sweep reclaims its object.
func (h *Handler) handleGetReaderIconPresetImage(w http.ResponseWriter, r *http.Request) {
	h.serveReaderIcon(w, r, "reader icon preset", func(ctx context.Context, q TenantScopedQuerier, mediaID, tenantID uuid.UUID) (string, string, error) {
		row, err := q.GetReaderIconPresetImageForTenant(ctx, dbmodels.GetReaderIconPresetImageForTenantParams{
			ReaderIconPresetID: mediaID,
			TenantID:           tenantID,
		})
		return row.ObjectKey, row.ContentType, err
	})
}

// serveReaderIcon serves the reader icon lookup finds for the request's
// media id, resolved against the tenant whose host the request arrived on.
func (h *Handler) serveReaderIcon(
	w http.ResponseWriter,
	r *http.Request,
	what string,
	lookup func(ctx context.Context, q TenantScopedQuerier, mediaID, tenantID uuid.UUID) (objectKey, contentType string, err error),
) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	objectKey, contentType, err := lookup(ctx, tenantQueries, mediaID, tenant.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load "+what+" metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(objectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage{ObjectKey: objectKey, ContentType: contentType}, publicImageCacheControl, nil)
}

// handleGetTenantImage serves a tenant branding image — the logo or the
// icon, named by variant_type the way the series route names its aspect
// ratio. The tenant is resolved from the host, so a media id only ever resolves
// against the tenant whose domain the request arrived on. Renditions are not
// stored per size: the stored image is scaled down when the request carries its
// `w` parameter.
func (h *Handler) handleGetTenantImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetTenantImageVariantByTypeForTenant(ctx, dbmodels.GetTenantImageVariantByTypeForTenantParams{
		TenantImageID: mediaID,
		TenantID:      tenant.ID,
		VariantType:   variantType,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load tenant image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage{ObjectKey: imageRow.ObjectKey, ContentType: imageRow.ContentType}, "public, max-age=3600", nil)
}

func (h *Handler) handleGetSeriesImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetSeriesImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetSeriesImageVariantByTypeAndWidthForTenantParams{
		SeriesImageID: mediaID,
		TenantID:      tenant.ID,
		VariantType:   variantType,
		Width:         int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load series image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

func (h *Handler) handleGetGenreImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetGenreImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetGenreImageVariantByTypeAndWidthForTenantParams{
		GenreImageID: mediaID,
		TenantID:     tenant.ID,
		VariantType:  variantType,
		Width:        int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load genre image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

// handleGetEpisodeEyeCatchImage serves an episode's own eye-catch the way a
// series eye-catch is served. It is apart from the episode page routes, which
// check that the reader may open the body: an eye-catch is what is shown to a
// reader who may not.
func (h *Handler) handleGetEpisodeEyeCatchImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetEpisodeEyeCatchImageVariantByTypeAndWidthForTenantParams{
		EpisodeEyeCatchImageID: mediaID,
		TenantID:               tenant.ID,
		VariantType:            variantType,
		Width:                  int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load episode eye catch image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

// handleGetVolumeCoverImage serves a volume's cover the way a series
// eye-catch is served. A cover is what sells the volume, so it is served to a
// reader who has not bought it, and an unpublished volume's cover to whoever
// holds its URL, which only the console hands out.
func (h *Handler) handleGetVolumeCoverImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetVolumeCoverImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetVolumeCoverImageVariantByTypeAndWidthForTenantParams{
		VolumeCoverImageID: mediaID,
		TenantID:           tenant.ID,
		VariantType:        variantType,
		Width:              int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load volume cover image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

func (h *Handler) handleGetCampaignBannerImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetCampaignBannerImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetCampaignBannerImageVariantByTypeAndWidthForTenantParams{
		CampaignBannerImageID: mediaID,
		TenantID:              tenant.ID,
		VariantType:           variantType,
		Width:                 int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load campaign banner image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

func (h *Handler) handleGetLabelImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	tenant, adminHost, ok := h.tenantFromHost(w, r)
	if !ok {
		return
	}

	mediaID, err := uuid.Parse(r.PathValue("media_id"))
	variantType := strings.TrimSpace(r.PathValue("variant_type"))
	if variantType == "" {
		http.Error(w, "variant_type is required", http.StatusBadRequest)
		return
	}
	width, widthErr := strconv.Atoi(strings.TrimSpace(r.PathValue("width")))
	if widthErr != nil || width <= 0 {
		http.Error(w, "invalid width", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "invalid media_id", http.StatusBadRequest)
		return
	}

	tenantQueries, cleanup, err := h.readQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	imageRow, err := tenantQueries.GetLabelImageVariantByTypeAndWidthForTenant(ctx, dbmodels.GetLabelImageVariantByTypeAndWidthForTenantParams{
		LabelImageID: mediaID,
		TenantID:     tenant.ID,
		VariantType:  variantType,
		Width:        int32(width),
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load label image metadata", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if strings.TrimSpace(imageRow.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	h.serveConverted(w, r, adminHost, storedImage(imageRow), "public, max-age=3600", nil)
}

// hostKind is which of a tenant's host names a request arrived on.
type hostKind int

const (
	// storefrontHost is the tenant's domain.
	storefrontHost hostKind = iota
	// consoleHost is the tenant's console host.
	consoleHost
	// imageHost is the tenant's image domain, which is answered as the
	// storefront and is another origin than the storefront's pages.
	imageHost
)

// resolveTenantFromHost names the tenant a request belongs to and which of its
// hosts the request arrived on: a `domain` match is the storefront, an
// `admin_domain` match is the console, and an `image_domain` match is the
// image host, which is answered as the storefront.
//
// Each lookup runs on the pool of the site it looks for, so a storefront host
// and an image host are resolved without the console's login. The hosts are
// looked up in that order, because the site is not known until one of them
// answers; every lookup reads `tenants`, which carries no row-level security
// and which both logins may select from. A site this server was given no
// SiteDB for is never looked up, so its hosts are not found rather than
// answered as the other site's login.
func (h *Handler) resolveTenantFromHost(ctx context.Context, r *http.Request) (dbmodels.Tenant, hostKind, error) {
	host := requestmeta.HostFromRequest(r)
	if host == "" {
		return dbmodels.Tenant{}, storefrontHost, sql.ErrNoRows
	}
	type lookup struct {
		resolve func(context.Context, []string) (dbmodels.Tenant, error)
		kind    hostKind
	}
	var lookups []lookup
	if h.public.Resolver != nil {
		lookups = append(lookups, lookup{h.public.Resolver.GetTenantByDomains, storefrontHost})
	}
	if h.admin.Resolver != nil {
		lookups = append(lookups, lookup{h.admin.Resolver.GetAdminTenantByDomains, consoleHost})
	}
	if h.public.Resolver != nil {
		lookups = append(lookups, lookup{h.public.Resolver.GetTenantByImageDomains, imageHost})
	}
	for _, l := range lookups {
		tenant, err := l.resolve(ctx, []string{host})
		if err == nil {
			tracing.SetTenant(ctx, tenant.PublicID)
			return tenant, l.kind, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return dbmodels.Tenant{}, storefrontHost, err
		}
	}
	return dbmodels.Tenant{}, storefrontHost, sql.ErrNoRows
}

// tenantFromHost resolves the tenant a request arrived for and answers the
// request itself when there is none to serve: not found for a host no tenant
// serves, and forbidden for a suspended tenant. The refusal is no-store so that
// nothing between here and the reader keeps answering it once the tenant is
// resumed, and it is a 4xx rather than unavailable because the server is
// working as the operator asked, not failing.
//
// The refusal reaches only the requests that arrive here. A successful
// response already held by a browser or a cache in front of the server keeps
// being reused for the max-age it was served with — an hour at most — because
// nothing the server does can recall a response it has handed out, and the
// image URLs do not change with the tenant's status.
//
// A request on an image host is answered as the storefront, and every response
// to it carries the CORS headers [Handler.allowStorefrontOrigin] sets, the refusals
// included.
func (h *Handler) tenantFromHost(w http.ResponseWriter, r *http.Request) (dbmodels.Tenant, bool, bool) {
	ctx := r.Context()
	tenant, kind, err := h.resolveTenantFromHost(ctx, r)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "tenant not found", http.StatusNotFound)
			return dbmodels.Tenant{}, false, false
		}
		h.logRequestError(ctx, "failed to resolve tenant from host", err, "host", r.Host)
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return dbmodels.Tenant{}, false, false
	}
	if kind == imageHost {
		if err := h.allowStorefrontOrigin(w, tenant); err != nil {
			h.logger.ErrorContext(ctx, "failed to resolve the storefront origin of an image host", "error", err, "host", r.Host)
			http.Error(w, "internal server error", http.StatusInternalServerError)
			return dbmodels.Tenant{}, false, false
		}
	}
	if tenantstatus.IsSuspended(tenant) {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "tenant is suspended", http.StatusForbidden)
		return dbmodels.Tenant{}, false, false
	}
	allowance := readguard.Images
	if kind == consoleHost {
		allowance = readguard.ConsoleImages
	}
	if !h.allowRead(w, r, allowance) {
		return dbmodels.Tenant{}, false, false
	}
	return tenant, kind == consoleHost, true
}

// allowRead charges an image to the client's read allowance of the host it
// arrived on, and answers too many requests once the client has spent it. The
// charge follows the host lookup, since a console host has an allowance of its
// own, and precedes everything the route goes on to read: a refusal costs the
// lookup and no object, conversion, or grant.
func (h *Handler) allowRead(w http.ResponseWriter, r *http.Request, allowance readguard.Allowance) bool {
	ctx := r.Context()
	decision, err := h.reads.Allow(ctx, allowance)
	if err != nil {
		h.logRequestError(ctx, "failed to apply the read rate limit", err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return false
	}
	if decision.Allowed {
		return true
	}
	if seconds := int(math.Ceil(decision.RetryAfter.Seconds())); seconds > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Error(w, "too many requests", http.StatusTooManyRequests)
	return false
}

// allowStorefrontOrigin lets the tenant's storefront read a response from its
// image host. The viewer loads an episode's pages with fetch() from the
// storefront's origin and reads the headers each response is decrypted and
// composed by, which a cross-origin fetch sees only when they are exposed. Its
// request is a simple GET, so there is no preflight to answer. The origin is the
// same for every request to the host, so the response does not vary by Origin.
//
// The storefront's own domain and the console host are same-origin to the
// pages that load from them, and their responses carry none of this.
func (h *Handler) allowStorefrontOrigin(w http.ResponseWriter, tenant dbmodels.Tenant) error {
	site, err := h.tenantURLScheme.Site(tenant)
	if err != nil {
		return err
	}
	w.Header().Set("Access-Control-Allow-Origin", site.String())
	w.Header().Set("Access-Control-Expose-Headers", strings.Join([]string{imageEncryptionHeader, imageContentTypeHeader, imageKeyIDHeader, imagePuzzleHeader}, ", "))
	return nil
}

// tenantQueries opens the tenant-scoped queries on the pool belonging to the
// login the site a request arrived on is answered as.
func (h *Handler) tenantQueries(ctx context.Context, adminHost bool, tenantID uuid.UUID) (TenantScopedQuerier, func(), error) {
	return h.site(adminHost).Tenants.ForTenant(ctx, tenantID)
}

// readQueries is tenantQueries for a request that carries no credential, which
// may be answered on the site's read replica.
func (h *Handler) readQueries(ctx context.Context, adminHost bool, tenantID uuid.UUID) (TenantScopedQuerier, func(), error) {
	site := h.site(adminHost)
	if site.Reads == nil {
		return site.Tenants.ForTenant(ctx, tenantID)
	}
	return site.Reads.ForTenant(ctx, tenantID)
}

// site is the SiteDB of the host a request arrived on.
func (h *Handler) site(adminHost bool) SiteDB {
	if adminHost {
		return h.admin
	}
	return h.public
}
