package outbox_test

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// episodeReviewReturnedEnv is a tenant with SMTP configured and one episode
// whose review round a Tenant admin sent back to submitter.
type episodeReviewReturnedEnv struct {
	pg        *testutil.PostgresEnv
	encryptor secretcrypto.SecretManager
	tenantID  uuid.UUID
	reviewID  uuid.UUID
}

func newEpisodeReviewReturnedEnv(t *testing.T, ctx context.Context, prefix string, submitterRole string) (episodeReviewReturnedEnv, testutil.TenantUser) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, prefix+"T1", strings.ToLower(prefix)+".example.com", "Aoto Press")
	queries := dbmodels.New(pg.DB)

	encryptor, err := secretcrypto.NewManager(map[string][]byte{"test": make([]byte, 32)}, "test")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	password, err := encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := queries.InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}

	admin := pg.SeedTenantAdmin(t, tenant.ID, prefix+"ADM1", "admin@aoto.example.com", "Admin")
	submitter := pg.SeedTenantUser(t, tenant.ID, prefix+"SUB1", "editor@aoto.example.com", "Editor", submitterRole)
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: prefix + "SER001", Title: "The Lighthouse Keeper", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: prefix + "EP0001", Title: "The First Night", Status: testutil.EpisodeStatusScheduled, ScheduledAt: time.Now().Add(24 * time.Hour),
	})
	reviewID := uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO episode_reviews (id, tenant_id, episode_id, submitted_by_user_id, decision, decided_by_user_id, decided_at, comment)
		VALUES ($1, $2, $3, $4, 'returned', $5, NOW(), $6)`,
		reviewID, tenant.ID, episode.ID, submitter.ID, admin.ID, "The speech bubble on page 4 is cut off."); err != nil {
		t.Fatalf("seed the returned round: %v", err)
	}
	return episodeReviewReturnedEnv{pg: pg, encryptor: encryptor, tenantID: tenant.ID, reviewID: reviewID}, submitter
}

func (e episodeReviewReturnedEnv) event(t *testing.T) dbmodels.OutboxEvent {
	t.Helper()
	payload, err := json.Marshal(outbox.EpisodeReviewNotificationPayload{
		TenantID: e.tenantID.String(),
		ReviewID: e.reviewID.String(),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: e.tenantID, Valid: true},
		EventType:      outbox.EventTypeEpisodeReviewReturnedNotification,
		Payload:        payload,
		IdempotencyKey: outbox.EpisodeReviewIdempotencyKey(outbox.EventTypeEpisodeReviewReturnedNotification, e.reviewID),
	}
}

func (e episodeReviewReturnedEnv) handler(mailer *recordingMailer) outbox.Handler {
	return e.handlerLogging(mailer, nil)
}

func (e episodeReviewReturnedEnv) handlerLogging(mailer *recordingMailer, logger *slog.Logger) outbox.Handler {
	return outbox.NewEpisodeReviewReturnedNotificationHandler(outbox.HandlerConfig{
		DB: e.pg.DB, Encryptor: e.encryptor, Logger: logger, Mailer: mailer,
	})
}

func (e episodeReviewReturnedEnv) notificationCount(t *testing.T, ctx context.Context, userID uuid.UUID) int {
	t.Helper()
	var count int
	if err := e.pg.DB.QueryRowContext(ctx,
		`SELECT count(*) FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND notification_type = $3 AND category = 'staff' AND in_inbox`,
		e.tenantID, userID, outbox.NotificationTypeEpisodeReviewReturned).Scan(&count); err != nil {
		t.Fatalf("count notifications: %v", err)
	}
	return count
}

// The member of staff who submitted the episode is told, in the console's bell
// and by mail, and the mail carries the comment and a link to the episode in
// the console. A redelivered event files no second row and sends no second mail.
func TestDBEpisodeReviewReturnedNotificationTellsTheSubmitter(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env, submitter := newEpisodeReviewReturnedEnv(t, ctx, "OBRRET", "tenant_editor")
	mailer := &recordingMailer{}
	handler := env.handler(mailer)
	for range 2 {
		if err := handler(ctx, env.event(t)); err != nil {
			t.Fatalf("episode review returned handler: %v", err)
		}
	}

	if got := env.notificationCount(t, ctx, submitter.ID); got != 1 {
		t.Fatalf("bell rows for the submitter = %d, want 1", got)
	}
	if got := mailer.recipients(); len(got) != 1 || got[0] != "editor@aoto.example.com" {
		t.Fatalf("mailed %v, want the submitter once", got)
	}
	sent := mailer.sent[0].email
	if !strings.Contains(sent.Subject, "The First Night") {
		t.Errorf("subject = %q", sent.Subject)
	}
	for _, fragment := range []string{
		"The speech bubble on page 4 is cut off.",
		"The Lighthouse Keeper",
		// The scheme is the deployment's, so only the host and the path are fixed.
		"://admin-obrret.example.com/series/OBRRETSER001/episodes/OBRRETEP0001",
	} {
		if !strings.Contains(sent.Text, fragment) {
			t.Errorf("the mail does not carry %q:\n%s", fragment, sent.Text)
		}
	}
}

// A send that fails leaves the mail owed, so the retry sends it, and a delivery
// after that sends nothing more.
func TestDBEpisodeReviewReturnedNotificationRetriesAFailedMail(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env, submitter := newEpisodeReviewReturnedEnv(t, ctx, "OBRRTY", "tenant_editor")
	mailer := &recordingMailer{fail: errors.New("smtp unavailable")}
	handler := env.handler(mailer)
	if err := handler(ctx, env.event(t)); err == nil {
		t.Fatal("episode review returned handler succeeded with the relay down")
	}
	mailer.fail = nil
	for range 2 {
		if err := handler(ctx, env.event(t)); err != nil {
			t.Fatalf("episode review returned handler: %v", err)
		}
	}

	if got := env.notificationCount(t, ctx, submitter.ID); got != 1 {
		t.Fatalf("bell rows for the submitter = %d, want 1", got)
	}
	if got := mailer.recipients(); len(got) != 1 || got[0] != "editor@aoto.example.com" {
		t.Fatalf("mailed %v, want the submitter once", got)
	}
}

// A submitter who is no longer a member of the tenant's staff cannot open the
// episode the notice points at, so nobody is told.
func TestDBEpisodeReviewReturnedNotificationSkipsASubmitterWhoLeftTheStaff(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env, submitter := newEpisodeReviewReturnedEnv(t, ctx, "OBRLFT", "tenant_editor")
	if _, err := env.pg.DB.ExecContext(ctx, `DELETE FROM tenant_user_roles WHERE user_id = $1`, submitter.ID); err != nil {
		t.Fatalf("remove the submitter from the staff: %v", err)
	}
	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	event := env.event(t)
	if err := env.handlerLogging(mailer, logger)(ctx, event); err != nil {
		t.Fatalf("episode review returned handler: %v", err)
	}
	if got := env.notificationCount(t, ctx, submitter.ID); got != 0 {
		t.Fatalf("bell rows = %d, want none", got)
	}
	if got := mailer.recipients(); len(got) != 0 {
		t.Fatalf("mailed %v, want nobody", got)
	}
	assertDropLog(t, logs, event, env.reviewID.String(), "recipient_not_found")
}

// An episode deleted before the worker reached the notice takes its rounds with
// it, and the event is done with a warning rather than dead.
func TestDBEpisodeReviewReturnedNotificationSkipsAnEpisodeThatIsGone(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env, submitter := newEpisodeReviewReturnedEnv(t, ctx, "OBRGON", "tenant_editor")
	if _, err := env.pg.DB.ExecContext(ctx,
		`DELETE FROM episodes WHERE id = (SELECT episode_id FROM episode_reviews WHERE id = $1)`, env.reviewID); err != nil {
		t.Fatalf("delete the episode: %v", err)
	}
	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	event := env.event(t)
	if err := env.handlerLogging(mailer, logger)(ctx, event); err != nil {
		t.Fatalf("episode review returned handler: %v", err)
	}
	if got := env.notificationCount(t, ctx, submitter.ID); got != 0 {
		t.Fatalf("bell rows = %d, want none", got)
	}
	if got := mailer.recipients(); len(got) != 0 {
		t.Fatalf("mailed %v, want nobody", got)
	}
	assertDropLog(t, logs, event, env.reviewID.String(), "review_not_found")
}

// reviewStepEvent is the event of one step of the env's round.
func (e episodeReviewReturnedEnv) reviewStepEvent(t *testing.T, eventType string) dbmodels.OutboxEvent {
	t.Helper()
	event := e.event(t)
	event.EventType = eventType
	event.IdempotencyKey = outbox.EpisodeReviewIdempotencyKey(eventType, e.reviewID)
	return event
}

func (e episodeReviewReturnedEnv) decide(t *testing.T, ctx context.Context, decision, comment string) {
	t.Helper()
	if _, err := e.pg.DB.ExecContext(ctx, `
		UPDATE episode_reviews
		SET decision = NULLIF($2, ''), comment = NULLIF($3, ''),
			decided_at = CASE WHEN $2 = '' THEN NULL ELSE NOW() END,
			decided_by_user_id = CASE WHEN $2 = '' THEN NULL ELSE decided_by_user_id END
		WHERE id = $1`, e.reviewID, decision, comment); err != nil {
		t.Fatalf("set the round's decision to %q: %v", decision, err)
	}
}

// awaitDecision puts the env's round back to waiting for a decision, in a
// tenant that requires review.
func (e episodeReviewReturnedEnv) awaitDecision(t *testing.T, ctx context.Context) {
	t.Helper()
	e.decide(t, ctx, "", "")
	e.requireReview(t, ctx, true)
	if _, err := e.pg.DB.ExecContext(ctx, `
		UPDATE episode_listings SET review_state = 'in_review'
		WHERE episode_id = (SELECT episode_id FROM episode_reviews WHERE id = $1)`, e.reviewID); err != nil {
		t.Fatalf("put the episode in review: %v", err)
	}
}

func (e episodeReviewReturnedEnv) requireReview(t *testing.T, ctx context.Context, required bool) {
	t.Helper()
	if _, err := dbmodels.New(e.pg.DB).UpsertTenantEpisodeReviewRequired(ctx, dbmodels.UpsertTenantEpisodeReviewRequiredParams{
		TenantID: e.tenantID, EpisodeReviewRequired: required,
	}); err != nil {
		t.Fatalf("set whether the tenant requires review: %v", err)
	}
}

// bell is the payload of every staff row of one type, by its recipient.
func (e episodeReviewReturnedEnv) bell(t *testing.T, ctx context.Context, notificationType string) map[uuid.UUID][]map[string]any {
	t.Helper()
	rows, err := e.pg.DB.QueryContext(ctx,
		`SELECT user_id, payload FROM notifications WHERE tenant_id = $1 AND notification_type = $2 AND category = 'staff' AND in_inbox`,
		e.tenantID, notificationType)
	if err != nil {
		t.Fatalf("list notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	bell := map[uuid.UUID][]map[string]any{}
	for rows.Next() {
		var userID uuid.UUID
		var raw []byte
		if err := rows.Scan(&userID, &raw); err != nil {
			t.Fatalf("scan notification: %v", err)
		}
		var payload map[string]any
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode notification payload: %v", err)
		}
		bell[userID] = append(bell[userID], payload)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate notifications: %v", err)
	}
	return bell
}

// A round waiting for a decision is told once to every active Tenant admin but
// the one who opened it, and to nobody who cannot decide on it. The rows are
// written as the worker's own login.
func TestDBEpisodeReviewSubmittedNotificationTellsTheTenantAdmins(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name          string
		prefix        string
		submitterRole string
		unattended    bool
		wantSubmitter any
	}{
		{name: "submitted by an Editor", prefix: "OBRSED", submitterRole: "tenant_editor", wantSubmitter: "Editor"},
		{name: "submitted by a Tenant admin", prefix: "OBRSAD", submitterRole: "tenant_admin", wantSubmitter: "Editor"},
		{name: "submitted by an API key", prefix: "OBRSAK", submitterRole: "tenant_editor", unattended: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			env, submitter := newEpisodeReviewReturnedEnv(t, ctx, tc.prefix, tc.submitterRole)
			env.awaitDecision(t, ctx)
			if tc.unattended {
				if _, err := env.pg.DB.ExecContext(ctx, `UPDATE episode_reviews SET submitted_by_user_id = NULL WHERE id = $1`, env.reviewID); err != nil {
					t.Fatalf("clear the submitter: %v", err)
				}
			}
			second := env.pg.SeedTenantAdmin(t, env.tenantID, tc.prefix+"ADM2", "second@aoto.example.com", "Second")
			suspended := env.pg.SeedTenantAdmin(t, env.tenantID, tc.prefix+"ADM3", "suspended@aoto.example.com", "Suspended")
			if _, err := env.pg.DB.ExecContext(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, suspended.ID); err != nil {
				t.Fatalf("suspend the third Tenant admin: %v", err)
			}
			env.pg.SeedTenantUser(t, env.tenantID, tc.prefix+"AUD1", "auditor@aoto.example.com", "Auditor", "tenant_auditor")

			handler := outbox.NewEpisodeReviewSubmittedNotificationHandler(outbox.HandlerConfig{DB: env.pg.OpenOutboxDB(t)})
			for range 2 {
				if err := handler(ctx, env.reviewStepEvent(t, outbox.EventTypeEpisodeReviewSubmittedNotification)); err != nil {
					t.Fatalf("episode review submitted handler: %v", err)
				}
			}

			bell := env.bell(t, ctx, outbox.NotificationTypeEpisodeReviewSubmitted)
			if len(bell) != 2 || len(bell[second.ID]) != 1 {
				t.Fatalf("bell = %v, want one row for each of the two active Tenant admins", bell)
			}
			if len(bell[submitter.ID]) != 0 {
				t.Fatalf("the submitter was told: %v", bell[submitter.ID])
			}
			got := bell[second.ID][0]
			if got["episode_id"] != tc.prefix+"EP0001" || got["episode_title"] != "The First Night" ||
				got["series_id"] != tc.prefix+"SER001" || got["series_title"] != "The Lighthouse Keeper" ||
				got["submitter_name"] != tc.wantSubmitter {
				t.Fatalf("payload = %v, want the episode, its series, and submitter %v", got, tc.wantSubmitter)
			}
		})
	}
}

// A round nobody has to decide on by the time the worker reaches its event
// tells no one. Turning review off leaves the round open, and the episode may
// be published before review is turned on again.
func TestDBEpisodeReviewSubmittedNotificationSkipsARoundThatNoLongerWaits(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		prefix string
		since  func(t *testing.T, ctx context.Context, env episodeReviewReturnedEnv)
	}{
		{name: "decided", prefix: "OBRSDC", since: func(t *testing.T, ctx context.Context, env episodeReviewReturnedEnv) {
			env.decide(t, ctx, "returned", "The speech bubble on page 4 is cut off.")
		}},
		{name: "withdrawn", prefix: "OBRSWD", since: func(t *testing.T, ctx context.Context, env episodeReviewReturnedEnv) {
			if _, err := env.pg.DB.ExecContext(ctx, `DELETE FROM episode_reviews WHERE id = $1`, env.reviewID); err != nil {
				t.Fatalf("withdraw the round: %v", err)
			}
		}},
		{name: "review turned off", prefix: "OBRSOF", since: func(t *testing.T, ctx context.Context, env episodeReviewReturnedEnv) {
			env.requireReview(t, ctx, false)
		}},
		{name: "published while review was off", prefix: "OBRSPB", since: func(t *testing.T, ctx context.Context, env episodeReviewReturnedEnv) {
			if _, err := env.pg.DB.ExecContext(ctx, `
				UPDATE episode_listings SET status = 'published', published_at = NOW()
				WHERE episode_id = (SELECT episode_id FROM episode_reviews WHERE id = $1)`, env.reviewID); err != nil {
				t.Fatalf("publish the episode: %v", err)
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			env, _ := newEpisodeReviewReturnedEnv(t, ctx, tc.prefix, "tenant_editor")
			env.awaitDecision(t, ctx)
			tc.since(t, ctx, env)
			logger, logs := newDropLogger(t)
			handler := outbox.NewEpisodeReviewSubmittedNotificationHandler(outbox.HandlerConfig{DB: env.pg.OpenOutboxDB(t), Logger: logger})
			event := env.reviewStepEvent(t, outbox.EventTypeEpisodeReviewSubmittedNotification)
			if err := handler(ctx, event); err != nil {
				t.Fatalf("episode review submitted handler: %v", err)
			}
			if bell := env.bell(t, ctx, outbox.NotificationTypeEpisodeReviewSubmitted); len(bell) != 0 {
				t.Fatalf("bell = %v, want nobody told", bell)
			}
			assertDropLog(t, logs, event, env.reviewID.String(), "review_not_open")
		})
	}
}

// The submitter of an approved round is told once, and told of a comment only
// when the approval carries one.
func TestDBEpisodeReviewApprovedNotificationTellsTheSubmitter(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name        string
		prefix      string
		comment     string
		wantComment any
	}{
		{name: "with a comment", prefix: "OBRACM", comment: "Check page 2 once more.", wantComment: true},
		{name: "without a comment", prefix: "OBRANC"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			env, submitter := newEpisodeReviewReturnedEnv(t, ctx, tc.prefix, "tenant_editor")
			env.decide(t, ctx, "approved", tc.comment)
			handler := outbox.NewEpisodeReviewApprovedNotificationHandler(outbox.HandlerConfig{DB: env.pg.OpenOutboxDB(t)})
			for range 2 {
				if err := handler(ctx, env.reviewStepEvent(t, outbox.EventTypeEpisodeReviewApprovedNotification)); err != nil {
					t.Fatalf("episode review approved handler: %v", err)
				}
			}

			bell := env.bell(t, ctx, outbox.NotificationTypeEpisodeReviewApproved)
			if len(bell) != 1 || len(bell[submitter.ID]) != 1 {
				t.Fatalf("bell = %v, want one row for the submitter", bell)
			}
			if got := bell[submitter.ID][0]; got["episode_id"] != tc.prefix+"EP0001" || got["has_comment"] != tc.wantComment {
				t.Fatalf("payload = %v, want the episode and has_comment %v", got, tc.wantComment)
			}
		})
	}
}

// A submitter who left the staff cannot open the episode, so nobody is told.
func TestDBEpisodeReviewApprovedNotificationSkipsASubmitterWhoLeftTheStaff(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env, submitter := newEpisodeReviewReturnedEnv(t, ctx, "OBRALF", "tenant_editor")
	env.decide(t, ctx, "approved", "")
	if _, err := env.pg.DB.ExecContext(ctx, `DELETE FROM tenant_user_roles WHERE user_id = $1`, submitter.ID); err != nil {
		t.Fatalf("remove the submitter from the staff: %v", err)
	}
	logger, logs := newDropLogger(t)
	handler := outbox.NewEpisodeReviewApprovedNotificationHandler(outbox.HandlerConfig{DB: env.pg.OpenOutboxDB(t), Logger: logger})
	event := env.reviewStepEvent(t, outbox.EventTypeEpisodeReviewApprovedNotification)
	if err := handler(ctx, event); err != nil {
		t.Fatalf("episode review approved handler: %v", err)
	}
	if bell := env.bell(t, ctx, outbox.NotificationTypeEpisodeReviewApproved); len(bell) != 0 {
		t.Fatalf("bell = %v, want nobody told", bell)
	}
	assertDropLog(t, logs, event, env.reviewID.String(), "recipient_not_found")
}
