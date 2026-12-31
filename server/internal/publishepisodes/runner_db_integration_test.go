package publishepisodes

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/cenkalti/backoff/v7"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPublishSuccessNotifiesEachActiveStaffMemberOnce(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	editor, auditor := env.seedStaffOfEveryStatus(t)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)
	r.RunOnce(ctx)
	r.notifyTenantStaff(ctx, env.readyRow(), outbox.NotificationTypeEpisodePublished)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
	}

	rows := listTenantNotifications(t, pg)
	got := map[uuid.UUID]dbmodels.Notification{}
	for _, row := range rows {
		if _, exists := got[row.UserID]; exists {
			t.Fatalf("duplicate notification for user %s", row.UserID)
		}
		got[row.UserID] = row
	}
	if _, ok := got[env.admin.ID]; !ok {
		t.Fatal("missing notification for tenant admin")
	}
	if _, ok := got[editor.ID]; !ok {
		t.Fatal("missing notification for tenant editor")
	}
	if _, ok := got[auditor.ID]; !ok {
		t.Fatal("missing notification for tenant auditor")
	}
	if _, ok := got[env.follower.ID]; !ok {
		t.Fatal("missing notification for the series follower")
	}

	for _, row := range rows {
		if row.TenantID != env.tenant.ID {
			t.Fatalf("tenant_id = %s, want %s", row.TenantID, env.tenant.ID)
		}
		if row.NotificationType != outbox.NotificationTypeEpisodePublished {
			t.Fatalf("type = %q, want %s", row.NotificationType, outbox.NotificationTypeEpisodePublished)
		}
		if row.SubjectKey != "episode:"+env.episode.PublicID {
			t.Fatalf("subject_key = %q, want episode:%s", row.SubjectKey, env.episode.PublicID)
		}
		var payload outbox.EpisodePublishedNotificationBody
		if err := json.Unmarshal(row.Payload, &payload); err != nil {
			t.Fatalf("payload: %v", err)
		}
		if payload != (outbox.EpisodePublishedNotificationBody{
			EpisodeID:    env.episode.PublicID,
			EpisodeTitle: "Failed Episode",
			SeriesID:     env.series.PublicID,
			SeriesTitle:  "Failed Series",
		}) {
			t.Fatalf("payload = %+v", payload)
		}
	}

	assertNotificationCounts(t, pg, notificationCounts{tenant: 4})
}

func TestDBPublishSuccessNotifiesEachFollowerOnce(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	episodeFollower := env.seedReader(t, "MEMBERFAIL02", "member2@fail.example.com", "Member Two")
	env.followEpisode(t, episodeFollower.ID, env.episode.ID)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
	}
	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, episodeFollower.ID, env.admin.ID)
	if announcementOwed(t, pg, env.episode.ID) {
		t.Fatal("an episode published into a public series owes an announcement")
	}

	r.RunOnce(ctx)
	if err := r.notifyFollowersOfPublish(ctx, dbmodels.New(env.ticker), env.readyRow()); err != nil {
		t.Fatalf("notifyFollowersOfPublish: %v", err)
	}
	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, episodeFollower.ID, env.admin.ID)
}

func TestDBPublishSuccessNotifiesTheUnionOfFollowTargets(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	creatorFollower := env.seedReader(t, "MEMBERFAIL03", "member3@fail.example.com", "Member Three")
	env.followCreator(t, creatorFollower.ID, env.creator.ID)
	episodeFollower := env.seedReader(t, "MEMBERFAIL04", "member4@fail.example.com", "Member Four")
	env.followEpisode(t, episodeFollower.ID, env.episode.ID)
	env.seedReader(t, "MEMBERFAIL05", "member5@fail.example.com", "Member Five")
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, creatorFollower.ID, episodeFollower.ID, env.admin.ID)
}

func TestDBPublishSuccessNotifiesAReaderWhoFollowsSeveralTargetsOnce(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	env.followCreator(t, env.follower.ID, env.creator.ID)
	env.followEpisode(t, env.follower.ID, env.episode.ID)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, env.admin.ID)
}

