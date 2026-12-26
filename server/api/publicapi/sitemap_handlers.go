package publicapi

import (
	"context"
	"database/sql"
	"fmt"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/pageslug"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

// A sitemap is walked to the end rather than browsed, so a page is as large as
// the limit allows unless the caller asks for less.
const (
	defaultSitemapPageSize = int32(1000)
	maxSitemapPageSize     = int32(1000)
)

// The protocol's limits: the URLs one sitemap file may hold, and the files one
// sitemap index may name.
const (
	maxSitemapEntriesPerFile = int32(50_000)
	maxSitemapFiles          = 50_000
)

// sitemapEntryRow is one row of a sitemap page, shared by the ascending and
// descending keyset queries so the handler reads a single shape.
type sitemapEntryRow struct {
	kind             int32
	id               uuid.UUID
	publicID         string
	seriesPublicID   string
	slug             string
	lastModifiedAt   sql.NullTime
	publishedLocales []string
}

// sitemapEntryPage runs the keyset query for one page. The cursor's count is
// the SitemapEntryKind number of its boundary row, which is the first sort key.
func (s *apiServer) sitemapEntryPage(
	ctx context.Context,
	tenant dbmodels.Tenant,
	surface string,
	keys pagination.CountUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]sitemapEntryRow, error) {
	queries := s.queriesFor(ctx)
	cursorID := uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid}
	cursorKind := sql.NullInt32{Int32: int32(keys.Count), Valid: keys.Valid}
	if direction == pagination.Backward {
		rows, err := queries.ListSitemapEntriesDesc(ctx, dbmodels.ListSitemapEntriesDescParams{
			TenantID:            tenant.ID,
			Surface:             surface,
			SupportedLocales:    tenant.SupportedLocales,
			RefusedPageSegments: pageslug.RefusedFirstSegments(),
			CursorID:            cursorID,
			CursorInclusive:     keys.Inclusive,
			CursorKind:          cursorKind,
			Limit:               limit,
		})
		if err != nil {
			return nil, err
		}
		page := make([]sitemapEntryRow, 0, len(rows))
		for _, row := range rows {
			page = append(page, sitemapEntryRow{
				kind:             row.Kind,
				id:               row.ID,
				publicID:         row.PublicID,
				seriesPublicID:   row.SeriesPublicID,
				slug:             row.Slug,
				lastModifiedAt:   row.LastModifiedAt,
				publishedLocales: row.PublishedLocales,
			})
		}
		return page, nil
	}

	rows, err := queries.ListSitemapEntriesAsc(ctx, dbmodels.ListSitemapEntriesAscParams{
		TenantID:            tenant.ID,
		Surface:             surface,
		SupportedLocales:    tenant.SupportedLocales,
		RefusedPageSegments: pageslug.RefusedFirstSegments(),
		CursorID:            cursorID,
		CursorInclusive:     keys.Inclusive,
		CursorKind:          cursorKind,
		Limit:               limit,
	})
	if err != nil {
		return nil, err
	}
	page := make([]sitemapEntryRow, 0, len(rows))
	for _, row := range rows {
		page = append(page, sitemapEntryRow{
			kind:             row.Kind,
			id:               row.ID,
			publicID:         row.PublicID,
			seriesPublicID:   row.SeriesPublicID,
			slug:             row.Slug,
			lastModifiedAt:   row.LastModifiedAt,
			publishedLocales: row.PublishedLocales,
		})
	}
	return page, nil
}

// ListSitemapEntries hands the storefront every page it publishes for the
// tenant, with the time each last changed, so its sitemap is built from one
// walk rather than from a read per series.
func (s *apiServer) ListSitemapEntries(
	ctx context.Context,
	req *publirav1.ListSitemapEntriesRequest,
) (*publirav1.ListSitemapEntriesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	// A sitemap is read by crawlers of the web storefront, and the app has no
	// URLs of its own to list.
	surface, err := callingSurface(publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultSitemapPageSize, maxSitemapPageSize)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.CountUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeCountUUID(cursor)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
		// A kind no entry has would compare against a position no row holds.
		if keys.Count < int64(publirav1.SitemapEntryKind_SITEMAP_ENTRY_KIND_SERIES) || keys.Count > int64(publirav1.SitemapEntryKind_SITEMAP_ENTRY_KIND_PAGE) {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.sitemapEntryPage(ctx, tenant, surface, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list sitemap entries", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	entries := make([]*publirav1.SitemapEntry, 0, len(rows))
	for _, row := range rows {
		entry := &publirav1.SitemapEntry{
			Kind:             publirav1.SitemapEntryKind(row.kind),
			PublicId:         row.publicID,
			SeriesPublicId:   row.seriesPublicID,
			Slug:             row.slug,
			PublishedLocales: locale.InRegistryOrder(row.publishedLocales),
		}
		if row.lastModifiedAt.Valid {
			entry.LastModifiedAt = apitime.Format(row.lastModifiedAt.Time)
		}
		entries = append(entries, entry)
	}

	res := &publirav1.ListSitemapEntriesResponse{Entries: entries}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeCountUUID(pagination.Backward, int64(rows[0].kind), rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeCountUUID(pagination.Forward, int64(last.kind), last.id)
		}
	// An empty page means the boundary entry was unpublished or deleted after
	// the token was issued. Recover once, the way the genre list does.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeCountUUIDRecovery(pagination.Backward, keys.Count, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeCountUUIDRecovery(pagination.Forward, keys.Count, keys.ID)
	}

	return res, nil
}

// ListSitemapFileStarts names the token ListSitemapEntries starts each file of
// the tenant's sitemap at, so the storefront can count the files and read any
// one of them without reading the ones before it.
func (s *apiServer) ListSitemapFileStarts(
	ctx context.Context,
	req *publirav1.ListSitemapFileStartsRequest,
) (*publirav1.ListSitemapFileStartsResponse, error) {
	if req.EntriesPerFile < 1 || req.EntriesPerFile > maxSitemapEntriesPerFile {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("entries_per_file must be between 1 and %d", maxSitemapEntriesPerFile))
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(publirattypesv1.ClientSurface_CLIENT_SURFACE_WEB)
	if err != nil {
		return nil, err
	}

	// A list of n files has n-1 boundaries, so reading as many boundaries as
	// an index may name files tells a list that needs one file more.
	boundaries, err := s.queriesFor(ctx).ListSitemapFileBoundaries(ctx, dbmodels.ListSitemapFileBoundariesParams{
		TenantID:            tenant.ID,
		Surface:             surface,
		SupportedLocales:    tenant.SupportedLocales,
		RefusedPageSegments: pageslug.RefusedFirstSegments(),
		RowsPerFile:         int64(req.EntriesPerFile),
		Limit:               maxSitemapFiles,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list sitemap file boundaries", err, "tenant_id", tenant.ID.String())
	}
	if len(boundaries) >= maxSitemapFiles {
		return nil, connect.NewError(connect.CodeFailedPrecondition, fmt.Sprintf("the sitemap needs more than %d files of %d entries", maxSitemapFiles, req.EntriesPerFile))
	}

	tokens := make([]string, 0, len(boundaries)+1)
	tokens = append(tokens, "")
	for _, boundary := range boundaries {
		tokens = append(tokens, pagination.EncodeCountUUID(pagination.Forward, int64(boundary.Kind), boundary.ID))
	}
	return &publirav1.ListSitemapFileStartsResponse{Tokens: tokens}, nil
}
