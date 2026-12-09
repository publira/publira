package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

func TestEpisodePublishedNotificationWritesOneRowPerFollowerAndOnePush(t *testing.T) {
	tenantID := uuid.New()
	episodeID := uuid.New()
	first := uuid.New()
	second := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, first, second)

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, tenantID, episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}

	if queries.lookedUp != (dbmodels.GetPublishedEpisodeForFollowerNotificationParams{TenantID: tenantID, ID: episodeID}) {
		t.Fatalf("episode looked up as %+v", queries.lookedUp)
	}
	if len(queries.created) != 2 {
		t.Fatalf("notifications written = %d, want 2", len(queries.created))
	}
	for i, recipient := range []uuid.UUID{first, second} {
		row := queries.created[i]
		if row.UserID != recipient || row.TenantID != tenantID {
			t.Fatalf("notification %d addressed %s in %s, want %s in %s", i, row.UserID, row.TenantID, recipient, tenantID)
		}
		if row.NotificationType != NotificationTypeEpisodePublished {
			t.Fatalf("notification %d type = %q", i, row.NotificationType)
		}
		if row.SubjectKey != "episode:EP001" {
			t.Fatalf("notification %d subject_key = %q", i, row.SubjectKey)
		}
		if row.Availability != (sql.NullString{String: "all", Valid: true}) {
			t.Fatalf("notification %d availability = %+v, want all", i, row.Availability)
		}
		if row.Category != string(NotificationCategoryFollowedEpisodes) {
			t.Fatalf("notification %d category = %q, want %q", i, row.Category, NotificationCategoryFollowedEpisodes)
		}
	}
	var body EpisodePublishedNotificationBody
	if err := json.Unmarshal(queries.created[0].Payload, &body); err != nil {
		t.Fatalf("decode notification payload: %v", err)
	}
	wantBody := EpisodePublishedNotificationBody{
		EpisodeID:    "EP001",
		EpisodeTitle: "Episode 1",
		SeriesID:     "SERIES001",
		SeriesTitle:  "Series",
	}
	if body != wantBody {
		t.Fatalf("payload = %+v, want %+v", body, wantBody)
	}

	if len(queries.outbox) != 2 {
		t.Fatalf("outbox events = %d, want the push and the mail", len(queries.outbox))
	}
	push := queries.outbox[0]
	if push.EventType != EventTypeMemberPushNotification {
		t.Fatalf("outbox event type = %q, want %q", push.EventType, EventTypeMemberPushNotification)
	}
	if push.IdempotencyKey != "push:episode_published:episode:EP001" {
		t.Fatalf("push idempotency_key = %q", push.IdempotencyKey)
	}
	if !push.TenantID.Valid || push.TenantID.UUID != tenantID {
		t.Fatalf("push tenant_id = %v, want %s", push.TenantID, tenantID)
	}
	mail := queries.outbox[1]
	if mail.EventType != EventTypeNotificationEmail {
		t.Fatalf("outbox event type = %q, want %q", mail.EventType, EventTypeNotificationEmail)
	}
	if want := NotificationEmailIdempotencyKey(tenantID, NotificationTypeEpisodePublished, "episode:EP001"); mail.IdempotencyKey != want {
		t.Fatalf("mail idempotency_key = %q, want %q", mail.IdempotencyKey, want)
	}
	if !mail.TenantID.Valid || mail.TenantID.UUID != tenantID {
		t.Fatalf("mail tenant_id = %v, want %s", mail.TenantID, tenantID)
	}
}

func TestEpisodePublishedNotificationWalksEveryFollowerPage(t *testing.T) {
	tenantID := uuid.New()
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, uuid.New(), uuid.New(), uuid.New())

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), fanOutPaging{pageSize: 2})
	if err := handler(context.Background(), episodePublishedEvent(t, tenantID, episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}

	if len(queries.created) != 3 {
		t.Fatalf("notifications written = %d, want 3", len(queries.created))
	}
	if queries.listCalls != 2 || queries.inserts != 2 {
		t.Fatalf("follower pages read, inserts = %d, %d, want one of each per page (2)", queries.listCalls, queries.inserts)
	}
	assertListedFor(t, "the follower query", queries.listedTenants, tenantID)
}

