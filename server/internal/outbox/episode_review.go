package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/outboxevent"
)

// EventTypeEpisodeReviewReturnedNotification tells the member of staff who
// submitted an episode for review that a Tenant admin sent it back, with what
// to fix: a row in the console's bell, and a mail.
//
// It is drained here rather than sent by the RPC that returned the episode, so
// the decision stands whether or not a mail server answers.
const EventTypeEpisodeReviewReturnedNotification = "episode_review_returned_notification"

// The other two steps of a review, which file a row in the console's bell and
// mail nobody: a round opened, for the Tenant admins who have to decide on it,
// and a round approved, for the member of staff who submitted it.
const (
	EventTypeEpisodeReviewSubmittedNotification = "episode_review_submitted_notification"
	EventTypeEpisodeReviewApprovedNotification  = "episode_review_approved_notification"
)

// The notifications.notification_type values of the bell's rows.
const (
	NotificationTypeEpisodeReviewSubmitted = "episode_review_submitted"
	NotificationTypeEpisodeReviewApproved  = "episode_review_approved"
	NotificationTypeEpisodeReviewReturned  = "episode_review_returned"
)

// The episode_reviews.decision values the notices of a decided round are read
// by.
const (
	episodeReviewDecisionApproved = "approved"
	episodeReviewDecisionReturned = "returned"
)

// EpisodeReviewNotificationPayload is the JSON body of all three events. It
// names the round and nothing else. The worker reloads it, so the notice says
// what the round says when it drains.
type EpisodeReviewNotificationPayload struct {
	TenantID string `json:"tenant_id"`
	ReviewID string `json:"review_id"`
}

// EpisodeReviewIdempotencyKey is the outbox key for one round's notice of one
// step. A round is opened once and decided once, so its id is the whole
// identity beside the event type.
func EpisodeReviewIdempotencyKey(eventType string, reviewID uuid.UUID) string {
	return eventType + ":" + reviewID.String()
}

// QueueEpisodeReviewNotification records the notice of one step of a round on
// the querier of the step, so a step that rolls back tells nobody.
func QueueEpisodeReviewNotification(ctx context.Context, q outboxevent.Inserter, eventType string, tenantID, reviewID uuid.UUID) error {
	_, err := outboxevent.Queue(ctx, q, outboxevent.Event{
		Type:     eventType,
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Payload: EpisodeReviewNotificationPayload{
			TenantID: tenantID.String(),
			ReviewID: reviewID.String(),
		},
		IdempotencyKey: EpisodeReviewIdempotencyKey(eventType, reviewID),
	})
	return err
}

// episodeReviewNotificationBody is what the console reads back from the bell's
// row: the episode, named the way the publication notices name it, and what
// the step adds to it.
type episodeReviewNotificationBody struct {
	EpisodeID    string `json:"episode_id,omitempty"`
	EpisodeTitle string `json:"episode_title,omitempty"`
	SeriesID     string `json:"series_id,omitempty"`
	SeriesTitle  string `json:"series_title,omitempty"`
	// SubmitterName is who opened the round a submission's row is about.
	SubmitterName string `json:"submitter_name,omitempty"`
	// HasComment says that an approval carries a comment, which the episode's
	// screen shows.
	HasComment bool `json:"has_comment,omitempty"`
}

