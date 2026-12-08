package outbox

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// notificationEmailFixture is the preferences fixture with the platform's SMTP
// settings to mail through.
type notificationEmailFixture struct {
	notificationPreferencesFixture
	encryptor *secretcrypto.Manager
}

func newNotificationEmailFixture(t *testing.T, ctx context.Context, prefix string) notificationEmailFixture {
	t.Helper()
	f := newNotificationPreferencesFixture(t, prefix)
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"test": make([]byte, 32)}, "test")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	password, err := encryptor.EncryptString("smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := dbmodels.New(f.pg.DB).InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}
	return notificationEmailFixture{notificationPreferencesFixture: f, encryptor: encryptor}
}

// mail drains the mail event the fan-out queued for one notification and
// answers the addresses it reached.
func (f notificationEmailFixture) mail(t *testing.T, ctx context.Context, notificationType, subjectKey string) []string {
	t.Helper()
	return f.mailRefusing(t, ctx, notificationType, subjectKey, nil).sent
}

// mailRefusing is mail through a relay that answers the addresses in refuse
// with their error, and answers the mailer to tell the addresses it was asked
// about from the ones it took.
func (f notificationEmailFixture) mailRefusing(t *testing.T, ctx context.Context, notificationType, subjectKey string, refuse map[string]error) *failingRecipientMailer {
	t.Helper()
	var event dbmodels.OutboxEvent
	if err := f.pg.DB.QueryRowContext(ctx,
		"SELECT id, tenant_id, event_type, payload FROM outbox_events WHERE idempotency_key = $1",
		NotificationEmailIdempotencyKey(f.tenant.ID, notificationType, subjectKey),
	).Scan(&event.ID, &event.TenantID, &event.EventType, &event.Payload); err != nil {
		t.Fatalf("load the queued mail of %s: %v", subjectKey, err)
	}
	mailer := &failingRecipientMailer{fail: refuse}
	handler := NewNotificationEmailHandler(EmailHandlerConfig{DB: f.pg.OpenOutboxDB(t), Encryptor: f.encryptor, Mailer: mailer})
	if err := handler(ctx, event); err != nil {
		t.Fatalf("notification email handler: %v", err)
	}
	slices.Sort(mailer.attempted)
	slices.Sort(mailer.sent)
	return mailer
}

// An address the relay refused for good is not asked about again by a later
// notification, until the reader confirms an address again; a reader the same
// relay took goes on being mailed throughout.
func TestNotificationEmailLeavesOutAnAddressRefusedForGoodUntilItIsConfirmedAgain(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NEUD")

	gone := f.pg.SeedEndUser(t, f.tenant.ID, "NEUDREADER01", "gone@neud.example.com", "Gone")
	kept := f.pg.SeedEndUser(t, f.tenant.ID, "NEUDREADER02", "kept@neud.example.com", "Kept")
	for _, userID := range []uuid.UUID{gone.ID, kept.ID} {
		f.followSeries(t, ctx, userID)
	}
	later := f.pg.SeedEpisode(t, f.tenant.ID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "NEUDEPISOD03",
		Title:    "Later Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	latest := f.pg.SeedEpisode(t, f.tenant.ID, f.series.ID, testutil.EpisodeSeed{
		PublicID: "NEUDEPISOD04",
		Title:    "Latest Episode",
		Status:   testutil.EpisodeStatusPublished,
	})

	f.publish(t, ctx, f.seriesEpisode.ID)
	refused := f.mailRefusing(t, ctx, NotificationTypeEpisodePublished, f.seriesEpisodeKey, map[string]error{gone.Email: errRefusedPermanently})
	if want := []string{gone.Email, kept.Email}; !slices.Equal(refused.attempted, want) {
		t.Fatalf("the first episode asked the relay about %v, want %v", refused.attempted, want)
	}

	f.publish(t, ctx, later.ID)
	after := f.mailRefusing(t, ctx, NotificationTypeEpisodePublished, "episode:"+later.PublicID, nil)
	if want := []string{kept.Email}; !slices.Equal(after.attempted, want) {
		t.Fatalf("the episode after the refusal asked the relay about %v, want %v", after.attempted, want)
	}

	if _, err := dbmodels.New(f.pg.DB).UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		ID:              gone.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		t.Fatalf("confirm the address again: %v", err)
	}

	f.publish(t, ctx, latest.ID)
	confirmed := f.mailRefusing(t, ctx, NotificationTypeEpisodePublished, "episode:"+latest.PublicID, nil)
	if want := []string{gone.Email, kept.Email}; !slices.Equal(confirmed.sent, want) {
		t.Fatalf("the episode after the address was confirmed again mailed %v, want %v", confirmed.sent, want)
	}
}