func TestDBPublishSuccessWalksEveryPageOfFollowers(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	second := env.seedReader(t, "MEMBERFAIL06", "member6@fail.example.com", "Member Six")
	env.followSeries(t, second.ID)
	third := env.seedReader(t, "MEMBERFAIL07", "member7@fail.example.com", "Member Seven")
	env.followSeries(t, third.ID)
	r := env.runner()
	r.followerPageSize = 1

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, second.ID, third.ID, env.admin.ID)
}

func TestDBPublishSuccessSkipsReadersWhoFollowNothing(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	deleteFollows(t, pg)
	env.seedReader(t, "MEMBERFAIL08", "member8@fail.example.com", "Member Eight")
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
	}
	assertPublishedUsers(t, pg, env.admin.ID)
	assertNotificationCounts(t, pg, notificationCounts{tenant: 1})
}

func TestDBPublishSuccessSkipsFollowersOfACreatorNotCreditedOnTheEpisode(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	deleteFollows(t, pg)
	formerCreator := pg.SeedCreator(t, env.tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFAIL2", Name: "Former Creator"})
	pg.SeedSeriesCreator(t, env.tenant.ID, env.series.ID, formerCreator.ID, "")
	env.followCreator(t, env.follower.ID, formerCreator.ID)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertPublishedUsers(t, pg, env.admin.ID)
}

// The job publishes an episode whether or not readers can open it yet, and the
// tenant's staff hear that it ran. A follower is told only about an episode
// the notification can lead to, so none of them is, through any of the three
// follows, while the series is not public or the episode is shown nowhere.
func TestDBPublishNotifiesNoFollowerOfAnEpisodeReadersCannotOpen(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		series string
		// episode runs after series; empty leaves the episode as seeded.
		episode string
		// owed is whether the publication leaves the announcement owed for
		// when the series is published: only a series that is not public
		// owes one.
		owed bool
	}{
		{
			name:   "series without a publication date",
			series: "UPDATE series SET is_published = false, published_at = NULL WHERE id = $1",
			owed:   true,
		},
		{
			name:   "series publication still ahead",
			series: "UPDATE series SET published_at = NOW() + interval '1 day' WHERE id = $1",
			owed:   true,
		},
		{
			// The episode's own Shown on narrows its series' and never widens
			// it, so an app-only episode in a web-only series is shown nowhere.
			name:    "episode shown nowhere",
			series:  "UPDATE series SET availability = 'web' WHERE id = $1",
			episode: "UPDATE episodes SET availability = 'app' WHERE id = $1",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pg, env := newPublishTestEnv(t)
			creatorFollower := env.seedReader(t, "MEMBERFAIL03", "member3@fail.example.com", "Member Three")
			env.followCreator(t, creatorFollower.ID, env.creator.ID)
			episodeFollower := env.seedReader(t, "MEMBERFAIL04", "member4@fail.example.com", "Member Four")
			env.followEpisode(t, episodeFollower.ID, env.episode.ID)

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if _, err := pg.DB.ExecContext(ctx, tc.series, env.series.ID); err != nil {
				t.Fatalf("change the series: %v", err)
			}
			if tc.episode != "" {
				if _, err := pg.DB.ExecContext(ctx, tc.episode, env.episode.ID); err != nil {
					t.Fatalf("change the episode: %v", err)
				}
			}

			env.runner().RunOnce(ctx)

			if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
				t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
			}
			assertPublishedUsers(t, pg, env.admin.ID)
			if events := listMemberPushEvents(t, pg); len(events) != 0 {
				t.Fatalf("member push events = %d, want 0", len(events))
			}
			if got := announcementOwed(t, pg, env.episode.ID); got != tc.owed {
				t.Fatalf("announcement owed = %v, want %v", got, tc.owed)
			}
		})
	}
}

