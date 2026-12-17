package adminapi

import (
	"context"
	"testing"
	"time"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// announcementChangeAuditFixture is a tenant with an admin and the
// announcements the console changes: two scheduled ones, one to edit and one
// to delete, and a pinned one delivered at once.
type announcementChangeAuditFixture struct {
	env       *adminDBEnv
	admin     adminDBTenant
	scheduled string
	doomed    string
	pinned    string
}

func newAnnouncementChangeAuditFixture(t *testing.T) *announcementChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), admin.token())
	create := func(req *publiraadminv1.CreateAnnouncementRequest) string {
		t.Helper()

		req.Tenant = admin.tenantContext()
		created, err := env.announcementClient().CreateAnnouncement(ctx, req)
		if err != nil {
			t.Fatalf("CreateAnnouncement %q: %v", req.Translations[0].Title, err)
		}
		return created.Announcement.Id
	}
	later := time.Now().Add(time.Hour).Format(time.RFC3339)
	return &announcementChangeAuditFixture{
		env:   env,
		admin: admin,
		scheduled: create(&publiraadminv1.CreateAnnouncementRequest{
			Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Scheduled", Body: "Body."}},
			DeliverAt:    later,
		}),
		doomed: create(&publiraadminv1.CreateAnnouncementRequest{
			Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Typo", Body: "Body."}},
			DeliverAt:    later,
		}),
		pinned: create(&publiraadminv1.CreateAnnouncementRequest{
			Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Maintenance", Body: "Body."}},
			Pinned:       true,
		}),
	}
}

// announcementChange is the entry one announcement RPC is expected to write.
type announcementChange struct {
	action   string
	targetID string
	err      error
}

// changeAll calls each announcement RPC that changes state, and answers each
// by its name with the entry it is expected to write. The target of a post
// that failed is empty.
func (f *announcementChangeAuditFixture) changeAll() map[string]announcementChange {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := f.env.announcementClient()
	changes := map[string]announcementChange{}

	created, err := client.CreateAnnouncement(ctx, &publiraadminv1.CreateAnnouncementRequest{
		Tenant:       tenant,
		Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "New", Body: "Body."}},
	})
	changes["CreateAnnouncement"] = announcementChange{action: "announcement_created", targetID: created.GetAnnouncement().GetId(), err: err}

	_, err = client.UpdateAnnouncement(ctx, &publiraadminv1.UpdateAnnouncementRequest{
		Tenant:         tenant,
		AnnouncementId: f.scheduled,
		Translations:   []*publiraadminv1.AnnouncementTranslation{{Title: "Rescheduled", Body: "Body."}},
		DeliverAt:      time.Now().Add(2 * time.Hour).Format(time.RFC3339),
	})
	changes["UpdateAnnouncement"] = announcementChange{action: "announcement_updated", targetID: f.scheduled, err: err}

	_, err = client.DeleteAnnouncement(ctx, &publiraadminv1.DeleteAnnouncementRequest{Tenant: tenant, AnnouncementId: f.doomed})
	changes["DeleteAnnouncement"] = announcementChange{action: "announcement_deleted", targetID: f.doomed, err: err}

	_, err = client.UnpinAnnouncement(ctx, &publiraadminv1.UnpinAnnouncementRequest{Tenant: tenant, AnnouncementId: f.pinned})
	changes["UnpinAnnouncement"] = announcementChange{action: "announcement_unpinned", targetID: f.pinned, err: err}

	return changes
}

// Every announcement change lands its entry with nothing from the recorder.
func TestDBAnnouncementChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newAnnouncementChangeAuditFixture(t)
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

// An announcement change whose entry cannot be written changes nothing, and a
// post whose entry cannot be written queues no notification either.
func TestDBAnnouncementChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newAnnouncementChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, change := range f.changeAll() {
		wantInternalWithoutEntry(t, name, change.err)
	}

	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM announcements WHERE tenant_id = $1", []any{f.admin.Tenant.ID}, 3},
		{"SELECT count(*) FROM announcement_translations WHERE announcement_id = $1 AND title = 'Scheduled'", []any{f.scheduled}, 1},
		{"SELECT count(*) FROM announcements WHERE id = $1", []any{f.doomed}, 1},
		{"SELECT count(*) FROM announcements WHERE id = $1 AND pinned", []any{f.pinned}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
