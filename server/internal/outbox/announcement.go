package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/announcementaudience"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// EventTypeAnnouncementNotification puts an announcement the console posted in
// front of every user of the tenant, as a row in their notification inbox:
// listed for those whose announcements cell is on, or for all of them when the
// announcement was posted for everyone.
//
// It is drained here rather than written by CreateAnnouncement itself. The
// fan-out is a row per person, written while an operator would wait for the
// form to come back, and it grows with the tenant's readership rather than with
// what was posted.
const EventTypeAnnouncementNotification = "announcement_notification"

// EventTypeTargetedAnnouncementNotification is the same fan-out for an
// announcement with an audience, which reaches only the readers the audience
// selects when the event is handled. It is a type of its own because the
// previous release's worker handles [EventTypeAnnouncementNotification] by
// notifying every user of the tenant; a type it does not know it leaves
// pending, for a worker that reads the audience to claim.
const EventTypeTargetedAnnouncementNotification = "targeted_announcement_notification"

// NotificationTypeAnnouncementPosted is the notifications.notification_type the
// handler writes. The storefront assembles its copy from this plus the payload;
// there is no title or body column.
//
// It reaches the bell, the mail, and, for a reader who turned the push cells
// on, the device. The push cells start off.
const NotificationTypeAnnouncementPosted = "announcement_posted"

// AnnouncementDeliveryPreferred and AnnouncementDeliveryEveryone are the
// announcements.delivery values. A preferred announcement answers to each
// reader's announcements cell; one for everyone reaches every reader whatever
// that cell says, for the notice a reader must not miss on a channel that
// otherwise carries campaign news.
const (
	AnnouncementDeliveryPreferred = "preferred"
	AnnouncementDeliveryEveryone  = "everyone"
)

// AnnouncementSubjectKey is the identity one announcement's notifications
// share, so a redelivered event writes no second row for anyone.
func AnnouncementSubjectKey(announcementID uuid.UUID) string {
	return "announcement:" + announcementID.String()
}

// AnnouncementIdempotencyKey is the outbox key for one announcement's event.
// The announcement id is already unique across every tenant, so it alone
// separates two tenants posting in the same moment.
func AnnouncementIdempotencyKey(announcementID uuid.UUID) string {
	return EventTypeAnnouncementNotification + ":" + announcementID.String()
}

// TargetedAnnouncementIdempotencyKey is [AnnouncementIdempotencyKey] for the
// event of an announcement with an audience.
func TargetedAnnouncementIdempotencyKey(announcementID uuid.UUID) string {
	return EventTypeTargetedAnnouncementNotification + ":" + announcementID.String()
}

// AnnouncementPushIdempotencyKey is the outbox key for one announcement's push.
// It is the notification's own identity, so a re-run of the fan-out pushes
// nothing a second time.
func AnnouncementPushIdempotencyKey(announcementID uuid.UUID) string {
	return "push:" + NotificationTypeAnnouncementPosted + ":" + AnnouncementSubjectKey(announcementID)
}

// AnnouncementNotificationPayload is the JSON body of either event. It carries
// no copy and no audience: the title each reader is told is the one their own
// locale picks, and who the readers are is what the audience selects when the
// event is handled, so both are read then.
type AnnouncementNotificationPayload struct {
	TenantID       string `json:"tenant_id"`
	AnnouncementID string `json:"announcement_id"`
}

// AnnouncementEventQuerier is what [QueueAnnouncementNotification] writes
// through: the querier of the transaction that delivers the announcement.
type AnnouncementEventQuerier interface {
	InsertOutboxEvent(ctx context.Context, arg dbmodels.InsertOutboxEventParams) (dbmodels.OutboxEvent, error)
}