// A job with no room for another page records how far the walk got and hands
// the event back, and the run that resumes it carries on from there, through
// the followers of the episode and then those of its creators: every follower
// is filed once, and the push and the mail wait for the last page.
func TestEpisodePublishedNotificationResumesWhereTheLastJobStopped(t *testing.T) {
	episodeID := uuid.New()
	followers := []uuid.UUID{uuid.New(), uuid.New(), uuid.New()}
	creatorFollowers := []uuid.UUID{uuid.New(), uuid.New()}
	queries := newStubEpisodePublishedQuerier(episodeID, followers...)
	queries.creatorFollowers = creatorFollowers
	// A reserve longer than the job leaves every run room for its first page
	// only.
	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries,
		stubEpisodeHold[episodeFollowerPageQuerier](queries, false), fanOutPaging{pageSize: 2, reserve: time.Hour})
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	// A full page of followers of the episode; a short one, which goes on to a
	// full page of its creators'; and an empty one of its creators'.
	const runs = 3
	event := episodePublishedEvent(t, uuid.New(), episodeID)
	for run := 1; ; run++ {
		err := handler(ctx, event)
		if err == nil {
			if run != runs {
				t.Fatalf("finished on run %d, want one run per page (%d)", run, runs)
			}
			break
		}
		if !errors.Is(err, ErrResume) {
			t.Fatalf("run %d: handler error = %v, want ErrResume", run, err)
		}
		if run == runs {
			t.Fatal("handler is still resuming after every page was filed")
		}
		if len(queries.outbox) != 0 {
			t.Fatalf("run %d queued %d outbox events before the last page", run, len(queries.outbox))
		}
		event.ProgressCursor = queries.progress
	}

	want := append(append([]uuid.UUID{}, followers...), creatorFollowers...)
	if len(queries.created) != len(want) {
		t.Fatalf("notifications written = %d, want one per follower (%d)", len(queries.created), len(want))
	}
	for i, row := range queries.created {
		if row.UserID != want[i] {
			t.Fatalf("notification %d addressed %s, want %s", i, row.UserID, want[i])
		}
	}
	if len(queries.outbox) != 2 {
		t.Fatalf("outbox events = %d, want the push and the mail", len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationIsFiledForTheOneSurfaceTheEpisodeIsShownOn(t *testing.T) {
	for _, surface := range []string{"web", "app"} {
		t.Run(surface, func(t *testing.T) {
			episodeID := uuid.New()
			queries := newStubEpisodePublishedQuerier(episodeID, uuid.New())
			queries.surfaces = []string{surface}

			handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
			if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), episodeID)); err != nil {
				t.Fatalf("handler: %v", err)
			}

			if len(queries.created) != 1 {
				t.Fatalf("notifications written = %d, want 1", len(queries.created))
			}
			if got := queries.created[0].Availability; got != (sql.NullString{String: surface, Valid: true}) {
				t.Fatalf("availability = %+v, want %s", got, surface)
			}
		})
	}
}

