package adminapi

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/pageslug"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) pagesClient() publiraadminv1connect.AdminPagesServiceClient {
	return publiraadminv1connect.NewAdminPagesServiceClient(connect.NewClient(connecthttp.NewTransport(e.Server.Client(), e.Server.URL)))
}

func TestDBCreatePageDuplicateSlugReturnsAlreadyExists(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	if _, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	}); err != nil {
		t.Fatalf("first CreatePage: %v", err)
	}

	// pages_tenant_id_slug_key is the only thing standing between these two rows;
	// the handler has no pre-check, so this is the constraint talking.
	_, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About Again",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("duplicate CreatePage code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}
	if !strings.Contains(strings.ToLower(err.Error()), "slug") {
		t.Fatalf("duplicate CreatePage error = %v, want a slug message", err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM pages WHERE slug = $1", "/about"); count != 1 {
		t.Fatalf("pages with slug /about = %d, want 1", count)
	}
}

// seedPages stores count pages for the tenant in one statement, as drafts with
// no translation, which is all the cap counts.
func (e *adminDBEnv) seedPages(t *testing.T, tenantID uuid.UUID, count int) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		INSERT INTO pages (id, tenant_id, slug)
		SELECT uuidv7(), $1, '/seeded-' || n
		FROM generate_series(1, $2::int) AS n
	`, tenantID, count); err != nil {
		t.Fatalf("seed %d pages: %v", count, err)
	}
}

func TestDBCreatePageRefusesATenantAtTheCap(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	client := env.pagesClient()
	env.seedPages(t, tenant.Tenant.ID, pageslug.MaxPagesPerTenant)

	_, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	})
	if reason := errorInfoReason(t, err); connect.CodeOf(err) != connect.CodeFailedPrecondition || reason != rpcerrors.ReasonPageLimit {
		t.Fatalf("CreatePage past the cap = %v (reason %q), want failed_precondition %s", err, reason, rpcerrors.ReasonPageLimit)
	}
	if count := env.countRows(t, "SELECT count(*) FROM pages WHERE tenant_id = $1", tenant.Tenant.ID); count != pageslug.MaxPagesPerTenant {
		t.Fatalf("pages after the refused create = %d, want %d", count, pageslug.MaxPagesPerTenant)
	}

	// The cap is the tenant's own: another tenant's pages count for nothing.
	if _, err := client.CreatePage(testutil.WithBearer(context.Background(), other.token()), &publiraadminv1.CreatePageRequest{
		Tenant: other.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	}); err != nil {
		t.Fatalf("CreatePage for the tenant below the cap: %v", err)
	}
}

func TestDBCreatePageConcurrentCreatesStopAtTheCap(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	env.seedPages(t, tenant.Tenant.ID, pageslug.MaxPagesPerTenant-1)

	const creates = 5
	errs := make([]error, creates)
	var wg sync.WaitGroup
	for i := range creates {
		wg.Go(func() {
			_, errs[i] = client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
				Tenant: tenant.tenantContext(),
				Slug:   fmt.Sprintf("/concurrent-%d", i),
				Title:  "Concurrent",
			})
		})
	}
	wg.Wait()

	created := 0
	for _, err := range errs {
		if err == nil {
			created++
			continue
		}
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("concurrent CreatePage error = %v, want failed_precondition", err)
		}
	}
	if created != 1 {
		t.Fatalf("concurrent creates stored = %d, want the 1 the cap had room for", created)
	}
}

// A page is stored with its translation in the tenant's default locale, which
// is what the console edits and the storefront serves.
func TestDBCreatePageCreatesTheDefaultLocaleTranslation(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	if page.Page.Title != "About" {
		t.Fatalf("title = %q, want About", page.Page.Title)
	}
	if count := env.countRows(t, `
		SELECT count(*)
		FROM page_translations pt
			JOIN tenants t ON t.id = pt.tenant_id
		WHERE pt.page_id = $1
			AND pt.locale = t.default_locale
			AND pt.title = 'About'
	`, page.Page.Id); count != 1 {
		t.Fatalf("default-locale translations titled About = %d, want 1", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_translations WHERE page_id = $1", page.Page.Id); count != 1 {
		t.Fatalf("translations = %d, want 1", count)
	}
}

// A tenant that moves to a default locale none of a page's translations is in
// can still find and edit the page, through the translation it already had.
func TestDBPageStaysEditableAfterADefaultLocaleChange(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, `UPDATE tenants SET default_locale = 'en' WHERE id = $1`, tenant.Tenant.ID); err != nil {
		t.Fatalf("change default locale: %v", err)
	}

	list, err := client.ListPages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListPagesRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListPages: %v", err)
	}
	if len(list.Pages) != 1 || list.Pages[0].Id != page.Page.Id {
		t.Fatalf("pages = %v, want the page created before the change", list.Pages)
	}

	updated, err := client.UpdatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdatePageRequest{
		Tenant: tenant.tenantContext(),
		PageId: page.Page.Id,
		Title:  new("About Us"),
	})
	if err != nil {
		t.Fatalf("UpdatePage: %v", err)
	}
	if updated.Page.Title != "About Us" {
		t.Fatalf("title = %q, want About Us", updated.Page.Title)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_translations WHERE page_id = $1", page.Page.Id); count != 1 {
		t.Fatalf("translations = %d, want the one the page already had", count)
	}
}

func TestDBCreatePageAllowsSameSlugInAnotherTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.pagesClient()

	for _, tenant := range []adminDBTenant{first, second} {
		if _, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
			Tenant: tenant.tenantContext(),
			Slug:   "/about",
			Title:  "About",
		}); err != nil {
			t.Fatalf("CreatePage for %s: %v", tenant.Tenant.PublicID, err)
		}
	}

	// Uniqueness is per tenant, and each tenant still sees only its own page.
	listed, err := client.ListPages(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListPagesRequest{
		Tenant: first.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListPages: %v", err)
	}
	if len(listed.Pages) != 1 {
		t.Fatalf("tenant A page count = %d, want 1", len(listed.Pages))
	}
	if count := env.countRows(t, "SELECT count(*) FROM pages WHERE slug = $1", "/about"); count != 2 {
		t.Fatalf("pages with slug /about = %d, want 2 (one per tenant)", count)
	}
}

func TestDBGetPageOfAnotherTenantReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.pagesClient()

	theirs, err := client.CreatePage(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreatePageRequest{
		Tenant: second.tenantContext(),
		Slug:   "/tenant-b",
		Title:  "Tenant B Page",
	})
	if err != nil {
		t.Fatalf("CreatePage for tenant B: %v", err)
	}

	_, err = client.GetPage(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetPageRequest{
		Tenant: first.tenantContext(),
		PageId: theirs.Page.Id,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetPage across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBCreatePageRequiresTenantEditor(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER02", "editor@tenant-a.example.com", "Tenant A Editor", auth.RoleTenantEditor)
	auditor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER03", "auditor@tenant-a.example.com", "Tenant A Auditor", auth.RoleTenantAuditor)
	client := env.pagesClient()

	_, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.as(auditor).token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/auditor-page",
		Title:  "Auditor Page",
	})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("CreatePage as auditor code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM pages"); count != 0 {
		t.Fatalf("page rows after an auditor's attempt = %d, want 0", count)
	}

	if _, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.as(editor).token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/editor-page",
		Title:  "Editor Page",
	}); err != nil {
		t.Fatalf("CreatePage as editor: %v", err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM pages"); count != 1 {
		t.Fatalf("page rows after an editor's page = %d, want 1", count)
	}
}

func TestDBPublishPageVersionUpdatesPublishedVersion(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/terms",
		Title:  "Terms",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id

	version, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          tenant.tenantContext(),
		PageId:          pageID,
		ContentMarkdown: "# Terms\n\nFirst revision.",
	})
	if err != nil {
		t.Fatalf("CreateVersion: %v", err)
	}
	if version.Version.VersionNumber != 1 {
		t.Fatalf("version_number = %d, want 1", version.Version.VersionNumber)
	}

	published, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: version.Version.Id,
	})
	if err != nil {
		t.Fatalf("PublishVersion: %v", err)
	}
	if published.Version.Status != "published" {
		t.Fatalf("version status = %q, want published", published.Version.Status)
	}

	reloaded, err := client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("GetPage: %v", err)
	}
	if reloaded.Page.PublishedVersionId != version.Version.Id {
		t.Fatalf("published_version_id = %q, want %q", reloaded.Page.PublishedVersionId, version.Version.Id)
	}
}

func TestDBUnpublishPageClearsPublishedVersionAndKeepsVersions(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/privacy",
		Title:  "Privacy",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id

	version, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          tenant.tenantContext(),
		PageId:          pageID,
		ContentMarkdown: "# Privacy\n\nOnly revision.",
	})
	if err != nil {
		t.Fatalf("CreateVersion: %v", err)
	}
	versionID := version.Version.Id

	if _, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: versionID,
	}); err != nil {
		t.Fatalf("PublishVersion: %v", err)
	}

	unpublished, err := client.UnpublishPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UnpublishPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("UnpublishPage: %v", err)
	}
	if unpublished.Page.PublishedVersionId != "" {
		t.Fatalf("published_version_id = %q, want empty", unpublished.Page.PublishedVersionId)
	}

	versions, err := client.ListVersions(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListVersionsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("ListVersions: %v", err)
	}
	if len(versions.Versions) != 1 || versions.Versions[0].Id != versionID {
		t.Fatalf("versions = %v, want the published one kept", versions.Versions)
	}

	// The same version goes back up: nothing about the body had to be re-entered.
	if _, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: versionID,
	}); err != nil {
		t.Fatalf("PublishVersion after unpublish: %v", err)
	}
	reloaded, err := client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("GetPage: %v", err)
	}
	if reloaded.Page.PublishedVersionId != versionID {
		t.Fatalf("published_version_id = %q, want %q", reloaded.Page.PublishedVersionId, versionID)
	}
}

func TestDBUnpublishAnotherTenantsPageReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.pagesClient()

	theirs, err := client.CreatePage(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreatePageRequest{
		Tenant: second.tenantContext(),
		Slug:   "/tenant-b",
		Title:  "Tenant B Page",
	})
	if err != nil {
		t.Fatalf("CreatePage for tenant B: %v", err)
	}

	_, err = client.UnpublishPage(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.UnpublishPageRequest{
		Tenant: first.tenantContext(),
		PageId: theirs.Page.Id,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UnpublishPage across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBCreateVersionForAnotherTenantsPageReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.pagesClient()

	theirs, err := client.CreatePage(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreatePageRequest{
		Tenant: second.tenantContext(),
		Slug:   "/tenant-b",
		Title:  "Tenant B Page",
	})
	if err != nil {
		t.Fatalf("CreatePage for tenant B: %v", err)
	}

	_, err = client.CreateVersion(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          first.tenantContext(),
		PageId:          theirs.Page.Id,
		ContentMarkdown: "Injected content",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("CreateVersion across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_versions"); count != 0 {
		t.Fatalf("page_versions rows = %d, want 0", count)
	}
}

// Rolling back copies the chosen version's body into a new draft numbered after
// the latest one, and leaves the live version where it was.
func TestDBRollbackToVersionCreatesADraftFromTheTarget(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/terms",
		Title:  "Terms",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id

	var versionIDs []string
	for _, body := range []string{"# Terms\n\nFirst revision.", "# Terms\n\nSecond revision."} {
		version, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
			Tenant:          tenant.tenantContext(),
			PageId:          pageID,
			ContentMarkdown: body,
		})
		if err != nil {
			t.Fatalf("CreateVersion: %v", err)
		}
		versionIDs = append(versionIDs, version.Version.Id)
	}
	if _, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: versionIDs[1],
	}); err != nil {
		t.Fatalf("PublishVersion: %v", err)
	}

	rolledBack, err := client.RollbackToVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.RollbackToVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: versionIDs[0],
	})
	if err != nil {
		t.Fatalf("RollbackToVersion: %v", err)
	}
	version := rolledBack.Version
	if version.VersionNumber != 3 {
		t.Fatalf("version_number = %d, want 3", version.VersionNumber)
	}
	if version.ContentMarkdown != "# Terms\n\nFirst revision." {
		t.Fatalf("content_markdown = %q, want the first revision", version.ContentMarkdown)
	}
	if version.Status != "draft" {
		t.Fatalf("status = %q, want draft", version.Status)
	}

	reloaded, err := client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("GetPage: %v", err)
	}
	if reloaded.Page.PublishedVersionId != versionIDs[1] {
		t.Fatalf("published_version_id = %q, want the second revision still live", reloaded.Page.PublishedVersionId)
	}
}

// Saves and rollbacks of one translation made at once each store a version,
// numbered one after another, rather than two of them taking the same number
// and one failing.
func TestDBConcurrentVersionsOfOneTranslationTakeConsecutiveNumbers(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/terms",
		Title:  "Terms",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id
	first, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          tenant.tenantContext(),
		PageId:          pageID,
		ContentMarkdown: "# Terms\n\nFirst revision.",
	})
	if err != nil {
		t.Fatalf("CreateVersion: %v", err)
	}

	const n = 8
	numbers := make(chan int32, n)
	errs := make(chan error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			ctx := testutil.WithBearer(context.Background(), tenant.token())
			if i%2 == 0 {
				resp, err := client.CreateVersion(ctx, &publiraadminv1.CreateVersionRequest{
					Tenant:          tenant.tenantContext(),
					PageId:          pageID,
					ContentMarkdown: fmt.Sprintf("# Terms\n\nConcurrent revision %d.", i),
				})
				if err != nil {
					errs <- fmt.Errorf("CreateVersion %d: %w", i, err)
					return
				}
				numbers <- resp.Version.VersionNumber
				return
			}
			resp, err := client.RollbackToVersion(ctx, &publiraadminv1.RollbackToVersionRequest{
				Tenant:    tenant.tenantContext(),
				PageId:    pageID,
				VersionId: first.Version.Id,
			})
			if err != nil {
				errs <- fmt.Errorf("RollbackToVersion %d: %w", i, err)
				return
			}
			numbers <- resp.Version.VersionNumber
		})
	}
	wg.Wait()
	close(numbers)
	close(errs)

	for err := range errs {
		t.Errorf("%v (code %v)", err, connect.CodeOf(err))
	}
	var got []int32
	for number := range numbers {
		got = append(got, number)
	}
	slices.Sort(got)
	want := make([]int32, 0, n)
	for number := int32(2); number <= n+1; number++ {
		want = append(want, number)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("version numbers = %v, want %v", got, want)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_versions"); count != n+1 {
		t.Fatalf("page_versions rows = %d, want %d", count, n+1)
	}
}

// adminPageWithEnglish creates a page, whose translation is in the tenant's
// default locale ja, and adds an English translation to it.
func adminPageWithEnglish(t *testing.T, env *adminDBEnv, tenant adminDBTenant) string {
	t.Helper()
	client := env.pagesClient()
	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/privacy",
		Title:  "Privacy (ja)",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	if _, err := client.CreatePageTranslation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageTranslationRequest{
		Tenant: tenant.tenantContext(),
		PageId: page.Page.Id,
		Locale: "en",
		Title:  "Privacy",
	}); err != nil {
		t.Fatalf("CreatePageTranslation: %v", err)
	}
	return page.Page.Id
}

func TestDBCreatePageTranslationAddsALocale(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	pageID := adminPageWithEnglish(t, env, tenant)

	list, err := client.ListPageTranslations(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListPageTranslationsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("ListPageTranslations: %v", err)
	}
	got := make([]string, 0, len(list.Translations))
	for _, translation := range list.Translations {
		got = append(got, translation.Locale+":"+translation.Title)
	}
	if strings.Join(got, ",") != "ja:Privacy (ja),en:Privacy" {
		t.Fatalf("translations = %v, want ja then en", got)
	}

	for _, tc := range []struct {
		name, locale string
		want         connect.Code
	}{
		{name: "existing locale", locale: "en", want: connect.CodeAlreadyExists},
		{name: "unsupported locale", locale: "xx", want: connect.CodeInvalidArgument},
		{name: "blank locale", locale: " ", want: connect.CodeInvalidArgument},
	} {
		_, err := client.CreatePageTranslation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageTranslationRequest{
			Tenant: tenant.tenantContext(),
			PageId: pageID,
			Locale: tc.locale,
			Title:  "Again",
		})
		if connect.CodeOf(err) != tc.want {
			t.Fatalf("%s: code = %v, want %v (err=%v)", tc.name, connect.CodeOf(err), tc.want, err)
		}
	}
}

// Each translation keeps its own title, history, and live version: working on
// one locale never changes what another serves.
func TestDBPageTranslationsAreEditedAndPublishedIndependently(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	pageID := adminPageWithEnglish(t, env, tenant)

	if _, err := client.UpdatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdatePageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "en",
		Title:  new("Privacy Policy"),
	}); err != nil {
		t.Fatalf("UpdatePage en: %v", err)
	}

	versions := map[string]string{}
	for _, locale := range []string{"ja", "en"} {
		version, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
			Tenant:          tenant.tenantContext(),
			PageId:          pageID,
			Locale:          locale,
			ContentMarkdown: "# Privacy " + locale,
		})
		if err != nil {
			t.Fatalf("CreateVersion %s: %v", locale, err)
		}
		if version.Version.VersionNumber != 1 {
			t.Fatalf("%s version_number = %d, want 1: each translation numbers its own history", locale, version.Version.VersionNumber)
		}
		versions[locale] = version.Version.Id
	}

	// A version of one translation cannot be published as another's.
	_, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		Locale:    "ja",
		VersionId: versions["en"],
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("PublishVersion of en's version as ja: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.PublishVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.PublishVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		Locale:    "en",
		VersionId: versions["en"],
	}); err != nil {
		t.Fatalf("PublishVersion en: %v", err)
	}

	for _, tc := range []struct {
		locale, wantTitle, wantPublished string
	}{
		{locale: "ja", wantTitle: "Privacy (ja)", wantPublished: ""},
		{locale: "", wantTitle: "Privacy (ja)", wantPublished: ""},
		{locale: "en", wantTitle: "Privacy Policy", wantPublished: versions["en"]},
	} {
		page, err := client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
			Tenant: tenant.tenantContext(),
			PageId: pageID,
			Locale: tc.locale,
		})
		if err != nil {
			t.Fatalf("GetPage %q: %v", tc.locale, err)
		}
		if page.Page.Title != tc.wantTitle || page.Page.PublishedVersionId != tc.wantPublished {
			t.Fatalf("GetPage %q = %q published %q, want %q published %q",
				tc.locale, page.Page.Title, page.Page.PublishedVersionId, tc.wantTitle, tc.wantPublished)
		}
	}

	rolledBack, err := client.RollbackToVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.RollbackToVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		Locale:    "en",
		VersionId: versions["en"],
	})
	if err != nil {
		t.Fatalf("RollbackToVersion en: %v", err)
	}
	if rolledBack.Version.VersionNumber != 2 || rolledBack.Version.ContentMarkdown != "# Privacy en" {
		t.Fatalf("rolled back = %d %q, want en's version 2 carrying its body",
			rolledBack.Version.VersionNumber, rolledBack.Version.ContentMarkdown)
	}

	jaVersions, err := client.ListVersions(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListVersionsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "ja",
	})
	if err != nil {
		t.Fatalf("ListVersions ja: %v", err)
	}
	if len(jaVersions.Versions) != 1 || jaVersions.Versions[0].Id != versions["ja"] {
		t.Fatalf("ja versions = %v, want only ja's own", jaVersions.Versions)
	}

	unpublished, err := client.UnpublishPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UnpublishPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "en",
	})
	if err != nil {
		t.Fatalf("UnpublishPage en: %v", err)
	}
	if unpublished.Page.Locale != "en" || unpublished.Page.PublishedVersionId != "" {
		t.Fatalf("unpublished = %s published %q, want en with nothing live", unpublished.Page.Locale, unpublished.Page.PublishedVersionId)
	}
}

// A locale the page has no translation in is not found rather than quietly
// edited through the default-locale translation.
func TestDBPageContentInAMissingLocaleIsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()

	page, err := client.CreatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/about",
		Title:  "About",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}

	_, err = client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          tenant.tenantContext(),
		PageId:          page.Page.Id,
		Locale:          "en",
		ContentMarkdown: "# About",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("CreateVersion en: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.UpdatePage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdatePageRequest{
		Tenant: tenant.tenantContext(),
		PageId: page.Page.Id,
		Locale: "en",
		Title:  new("About"),
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UpdatePage en: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: page.Page.Id,
		Locale: "xx",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("GetPage xx: code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_versions"); count != 0 {
		t.Fatalf("page_versions rows = %d, want 0", count)
	}
}

func TestDBDeletePageTranslationKeepsTheLastOne(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	pageID := adminPageWithEnglish(t, env, tenant)

	if _, err := client.CreateVersion(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateVersionRequest{
		Tenant:          tenant.tenantContext(),
		PageId:          pageID,
		Locale:          "en",
		ContentMarkdown: "# Privacy",
	}); err != nil {
		t.Fatalf("CreateVersion en: %v", err)
	}

	// The default locale's translation may go too: the page falls back to its
	// oldest remaining one.
	if _, err := client.DeletePageTranslation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeletePageTranslationRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "ja",
	}); err != nil {
		t.Fatalf("DeletePageTranslation ja: %v", err)
	}
	page, err := client.GetPage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetPageRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
	})
	if err != nil {
		t.Fatalf("GetPage: %v", err)
	}
	if page.Page.Locale != "en" {
		t.Fatalf("page locale = %q, want the remaining en", page.Page.Locale)
	}

	_, err = client.DeletePageTranslation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeletePageTranslationRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "en",
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("DeletePageTranslation of the last one: code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_versions WHERE page_id = $1", pageID); count != 1 {
		t.Fatalf("page_versions = %d, want en's one kept", count)
	}

	_, err = client.DeletePageTranslation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeletePageTranslationRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "ko",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("DeletePageTranslation of a missing locale: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBPageTranslationsOfAnotherTenantAreNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.pagesClient()
	theirs := adminPageWithEnglish(t, env, second)

	_, err := client.CreatePageTranslation(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.CreatePageTranslationRequest{
		Tenant: first.tenantContext(),
		PageId: theirs,
		Locale: "ko",
		Title:  "Injected",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("CreatePageTranslation across tenants: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.ListPageTranslations(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListPageTranslationsRequest{
		Tenant: first.tenantContext(),
		PageId: theirs,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ListPageTranslations across tenants: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.GetPage(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetPageRequest{
		Tenant: first.tenantContext(),
		PageId: theirs,
		Locale: "en",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetPage en across tenants: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.DeletePageTranslation(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.DeletePageTranslationRequest{
		Tenant: first.tenantContext(),
		PageId: theirs,
		Locale: "en",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("DeletePageTranslation across tenants: code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM page_translations WHERE page_id = $1", theirs); count != 2 {
		t.Fatalf("tenant B translations = %d, want both kept", count)
	}
}

// ListVersions pages a translation's history newest first, leaves the bodies
// out when told to, and GetVersion reads one body.
func TestDBListVersionsPagesAndGetVersionReadsTheBody(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	page, err := client.CreatePage(ctx, &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/terms",
		Title:  "Terms",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id
	bodies := []string{"# Terms\n\nFirst.", "# Terms\n\nSecond.", "# Terms\n\nThird."}
	created := make([]string, 0, len(bodies))
	for _, body := range bodies {
		version, err := client.CreateVersion(ctx, &publiraadminv1.CreateVersionRequest{
			Tenant:          tenant.tenantContext(),
			PageId:          pageID,
			ContentMarkdown: body,
		})
		if err != nil {
			t.Fatalf("CreateVersion: %v", err)
		}
		created = append(created, version.Version.Id)
	}
	ids := func(versions []*publirattypesv1.PageVersion) []string {
		out := make([]string, 0, len(versions))
		for _, version := range versions {
			out = append(out, version.Id)
		}
		return out
	}

	first, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{
		Tenant:              tenant.tenantContext(),
		PageId:              pageID,
		Limit:               2,
		OmitContentMarkdown: true,
	})
	if err != nil {
		t.Fatalf("ListVersions first page: %v", err)
	}
	if got, want := ids(first.Versions), []string{created[2], created[1]}; !slices.Equal(got, want) {
		t.Fatalf("first page = %v, want %v", got, want)
	}
	for _, version := range first.Versions {
		if version.ContentMarkdown != "" {
			t.Fatalf("version %d answered its body %q, want it left out", version.VersionNumber, version.ContentMarkdown)
		}
		if version.VersionNumber == 0 || version.CreatedAt == "" {
			t.Fatalf("version %s answered without its number or creation time", version.Id)
		}
	}
	if first.PreviousToken != "" || first.NextToken == "" {
		t.Fatalf("first page tokens = %q / %q, want only a next token", first.PreviousToken, first.NextToken)
	}

	second, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Limit:  2,
		Token:  first.NextToken,
	})
	if err != nil {
		t.Fatalf("ListVersions second page: %v", err)
	}
	if got, want := ids(second.Versions), []string{created[0]}; !slices.Equal(got, want) {
		t.Fatalf("second page = %v, want %v", got, want)
	}
	if second.Versions[0].ContentMarkdown != bodies[0] {
		t.Fatalf("body on a page that asked for it = %q, want %q", second.Versions[0].ContentMarkdown, bodies[0])
	}
	if second.PreviousToken == "" || second.NextToken != "" {
		t.Fatalf("second page tokens = %q / %q, want only a previous token", second.PreviousToken, second.NextToken)
	}

	back, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Limit:  2,
		Token:  second.PreviousToken,
	})
	if err != nil {
		t.Fatalf("ListVersions back to the first page: %v", err)
	}
	if got, want := ids(back.Versions), []string{created[2], created[1]}; !slices.Equal(got, want) {
		t.Fatalf("previous page = %v, want %v", got, want)
	}

	got, err := client.GetVersion(ctx, &publiraadminv1.GetVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: created[1],
	})
	if err != nil {
		t.Fatalf("GetVersion: %v", err)
	}
	if got.Version.Id != created[1] || got.Version.ContentMarkdown != bodies[1] {
		t.Fatalf("GetVersion = %s %q, want %s %q", got.Version.Id, got.Version.ContentMarkdown, created[1], bodies[1])
	}

	// A token is bound to the translation it was answered for.
	if _, err := client.CreatePageTranslation(ctx, &publiraadminv1.CreatePageTranslationRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "en",
		Title:  "Terms",
	}); err != nil {
		t.Fatalf("CreatePageTranslation: %v", err)
	}
	if _, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{
		Tenant: tenant.tenantContext(),
		PageId: pageID,
		Locale: "en",
		Limit:  2,
		Token:  first.NextToken,
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListVersions with another translation's token = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	// A version is read through the translation it belongs to.
	if _, err := client.GetVersion(ctx, &publiraadminv1.GetVersionRequest{
		Tenant:    tenant.tenantContext(),
		PageId:    pageID,
		VersionId: created[1],
		Locale:    "en",
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetVersion through another translation = %v, want %v", connect.CodeOf(err), connect.CodeNotFound)
	}
}

// A ListVersions request that sets neither limit nor token is answered the
// default page and a token to the rest, never every version at once.
func TestDBListVersionsWithoutALimitAnswersTheDefaultPage(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	page, err := client.CreatePage(ctx, &publiraadminv1.CreatePageRequest{
		Tenant: tenant.tenantContext(),
		Slug:   "/terms",
		Title:  "Terms",
	})
	if err != nil {
		t.Fatalf("CreatePage: %v", err)
	}
	pageID := page.Page.Id
	for i := range defaultPageListLimit + 1 {
		if _, err := client.CreateVersion(ctx, &publiraadminv1.CreateVersionRequest{
			Tenant:          tenant.tenantContext(),
			PageId:          pageID,
			ContentMarkdown: fmt.Sprintf("# Terms\n\nVersion %d.", i+1),
		}); err != nil {
			t.Fatalf("CreateVersion: %v", err)
		}
	}

	first, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{Tenant: tenant.tenantContext(), PageId: pageID})
	if err != nil {
		t.Fatalf("ListVersions without a limit: %v", err)
	}
	if got := len(first.Versions); got != int(defaultPageListLimit) {
		t.Fatalf("versions without a limit = %d, want the default page of %d", got, defaultPageListLimit)
	}
	if first.PreviousToken != "" || first.NextToken == "" {
		t.Fatalf("tokens without a limit = %q / %q, want only a next token", first.PreviousToken, first.NextToken)
	}

	rest, err := client.ListVersions(ctx, &publiraadminv1.ListVersionsRequest{Tenant: tenant.tenantContext(), PageId: pageID, Token: first.NextToken})
	if err != nil {
		t.Fatalf("ListVersions past the default page: %v", err)
	}
	if got := len(rest.Versions); got != 1 || rest.Versions[0].VersionNumber != 1 {
		t.Fatalf("versions past the default page = %v, want version 1 alone", rest.Versions)
	}
	if rest.NextToken != "" {
		t.Fatalf("next token past the default page = %q, want none", rest.NextToken)
	}
}