// QueueAnnouncementNotification queues the bell delivery of one announcement,
// on the querier of the write that delivers it: the console posting it for
// now, or the deliver-announcements job once its scheduled time has passed.
//
// The worker owns the fan-out: an announcement addresses every user the tenant
// has, or every one its audience selects, and an operator submitting the
// console form must not wait on a row per person. The idempotency key is
// the announcement's own identity, so a redelivered event notifies nobody a
// second time. One with an audience is queued as an event of its own type, so
// that a worker that would deliver it to everyone never claims it.
func QueueAnnouncementNotification(
	ctx context.Context,
	q AnnouncementEventQuerier,
	tenantID, announcementID uuid.UUID,
	targeted bool,
) error {
	payload, err := json.Marshal(AnnouncementNotificationPayload{
		TenantID:       tenantID.String(),
		AnnouncementID: announcementID.String(),
	})
	if err != nil {
		return fmt.Errorf("marshal announcement notification event: %w", err)
	}
	eventType, key := EventTypeAnnouncementNotification, AnnouncementIdempotencyKey(announcementID)
	if targeted {
		eventType, key = EventTypeTargetedAnnouncementNotification, TargetedAnnouncementIdempotencyKey(announcementID)
	}
	eventID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("allocate outbox event id: %w", err)
	}
	_, err = q.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             eventID,
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      eventType,
		Payload:        payload,
		IdempotencyKey: key,
		AvailableAt:    time.Now().UTC(),
	})
	// The insert is a no-op when the same key is already queued, and :one then
	// returns no rows.
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("queue announcement notification: %w", err)
	}
	return nil
}

// announcementNotificationBody is what the inbox reads back. The tenant and the
// announcement id are how the row found its recipients and neither says
// anything to the person reading it, so the title is all that is carried; the
// row links at the announcements inbox, where the body is. The title is that of
// the translation the reader's last locale picks, so each reader's row is
// written in their own language.
type announcementNotificationBody struct {
	AnnouncementTitle string `json:"announcement_title,omitempty"`
}

// AnnouncementNotificationHandlerConfig is what the worker resolves once at
// startup for the announcement handler.
type AnnouncementNotificationHandlerConfig struct {
	DB     *sql.DB
	Logger *slog.Logger
}

// announcementNotificationQuerier is the statements the handler runs, named so
// a test can drive the fan-out without a database behind it.
type announcementNotificationQuerier interface {
	GetAnnouncementDelivery(ctx context.Context, arg dbmodels.GetAnnouncementDeliveryParams) (dbmodels.GetAnnouncementDeliveryRow, error)
	ListAnnouncementRecipients(ctx context.Context, arg dbmodels.ListAnnouncementRecipientsParams) ([]dbmodels.ListAnnouncementRecipientsRow, error)
	AnnouncementHasNotifications(ctx context.Context, arg dbmodels.AnnouncementHasNotificationsParams) (bool, error)
	CreateNotificationsForRecipients(ctx context.Context, arg dbmodels.CreateNotificationsForRecipientsParams) error
	InsertOutboxEvent(ctx context.Context, arg dbmodels.InsertOutboxEventParams) (dbmodels.OutboxEvent, error)
	fanOutProgressRecorder
}

// announcementCursor is the last reader a run filed a row for, in the order
// the recipient query walks them.
type announcementCursor struct {
	UserID uuid.UUID `json:"user_id"`
}

// NewAnnouncementNotificationHandler writes one bell notification per reader a
// posted announcement addresses, and queues the mail and the push that mirror
// them. It handles both [EventTypeAnnouncementNotification] and
// [EventTypeTargetedAnnouncementNotification]: the announcement row says
// whether it has an audience, and the recipient query reads it from there.
//
// The readers are filed a page at a time, and a tenant whose readers do not
// fit in one job is filed across as many as it takes: the mail and the push are
// queued once the last page is.
func NewAnnouncementNotificationHandler(cfg AnnouncementNotificationHandlerConfig) Handler {
	if cfg.DB == nil {
		// Reported per event rather than at registration, and as [Blocked]
		// rather than [Permanent]: an operator restarting the worker with a
		// database makes a pending event deliverable again, and it waits for that
		// without spending its budget.
		return func(context.Context, dbmodels.OutboxEvent) error {
			return Blocked(errors.New("announcement notification handler database is not configured"))
		}
	}
	return announcementNotificationHandler(cfg, dbmodels.New(cfg.DB), defaultFanOutPaging)
}

