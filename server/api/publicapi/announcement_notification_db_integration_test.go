package publicapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Reading an announcement reads the notification that it was posted, and no
// other notification, whoever it belongs to.
func TestDBMarkingAnnouncementsAsReadReadsTheirNotifications(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTANR", "announcement-read.example.com", "Announcement Read Tenant")
	reader := env.PG.SeedEndUser(t, tenant.ID, "ANRREADER001", "reader@announcement-read.example.com", "Reader")
	other := env.PG.SeedEndUser(t, tenant.ID, "ANRREADER002", "other@announcement-read.example.com", "Other Reader")

	var announcementIDs []uuid.UUID
	for _, title := range []string{"First", "Second", "Third"} {
		id := insertAnnouncement(t, env, tenant.ID, "", title)
		deliverAnnouncement(t, env, tenant.ID, reader.ID, id)
		deliverAnnouncement(t, env, tenant.ID, other.ID, id)
		announcementIDs = append(announcementIDs, id)
	}
	// The subject alone does not make a notification the announcement's.
	if _, err := env.PG.DB.ExecContext(t.Context(), `
		INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, payload, category)
		VALUES (uuidv7(), $1, $2, 'other_type', 'announcement:' || $3::text, '{}', 'announcements')
	`, tenant.ID, reader.ID, announcementIDs[0]); err != nil {
		t.Fatalf("insert the other notification: %v", err)
	}

	client := env.authClient()
	readerCtx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader))
	otherCtx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, other))

	assertUnread := func(step string, ctx context.Context, wantAnnouncements, wantOthers int) {
		t.Helper()
		count, err := env.notificationClient().CountUnreadNotifications(ctx, &publirav1.CountUnreadNotificationsRequest{Tenant: tenantContext(tenant)})
		if err != nil {
			t.Fatalf("%s: CountUnreadNotifications: %v", step, err)
		}
		if want := int32(wantAnnouncements + wantOthers); count.UnreadCount != want {
			t.Fatalf("%s: unread count = %d, want %d", step, count.UnreadCount, want)
		}
		list, err := env.notificationClient().ListNotifications(ctx, &publirav1.ListNotificationsRequest{Tenant: tenantContext(tenant)})
		if err != nil {
			t.Fatalf("%s: ListNotifications: %v", step, err)
		}
		var announcements, others int
		for _, item := range list.Notifications {
			switch {
			case item.IsRead:
			case item.NotificationType == "announcement_posted":
				announcements++
			default:
				others++
			}
		}
		if announcements != wantAnnouncements || others != wantOthers {
			t.Fatalf("%s: listed unread = %d announcement_posted and %d others, want %d and %d", step, announcements, others, wantAnnouncements, wantOthers)
		}
	}
	markOne := func() {
		t.Helper()
		if _, err := client.MarkAnnouncementAsRead(readerCtx, &publirav1.MarkAnnouncementAsReadRequest{
			Tenant:         tenantContext(tenant),
			AnnouncementId: announcementIDs[0].String(),
		}); err != nil {
			t.Fatalf("MarkAnnouncementAsRead: %v", err)
		}
	}

	assertUnread("before any read", readerCtx, 3, 1)

	markOne()
	assertUnread("after MarkAnnouncementAsRead", readerCtx, 2, 1)
	markOne()
	assertUnread("after marking it a second time", readerCtx, 2, 1)

	res, err := client.MarkAllAnnouncementsAsRead(readerCtx, &publirav1.MarkAllAnnouncementsAsReadRequest{Tenant: tenantContext(tenant)})
	if err != nil {
		t.Fatalf("MarkAllAnnouncementsAsRead: %v", err)
	}
	if res.MarkedCount != 2 {
		t.Fatalf("MarkAllAnnouncementsAsRead marked %d, want 2", res.MarkedCount)
	}
	assertUnread("after MarkAllAnnouncementsAsRead", readerCtx, 0, 1)
	assertUnread("the other reader", otherCtx, 3, 0)
}