func TestDBPublishRetriesFollowerNotificationsAfterInsertFailure(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	otherFollower := env.seedReader(t, "MEMBERFAIL02", "member2@fail.example.com", "Member Two")
	env.followSeries(t, otherFollower.ID)
	r := env.runner()
	r.maxRetries = 1
	r.newBackOff = func() backoff.BackOff { return &backoff.ZeroBackOff{} }
	attempts := 0
	r.notify = func(ctx context.Context, q *dbmodels.Queries, row dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		attempts++
		if attempts == 1 {
			return errors.New("insert boom")
		}
		return r.notifyFollowersOfPublish(ctx, q, row)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	if attempts != 2 {
		t.Fatalf("notify attempts = %d, want 2", attempts)
	}
	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
	}
	assertFollowerPublishedNotifications(t, pg, env, env.follower.ID, otherFollower.ID, env.admin.ID)
}

func TestDBPublishSuccessSkipsOtherTenantAdmins(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	otherTenant := pg.SeedTenant(t, "TENANTFAIL02", "other.example.com", "Other Tenant")
	otherAdmin := pg.SeedTenantAdmin(t, otherTenant.ID, "ADMINOTHER01", "admin@other.example.com", "Other Admin")
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertPublishedUsers(t, pg, env.admin.ID, env.follower.ID)
	for _, row := range listTenantNotifications(t, pg) {
		if row.UserID == otherAdmin.ID {
			t.Fatal("notified other tenant admin")
		}
	}
	assertNotificationCounts(t, pg, notificationCounts{tenant: 2})
}

func TestDBPublishSuccessSkipsFollowersOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	otherTenant := pg.SeedTenant(t, "TENANTFAIL02", "other.example.com", "Other Tenant")
	otherSeries := pg.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESFAIL02",
		Title:     "Other Series",
		Published: true,
	})
	otherMember := pg.SeedEndUser(t, otherTenant.ID, "MEMBEROTHER1", "member@other.example.com", "Other Member")
	insertFollow(t, pg, "INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)", otherTenant.ID, otherMember.ID, otherSeries.ID)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	assertPublishedUsers(t, pg, env.admin.ID, env.follower.ID)
	for _, row := range listTenantNotifications(t, pg) {
		if row.UserID == otherMember.ID {
			t.Fatal("notified a follower of another tenant")
		}
	}
	assertNotificationCounts(t, pg, notificationCounts{tenant: 2})
}

func TestDBPublishSuccessDoesNotNotifyOperators(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusPublished)
	}
	assertNotificationCounts(t, pg, notificationCounts{tenant: 2})
}

// The job lists the due episodes before it publishes them, and the console
// can change one in between. An episode that is no longer due by the time the
// job reaches it is left as the console saved it, the published_at of one the
// console published included, and nothing is announced or queued for it.
func TestDBPublishLeavesAnEpisodeThatStoppedBeingDue(t *testing.T) {
	t.Parallel()

	publishedAt := time.Now().UTC().Add(-time.Hour).Truncate(time.Microsecond)
	for _, tc := range []struct {
		name   string
		update string
		args   []any
	}{
		{
			name:   "published by the console",
			update: "UPDATE episode_listings SET status = 'published', published_at = $2 WHERE episode_id = $1",
			args:   []any{publishedAt},
		},
		{
			name:   "taken back to a draft",
			update: "UPDATE episode_listings SET status = 'draft', scheduled_at = NULL WHERE episode_id = $1",
		},
		{
			name:   "moved later",
			update: "UPDATE episode_listings SET scheduled_at = NOW() + interval '1 day' WHERE episode_id = $1",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pg, env := newPublishTestEnv(t)
			r := env.runner()

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			if _, err := pg.DB.ExecContext(ctx, tc.update, append([]any{env.episode.ID}, tc.args...)...); err != nil {
				t.Fatalf("change the listing: %v", err)
			}
			var before string
			if err := pg.DB.QueryRowContext(ctx, "SELECT row_to_json(el)::text FROM episode_listings el WHERE episode_id = $1", env.episode.ID).Scan(&before); err != nil {
				t.Fatalf("read the listing: %v", err)
			}

			r.publishEpisodeWithRetry(ctx, env.readyRow())

			var after string
			if err := pg.DB.QueryRowContext(ctx, "SELECT row_to_json(el)::text FROM episode_listings el WHERE episode_id = $1", env.episode.ID).Scan(&after); err != nil {
				t.Fatalf("read the listing: %v", err)
			}
			if after != before {
				t.Fatalf("listing = %s, want it left as %s", after, before)
			}
			assertNotificationCounts(t, pg, notificationCounts{})
			if got := countTable(t, pg, "outbox_events"); got != 0 {
				t.Fatalf("outbox_events = %d, want 0", got)
			}
		})
	}
}