func announcementNotificationHandler(
	cfg AnnouncementNotificationHandlerConfig,
	queries announcementNotificationQuerier,
	paging fanOutPaging,
) Handler {
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		var payload AnnouncementNotificationPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode announcement notification payload: %w", err))
		}
		tenantID, err := announcementTenantID(event, payload.TenantID)
		if err != nil {
			return Permanent(err)
		}
		announcementID, err := uuid.Parse(strings.TrimSpace(payload.AnnouncementID))
		if err != nil {
			return Permanent(fmt.Errorf("announcement notification payload announcement_id is invalid: %w", err))
		}
		announcement, err := queries.GetAnnouncementDelivery(ctx, dbmodels.GetAnnouncementDeliveryParams{
			TenantID:       tenantID,
			AnnouncementID: announcementID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			// An announcement that is not there has nobody to be told about
			// it, and a retry would find the same nothing.
			logAnnouncement(ctx, cfg.Logger, "announcement to notify about is gone", event,
				"announcement_id", announcementID.String())
			return nil
		}
		if err != nil {
			return fmt.Errorf("get announcement delivery: %w", err)
		}
		// A delivery or an audience this release does not know is one a newer
		// release wrote while the two run side by side, so the event is left for
		// that release's worker rather than ended here.
		category, err := announcementCategory(announcement.Delivery)
		if err != nil {
			return Unrecognized(err)
		}
		// The recipient query evaluates the stored audience itself, and selects
		// nobody for one it cannot read. Refusing it here instead makes an
		// audience no worker can deliver a dead event someone sees, rather than
		// an announcement that completed having told nobody.
		var audience []byte
		if announcement.Audience != nil {
			audience = *announcement.Audience
		}
		if _, _, err := announcementaudience.Decode(audience); err != nil {
			if errors.Is(err, announcementaudience.ErrNewerShape) {
				return Unrecognized(err)
			}
			return Permanent(err)
		}
		file := func(recipients []dbmodels.ListAnnouncementRecipientsRow) error {
			userIDs := make([]uuid.UUID, len(recipients))
			payloads := make([]string, len(recipients))
			for i, recipient := range recipients {
				body, encodeErr := json.Marshal(announcementNotificationBody{
					AnnouncementTitle: strings.TrimSpace(recipient.Title),
				})
				if encodeErr != nil {
					return Permanent(fmt.Errorf("encode announcement notification body: %w", encodeErr))
				}
				userIDs[i], payloads[i] = recipient.UserID, string(body)
			}
			// A recipient who already has this announcement's row, which is what
			// a redelivered event or a page filed again looks like, is a no-op
			// rather than an error.
			if err := queries.CreateNotificationsForRecipients(ctx, dbmodels.CreateNotificationsForRecipientsParams{
				TenantID:         tenantID,
				NotificationType: NotificationTypeAnnouncementPosted,
				SubjectKey:       AnnouncementSubjectKey(announcementID),
				Category:         category,
				UserIds:          userIDs,
				Payloads:         payloads,
			}); err != nil {
				return fmt.Errorf("insert announcement notifications: %w", err)
			}
			return nil
		}

		var cursor announcementCursor
		if err := parseFanOutCursor(event, &cursor); err != nil {
			return Permanent(err)
		}
		// Readers this run filed, not counting those an earlier run of the
		// event did.
		notified := 0
		for first := true; ; first = false {
			if !first && !paging.hasRoomForPage(ctx) {
				return ErrResume
			}
			recipients, listErr := queries.ListAnnouncementRecipients(ctx, dbmodels.ListAnnouncementRecipientsParams{
				AnnouncementID: announcementID,
				TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
				AfterUserID:    cursor.UserID,
				Limit:          paging.pageSize,
			})
			if listErr != nil {
				return fmt.Errorf("list announcement recipients: %w", listErr)
			}
			if len(recipients) > 0 {
				if err := file(recipients); err != nil {
					return err
				}
			}
			notified += len(recipients)
			if int32(len(recipients)) < paging.pageSize {
				break
			}
			cursor.UserID = recipients[len(recipients)-1].UserID
			if err := recordFanOutProgress(ctx, queries, event, cursor); err != nil {
				return err
			}
		}
		if notified == 0 {
			// A retry evaluates the audience again, and a reader an earlier
			// attempt wrote a row for may no longer meet it; a run resumed
			// after a page that ended on the last reader finds nobody past it.
			// The mail and the push read the rows that were written, so both
			// are still owed.
			written, err := queries.AnnouncementHasNotifications(ctx, dbmodels.AnnouncementHasNotificationsParams{
				TenantID:   tenantID,
				SubjectKey: AnnouncementSubjectKey(announcementID),
			})
			if err != nil {
				return fmt.Errorf("check announcement notifications: %w", err)
			}
			if !written {
				// A tenant with no users, or an audience nobody meets, still has
				// the announcement on its own list. Completing is the honest
				// answer: a retry would find the same empty readership, and a
				// reader who comes to meet the audience later is not sent it.
				logAnnouncement(ctx, cfg.Logger, "no readers to notify about an announcement", event,
					"announcement_id", announcementID.String())
				return nil
			}
		}
		if err := enqueueAnnouncementPush(ctx, queries, tenantID, announcementID); err != nil {
			return err
		}
		return queueNotificationEmail(ctx, queries, tenantID, NotificationTypeAnnouncementPosted, AnnouncementSubjectKey(announcementID))
	}
}

