package outbox

import (
	"context"
	"database/sql"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// An episode reaches the follower of its own tenant on every channel, and
// nobody of the other tenant, whose reader is filed under the same subject
// key with a phone, a browser, and a confirmed address.
func TestDBEpisodePublishedReachesNoReaderOfAnotherTenant(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NTEP")

	reader := f.pg.SeedEndUser(t, f.tenant.ID, "NTEPREADER01", "reader@ntep.example.com", "Reader")
	f.followSeries(t, ctx, reader.ID)
	devices := []string{
		f.registerDevice(t, ctx, reader.ID, "ntep-phone", "android"),
		f.registerDevice(t, ctx, reader.ID, "ntep-browser", "web"),
	}

	f.publish(t, ctx, f.seriesEpisode.ID)

	f.assertFiledUnder(t, ctx, NotificationTypeEpisodePublished, f.seriesEpisodeKey, reader)
	if got := f.push(t, ctx, "push:"+NotificationTypeEpisodePublished+":"+f.seriesEpisodeKey); !slices.Equal(got, sorted(devices)) {
		t.Fatalf("pushed to %v, want %v", got, sorted(devices))
	}
	if got := f.mail(t, ctx, NotificationTypeEpisodePublished, f.seriesEpisodeKey); !slices.Equal(got, []string{reader.Email}) {
		t.Fatalf("mailed %v, want %v", got, []string{reader.Email})
	}
}

// An announcement for everyone reaches every reader of its own tenant on
// every channel, and nobody of the other tenant, whose reader is filed under
// the same subject key and has asked for announcements on both devices.
func TestDBAnnouncementReachesNoReaderOfAnotherTenant(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NTAN")

	reader := f.pg.SeedEndUser(t, f.tenant.ID, "NTANREADER01", "reader@ntan.example.com", "Reader")
	f.savePreferences(t, ctx, reader.ID, dbmodels.UpsertUserNotificationSettingsParams{
		AnnouncementsWebPushEnabled:    sql.NullBool{Bool: true, Valid: true},
		AnnouncementsMobilePushEnabled: sql.NullBool{Bool: true, Valid: true},
	})
	devices := []string{
		f.registerDevice(t, ctx, reader.ID, "ntan-phone", "android"),
		f.registerDevice(t, ctx, reader.ID, "ntan-browser", "web"),
	}

	announcementID := f.announce(t, ctx, f.pg.OpenOutboxDB(t), AnnouncementDeliveryEveryone)
	key := AnnouncementSubjectKey(announcementID)
	f.fileForOtherTenant(t, NotificationTypeAnnouncementPosted, NotificationCategoryEveryone, key, announcementNotificationBody{
		AnnouncementTitle: "Maintenance tonight",
	})

	f.assertFiledUnder(t, ctx, NotificationTypeAnnouncementPosted, key, reader)
	if got := f.push(t, ctx, AnnouncementPushIdempotencyKey(announcementID)); !slices.Equal(got, sorted(devices)) {
		t.Fatalf("pushed to %v, want %v", got, sorted(devices))
	}
	if got := f.mail(t, ctx, NotificationTypeAnnouncementPosted, key); !slices.Equal(got, []string{reader.Email}) {
		t.Fatalf("mailed %v, want %v", got, []string{reader.Email})
	}
}

// assertFiledUnder fails unless the rows under subjectKey are those of the
// fixture tenant's readers and the one the other tenant's reader was filed
// before the event was delivered.
func (f notificationPreferencesFixture) assertFiledUnder(t *testing.T, ctx context.Context, notificationType, subjectKey string, readers ...testutil.TenantUser) {
	t.Helper()
	rows, err := f.pg.DB.QueryContext(ctx,
		"SELECT tenant_id, user_id FROM notifications WHERE notification_type = $1 AND subject_key = $2",
		notificationType, subjectKey,
	)
	if err != nil {
		t.Fatalf("list notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	got := map[uuid.UUID][]uuid.UUID{}
	for rows.Next() {
		var tenantID, userID uuid.UUID
		if err := rows.Scan(&tenantID, &userID); err != nil {
			t.Fatalf("scan notification: %v", err)
		}
		got[tenantID] = append(got[tenantID], userID)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate notifications: %v", err)
	}

	want := map[uuid.UUID][]uuid.UUID{f.other.tenant.ID: {f.other.reader.ID}}
	for _, reader := range readers {
		want[f.tenant.ID] = append(want[f.tenant.ID], reader.ID)
	}
	for tenantID := range got {
		slices.SortFunc(got[tenantID], compareUUID)
		slices.SortFunc(want[tenantID], compareUUID)
	}
	if !maps.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("rows under %s by tenant = %v, want %v", subjectKey, got, want)
	}
}

// push drains the push event queued under idempotencyKey and answers every
// device it reached, a phone by its token and a browser by its endpoint.
func (f notificationPreferencesFixture) push(t *testing.T, ctx context.Context, idempotencyKey string) []string {
	t.Helper()
	fcm := &stubPushSender{}
	web := &stubWebPushSender{}
	handler := NewMemberPushNotificationHandler(HandlerConfig{DB: f.pg.OpenOutboxDB(t), PushSender: fcm, WebPushSender: web})
	if err := handler(ctx, f.queuedEvent(t, ctx, idempotencyKey)); err != nil {
		t.Fatalf("member push handler: %v", err)
	}
	var reached []string
	for _, message := range fcm.sent {
		reached = append(reached, message.Token)
	}
	for _, sent := range web.sent {
		reached = append(reached, sent.subscription.Endpoint)
	}
	return sorted(reached)
}

func sorted(values []string) []string {
	values = slices.Clone(values)
	slices.Sort(values)
	return values
}

func compareUUID(a, b uuid.UUID) int {
	return slices.Compare(a[:], b[:])
}