// An episode of a series a reader follows mails them while their
// followed_episodes email cell is on and not once it is off, and never mails a
// reader whose address is unconfirmed. Draining the same event again mails
// nobody a second time.
func TestNotificationEmailFollowsTheReadersEmailCell(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NEEP")

	on := f.pg.SeedEndUser(t, f.tenant.ID, "NEEPREADER01", "on@neep.example.com", "Email On")
	off := f.pg.SeedEndUser(t, f.tenant.ID, "NEEPREADER02", "off@neep.example.com", "Email Off")
	inboxOff := f.pg.SeedEndUser(t, f.tenant.ID, "NEEPREADER03", "inbox-off@neep.example.com", "Inbox Off")
	unconfirmed := f.pg.SeedUnverifiedEndUser(t, f.tenant.ID, "NEEPREADER04", "unconfirmed@neep.example.com", "Unconfirmed")
	for _, userID := range []uuid.UUID{on.ID, off.ID, inboxOff.ID, unconfirmed.ID} {
		f.followSeries(t, ctx, userID)
	}
	f.savePreferences(t, ctx, off.ID, dbmodels.UpsertUserNotificationSettingsParams{
		FollowedEpisodesEmailEnabled: sql.NullBool{Bool: false, Valid: true},
	})
	// The inbox cell is a channel of its own: a reader who keeps the episode
	// out of their inbox is still mailed about it.
	f.savePreferences(t, ctx, inboxOff.ID, dbmodels.UpsertUserNotificationSettingsParams{
		FollowedEpisodesInboxEnabled: sql.NullBool{Bool: false, Valid: true},
	})

	f.publish(t, ctx, f.seriesEpisode.ID)

	got := f.mail(t, ctx, NotificationTypeEpisodePublished, f.seriesEpisodeKey)
	if want := []string{"inbox-off@neep.example.com", "on@neep.example.com"}; !slices.Equal(got, want) {
		t.Fatalf("mailed %v, want %v", got, want)
	}
	if again := f.mail(t, ctx, NotificationTypeEpisodePublished, f.seriesEpisodeKey); len(again) != 0 {
		t.Fatalf("a second drain mailed %v, want nobody", again)
	}
}

// An episode a reader hears about through an author they follow answers to
// the followed_creators email cell, not to followed_episodes.
func TestNotificationEmailAsksTheCellOfTheFollowThatEarnedTheRow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NECR")

	creatorsOff := f.pg.SeedEndUser(t, f.tenant.ID, "NECRREADER01", "creators-off@necr.example.com", "Creators Off")
	episodesOff := f.pg.SeedEndUser(t, f.tenant.ID, "NECRREADER02", "episodes-off@necr.example.com", "Episodes Off")
	f.followCreator(t, ctx, creatorsOff.ID)
	f.followCreator(t, ctx, episodesOff.ID)
	f.savePreferences(t, ctx, creatorsOff.ID, dbmodels.UpsertUserNotificationSettingsParams{
		FollowedCreatorsEmailEnabled: sql.NullBool{Bool: false, Valid: true},
	})
	f.savePreferences(t, ctx, episodesOff.ID, dbmodels.UpsertUserNotificationSettingsParams{
		FollowedEpisodesEmailEnabled: sql.NullBool{Bool: false, Valid: true},
	})

	f.publish(t, ctx, f.creatorEpisode.ID)

	got := f.mail(t, ctx, NotificationTypeEpisodePublished, f.creatorEpisodeKey)
	if want := []string{"episodes-off@necr.example.com"}; !slices.Equal(got, want) {
		t.Fatalf("mailed %v, want %v", got, want)
	}
}