func TestDBPublishNegativeMaxRetriesRunsOneAttempt(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	r := New(env.ticker, dbmodels.New(env.ticker), (*revalidate.Requester)(nil), slog.New(slog.NewTextHandler(io.Discard, nil)), -1)
	attempts := 0
	r.publish = func(context.Context, dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		attempts++
		return errors.New("publish boom")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	if attempts != 1 {
		t.Fatalf("publish attempts = %d, want 1", attempts)
	}
	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("listing status = %q, want still %s", got, testutil.EpisodeStatusScheduled)
	}
}

func TestDBPublishFinalFailureNotifiesEachOperatorOnce(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	r := env.runner()
	r.publish = func(context.Context, dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		return errors.New("publish boom")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)
	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("listing status = %q, want still %s", got, testutil.EpisodeStatusScheduled)
	}

	rows := listPlatformNotifications(t, pg)
	if len(rows) != 2 {
		t.Fatalf("platform_notifications = %d, want 2", len(rows))
	}

	gotOperators := map[uuid.UUID]dbmodels.PlatformNotification{}
	for _, row := range rows {
		if _, exists := gotOperators[row.PlatformUserID]; exists {
			t.Fatalf("duplicate notification for operator %s", row.PlatformUserID)
		}
		gotOperators[row.PlatformUserID] = row
	}
	if _, ok := gotOperators[env.operator.ID]; !ok {
		t.Fatal("missing notification for first operator")
	}
	if _, ok := gotOperators[env.otherOperator.ID]; !ok {
		t.Fatal("missing notification for second operator")
	}

	for _, row := range rows {
		if row.NotificationType != outbox.NotificationTypeEpisodePublishFailed {
			t.Fatalf("type = %q, want %s", row.NotificationType, outbox.NotificationTypeEpisodePublishFailed)
		}
		if row.SubjectKey != "episode:"+env.episode.PublicID {
			t.Fatalf("subject_key = %q, want episode:%s", row.SubjectKey, env.episode.PublicID)
		}
		var payload episodePublishFailedPayload
		if err := json.Unmarshal(row.Payload, &payload); err != nil {
			t.Fatalf("payload: %v", err)
		}
		if payload != (episodePublishFailedPayload{
			EpisodeID:    env.episode.PublicID,
			EpisodeTitle: "Failed Episode",
			SeriesID:     env.series.PublicID,
			SeriesTitle:  "Failed Series",
			TenantID:     env.tenant.PublicID,
			TenantName:   "Failed Tenant",
		}) {
			t.Fatalf("payload = %+v", payload)
		}
	}

	assertNotificationCounts(t, pg, notificationCounts{platform: 2, tenant: 1})

	tenantRows := listTenantNotifications(t, pg)
	if len(tenantRows) != 1 {
		t.Fatalf("notifications = %d, want 1 admin row", len(tenantRows))
	}
	if tenantRows[0].UserID != env.admin.ID {
		t.Fatalf("user_id = %s, want admin %s", tenantRows[0].UserID, env.admin.ID)
	}
	if tenantRows[0].NotificationType != outbox.NotificationTypeEpisodePublishFailed {
		t.Fatalf("type = %q, want %s", tenantRows[0].NotificationType, outbox.NotificationTypeEpisodePublishFailed)
	}
}