// An episode deleted after it was read is told about to nobody: the hold finds
// it gone, and the fan-out never runs.
func TestEpisodePublishedNotificationWritesNothingForADeletedEpisode(t *testing.T) {
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, uuid.New())

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, true), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(queries.created) != 0 || len(queries.outbox) != 0 {
		t.Fatalf("notifications, outbox events = %d, %d, want 0, 0", len(queries.created), len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationWritesNothingForAnEpisodeShownNowhere(t *testing.T) {
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, uuid.New())
	queries.surfaces = nil

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if queries.listCalls+queries.creatorListCalls != 0 || len(queries.created) != 0 || len(queries.outbox) != 0 {
		t.Fatalf("follower pages, notifications, outbox events = %d, %d, %d, want 0, 0, 0",
			queries.listCalls+queries.creatorListCalls, len(queries.created), len(queries.outbox))
	}
}

// A reader who follows only a creator credited on the episode is filed under
// followed_creators, which is the cell their preferences are asked about, and
// the push is queued for them as it is for any other follower.
func TestEpisodePublishedNotificationFilesACreatorFollowerUnderFollowedCreators(t *testing.T) {
	tenantID := uuid.New()
	episodeID := uuid.New()
	seriesFollower := uuid.New()
	creatorFollower := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, seriesFollower)
	queries.creatorFollowers = []uuid.UUID{creatorFollower}

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, tenantID, episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if queries.creatorListCalls == 0 {
		t.Fatal("the creator follower query was never called")
	}
	assertListedFor(t, "the follower queries", queries.listedTenants, tenantID)

	want := map[uuid.UUID]string{
		seriesFollower:  string(NotificationCategoryFollowedEpisodes),
		creatorFollower: string(NotificationCategoryFollowedCreators),
	}
	if len(queries.created) != len(want) {
		t.Fatalf("notifications written = %d, want %d", len(queries.created), len(want))
	}
	for _, row := range queries.created {
		if row.Category != want[row.UserID] {
			t.Fatalf("category for %s = %q, want %q", row.UserID, row.Category, want[row.UserID])
		}
	}
	if len(queries.outbox) != 2 {
		t.Fatalf("outbox events = %d, want the push and the mail", len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationQueuesAPushForCreatorFollowersAlone(t *testing.T) {
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID)
	queries.creatorFollowers = []uuid.UUID{uuid.New()}

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(queries.created) != 1 || len(queries.outbox) != 2 {
		t.Fatalf("notifications, outbox events = %d, %d, want 1, 2", len(queries.created), len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationQueuesNoPushWithoutFollowers(t *testing.T) {
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID)

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), episodeID)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(queries.created) != 0 || len(queries.outbox) != 0 {
		t.Fatalf("notifications, outbox events = %d, %d, want 0, 0", len(queries.created), len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationCompletesForAnEpisodeNoLongerPublished(t *testing.T) {
	queries := newStubEpisodePublishedQuerier(uuid.New(), uuid.New())
	queries.getErr = sql.ErrNoRows

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	if err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), uuid.New())); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(queries.created) != 0 || len(queries.outbox) != 0 {
		t.Fatalf("notifications, outbox events = %d, %d, want 0, 0", len(queries.created), len(queries.outbox))
	}
}

func TestEpisodePublishedNotificationRetriesAFailedLookup(t *testing.T) {
	queries := newStubEpisodePublishedQuerier(uuid.New())
	queries.getErr = errors.New("connection refused")

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	err := handler(context.Background(), episodePublishedEvent(t, uuid.New(), uuid.New()))
	if err == nil || IsPermanent(err) {
		t.Fatalf("handler error = %v, want a retriable error", err)
	}
}

func TestEpisodePublishedNotificationRejectsAPayloadNamingAnotherTenant(t *testing.T) {
	episodeID := uuid.New()
	queries := newStubEpisodePublishedQuerier(episodeID, uuid.New())

	handler := episodePublishedNotificationHandler(EpisodePublishedNotificationHandlerConfig{}, queries, stubEpisodeHold[episodeFollowerPageQuerier](queries, false), defaultFanOutPaging)
	event := episodePublishedEvent(t, uuid.New(), episodeID)
	event.TenantID = uuid.NullUUID{UUID: uuid.New(), Valid: true}

	if err := handler(context.Background(), event); !IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent error", err)
	}
	if len(queries.created) != 0 {
		t.Fatalf("notifications written = %d, want 0", len(queries.created))
	}
}

func episodePublishedEvent(t *testing.T, tenantID, episodeID uuid.UUID) dbmodels.OutboxEvent {
	t.Helper()

	payload, err := json.Marshal(EpisodePublishedNotificationPayload{
		TenantID:  tenantID.String(),
		EpisodeID: episodeID.String(),
	})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.New(),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      EventTypeEpisodePublishedNotification,
		Payload:        payload,
		IdempotencyKey: EpisodePublishedIdempotencyKey(episodeID),
		Status:         StatusProcessing,
	}
}

type stubEpisodePublishedQuerier struct {
	episode          dbmodels.GetPublishedEpisodeForFollowerNotificationRow
	getErr           error
	lookedUp         dbmodels.GetPublishedEpisodeForFollowerNotificationParams
	surfaces         []string
	followers        []uuid.UUID
	creatorFollowers []uuid.UUID
	listCalls        int
	creatorListCalls int
	// listedTenants is the tenant every follower query named, in call order.
	listedTenants []uuid.UUID
	created       []dbmodels.CreateNotificationParams
	inserts       int
	progress      sql.NullString
	outbox        []dbmodels.InsertOutboxEventParams
}