// NewEpisodeReviewSubmittedNotificationHandler files a row in the bell of every
// active Tenant admin but the one who opened the round. The rows are filed in
// one transaction and once per round and recipient, so a redelivered event
// adds none.
func NewEpisodeReviewSubmittedNotificationHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	if cfg.DB == nil {
		return episodeReviewHandlerWithoutDB(EventTypeEpisodeReviewSubmittedNotification)
	}
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		tenantID, reviewID, err := episodeReviewEventIDs(event)
		if err != nil {
			return Permanent(err)
		}
		notice, err := queries.GetSubmittedEpisodeReviewNotice(ctx, dbmodels.GetSubmittedEpisodeReviewNoticeParams{
			TenantID: tenantID,
			ID:       reviewID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			// Decided, withdrawn, or deleted with its episode since, or left
			// open by a tenant that turned review off.
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_open")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load submitted episode review: %w", err)
		}

		held, err := HoldEpisode(ctx, cfg.DB, tenantID, notice.EpisodePublicID, func(q *dbmodels.Queries) error {
			admins, err := q.ListActiveTenantAdminIDs(ctx, dbmodels.ListActiveTenantAdminIDsParams{
				TenantID:       tenantID,
				ExcludedUserID: notice.SubmittedByUserID,
			})
			if err != nil {
				return fmt.Errorf("list tenant admins: %w", err)
			}
			for _, userID := range admins {
				if err := createEpisodeReviewNotification(ctx, q, tenantID, userID, reviewID, NotificationTypeEpisodeReviewSubmitted, episodeReviewNotificationBody{
					EpisodeID:     notice.EpisodePublicID,
					EpisodeTitle:  notice.EpisodeTitle,
					SeriesID:      notice.SeriesPublicID,
					SeriesTitle:   notice.SeriesTitle,
					SubmitterName: notice.SubmitterName,
				}); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
		if !held {
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_open")
		}
		return nil
	}
}

// NewEpisodeReviewApprovedNotificationHandler files the bell's row for the
// submitter of an approved round, once per round.
func NewEpisodeReviewApprovedNotificationHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	if cfg.DB == nil {
		return episodeReviewHandlerWithoutDB(EventTypeEpisodeReviewApprovedNotification)
	}
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		tenantID, reviewID, err := episodeReviewEventIDs(event)
		if err != nil {
			return Permanent(err)
		}
		notice, err := queries.GetDecidedEpisodeReviewNotice(ctx, dbmodels.GetDecidedEpisodeReviewNoticeParams{
			TenantID: tenantID,
			ID:       reviewID,
			Decision: episodeReviewDecisionApproved,
		})
		if errors.Is(err, sql.ErrNoRows) {
			// The episode was deleted since, and its rounds with it.
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load approved episode review: %w", err)
		}
		if !notice.RecipientUserID.Valid {
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "recipient_not_found")
			return nil
		}

		held, err := HoldEpisode(ctx, cfg.DB, tenantID, notice.EpisodePublicID, func(q *dbmodels.Queries) error {
			return createEpisodeReviewNotification(ctx, q, tenantID, notice.RecipientUserID.UUID, reviewID, NotificationTypeEpisodeReviewApproved, episodeReviewNotificationBody{
				EpisodeID:    notice.EpisodePublicID,
				EpisodeTitle: notice.EpisodeTitle,
				SeriesID:     notice.SeriesPublicID,
				SeriesTitle:  notice.SeriesTitle,
				HasComment:   notice.Comment.String != "",
			})
		})
		if err != nil {
			return err
		}
		if !held {
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_found")
		}
		return nil
	}
}

// episodeReviewHandlerWithoutDB answers every event of a worker started
// without a database, which an operator restarting it with one makes
// deliverable.
func episodeReviewHandlerWithoutDB(eventType string) Handler {
	return func(context.Context, dbmodels.OutboxEvent) error {
		return Blocked(fmt.Errorf("%s handler database is not configured", eventType))
	}
}

// NewEpisodeReviewReturnedNotificationHandler files the bell's row for the
// submitter, then mails them. The row is written first and written once per
// round, so a mail that fails and is retried finds it already there, and it
// records the mail once the relay accepts it, so a redelivered event mails
// nobody twice.
func NewEpisodeReviewReturnedNotificationHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("episode review returned notification"); err != nil {
			return err
		}
		tenantID, reviewID, err := episodeReviewEventIDs(event)
		if err != nil {
			return Permanent(err)
		}

		notice, err := queries.GetDecidedEpisodeReviewNotice(ctx, dbmodels.GetDecidedEpisodeReviewNoticeParams{
			TenantID: tenantID,
			ID:       reviewID,
			Decision: episodeReviewDecisionReturned,
		})
		if errors.Is(err, sql.ErrNoRows) {
			// The episode was deleted since, and its rounds with it.
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load returned episode review: %w", err)
		}
		if !notice.RecipientUserID.Valid {
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "recipient_not_found")
			return nil
		}

		tenant, err := resolveMailTenant(ctx, queries, tenantID)
		if err != nil {
			return err
		}

		var filed dbmodels.GetStaffNotificationEmailedRow
		held, err := HoldEpisode(ctx, cfg.DB, tenantID, notice.EpisodePublicID, func(q *dbmodels.Queries) error {
			var err error
			filed, err = fileEpisodeReviewReturnedNotification(ctx, q, tenantID, reviewID, notice)
			return err
		})
		if err != nil {
			return err
		}
		if !held {
			logDroppedEvent(ctx, cfg.Logger, event, reviewID.String(), "review_not_found")
			return nil
		}
		if filed.Emailed {
			return nil
		}

		episodeURL, err := tenantAdminConsolePageURL(cfg.TenantURLScheme, tenant.tenant, "/series/"+notice.SeriesPublicID+"/episodes/"+notice.EpisodePublicID)
		if err != nil {
			return err
		}
		delivery, err := tenant.withSMTPSettings(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		if err := deliverEmail(ctx, cfg, delivery.settings, notice.RecipientEmail.String, staffEpisodeReviewReturnedEmailRequest(tenant, notice, episodeURL)); err != nil {
			return err
		}
		if err := queries.MarkNotificationEmailed(ctx, dbmodels.MarkNotificationEmailedParams{
			TenantID: tenantID,
			ID:       filed.ID,
		}); err != nil {
			return fmt.Errorf("mark episode review returned notification emailed: %w", err)
		}
		return nil
	}
}

