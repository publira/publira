package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/pageslug"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

var slugSegmentPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9\-]*$`)

const (
	slugMaxLen           = 255
	defaultPageListLimit = int32(20)
	maxPageListLimit     = int32(100)

	// maxPagesPerTenant is how many pages one tenant may hold, drafts included.
	// The public site routes paths by the whole set of published slugs, which is
	// why the public API pages no list of them. Those lists are not cut at this
	// number: a page stored past it is one readers already open.
	maxPagesPerTenant = 1000
)

var errPageLimit = errors.New("the tenant holds as many pages as it may")

// pageRow is a page with the translation an admin request works on.
type pageRow struct {
	Page            dbmodels.Page
	PageTranslation dbmodels.PageTranslation
}

func (s *adminServer) pagePage(
	ctx context.Context,
	tenant dbmodels.Tenant,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]pageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListPagesForTenantDesc(ctx, dbmodels.ListPagesForTenantDescParams{
			Locale:          tenant.DefaultLocale,
			TenantID:        tenant.ID,
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
		pages := make([]pageRow, 0, len(rows))
		for _, row := range rows {
			pages = append(pages, pageRow(row))
		}
		return pages, err
	}

	rows, err := queries.ListPagesForTenantAsc(ctx, dbmodels.ListPagesForTenantAscParams{
		Locale:          tenant.DefaultLocale,
		TenantID:        tenant.ID,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
	pages := make([]pageRow, 0, len(rows))
	for _, row := range rows {
		pages = append(pages, pageRow(row))
	}
	return pages, err
}

// getPage answers the page with the translation pageRow names, or not_found
// when the tenant has no such page.
func (s *adminServer) getPage(ctx context.Context, tenant dbmodels.Tenant, pageID uuid.UUID, operation string) (pageRow, error) {
	row, err := s.queriesFor(ctx).GetPageByIDForTenant(ctx, dbmodels.GetPageByIDForTenantParams{
		ID:       pageID,
		TenantID: tenant.ID,
		Locale:   tenant.DefaultLocale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return pageRow{}, connect.NewError(connect.CodeNotFound, "page not found")
		}
		return pageRow{}, s.internalDBError(ctx, "failed to get page for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	return pageRow(row), nil
}

// pageTranslation answers the page with the translation a request carrying
// rawLocale works on, as AdminPagesService describes: getPage's for an empty
// locale, else exactly that locale's, or not_found.
func (s *adminServer) pageTranslation(ctx context.Context, tenant dbmodels.Tenant, pageID uuid.UUID, rawLocale, operation string) (pageRow, error) {
	if strings.TrimSpace(rawLocale) == "" {
		return s.getPage(ctx, tenant, pageID, operation)
	}
	code, err := parsePageLocale(rawLocale)
	if err != nil {
		return pageRow{}, err
	}
	row, err := s.queriesFor(ctx).GetPageWithTranslationForTenant(ctx, dbmodels.GetPageWithTranslationForTenantParams{
		ID:       pageID,
		TenantID: tenant.ID,
		Locale:   code,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return pageRow{}, connect.NewError(connect.CodeNotFound, "page translation not found")
		}
		return pageRow{}, s.internalDBError(ctx, "failed to get page translation for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "locale", code)
	}
	return pageRow(row), nil
}

func parsePageLocale(raw string) (string, error) {
	code, err := locale.Normalize(raw)
	if err != nil {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("locale must be a supported locale"), "locale")
	}
	return code, nil
}

func pageFromModel(p dbmodels.Page, t dbmodels.PageTranslation) *publirattypesv1.Page {
	updatedAt := p.UpdatedAt
	if t.UpdatedAt.After(updatedAt) {
		updatedAt = t.UpdatedAt
	}
	proto := &publirattypesv1.Page{
		Id:              p.ID.String(),
		Slug:            p.Slug,
		Title:           t.Title,
		CreatedAt:       p.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:       updatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		DisplayInFooter: p.DisplayInFooter,
		Locale:          t.Locale,
	}
	if t.PublishedVersionID.Valid {
		proto.PublishedVersionId = t.PublishedVersionID.UUID.String()
	}
	return proto
}

func pageTranslationFromModel(t dbmodels.PageTranslation) *publirattypesv1.PageTranslation {
	proto := &publirattypesv1.PageTranslation{
		Id:        t.ID.String(),
		PageId:    t.PageID.String(),
		Locale:    t.Locale,
		Title:     t.Title,
		CreatedAt: t.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt: t.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
	}
	if t.PublishedVersionID.Valid {
		proto.PublishedVersionId = t.PublishedVersionID.UUID.String()
	}
	return proto
}

func pageVersionFromModel(v dbmodels.PageVersion) *publirattypesv1.PageVersion {
	proto := &publirattypesv1.PageVersion{
		Id:              v.ID.String(),
		PageId:          v.PageID.String(),
		VersionNumber:   v.VersionNumber,
		ContentMarkdown: v.ContentMarkdown,
		Status:          v.Status,
		CreatedAt:       v.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
	}
	if v.AuthorUserID.Valid {
		proto.AuthorUserId = v.AuthorUserID.UUID.String()
	}
	if v.PublishAt.Valid {
		proto.PublishAt = v.PublishAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00")
	}
	if v.PublishedAt.Valid {
		proto.PublishedAt = v.PublishedAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00")
	}
	if v.AgreementRequiredAt.Valid {
		proto.AgreementRequiredAt = v.AgreementRequiredAt.Time.UTC().Format("2006-01-02T15:04:05Z07:00")
	}
	return proto
}

// normalizePageSlugForStorage canonicalizes page slugs for DB storage:
//   - trim whitespace
//   - empty / "/" → ""
//   - strip leading/trailing slashes, collapse "//"
//   - each path segment: [a-z0-9][a-z0-9-]*
//   - the first segment is not one pageslug reserves or finds unreachable
//   - stored form always has a single leading "/" (e.g. "/privacy", "/legal/terms")
func normalizePageSlugForStorage(slug string) (string, error) {
	normalized := strings.TrimSpace(slug)
	if normalized == "" || normalized == "/" {
		return "", nil
	}

	for strings.Contains(normalized, "//") {
		normalized = strings.ReplaceAll(normalized, "//", "/")
	}
	normalized = strings.Trim(normalized, "/")
	if normalized == "" {
		return "", nil
	}

	if len(normalized) > slugMaxLen {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("slug must not exceed %d characters", slugMaxLen), "slug")
	}

	segments := strings.Split(normalized, "/")
	for _, segment := range segments {
		if segment == "" || !slugSegmentPattern.MatchString(segment) {
			return "", rpcerrors.NewFieldViolationError(
				connect.CodeInvalidArgument,
				errors.New("slug must be empty or path segments of lowercase letters, digits, and hyphens (optionally starting with /)"),
				"slug",
			)
		}
	}

	if first, reserved := pageslug.ReservedFirstSegment("/" + normalized); reserved {
		return "", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument,
			fmt.Errorf("slug must not start with /%s, which the public site keeps for its own screen", first),
			"slug",
			rpcerrors.FieldReasonPageSlugReserved,
		)
	}
	if first, unreachable := pageslug.UnreachableFirstSegment("/" + normalized); unreachable {
		return "", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument,
			fmt.Errorf("slug must not start with /%s, which the public site answers before it looks at pages", first),
			"slug",
			rpcerrors.FieldReasonPageSlugUnreachable,
		)
	}

	return "/" + normalized, nil
}

func validateSlug(slug string) (string, error) {
	return normalizePageSlugForStorage(slug)
}

func validatePageTitle(title string) (string, error) {
	normalized := strings.TrimSpace(title)
	if normalized == "" {
		return "", connect.NewError(connect.CodeInvalidArgument, "title is required")
	}
	if err := refuseTextOverBound(normalized, maxCatalogTitleRunes, "title"); err != nil {
		return "", err
	}
	return normalized, nil
}

// pageRevalidateTags names the public caches a published page appears in. The
// site read is among them because GetTenant links the terms and privacy pages
// by slug and title, and only while they are published.
func pageRevalidateTags(tenantID, pageID uuid.UUID) []string {
	return []string{
		fmt.Sprintf("tenant:%s:pages", tenantID.String()),
		fmt.Sprintf("tenant:%s:pages:%s", tenantID.String(), pageID.String()),
		fmt.Sprintf("tenant:%s:site", tenantID.String()),
	}
}

func parsePageID(raw string) (uuid.UUID, error) {
	id, err := uuid.Parse(strings.TrimSpace(raw))
	if err != nil {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "page_id is invalid")
	}
	return id, nil
}

func parseVersionID(raw string) (uuid.UUID, error) {
	id, err := uuid.Parse(strings.TrimSpace(raw))
	if err != nil {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "version_id is invalid")
	}
	return id, nil
}

func (s *adminServer) CreatePage(
	ctx context.Context,
	req *publiraadminv1.CreatePageRequest,
) (*publiraadminv1.CreatePageResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	slug, err := validateSlug(req.Slug)
	if err != nil {
		return nil, err
	}
	title, err := validatePageTitle(req.Title)
	if err != nil {
		return nil, err
	}
	pageID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate a page ID", err, "tenant_id", tenant.ID.String())
	}
	translationID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate a page translation ID", err, "tenant_id", tenant.ID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create page transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))

	if _, err := s.queriesFor(txCtx).LockTenantForPages(txCtx, tenant.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock the tenant for a page create", err, "tenant_id", tenant.ID.String())
	}
	count, err := s.queriesFor(txCtx).CountPagesForTenant(txCtx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count pages", err, "tenant_id", tenant.ID.String())
	}
	if count >= maxPagesPerTenant {
		return nil, rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errPageLimit, rpcerrors.ReasonPageLimit)
	}
	page, err := s.queriesFor(txCtx).CreatePage(txCtx, dbmodels.CreatePageParams{
		ID:              pageID,
		TenantID:        tenant.ID,
		Slug:            slug,
		DisplayInFooter: req.DisplayInFooter,
	})
	if err != nil {
		if dberr.UniqueViolationConstraint(err) == "pages_tenant_id_slug_key" {
			return nil, connect.NewError(connect.CodeAlreadyExists, "a page with this slug already exists")
		}
		return nil, s.internalDBError(ctx, "failed to create page", err, "tenant_id", tenant.ID.String())
	}
	translation, err := s.queriesFor(txCtx).CreatePageTranslation(txCtx, dbmodels.CreatePageTranslationParams{
		ID:       translationID,
		PageID:   page.ID,
		TenantID: tenant.ID,
		Locale:   tenant.DefaultLocale,
		Title:    title,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create page translation", err, "tenant_id", tenant.ID.String(), "page_id", page.ID.String())
	}
	if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "page_created",
		TargetType:  "page",
		TargetID:    page.ID.String(),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create page", err, "tenant_id", tenant.ID.String(), "page_id", page.ID.String())
	}
	return &publiraadminv1.CreatePageResponse{
		Page: pageFromModel(page, translation),
	}, nil
}

func (s *adminServer) UpdatePage(
	ctx context.Context,
	req *publiraadminv1.UpdatePageRequest,
) (*publiraadminv1.UpdatePageResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	// Each half is written only when the request carries it, so a footer-only
	// update never writes back a title the client read before a rename. One
	// that carries neither would still touch updated_at and write an audit
	// entry for a change nobody made.
	if req.Title == nil && req.DisplayInFooter == nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "title or display_in_footer is required")
	}
	var title string
	if req.Title != nil {
		title, err = validatePageTitle(req.GetTitle())
		if err != nil {
			return nil, err
		}
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update page transaction", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))

	current, err := s.pageTranslation(txCtx, tenant, pageID, req.Locale, "update page")
	if err != nil {
		return nil, err
	}
	translation := current.PageTranslation
	if req.Title != nil {
		translation, err = s.queriesFor(txCtx).UpdatePageTranslationTitle(txCtx, dbmodels.UpdatePageTranslationTitleParams{
			Title:    title,
			ID:       current.PageTranslation.ID,
			TenantID: tenant.ID,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
		}
	}
	// Omitted values stay as the existing row (COALESCE in UpdatePage).
	params := dbmodels.UpdatePageParams{
		ID:       pageID,
		TenantID: tenant.ID,
	}
	if req.DisplayInFooter != nil {
		params.DisplayInFooter = sql.NullBool{Bool: req.GetDisplayInFooter(), Valid: true}
	}
	page, err := s.queriesFor(txCtx).UpdatePage(txCtx, params)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update page", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "page_updated",
		TargetType:  "page",
		TargetID:    page.ID.String(),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return nil, err
	}
	// Title / display_in_footer can change the public footer link list.
	owed, err := s.recordRevalidation(txCtx, tenant.ID, pageRevalidateTags(tenant.ID, page.ID))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the updated page", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update page", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	s.reval.Send(ctx, owed)
	return &publiraadminv1.UpdatePageResponse{
		Page: pageFromModel(page, translation),
	}, nil
}

func (s *adminServer) ListPages(
	ctx context.Context,
	req *publiraadminv1.ListPagesRequest,
) (*publiraadminv1.ListPagesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultPageListLimit, maxPageListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	rows, err := s.pagePage(ctx, tenant, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list pages", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	pages := make([]*publirattypesv1.Page, 0, len(rows))
	for _, p := range rows {
		pages = append(pages, pageFromModel(p.Page, p.PageTranslation))
	}
	res := &publiraadminv1.ListPagesResponse{
		Pages: pages,
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].Page.CreatedAt, rows[0].Page.ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.Page.CreatedAt, last.Page.ID)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}

func (s *adminServer) GetPage(
	ctx context.Context,
	req *publiraadminv1.GetPageRequest,
) (*publiraadminv1.GetPageResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	page, err := s.pageTranslation(ctx, tenant, pageID, req.Locale, "get page")
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetPageResponse{
		Page: pageFromModel(page.Page, page.PageTranslation),
	}, nil
}

func (s *adminServer) CreateVersion(
	ctx context.Context,
	req *publiraadminv1.CreateVersionRequest,
) (*publiraadminv1.CreateVersionResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	version, err := s.createNextPageVersion(ctx, tenant, pageID, req.Locale, sessionCtx, "page_version_created", "create version", func(context.Context, pageRow) (string, error) {
		return req.ContentMarkdown, nil
	})
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.CreateVersionResponse{
		Version: pageVersionFromModel(version),
	}, nil
}

// createNextPageVersion stores a version of the translation a request carrying
// rawLocale works on, with the body content answers, numbered after the latest
// one, and the entry of action on it by session. The page's lock is held from
// reading that number until the version is committed: version numbers are
// unique per translation, so two saves that both read the same latest number
// would have the second refused.
func (s *adminServer) createNextPageVersion(
	ctx context.Context,
	tenant dbmodels.Tenant,
	pageID uuid.UUID,
	rawLocale string,
	session rpcmiddleware.SessionContext,
	action string,
	operation string,
	content func(txCtx context.Context, page pageRow) (string, error),
) (dbmodels.PageVersion, error) {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.PageVersion{}, s.internalDBError(ctx, "failed to begin "+operation+" transaction", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))
	queries := s.queriesFor(txCtx)

	if _, err := queries.LockPageForTenant(txCtx, dbmodels.LockPageForTenantParams{ID: pageID, TenantID: tenant.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.PageVersion{}, connect.NewError(connect.CodeNotFound, "page not found")
		}
		return dbmodels.PageVersion{}, s.internalDBError(ctx, "failed to lock page for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	page, err := s.pageTranslation(txCtx, tenant, pageID, rawLocale, operation)
	if err != nil {
		return dbmodels.PageVersion{}, err
	}
	body, err := content(txCtx, page)
	if err != nil {
		return dbmodels.PageVersion{}, err
	}
	maxVersion, err := queries.GetMaxPageVersionNumberByTranslationID(txCtx, dbmodels.GetMaxPageVersionNumberByTranslationIDParams{TenantID: tenant.ID, TranslationID: page.PageTranslation.ID})
	if err != nil {
		return dbmodels.PageVersion{}, s.internalDBError(ctx, "failed to get max page version number for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	versionID, err := uuid.NewV7()
	if err != nil {
		return dbmodels.PageVersion{}, s.internalError(ctx, "failed to generate a page version ID for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	version, err := queries.CreatePageVersion(txCtx, dbmodels.CreatePageVersionParams{
		ID:              versionID,
		PageID:          pageID,
		TranslationID:   page.PageTranslation.ID,
		TenantID:        tenant.ID,
		VersionNumber:   maxVersion + 1,
		ContentMarkdown: body,
		AuthorUserID:    uuid.NullUUID{UUID: session.User.ID, Valid: true},
	})
	if err != nil {
		return dbmodels.PageVersion{}, s.internalDBError(ctx, "failed to create page version for "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if err := s.writeChangeAudit(txCtx, queries, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: session.User.ID,
		ActorRole:   session.Role,
		Action:      action,
		TargetType:  "page_version",
		TargetID:    version.ID.String(),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return dbmodels.PageVersion{}, err
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.PageVersion{}, s.internalDBError(ctx, "failed to commit "+operation, err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	return version, nil
}

// pageVersionListKey binds a version list token to the translation it was
// answered for: version numbers count per translation, so a boundary from one
// would cut another's list at a meaningless place.
func pageVersionListKey(translationID uuid.UUID) pagination.ListKey {
	return pagination.NewListKey("version_number_desc").Value("translation", translationID.String())
}

func (s *adminServer) pageVersionPage(
	ctx context.Context,
	tenantID uuid.UUID,
	translationID uuid.UUID,
	keys pagination.CountUUIDKeys,
	direction pagination.Direction,
	omitContent bool,
	limit int32,
) ([]dbmodels.PageVersion, error) {
	queries := s.queriesFor(ctx)
	cursorID := uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid}
	cursorVersion := sql.NullInt32{Int32: int32(keys.Count), Valid: keys.Valid}
	if direction == pagination.Backward {
		rows, err := queries.ListPageVersionsByTranslationIDAsc(ctx, dbmodels.ListPageVersionsByTranslationIDAscParams{
			TenantID:            tenantID,
			OmitContentMarkdown: omitContent,
			TranslationID:       translationID,
			CursorID:            cursorID,
			CursorInclusive:     keys.Inclusive,
			CursorVersionNumber: cursorVersion,
			Limit:               limit,
		})
		versions := make([]dbmodels.PageVersion, 0, len(rows))
		for _, row := range rows {
			versions = append(versions, dbmodels.PageVersion(row))
		}
		return versions, err
	}
	rows, err := queries.ListPageVersionsByTranslationIDDesc(ctx, dbmodels.ListPageVersionsByTranslationIDDescParams{
		TenantID:            tenantID,
		OmitContentMarkdown: omitContent,
		TranslationID:       translationID,
		CursorID:            cursorID,
		CursorInclusive:     keys.Inclusive,
		CursorVersionNumber: cursorVersion,
		Limit:               limit,
	})
	versions := make([]dbmodels.PageVersion, 0, len(rows))
	for _, row := range rows {
		versions = append(versions, dbmodels.PageVersion(row))
	}
	return versions, err
}

func (s *adminServer) ListVersions(
	ctx context.Context,
	req *publiraadminv1.ListVersionsRequest,
) (*publiraadminv1.ListVersionsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	page, err := s.pageTranslation(ctx, tenant, pageID, req.Locale, "list versions")
	if err != nil {
		return nil, err
	}
	translationID := page.PageTranslation.ID

	listKey := pageVersionListKey(translationID)
	limit := pagination.NormalizeLimit(req.Limit, defaultPageListLimit, maxPageListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.CountUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeCountUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
		if keys.Count < 1 || keys.Count > math.MaxInt32 {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.pageVersionPage(ctx, tenant.ID, translationID, keys, cursor.Direction, req.OmitContentMarkdown, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list page versions", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	versions := make([]*publirattypesv1.PageVersion, 0, len(rows))
	for _, v := range rows {
		versions = append(versions, pageVersionFromModel(v))
	}
	res := &publiraadminv1.ListVersionsResponse{Versions: versions}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeCountUUID(pagination.Backward, int64(rows[0].VersionNumber), rows[0].ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeCountUUID(pagination.Forward, int64(last.VersionNumber), last.ID)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeCountUUIDRecovery(pagination.Backward, keys.Count, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeCountUUIDRecovery(pagination.Forward, keys.Count, keys.ID)
	}
	return res, nil
}

func (s *adminServer) GetVersion(
	ctx context.Context,
	req *publiraadminv1.GetVersionRequest,
) (*publiraadminv1.GetVersionResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	versionID, err := parseVersionID(req.VersionId)
	if err != nil {
		return nil, err
	}
	page, err := s.pageTranslation(ctx, tenant, pageID, req.Locale, "get version")
	if err != nil {
		return nil, err
	}
	version, err := s.queriesFor(ctx).GetPageVersionByIDForTranslation(ctx, dbmodels.GetPageVersionByIDForTranslationParams{
		TenantID:      tenant.ID,
		ID:            versionID,
		TranslationID: page.PageTranslation.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "page version not found")
		}
		return nil, s.internalDBError(ctx, "failed to get page version", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "version_id", versionID.String())
	}
	return &publiraadminv1.GetVersionResponse{Version: pageVersionFromModel(version)}, nil
}

func (s *adminServer) PublishVersion(
	ctx context.Context,
	req *publiraadminv1.PublishVersionRequest,
) (*publiraadminv1.PublishVersionResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	versionID, err := parseVersionID(req.VersionId)
	if err != nil {
		return nil, err
	}
	page, err := s.pageTranslation(ctx, tenant, pageID, req.Locale, "publish version")
	if err != nil {
		return nil, err
	}
	if req.RequireAgreement {
		if err := s.checkAgreementRequest(ctx, sessionCtx, tenant, pageID); err != nil {
			return nil, err
		}
	}
	var version dbmodels.PageVersion
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		published, err := s.queriesFor(txCtx).PublishPageVersion(txCtx, dbmodels.PublishPageVersionParams{
			TenantID:         tenant.ID,
			ID:               versionID,
			TranslationID:    page.PageTranslation.ID,
			RequireAgreement: req.RequireAgreement,
		})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "page version not found")
			}
			return nil, s.internalDBError(ctx, "failed to publish page version", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "version_id", versionID.String())
		}
		if _, err := s.queriesFor(txCtx).SetPageTranslationPublishedVersion(txCtx, dbmodels.SetPageTranslationPublishedVersionParams{
			ID:                 page.PageTranslation.ID,
			TenantID:           tenant.ID,
			PublishedVersionID: uuid.NullUUID{UUID: published.ID, Valid: true},
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to set published page version", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "version_id", published.ID.String())
		}
		// The reason marks the publications that asked every reader to agree
		// again, which is what an administrator reading the log afterwards
		// needs to tell apart from a correction.
		reason := ""
		if req.RequireAgreement {
			reason = "agreement_required"
		}
		if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "page_version_published",
			TargetType:  "page_version",
			TargetID:    published.ID.String(),
			Outcome:     auditlog.OutcomeSuccess,
			Reason:      reason,
			ClientIP:    clientip.FromContext(txCtx),
		}); err != nil {
			return nil, err
		}
		version = published
		// Tags must use tenant.ID (path / cache key), same as series revalidate.
		return pageRevalidateTags(tenant.ID, published.PageID), nil
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.PublishVersionResponse{
		Version: pageVersionFromModel(version),
	}, nil
}

// checkAgreementRequest refuses a publication that asks readers to agree again
// when the caller or the page cannot ask it. The RPC stays at tenant_editor,
// since publishing is an editor's work, but asking every reader of the tenant
// to agree before they may go on changes how the whole tenant behaves, which
// is a tenant_admin's decision. And readers are only ever asked to agree to the
// pages the tenant names as its terms and its privacy policy, so a request on
// any other page would be stored and do nothing.
func (s *adminServer) checkAgreementRequest(ctx context.Context, sessionCtx rpcmiddleware.SessionContext, tenant dbmodels.Tenant, pageID uuid.UUID) error {
	if sessionCtx.Role != auth.RoleTenantAdmin {
		return connect.NewError(connect.CodePermissionDenied, "tenant admin role required to ask readers to agree again")
	}
	legal, err := s.readTenantLegalPages(ctx, tenant)
	if err != nil {
		return s.internalDBError(ctx, "failed to read the tenant legal pages", err, "tenant_id", tenant.ID.String())
	}
	if legal.TermsPageID.UUID != pageID && legal.PrivacyPageID.UUID != pageID {
		return connect.NewError(connect.CodeFailedPrecondition, "readers are asked to agree only to the terms of service and the privacy policy")
	}
	return nil
}

// UnpublishPage takes a page off the public site by clearing its published
// version. It is idempotent: an already unpublished page is answered the same
// way, because the operator's intent — this must not be served — holds either
// way. The page_versions rows are untouched, so PublishVersion puts the same
// body back up without it being entered again.
func (s *adminServer) UnpublishPage(
	ctx context.Context,
	req *publiraadminv1.UnpublishPageRequest,
) (*publiraadminv1.UnpublishPageResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	page, err := s.pageTranslation(ctx, tenant, pageID, req.Locale, "unpublish page")
	if err != nil {
		return nil, err
	}
	var translation dbmodels.PageTranslation
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		row, err := s.queriesFor(txCtx).SetPageTranslationPublishedVersion(txCtx, dbmodels.SetPageTranslationPublishedVersionParams{
			ID:                 page.PageTranslation.ID,
			TenantID:           tenant.ID,
			PublishedVersionID: uuid.NullUUID{},
		})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "page not found")
			}
			return nil, s.internalDBError(ctx, "failed to unpublish page", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
		}
		if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
			TenantID:    tenant.ID,
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			Action:      "page_unpublished",
			TargetType:  "page",
			TargetID:    page.Page.ID.String(),
			Outcome:     auditlog.OutcomeSuccess,
			ClientIP:    clientip.FromContext(txCtx),
		}); err != nil {
			return nil, err
		}
		translation = row
		// Both the page's own URL and the footer link list have to stop serving it.
		return pageRevalidateTags(tenant.ID, page.Page.ID), nil
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.UnpublishPageResponse{
		Page: pageFromModel(page.Page, translation),
	}, nil
}

func (s *adminServer) RollbackToVersion(
	ctx context.Context,
	req *publiraadminv1.RollbackToVersionRequest,
) (*publiraadminv1.RollbackToVersionResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	versionID, err := parseVersionID(req.VersionId)
	if err != nil {
		return nil, err
	}
	newVersion, err := s.createNextPageVersion(ctx, tenant, pageID, req.Locale, sessionCtx, "page_version_rolled_back", "rollback", func(txCtx context.Context, page pageRow) (string, error) {
		target, err := s.queriesFor(txCtx).GetPageVersionByIDForTranslation(txCtx, dbmodels.GetPageVersionByIDForTranslationParams{
			TenantID:      tenant.ID,
			ID:            versionID,
			TranslationID: page.PageTranslation.ID,
		})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return "", connect.NewError(connect.CodeNotFound, "page version not found")
			}
			return "", s.internalDBError(ctx, "failed to get page version for rollback", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "version_id", versionID.String())
		}
		return target.ContentMarkdown, nil
	})
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.RollbackToVersionResponse{
		Version: pageVersionFromModel(newVersion),
	}, nil
}

func (s *adminServer) CreatePageTranslation(
	ctx context.Context,
	req *publiraadminv1.CreatePageTranslationRequest,
) (*publiraadminv1.CreatePageTranslationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	code, err := parsePageLocale(req.Locale)
	if err != nil {
		return nil, err
	}
	title, err := validatePageTitle(req.Title)
	if err != nil {
		return nil, err
	}
	if _, err := s.getPage(ctx, tenant, pageID, "create page translation"); err != nil {
		return nil, err
	}
	translationID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate a page translation ID", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create page translation transaction", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))

	translation, err := s.queriesFor(txCtx).CreatePageTranslation(txCtx, dbmodels.CreatePageTranslationParams{
		ID:       translationID,
		PageID:   pageID,
		TenantID: tenant.ID,
		Locale:   code,
		Title:    title,
	})
	if err != nil {
		if dberr.UniqueViolationConstraint(err) == "page_translations_page_id_locale_key" {
			return nil, connect.NewError(connect.CodeAlreadyExists, "the page already has a translation in this locale")
		}
		return nil, s.internalDBError(ctx, "failed to create page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "locale", code)
	}
	if err := s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "page_translation_created",
		TargetType:  "page_translation",
		TargetID:    translation.ID.String(),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "locale", code)
	}
	return &publiraadminv1.CreatePageTranslationResponse{
		Translation: pageTranslationFromModel(translation),
	}, nil
}

func (s *adminServer) ListPageTranslations(
	ctx context.Context,
	req *publiraadminv1.ListPageTranslationsRequest,
) (*publiraadminv1.ListPageTranslationsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	rows, err := s.queriesFor(ctx).ListPageTranslationsForTenant(ctx, dbmodels.ListPageTranslationsForTenantParams{
		PageID:   pageID,
		TenantID: tenant.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list page translations", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if len(rows) == 0 {
		return nil, connect.NewError(connect.CodeNotFound, "page not found")
	}
	translations := make([]*publirattypesv1.PageTranslation, 0, len(rows))
	for _, row := range rows {
		translations = append(translations, pageTranslationFromModel(row))
	}
	return &publiraadminv1.ListPageTranslationsResponse{
		Translations: translations,
	}, nil
}

func (s *adminServer) DeletePageTranslation(
	ctx context.Context,
	req *publiraadminv1.DeletePageTranslationRequest,
) (*publiraadminv1.DeletePageTranslationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantEditor(ctx)
	if err != nil {
		return nil, err
	}
	pageID, err := parsePageID(req.PageId)
	if err != nil {
		return nil, err
	}
	code, err := parsePageLocale(req.Locale)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin delete page translation transaction", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txCtx := rpcmiddleware.WithTenantQueries(ctx, dbmodels.New(tx))
	queries := s.queriesFor(txCtx)

	// The lock keeps two deletions from each seeing the other's translation
	// still there and together leaving the page with none.
	if _, err := queries.LockPageForTenant(txCtx, dbmodels.LockPageForTenantParams{ID: pageID, TenantID: tenant.ID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "page not found")
		}
		return nil, s.internalDBError(ctx, "failed to lock page for translation deletion", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	target, err := s.pageTranslation(txCtx, tenant, pageID, code, "delete page translation")
	if err != nil {
		return nil, err
	}
	count, err := queries.CountPageTranslations(txCtx, dbmodels.CountPageTranslationsParams{TenantID: tenant.ID, PageID: pageID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count page translations", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if count <= 1 {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "a page must keep at least one translation")
	}
	if _, err := queries.DeletePageTranslation(txCtx, dbmodels.DeletePageTranslationParams{
		ID:       target.PageTranslation.ID,
		TenantID: tenant.ID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to delete page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String(), "locale", code)
	}
	if err := s.writeChangeAudit(txCtx, queries, auditlog.TenantEntry{
		TenantID:    tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "page_translation_deleted",
		TargetType:  "page_translation",
		TargetID:    target.PageTranslation.ID.String(),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return nil, err
	}
	// The translation may have been the one a locale was served.
	owed, err := s.recordRevalidation(txCtx, tenant.ID, pageRevalidateTags(tenant.ID, pageID))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the deleted page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit delete page translation", err, "tenant_id", tenant.ID.String(), "page_id", pageID.String())
	}
	s.reval.Send(ctx, owed)
	return &publiraadminv1.DeletePageTranslationResponse{}, nil
}