func newStubEpisodePublishedQuerier(episodeID uuid.UUID, followers ...uuid.UUID) *stubEpisodePublishedQuerier {
	return &stubEpisodePublishedQuerier{
		episode: dbmodels.GetPublishedEpisodeForFollowerNotificationRow{
			EpisodeID:       episodeID,
			EpisodePublicID: "EP001",
			EpisodeTitle:    "Episode 1",
			SeriesPublicID:  "SERIES001",
			SeriesTitle:     "Series",
		},
		surfaces:  []string{"app", "web"},
		followers: followers,
	}
}

func (s *stubEpisodePublishedQuerier) GetPublishedEpisodeForFollowerNotification(
	_ context.Context,
	arg dbmodels.GetPublishedEpisodeForFollowerNotificationParams,
) (dbmodels.GetPublishedEpisodeForFollowerNotificationRow, error) {
	s.lookedUp = arg
	if s.getErr != nil {
		return dbmodels.GetPublishedEpisodeForFollowerNotificationRow{}, s.getErr
	}
	return s.episode, nil
}

func (s *stubEpisodePublishedQuerier) ListPublishedEpisodeSurfaces(
	context.Context,
	dbmodels.ListPublishedEpisodeSurfacesParams,
) ([]string, error) {
	return s.surfaces, nil
}

// ListEpisodeFollowerIDs answers the keyset the fan-out pages with, so a stub
// holding more than one page's worth is walked the way the database would be.
func (s *stubEpisodePublishedQuerier) ListEpisodeFollowerIDs(
	_ context.Context,
	arg dbmodels.ListEpisodeFollowerIDsParams,
) ([]uuid.UUID, error) {
	s.listCalls++
	s.listedTenants = append(s.listedTenants, arg.TenantID)
	return followerPage(s.followers, arg.AfterUserID, arg.Limit), nil
}

func (s *stubEpisodePublishedQuerier) ListEpisodeCreatorFollowerIDs(
	_ context.Context,
	arg dbmodels.ListEpisodeCreatorFollowerIDsParams,
) ([]uuid.UUID, error) {
	s.creatorListCalls++
	s.listedTenants = append(s.listedTenants, arg.TenantID)
	return followerPage(s.creatorFollowers, arg.AfterUserID, arg.Limit), nil
}

func followerPage(followers []uuid.UUID, after uuid.UUID, limit int32) []uuid.UUID {
	start := 0
	if after != uuid.Nil {
		for i, id := range followers {
			if id == after {
				start = i + 1
				break
			}
		}
	}
	end := min(start+int(limit), len(followers))
	return followers[start:end]
}

// CreateNotificationsForRecipients records one row per recipient of the page,
// as the insert would file them.
func (s *stubEpisodePublishedQuerier) CreateNotificationsForRecipients(
	_ context.Context,
	arg dbmodels.CreateNotificationsForRecipientsParams,
) error {
	s.inserts++
	for i, userID := range arg.UserIds {
		s.created = append(s.created, dbmodels.CreateNotificationParams{
			TenantID:         arg.TenantID,
			UserID:           userID,
			NotificationType: arg.NotificationType,
			SubjectKey:       arg.SubjectKey,
			Payload:          json.RawMessage(arg.Payloads[i]),
			Availability:     arg.Availability,
			Category:         arg.Category,
		})
	}
	return nil
}

func (s *stubEpisodePublishedQuerier) RecordOutboxEventProgress(
	_ context.Context,
	arg dbmodels.RecordOutboxEventProgressParams,
) (int64, error) {
	s.progress = arg.ProgressCursor
	return 1, nil
}

func (s *stubEpisodePublishedQuerier) InsertOutboxEvent(
	_ context.Context,
	arg dbmodels.InsertOutboxEventParams,
) (dbmodels.OutboxEvent, error) {
	s.outbox = append(s.outbox, arg)
	return dbmodels.OutboxEvent{}, nil
}