func TestDBPublishFinalFailureNotifiesEachActiveStaffMemberOnce(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	editor, auditor := env.seedStaffOfEveryStatus(t)
	r := env.runner()
	r.publish = func(context.Context, dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		return errors.New("publish boom")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)
	r.RunOnce(ctx)

	rows := listTenantNotifications(t, pg)
	if len(rows) != 3 {
		t.Fatalf("notifications = %d, want 3", len(rows))
	}

	got := map[uuid.UUID]dbmodels.Notification{}
	for _, row := range rows {
		if _, exists := got[row.UserID]; exists {
			t.Fatalf("duplicate notification for staff member %s", row.UserID)
		}
		got[row.UserID] = row
		if row.NotificationType != outbox.NotificationTypeEpisodePublishFailed {
			t.Fatalf("type = %q, want %s", row.NotificationType, outbox.NotificationTypeEpisodePublishFailed)
		}
		if row.SubjectKey != "episode:"+env.episode.PublicID {
			t.Fatalf("subject_key = %q, want episode:%s", row.SubjectKey, env.episode.PublicID)
		}
		var payload outbox.EpisodePublishedNotificationBody
		if err := json.Unmarshal(row.Payload, &payload); err != nil {
			t.Fatalf("payload: %v", err)
		}
		if payload != (outbox.EpisodePublishedNotificationBody{
			EpisodeID:    env.episode.PublicID,
			EpisodeTitle: "Failed Episode",
			SeriesID:     env.series.PublicID,
			SeriesTitle:  "Failed Series",
		}) {
			t.Fatalf("payload = %+v", payload)
		}
	}
	if _, ok := got[env.admin.ID]; !ok {
		t.Fatal("missing notification for tenant admin")
	}
	if _, ok := got[editor.ID]; !ok {
		t.Fatal("missing notification for tenant editor")
	}
	if _, ok := got[auditor.ID]; !ok {
		t.Fatal("missing notification for tenant auditor")
	}

	assertNotificationCounts(t, pg, notificationCounts{platform: 2, tenant: 3})
}

func TestDBPublishFinalFailureOnASecondPassLogsNoInsertError(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	editor := pg.SeedTenantUser(t, env.tenant.ID, "EDITORFAIL01", "editor@fail.example.com", "Editor", "tenant_editor")
	var logs bytes.Buffer
	r := New(env.ticker, dbmodels.New(env.ticker), (*revalidate.Requester)(nil), slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError})), 0)
	r.publish = func(context.Context, dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		return errors.New("publish boom")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)
	r.RunOnce(ctx)

	assertPublishedUsers(t, pg, env.admin.ID, editor.ID)
	assertNotificationCounts(t, pg, notificationCounts{platform: 2, tenant: 2})

	// Each pass reports the failure itself once; anything else at error
	// level is the retry being mistaken for a second failure.
	var messages []string
	for line := range bytes.Lines(logs.Bytes()) {
		var record struct {
			Msg string `json:"msg"`
		}
		if err := json.Unmarshal(line, &record); err != nil {
			t.Fatalf("log record %q: %v", line, err)
		}
		messages = append(messages, record.Msg)
	}
	want := []string{"episode publish failed after all retries", "episode publish failed after all retries"}
	if !slices.Equal(messages, want) {
		t.Fatalf("error logs = %q, want %q", messages, want)
	}
}

func TestDBPublishFinalFailureSkipsUsersWithoutOperatorRole(t *testing.T) {
	t.Parallel()

	pg, env := newPublishTestEnv(t)
	seedPlatformUserWithoutRole(t, pg, "PLATNOROLE01", "norole@example.com", "No Role")
	r := env.runner()
	r.publish = func(context.Context, dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow) error {
		return errors.New("publish boom")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	r.RunOnce(ctx)

	rows := listPlatformNotifications(t, pg)
	if len(rows) != 2 {
		t.Fatalf("platform_notifications = %d, want 2 operator rows", len(rows))
	}
}

type publishTestEnv struct {
	pg *testutil.PostgresEnv
	// ticker is a pool of publira_ticker, the login the job runs as in
	// production, so a statement the role was never granted, or a row it
	// cannot reach, fails a test. pg.DB, the superuser, only seeds and reads
	// back.
	ticker        *sql.DB
	tenant        testutil.Tenant
	series        testutil.Series
	episode       testutil.Episode
	creator       testutil.Creator
	admin         testutil.TenantUser
	follower      testutil.TenantUser
	operator      testutil.PlatformOperator
	otherOperator testutil.PlatformOperator
}

func newPublishTestEnv(t *testing.T) (*testutil.PostgresEnv, publishTestEnv) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	return pg, seedPublishTestEnv(t, pg)
}

