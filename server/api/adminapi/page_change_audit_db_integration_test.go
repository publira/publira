package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// pageChangeAuditFixture is a tenant with an admin, a draft page in the
// default locale with a second translation in en, and a published page.
type pageChangeAuditFixture struct {
	env           *adminDBEnv
	admin         adminDBTenant
	draft         testutil.Page
	enTranslation testutil.PageTranslation
	published     testutil.Page
}

func newPageChangeAuditFixture(t *testing.T) *pageChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	draft := env.PG.SeedPage(t, tenantID, testutil.PageSeed{Slug: "draft", Title: "Draft page", ContentMarkdown: "First body"})
	return &pageChangeAuditFixture{
		env:           env,
		admin:         admin,
		draft:         draft,
		enTranslation: env.PG.SeedPageTranslation(t, tenantID, draft.ID, testutil.PageTranslationSeed{Locale: "en", Title: "Draft page (en)"}),
		published:     env.PG.SeedPage(t, tenantID, testutil.PageSeed{Slug: "published", Title: "Published page", Published: true}),
	}
}

// pageChange is the entry one page RPC is expected to write.
type pageChange struct {
	action   string
	targetID string
	err      error
}

// changeAll calls each page RPC that changes state, and answers each by its
// name with the entry it is expected to write. The target of an entry whose
// RPC failed and that names a row the RPC would have created is empty.
func (f *pageChangeAuditFixture) changeAll() map[string]pageChange {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.pagesClient()
	pageID := f.draft.ID.String()
	changes := map[string]pageChange{}

	created, err := client.CreatePage(ctx, &publiraadminv1.CreatePageRequest{Tenant: tenant, Slug: "/new", Title: "New page"})
	changes["CreatePage"] = pageChange{action: "page_created", targetID: created.GetPage().GetId(), err: err}

	_, err = client.UpdatePage(ctx, &publiraadminv1.UpdatePageRequest{Tenant: tenant, PageId: pageID, Title: new("Renamed page")})
	changes["UpdatePage"] = pageChange{action: "page_updated", targetID: pageID, err: err}

	version, err := client.CreateVersion(ctx, &publiraadminv1.CreateVersionRequest{Tenant: tenant, PageId: pageID, ContentMarkdown: "Second body"})
	changes["CreateVersion"] = pageChange{action: "page_version_created", targetID: version.GetVersion().GetId(), err: err}

	_, err = client.PublishVersion(ctx, &publiraadminv1.PublishVersionRequest{Tenant: tenant, PageId: pageID, VersionId: f.draft.VersionID.String()})
	changes["PublishVersion"] = pageChange{action: "page_version_published", targetID: f.draft.VersionID.String(), err: err}

	_, err = client.UnpublishPage(ctx, &publiraadminv1.UnpublishPageRequest{Tenant: tenant, PageId: f.published.ID.String()})
	changes["UnpublishPage"] = pageChange{action: "page_unpublished", targetID: f.published.ID.String(), err: err}

	rolledBack, err := client.RollbackToVersion(ctx, &publiraadminv1.RollbackToVersionRequest{Tenant: tenant, PageId: pageID, VersionId: f.draft.VersionID.String()})
	changes["RollbackToVersion"] = pageChange{action: "page_version_rolled_back", targetID: rolledBack.GetVersion().GetId(), err: err}

	translation, err := client.CreatePageTranslation(ctx, &publiraadminv1.CreatePageTranslationRequest{Tenant: tenant, PageId: pageID, Locale: "ko", Title: "Draft page (ko)"})
	changes["CreatePageTranslation"] = pageChange{action: "page_translation_created", targetID: translation.GetTranslation().GetId(), err: err}

	_, err = client.DeletePageTranslation(ctx, &publiraadminv1.DeletePageTranslationRequest{Tenant: tenant, PageId: pageID, Locale: "en"})
	changes["DeletePageTranslation"] = pageChange{action: "page_translation_deleted", targetID: f.enTranslation.ID.String(), err: err}

	return changes
}

// Every page change lands its entry with nothing from the recorder.
func TestDBPageChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newPageChangeAuditFixture(t)
	changes := f.changeAll()
	for name, change := range changes {
		if change.err != nil {
			t.Fatalf("%s: %v", name, change.err)
		}
	}

	for _, change := range changes {
		f.env.wantChangeAuditEntry(t, f.admin, change.action, change.targetID)
	}
}

// A page change whose entry cannot be written changes nothing.
func TestDBPageChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newPageChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, change := range f.changeAll() {
		wantInternalWithoutEntry(t, name, change.err)
	}

	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM pages WHERE tenant_id = $1 AND slug = '/new'", []any{f.admin.Tenant.ID}, 0},
		{"SELECT count(*) FROM page_translations WHERE id = $1 AND title = 'Draft page'", []any{f.draft.TranslationID}, 1},
		{"SELECT count(*) FROM page_versions WHERE page_id = $1", []any{f.draft.ID}, 2},
		{"SELECT count(*) FROM page_translations WHERE id = $1 AND published_version_id IS NULL", []any{f.draft.TranslationID}, 1},
		{"SELECT count(*) FROM page_translations WHERE id = $1 AND published_version_id = $2", []any{f.published.TranslationID, f.published.VersionID}, 1},
		{"SELECT count(*) FROM page_translations WHERE page_id = $1 AND locale = 'ko'", []any{f.draft.ID}, 0},
		{"SELECT count(*) FROM page_translations WHERE id = $1", []any{f.enTranslation.ID}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