// An announcement for everyone mails every reader with a confirmed address,
// whatever their announcements email cell says, while one that answers to the
// readers' preferences mails only those whose cell is on.
func TestNotificationEmailOfAnAnnouncementForEveryoneIgnoresTheCell(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NEAN")

	f.pg.SeedEndUser(t, f.tenant.ID, "NEANREADER01", "on@nean.example.com", "Email On")
	off := f.pg.SeedEndUser(t, f.tenant.ID, "NEANREADER02", "off@nean.example.com", "Email Off")
	f.pg.SeedUnverifiedEndUser(t, f.tenant.ID, "NEANREADER03", "unconfirmed@nean.example.com", "Unconfirmed")
	f.savePreferences(t, ctx, off.ID, dbmodels.UpsertUserNotificationSettingsParams{
		AnnouncementsEmailEnabled: sql.NullBool{Bool: false, Valid: true},
	})

	for _, tc := range []struct {
		delivery string
		want     []string
	}{
		{delivery: AnnouncementDeliveryPreferred, want: []string{"on@nean.example.com"}},
		{delivery: AnnouncementDeliveryEveryone, want: []string{"off@nean.example.com", "on@nean.example.com"}},
	} {
		t.Run(tc.delivery, func(t *testing.T) {
			announcementID := uuid.Must(uuid.NewV7())
			if _, err := f.pg.DB.ExecContext(ctx, `
				INSERT INTO announcements (id, tenant_id, announcement_type, delivery) VALUES ($1, $2, 'announcement', $3)
			`, announcementID, f.tenant.ID, tc.delivery); err != nil {
				t.Fatalf("insert announcement: %v", err)
			}
			if _, err := f.pg.DB.ExecContext(ctx, `
				INSERT INTO announcement_translations (id, announcement_id, tenant_id, locale, title, body)
				SELECT uuidv7(), $1, $2, default_locale, 'New terms of use', 'The terms change next month.'
				FROM tenants WHERE id = $2
			`, announcementID, f.tenant.ID); err != nil {
				t.Fatalf("insert announcement translation: %v", err)
			}
			handler := NewAnnouncementNotificationHandler(AnnouncementNotificationHandlerConfig{DB: f.pg.OpenOutboxDB(t)})
			if err := handler(ctx, announcementEvent(t, f.tenant.ID, announcementID)); err != nil {
				t.Fatalf("announcement handler: %v", err)
			}

			got := f.mail(t, ctx, NotificationTypeAnnouncementPosted, AnnouncementSubjectKey(announcementID))
			if !slices.Equal(got, tc.want) {
				t.Fatalf("mailed %v, want %v", got, tc.want)
			}
		})
	}
}

// The approval of a comment mails its author while their comments email cell
// is on, and only about an episode the site shows, since the mail links to it
// there.
func TestNotificationEmailTellsTheAuthorTheirCommentWasApproved(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	f := newNotificationEmailFixture(t, ctx, "NECM")

	author := f.pg.SeedEndUser(t, f.tenant.ID, "NECMREADER01", "author@necm.example.com", "Author")
	quiet := f.pg.SeedEndUser(t, f.tenant.ID, "NECMREADER02", "quiet@necm.example.com", "Quiet Author")
	f.savePreferences(t, ctx, quiet.ID, dbmodels.UpsertUserNotificationSettingsParams{
		CommentsEmailEnabled: sql.NullBool{Bool: false, Valid: true},
	})

	appEpisode := f.pg.SeedEpisode(t, f.tenant.ID, f.series.ID, testutil.EpisodeSeed{
		PublicID:     "NECMEPISOD09",
		Title:        "App Episode",
		Status:       testutil.EpisodeStatusPublished,
		Availability: "app",
	})

	queries := dbmodels.New(f.pg.OpenOutboxDB(t))
	for _, tc := range []struct {
		commentID string
		userID    uuid.UUID
		episode   testutil.Episode
		want      []string
	}{
		{commentID: "NECMCOMMENT1", userID: author.ID, episode: f.seriesEpisode, want: []string{"author@necm.example.com"}},
		{commentID: "NECMCOMMENT2", userID: quiet.ID, episode: f.seriesEpisode, want: nil},
		{commentID: "NECMCOMMENT3", userID: author.ID, episode: appEpisode, want: nil},
	} {
		if err := notifyCommentApproved(ctx, queries, CommentApprovedNotification{
			TenantID:        f.tenant.ID,
			UserID:          tc.userID,
			CommentPublicID: tc.commentID,
			EpisodePublicID: tc.episode.PublicID,
			EpisodeTitle:    tc.episode.Title,
			SeriesPublicID:  f.series.PublicID,
			SeriesTitle:     "Followed Series",
		}); err != nil {
			t.Fatalf("notifyCommentApproved: %v", err)
		}
		key := CommentAuthorSubjectKey(tc.commentID)
		if tc.episode.ID == appEpisode.ID {
			var queued int
			if err := f.pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM outbox_events WHERE idempotency_key = $1",
				NotificationEmailIdempotencyKey(f.tenant.ID, NotificationTypeCommentApproved, key)).Scan(&queued); err != nil {
				t.Fatalf("count queued mail: %v", err)
			}
			if queued != 0 {
				t.Fatalf("%s queued %d mails about an episode the site does not show, want none", tc.commentID, queued)
			}
			continue
		}
		got := f.mail(t, ctx, NotificationTypeCommentApproved, key)
		if !slices.Equal(got, tc.want) {
			t.Fatalf("%s mailed %v, want %v", tc.commentID, got, tc.want)
		}
	}
}