func seedPublishTestEnv(t *testing.T, pg *testutil.PostgresEnv) publishTestEnv {
	t.Helper()

	tenant := pg.SeedTenant(t, "TENANTFAIL01", "fail.example.com", "Failed Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESFAIL01",
		Title:     "Failed Series",
		Published: true,
	})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODEFAIL1",
		Title:       "Failed Episode",
		Status:      testutil.EpisodeStatusScheduled,
		ScheduledAt: time.Now().Add(-time.Minute),
	})
	pg.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	creator := pg.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFAIL1", Name: "Credited Creator"})
	pg.SeedSeriesCreator(t, tenant.ID, series.ID, creator.ID, "")
	pg.SeedEpisodeCreator(t, tenant.ID, episode.ID, creator.ID, "")

	env := publishTestEnv{
		pg:            pg,
		ticker:        pg.OpenTickerDB(t),
		tenant:        tenant,
		series:        series,
		episode:       episode,
		creator:       creator,
		admin:         pg.SeedTenantAdmin(t, tenant.ID, "ADMINFAIL001", "admin@fail.example.com", "Tenant Admin"),
		follower:      pg.SeedEndUser(t, tenant.ID, "MEMBERFAIL01", "member@fail.example.com", "Member"),
		operator:      pg.SeedPlatformOperator(t, "PLATFAIL0001", "op1@example.com", "Operator One"),
		otherOperator: pg.SeedPlatformOperator(t, "PLATFAIL0002", "op2@example.com", "Operator Two"),
	}
	// The tenant's one reader follows the series, so the default environment
	// publishes to exactly one recipient. A test about who is reached seeds
	// the follows it is interested in instead.
	env.followSeries(t, env.follower.ID)

	return env
}

func (env publishTestEnv) followSeries(t *testing.T, userID uuid.UUID) {
	t.Helper()
	insertFollow(t, env.pg, "INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)", env.tenant.ID, userID, env.series.ID)
}

func (env publishTestEnv) followCreator(t *testing.T, userID, creatorID uuid.UUID) {
	t.Helper()
	insertFollow(t, env.pg, "INSERT INTO creator_follows (tenant_id, user_id, creator_id) VALUES ($1, $2, $3)", env.tenant.ID, userID, creatorID)
}

func (env publishTestEnv) followEpisode(t *testing.T, userID, episodeID uuid.UUID) {
	t.Helper()
	insertFollow(t, env.pg, "INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)", env.tenant.ID, userID, episodeID)
}

func (env publishTestEnv) seedReader(t *testing.T, publicID, email, name string) testutil.TenantUser {
	t.Helper()
	return env.pg.SeedEndUser(t, env.tenant.ID, publicID, email, name)
}

// seedStaffOfEveryStatus adds an editor and an auditor to the tenant's admin,
// and beside them a suspended and an inactive member of staff, neither of whom
// is notified. It returns the two who are.
func (env publishTestEnv) seedStaffOfEveryStatus(t *testing.T) (editor, auditor testutil.TenantUser) {
	t.Helper()
	editor = env.pg.SeedTenantUser(t, env.tenant.ID, "EDITORFAIL01", "editor@fail.example.com", "Editor", "tenant_editor")
	auditor = env.pg.SeedTenantUser(t, env.tenant.ID, "AUDITORFAIL1", "auditor@fail.example.com", "Auditor", "tenant_auditor")
	suspended := env.pg.SeedTenantUser(t, env.tenant.ID, "SUSPENDFAIL1", "suspended@fail.example.com", "Suspended", "tenant_admin")
	env.pg.SetUserStatus(t, suspended.ID, "suspended")
	inactive := env.pg.SeedTenantUser(t, env.tenant.ID, "INACTIVFAIL1", "inactive@fail.example.com", "Inactive", "tenant_editor")
	env.pg.SetUserStatus(t, inactive.ID, "inactive")
	return editor, auditor
}