// enqueueAnnouncementPush schedules the push for the notification rows above,
// on the querier that wrote them. The handler resolves each reader's title
// from their own row when it drains the event. The idempotency key is the
// notification's own identity, so a re-run pushes nothing a second time.
func enqueueAnnouncementPush(ctx context.Context, q announcementNotificationQuerier, tenantID, announcementID uuid.UUID) error {
	payload, err := json.Marshal(MemberPushNotificationPayload{
		TenantID:         tenantID.String(),
		NotificationType: NotificationTypeAnnouncementPosted,
		SubjectKey:       AnnouncementSubjectKey(announcementID),
		AnnouncementID:   announcementID.String(),
	})
	if err != nil {
		return fmt.Errorf("encode announcement push payload: %w", err)
	}
	eventID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("allocate outbox event id: %w", err)
	}
	_, err = q.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             eventID,
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      EventTypeAnnouncementPushNotification,
		Payload:        payload,
		IdempotencyKey: AnnouncementPushIdempotencyKey(announcementID),
		AvailableAt:    time.Now().UTC(),
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("insert announcement push outbox event: %w", err)
	}
	return nil
}

// announcementPushTitle is the title on one recipient's notification row, the
// translation their own locale picked when the row was written.
func announcementPushTitle(payload json.RawMessage) (string, error) {
	var body announcementNotificationBody
	if err := json.Unmarshal(payload, &body); err != nil {
		return "", err
	}
	return strings.TrimSpace(body.AnnouncementTitle), nil
}

// announcementCategory files an announcement's rows by its delivery. One for
// everyone is filed under a category no inbox or email cell governs, so its
// row is listed in every inbox and mailed to every confirmed address. Its
// push still answers to the announcement push cells.
func announcementCategory(delivery string) (string, error) {
	switch delivery {
	case AnnouncementDeliveryPreferred:
		return NotificationCategoryFor(NotificationTypeAnnouncementPosted)
	case AnnouncementDeliveryEveryone:
		return NotificationCategoryFor(NotificationTypeAnnouncementPosted, NotificationCategoryEveryone)
	default:
		return "", fmt.Errorf("announcement delivery %q is not one the fan-out knows", delivery)
	}
}

// announcementTenantID takes the tenant from the event row and checks the
// payload agrees. The table already enforces the pair, so a disagreement is a
// row written around the producer.
func announcementTenantID(event dbmodels.OutboxEvent, payloadTenantID string) (uuid.UUID, error) {
	if !event.TenantID.Valid {
		return uuid.Nil, errors.New("announcement notification event carries no tenant")
	}
	parsed, err := uuid.Parse(strings.TrimSpace(payloadTenantID))
	if err != nil {
		return uuid.Nil, fmt.Errorf("announcement notification payload tenant_id is invalid: %w", err)
	}
	if parsed != event.TenantID.UUID {
		return uuid.Nil, errors.New("announcement notification payload tenant_id does not match the event")
	}
	return event.TenantID.UUID, nil
}

func logAnnouncement(ctx context.Context, logger *slog.Logger, message string, event dbmodels.OutboxEvent, attrs ...any) {
	if logger == nil {
		return
	}
	logger.InfoContext(ctx, message, append([]any{
		"event_id", event.ID,
		"event_type", event.EventType,
		"idempotency_key", event.IdempotencyKey,
	}, attrs...)...)
}
