package imageserver

import (
	"database/sql"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imagecachekey"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/storage"
)

// episodePreviewRendition names the preview imageproc.BuildEpisodePreview
// renders in its cache key, apart from every rendition delivered of the same
// object and from the preview the image processing service renders.
// Changing what BuildEpisodePreview renders changes this name too, so a cache
// still holding the old rendition is not answered from.
const episodePreviewRendition = "episode-preview/v1"

// handleGetEpisodePreviewImage serves the preview of one of an episode's
// opening pages: the blurred, downscaled rendition GetEpisodeDetail offers in
// place of a body the reader may not open.
//
// It applies neither the price nor the tenant's age rule, since the rendition
// is unreadable by construction: anyone who may see the episode at all may hold
// it, so it leaves in plaintext under a shared cache entry. The one credential
// it reads is the previewed media token, which shows the episode before it is
// public and keeps the response out of shared caches. What it does keep to is
// the opening pages — a later page is not found — so the route is not a way
// through a whole body, however blurred.
//
// Every other query parameter is ignored. The rendition is one size, so `w` and
// `h` have nothing to choose between, and passing them on to a converter would
// be a way to ask for a larger one.
func (h *Handler) handleGetEpisodePreviewImage(w http.ResponseWriter, r *http.Request) {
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

	// A preview is read on the primary, as the API reads the one its token
	// came with.
	previewedEpisodeID := h.previewedEpisodeID(r, tenant.ID)
	openQueries := h.readQueries
	if previewedEpisodeID.Valid {
		openQueries = h.tenantQueries
	}
	tenantQueries, cleanup, err := openQueries(ctx, adminHost, tenant.ID)
	if err != nil {
		h.logRequestError(ctx, "failed to initialize tenant scoped queries", err, "tenant_id", tenant.ID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	defer cleanup()

	page, err := tenantQueries.GetEpisodePreviewImageByIDForTenant(ctx, dbmodels.GetEpisodePreviewImageByIDForTenantParams{
		ID:        mediaID,
		TenantID:  tenant.ID,
		PageCount: imageproc.EpisodePreviewPageCount,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "image not found", http.StatusNotFound)
			return
		}
		h.logRequestError(ctx, "failed to load episode preview source", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	// The rendition is open to whoever may see the episode, so the access to
	// the page itself is not asked about.
	var pageAccess bool
	if err := applyPreview(ctx, tenantQueries, tenant.ID, mediaID, page.EpisodeID, previewedEpisodeID, uuid.NullUUID{}, &page.IsPublished, &pageAccess); err != nil {
		h.logRequestError(ctx, "failed to evaluate previewed image access", err, "media_id", mediaID.String())
		http.Error(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if !page.IsPublished {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if strings.TrimSpace(page.ObjectKey) == "" {
		http.Error(w, "image not found", http.StatusNotFound)
		return
	}

	// The row is read; the conversion below runs without the connection.
	cleanup()
	cacheControl := publicImageCacheControl
	if previewedEpisodeID.Valid {
		cacheControl = privateImageCacheControl
	}
	h.servePreview(w, r, adminHost, page.ObjectKey, cacheControl)
}

// servePreview answers with the preview rendered from objectKey, rendering it
// on a cache miss, through the image processing service when there is one, and
// keeping the result in the cache the converted renditions share.
func (h *Handler) servePreview(w http.ResponseWriter, r *http.Request, adminHost bool, objectKey, cacheControl string) {
	ctx := r.Context()
	objects := h.site(adminHost).Objects

	storeVersion, ok := h.resolveStoreVersion(w, r, objects, objectKey)
	if !ok {
		return
	}
	key := imagecachekey.Entry(objectKey, previewCacheKey(h.previewRendition(), storeVersion, objectKey))
	if entry, ok := h.cache.Get(ctx, key); ok {
		writeImage(w, entry.ContentType, cacheControl, "hit", http.StatusOK, entry.Data)
		return
	}
	if h.processor != nil {
		h.serveProcessedPreview(w, r, objects, objectKey, key, cacheControl)
		return
	}

	obj, err := objects.GetObject(ctx, objectKey)
	if err != nil {
		if errors.Is(err, ErrObjectNotFound) {
			writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusNotFound, []byte("image not found\n"))
			return
		}
		if errors.Is(err, storage.ErrNotConfigured) {
			h.logger.Warn("no object store to render a preview from", "error", err, "object_key", objectKey)
			writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusServiceUnavailable, []byte("object storage is not configured\n"))
			return
		}
		h.logRequestError(ctx, "failed to load the preview source", err, "object_key", objectKey)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}
	defer obj.Body.Close() //nolint:errcheck

	// One byte past the cap is read so an object over it reaches
	// BuildEpisodePreview whole enough to be refused rather than truncated
	// into a different image.
	raw, err := io.ReadAll(io.LimitReader(obj.Body, imageproc.MaxUploadBytes+1))
	if err != nil {
		h.logRequestError(ctx, "failed to read the preview source", err, "object_key", objectKey)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}
	preview, err := imageproc.BuildEpisodePreview(raw)
	if err != nil {
		h.logger.ErrorContext(ctx, "failed to render an episode preview", "error", err, "object_key", objectKey)
		writeImage(w, "text/plain; charset=utf-8", "", "miss", http.StatusInternalServerError, []byte("internal server error\n"))
		return
	}

	h.cache.Set(ctx, key, CacheEntry{ContentType: preview.ContentType, Data: preview.Data})
	writeImage(w, preview.ContentType, cacheControl, "miss", http.StatusOK, preview.Data)
}

// previewRendition names what renders the preview; see [previewCacheKey].
func (h *Handler) previewRendition() string {
	if h.processor == nil {
		return episodePreviewRendition
	}
	return processorPreviewRendition
}

// previewCacheKey keys a preview by what renders it, the store it was read
// from, and the object it was rendered from. Unlike cacheKey it reads nothing
// off the request: the preview is one rendition whatever was asked for.
func previewCacheKey(rendition, storeVersion, objectKey string) string {
	return digest(storeVersion, objectKey, rendition)
}