func (env publishTestEnv) readyRow() dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow {
	return dbmodels.ListEpisodesReadyToPublishWithTenantInfoAcrossTenantsRow{
		EpisodeID:       env.episode.ID,
		EpisodePublicID: env.episode.PublicID,
		EpisodeTitle:    env.episode.Title,
		SeriesPublicID:  env.series.PublicID,
		SeriesTitle:     env.series.Title,
		TenantID:        env.tenant.ID,
		TenantPublicID:  env.tenant.PublicID,
		TenantName:      env.tenant.Name,
		TenantDomain:    env.tenant.Domain,
	}
}

func (env publishTestEnv) runner() *Runner {
	return New(
		env.ticker,
		dbmodels.New(env.ticker),
		(*revalidate.Requester)(nil),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		0,
	)
}

type notificationCounts struct {
	platform      int
	tenant        int
	announcements int
}

func assertNotificationCounts(t *testing.T, pg *testutil.PostgresEnv, want notificationCounts) {
	t.Helper()
	if got := countTable(t, pg, "platform_notifications"); got != want.platform {
		t.Fatalf("platform_notifications = %d, want %d", got, want.platform)
	}
	if got := countTable(t, pg, "notifications"); got != want.tenant {
		t.Fatalf("notifications = %d, want %d", got, want.tenant)
	}
	if got := countTable(t, pg, "announcements"); got != want.announcements {
		t.Fatalf("announcements = %d, want %d", got, want.announcements)
	}
}

func assertPublishedUsers(t *testing.T, pg *testutil.PostgresEnv, userIDs ...uuid.UUID) {
	t.Helper()
	rows := listTenantNotifications(t, pg)
	if len(rows) != len(userIDs) {
		t.Fatalf("notifications = %d, want %d", len(rows), len(userIDs))
	}
	got := map[uuid.UUID]struct{}{}
	for _, row := range rows {
		got[row.UserID] = struct{}{}
	}
	for _, userID := range userIDs {
		if _, ok := got[userID]; !ok {
			t.Fatalf("missing notification for %s", userID)
		}
	}
}

func listingStatus(t *testing.T, pg *testutil.PostgresEnv, episodeID uuid.UUID) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var status string
	if err := pg.DB.QueryRowContext(ctx, `SELECT status FROM episode_listings WHERE episode_id = $1`, episodeID).Scan(&status); err != nil {
		t.Fatalf("listing status: %v", err)
	}
	return status
}

func announcementOwed(t *testing.T, pg *testutil.PostgresEnv, episodeID uuid.UUID) bool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var owed bool
	if err := pg.DB.QueryRowContext(ctx, `SELECT announcement_owed FROM episode_listings WHERE episode_id = $1`, episodeID).Scan(&owed); err != nil {
		t.Fatalf("listing announcement_owed: %v", err)
	}
	return owed
}