// staffEpisodeReviewReturnedEmailRequest fills the notice in. The console
// refuses to return a round without a comment, so every notice quotes one.
func staffEpisodeReviewReturnedEmailRequest(
	tenant mailTenant,
	notice dbmodels.GetDecidedEpisodeReviewNoticeRow,
	episodeURL string,
) emailrenderer.Request {
	return emailrenderer.Request{
		Template: "staff_episode_review_returned",
		Locale:   tenant.locale,
		Data: map[string]any{
			"comment":       notice.Comment.String,
			"episode_title": notice.EpisodeTitle,
			"episode_url":   episodeURL,
			"series_title":  notice.SeriesTitle,
			"tenant_name":   tenant.tenantName,
		},
		TimeZone: tenant.timeZone,
	}
}

// fileEpisodeReviewReturnedNotification writes the bell's row and reads it
// back, with whether an earlier delivery already mailed it. Its subject is the
// round, so a submitter whose episode is sent back twice has a row for each
// return.
func fileEpisodeReviewReturnedNotification(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	reviewID uuid.UUID,
	notice dbmodels.GetDecidedEpisodeReviewNoticeRow,
) (dbmodels.GetStaffNotificationEmailedRow, error) {
	if err := createEpisodeReviewNotification(ctx, queries, tenantID, notice.RecipientUserID.UUID, reviewID, NotificationTypeEpisodeReviewReturned, episodeReviewNotificationBody{
		EpisodeID:    notice.EpisodePublicID,
		EpisodeTitle: notice.EpisodeTitle,
		SeriesID:     notice.SeriesPublicID,
		SeriesTitle:  notice.SeriesTitle,
	}); err != nil {
		return dbmodels.GetStaffNotificationEmailedRow{}, err
	}
	// The insert keeps the row an earlier delivery filed, under that
	// delivery's id.
	filed, err := queries.GetStaffNotificationEmailed(ctx, dbmodels.GetStaffNotificationEmailedParams{
		TenantID:         tenantID,
		UserID:           notice.RecipientUserID.UUID,
		NotificationType: NotificationTypeEpisodeReviewReturned,
		SubjectKey:       EpisodeReviewSubjectKey(reviewID),
	})
	if err != nil {
		return filed, fmt.Errorf("read back episode review returned notification: %w", err)
	}
	return filed, nil
}

// createEpisodeReviewNotification writes one recipient's row for one step of a
// round, or keeps the one an earlier delivery filed.
func createEpisodeReviewNotification(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID, userID, reviewID uuid.UUID,
	notificationType string,
	body episodeReviewNotificationBody,
) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return Permanent(fmt.Errorf("encode %s notification body: %w", notificationType, err))
	}
	category, err := NotificationCategoryFor(notificationType)
	if err != nil {
		return Permanent(err)
	}
	notificationID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("allocate notification id: %w", err)
	}
	if err := queries.CreateStaffNotification(ctx, dbmodels.CreateStaffNotificationParams{
		ID:               notificationID,
		TenantID:         tenantID,
		UserID:           userID,
		NotificationType: notificationType,
		SubjectKey:       EpisodeReviewSubjectKey(reviewID),
		Payload:          payload,
		Category:         category,
	}); err != nil {
		return fmt.Errorf("insert %s notification: %w", notificationType, err)
	}
	return nil
}

// episodeReviewEventIDs takes the tenant from the event row and checks the
// payload agrees, as the other staff notices do.
func episodeReviewEventIDs(event dbmodels.OutboxEvent) (uuid.UUID, uuid.UUID, error) {
	var payload EpisodeReviewNotificationPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("decode episode review payload: %w", err)
	}
	tenantID, err := eventTenant(event, payload.TenantID)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	reviewID, err := uuid.Parse(strings.TrimSpace(payload.ReviewID))
	if err != nil {
		return uuid.Nil, uuid.Nil, errors.New("episode review payload has an invalid review_id")
	}
	return tenantID, reviewID, nil
}