func assertFollowerPublishedNotifications(t *testing.T, pg *testutil.PostgresEnv, env publishTestEnv, recipientIDs ...uuid.UUID) {
	t.Helper()
	rows := listTenantNotifications(t, pg)
	if len(rows) != len(recipientIDs) {
		t.Fatalf("notifications = %d, want %d", len(rows), len(recipientIDs))
	}

	gotRecipients := map[uuid.UUID]dbmodels.Notification{}
	for _, row := range rows {
		if _, exists := gotRecipients[row.UserID]; exists {
			t.Fatalf("duplicate notification for %s", row.UserID)
		}
		gotRecipients[row.UserID] = row
	}
	for _, recipientID := range recipientIDs {
		if _, ok := gotRecipients[recipientID]; !ok {
			t.Fatalf("missing notification for %s", recipientID)
		}
	}

	for _, row := range rows {
		if row.TenantID != env.tenant.ID {
			t.Fatalf("tenant_id = %s, want %s", row.TenantID, env.tenant.ID)
		}
		if row.NotificationType != outbox.NotificationTypeEpisodePublished {
			t.Fatalf("type = %q, want %s", row.NotificationType, outbox.NotificationTypeEpisodePublished)
		}
		if row.SubjectKey != "episode:"+env.episode.PublicID {
			t.Fatalf("subject_key = %q, want episode:%s", row.SubjectKey, env.episode.PublicID)
		}
		var payload outbox.EpisodePublishedNotificationBody
		if err := json.Unmarshal(row.Payload, &payload); err != nil {
			t.Fatalf("payload: %v", err)
		}
		if payload != (outbox.EpisodePublishedNotificationBody{
			EpisodeID:    env.episode.PublicID,
			EpisodeTitle: "Failed Episode",
			SeriesID:     env.series.PublicID,
			SeriesTitle:  "Failed Series",
		}) {
			t.Fatalf("payload = %+v", payload)
		}
	}

	assertNotificationCounts(t, pg, notificationCounts{tenant: len(recipientIDs)})
}

// insertFollow writes a follow row through the superuser connection, which is
// not subject to the member isolation policy these tables carry.
func insertFollow(t *testing.T, pg *testutil.PostgresEnv, statement string, tenantID, userID, targetID uuid.UUID) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, statement, tenantID, userID, targetID); err != nil {
		t.Fatalf("insert follow for %s: %v", userID, err)
	}
}

func deleteFollows(t *testing.T, pg *testutil.PostgresEnv) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, table := range []string{"series_follows", "creator_follows", "episode_follows"} {
		if _, err := pg.DB.ExecContext(ctx, "DELETE FROM "+table); err != nil {
			t.Fatalf("delete %s: %v", table, err)
		}
	}
}

func listTenantNotifications(t *testing.T, pg *testutil.PostgresEnv) []dbmodels.Notification {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT id, tenant_id, user_id, notification_type, subject_key, payload, created_at
		FROM notifications
		ORDER BY user_id
	`)
	if err != nil {
		t.Fatalf("list notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var items []dbmodels.Notification
	for rows.Next() {
		var item dbmodels.Notification
		if err := rows.Scan(
			&item.ID,
			&item.TenantID,
			&item.UserID,
			&item.NotificationType,
			&item.SubjectKey,
			&item.Payload,
			&item.CreatedAt,
		); err != nil {
			t.Fatalf("scan notifications: %v", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate notifications: %v", err)
	}
	return items
}

func listPlatformNotifications(t *testing.T, pg *testutil.PostgresEnv) []dbmodels.PlatformNotification {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT id, platform_user_id, notification_type, subject_key, payload, created_at
		FROM platform_notifications
		ORDER BY platform_user_id
	`)
	if err != nil {
		t.Fatalf("list platform_notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var items []dbmodels.PlatformNotification
	for rows.Next() {
		var item dbmodels.PlatformNotification
		if err := rows.Scan(
			&item.ID,
			&item.PlatformUserID,
			&item.NotificationType,
			&item.SubjectKey,
			&item.Payload,
			&item.CreatedAt,
		); err != nil {
			t.Fatalf("scan platform_notifications: %v", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate platform_notifications: %v", err)
	}
	return items
}

func countTable(t *testing.T, pg *testutil.PostgresEnv, table string) int {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&count); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return count
}

func seedPlatformUserWithoutRole(t *testing.T, pg *testutil.PostgresEnv, publicID, email, name string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(pg.DB).CreatePlatformUser(ctx, dbmodels.CreatePlatformUserParams{
		ID:           uuid.Must(uuid.NewV7()),
		PublicID:     publicID,
		Email:        email,
		PasswordHash: "unused-hash",
		Name:         name,
	}); err != nil {
		t.Fatalf("CreatePlatformUser: %v", err)
	}
}
