package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailrelay"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantorigin"
)

// EventTypeNotificationEmail mails one reader notification to each of its
// recipients whose email cell for the row's category is on.
//
// Like a push, a mail never exists without its `notifications` row: the fan-out
// that writes the rows queues this event beside them, on the same querier, and
// the recipients are resolved from the rows when it drains. One event per
// notification, not per reader, for the same reason the push has one.
const EventTypeNotificationEmail = "notification_email"

// EventTypeDataExportReadyEmail is EventTypeNotificationEmail for a reader's
// ready archive, drained by the same handler. The previous release's handler
// gives up on a notification_email whose type it has no mail for, so a mail
// queued that way during an upgrade would be lost when one of its workers
// claimed it; under a type of its own, such a worker leaves it pending for a
// worker of this release instead.
const EventTypeDataExportReadyEmail = "data_export_ready_email"

// notificationSettingsPath is the storefront page a reader changes which
// notifications reach them on, linked from every notification mail.
const notificationSettingsPath = "/settings/notifications"

// unsubscribePath is the storefront route a notification mail's
// List-Unsubscribe names, with the token that says whose email cell it turns
// off. A mail client posts List-Unsubscribe=One-Click to it, which the route
// hands to NotificationService.UnsubscribeNotificationEmail.
const unsubscribePath = "/api/v1/unsubscribe"

// emailCellCategories are the categories a reader's notification settings
// keep an email cell for, which a mail's unsubscribe URL turns off. A row of
// any other category is mailed whatever the reader's settings say, so its mail
// offers no way out.
var emailCellCategories = map[NotificationCategory]bool{
	NotificationCategoryFollowedEpisodes: true,
	NotificationCategoryFollowedCreators: true,
	NotificationCategoryComments:         true,
	NotificationCategoryAnnouncements:    true,
}

// EmailUnsubscribeSigner signs the token of a notification mail's unsubscribe
// URL, as [auth.TokenManager] does.
type EmailUnsubscribeSigner interface {
	IssueEmailUnsubscribeToken(subjectPublicID, tenantID, category string, now time.Time) (string, time.Time, error)
}

// announcementsPath is where a mailed announcement takes the reader: the inbox,
// as the bell's row does, because the row names no announcement of its own.
const announcementsPath = "/announcements"

// NotificationEmailPayload names the notification whose rows the mail goes to.
type NotificationEmailPayload struct {
	TenantID         string `json:"tenant_id"`
	NotificationType string `json:"notification_type"`
	SubjectKey       string `json:"subject_key"`
}

// NotificationEmailIdempotencyKey is the outbox key for one notification's
// mail. It is the notification's own identity, so a fan-out that runs again
// over the same subject queues no second mail. The tenant is part of it
// because a subject key is unique only within its tenant.
func NotificationEmailIdempotencyKey(tenantID uuid.UUID, notificationType, subjectKey string) string {
	return notificationEmailIdempotencyKey(EventTypeNotificationEmail, tenantID, notificationType, subjectKey)
}

func notificationEmailIdempotencyKey(eventType string, tenantID uuid.UUID, notificationType, subjectKey string) string {
	return eventType + ":" + tenantID.String() + ":" + notificationType + ":" + subjectKey
}

// notificationEmailQueuer is the insert [queueNotificationEmail] runs.
type notificationEmailQueuer interface {
	InsertOutboxEvent(ctx context.Context, arg dbmodels.InsertOutboxEventParams) (dbmodels.OutboxEvent, error)
}

// queueNotificationEmail schedules the mail for the notification rows a
// fan-out wrote, on the querier that wrote them.
func queueNotificationEmail(ctx context.Context, q notificationEmailQueuer, tenantID uuid.UUID, notificationType, subjectKey string) error {
	return queueNotificationEmailAs(ctx, q, EventTypeNotificationEmail, tenantID, notificationType, subjectKey)
}

// queueNotificationEmailAs is queueNotificationEmail under eventType, one of
// the event types the notification email handler drains.
func queueNotificationEmailAs(ctx context.Context, q notificationEmailQueuer, eventType string, tenantID uuid.UUID, notificationType, subjectKey string) error {
	payload, err := json.Marshal(NotificationEmailPayload{
		TenantID:         tenantID.String(),
		NotificationType: notificationType,
		SubjectKey:       subjectKey,
	})
	if err != nil {
		return fmt.Errorf("encode notification email payload: %w", err)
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
		IdempotencyKey: notificationEmailIdempotencyKey(eventType, tenantID, notificationType, subjectKey),
		AvailableAt:    time.Now().UTC(),
	})
	// The insert is a no-op when the same key is already queued, and :one then
	// returns no rows.
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("queue notification email: %w", err)
	}
	return nil
}

// notificationEmailLinks are the storefront links every notification mail
// carries: the one its button opens, the reader's notification settings, and
// the URL that turns the mail off.
type notificationEmailLinks struct {
	scheme   tenantorigin.Scheme
	tenant   dbmodels.Tenant
	settings string
	signer   EmailUnsubscribeSigner
	now      time.Time
}

// unsubscribe answers the mail's List-Unsubscribe for row's reader: the URL
// that turns off the email cell row's mail answers to, which a mail client
// posts to in one click. A row whose category has no email cell is a fault
// in the composer that asked.
func (l notificationEmailLinks) unsubscribe(row dbmodels.ListNotificationEmailRecipientsRow) (string, error) {
	if !emailCellCategories[NotificationCategory(row.Category)] {
		return "", Permanent(fmt.Errorf("notification category %q has no email cell to unsubscribe from", row.Category))
	}
	token, _, err := l.signer.IssueEmailUnsubscribeToken(row.UserPublicID, l.tenant.ID.String(), row.Category, l.now)
	if err != nil {
		return "", Permanent(fmt.Errorf("sign unsubscribe token: %w", err))
	}
	link, err := tenantSiteTokenURL(l.scheme, l.tenant, unsubscribePath, token)
	if err != nil {
		return "", fmt.Errorf("build unsubscribe url: %w", err)
	}
	return link, nil
}

func (l notificationEmailLinks) site(path string) (string, error) {
	link, err := tenantSiteURL(l.scheme, l.tenant, path)
	if err != nil {
		return "", fmt.Errorf("build %s url: %w", path, err)
	}
	return link, nil
}

// notificationEmail is one recipient's mail as its type words it.
type notificationEmail struct {
	template string
	data     map[string]any
	// unsubscribe is where the email cell that would have kept the mail out
	// is turned off, sent as the mail's List-Unsubscribe so a mail client can
	// offer the way out beside the sender. Empty for a mail no setting keeps
	// out, which names no way out it does not have.
	unsubscribe string
}

// notificationEmailComposer words one recipient's mail from their row.
type notificationEmailComposer func(row dbmodels.ListNotificationEmailRecipientsRow, links notificationEmailLinks) (notificationEmail, error)

// notificationEmailTemplates words the mail of each notification type that is
// mailed, from the row's payload. A type missing here is never mailed, the way
// a type missing from the push allowlist is never pushed.
var notificationEmailTemplates = map[string]notificationEmailComposer{
	NotificationTypeEpisodePublished:   episodePublishedEmail,
	NotificationTypeAnnouncementPosted: announcementPostedEmail,
	NotificationTypeCommentApproved:    commentApprovedEmail,
	NotificationTypeDataExportReady:    dataExportReadyEmail,
}

func episodePublishedEmail(row dbmodels.ListNotificationEmailRecipientsRow, links notificationEmailLinks) (notificationEmail, error) {
	var body EpisodePublishedNotificationBody
	if err := json.Unmarshal(row.Payload, &body); err != nil {
		return notificationEmail{}, Permanent(fmt.Errorf("decode episode published notification: %w", err))
	}
	episodeURL, err := links.site(episodePath(body.SeriesID, body.EpisodeID))
	if err != nil {
		return notificationEmail{}, err
	}
	unsubscribe, err := links.unsubscribe(row)
	if err != nil {
		return notificationEmail{}, err
	}
	return notificationEmail{
		template: "reader_episode_published",
		data: map[string]any{
			"episode_title": body.EpisodeTitle,
			"episode_url":   episodeURL,
			"series_title":  body.SeriesTitle,
			"settings_url":  links.settings,
		},
		unsubscribe: unsubscribe,
	}, nil
}

// announcementPostedEmail says when the announcement was sent to every reader,
// and links no settings then, because they could not have kept it out.
func announcementPostedEmail(row dbmodels.ListNotificationEmailRecipientsRow, links notificationEmailLinks) (notificationEmail, error) {
	var body announcementNotificationBody
	if err := json.Unmarshal(row.Payload, &body); err != nil {
		return notificationEmail{}, Permanent(fmt.Errorf("decode announcement notification: %w", err))
	}
	announcementsURL, err := links.site(announcementsPath)
	if err != nil {
		return notificationEmail{}, err
	}
	everyone := row.Category == string(NotificationCategoryEveryone)
	email := notificationEmail{
		template: "reader_announcement_posted",
		data: map[string]any{
			"announcement_title": body.AnnouncementTitle,
			"announcements_url":  announcementsURL,
			"sent_to_everyone":   everyone,
		},
	}
	if !everyone {
		unsubscribe, err := links.unsubscribe(row)
		if err != nil {
			return notificationEmail{}, err
		}
		email.data["settings_url"] = links.settings
		email.unsubscribe = unsubscribe
	}
	return email, nil
}

func commentApprovedEmail(row dbmodels.ListNotificationEmailRecipientsRow, links notificationEmailLinks) (notificationEmail, error) {
	var body commentAuthorNotificationBody
	if err := json.Unmarshal(row.Payload, &body); err != nil {
		return notificationEmail{}, Permanent(fmt.Errorf("decode comment approved notification: %w", err))
	}
	episodeURL, err := links.site(episodePath(body.SeriesID, body.EpisodeID))
	if err != nil {
		return notificationEmail{}, err
	}
	unsubscribe, err := links.unsubscribe(row)
	if err != nil {
		return notificationEmail{}, err
	}
	return notificationEmail{
		template: "reader_comment_approved",
		data: map[string]any{
			"episode_title": body.EpisodeTitle,
			"episode_url":   episodeURL,
			"series_title":  body.SeriesTitle,
			"settings_url":  links.settings,
		},
		unsubscribe: unsubscribe,
	}, nil
}

// accountSettingsPath is the storefront page a reader asks for their archive
// on and downloads it from.
const accountSettingsPath = "/settings"

// dataExportReadyEmail links the account settings, where the archive is
// downloaded, and links no notification settings: none of them could have
// kept it out.
func dataExportReadyEmail(row dbmodels.ListNotificationEmailRecipientsRow, links notificationEmailLinks) (notificationEmail, error) {
	var body dataExportNotificationBody
	if err := json.Unmarshal(row.Payload, &body); err != nil {
		return notificationEmail{}, Permanent(fmt.Errorf("decode data export notification: %w", err))
	}
	if body.ExpiresAt == "" {
		return notificationEmail{}, Permanent(errors.New("data export notification names no expiry"))
	}
	settingsURL, err := links.site(accountSettingsPath)
	if err != nil {
		return notificationEmail{}, err
	}
	return notificationEmail{
		template: "reader_data_export_ready",
		data: map[string]any{
			"expires_at":   body.ExpiresAt,
			"settings_url": settingsURL,
		},
	}, nil
}

// episodePath is the viewer of one episode, where the bell's row for it links.
func episodePath(seriesPublicID, episodePublicID string) string {
	return "/series/" + seriesPublicID + "/episodes/" + episodePublicID
}

// notificationEmailQuerier is the statements the handler runs, named so a test
// can drive the send loop without a database behind it.
type notificationEmailQuerier interface {
	CreateNotificationEmailDelivery(ctx context.Context, arg dbmodels.CreateNotificationEmailDeliveryParams) (time.Time, error)
	GetEnabledPlatformMailEventProvider(ctx context.Context) (string, error)
	GetEnabledTenantMailEventProvider(ctx context.Context, tenantID uuid.UUID) (string, error)
	ListNotificationEmailRecipients(ctx context.Context, arg dbmodels.ListNotificationEmailRecipientsParams) ([]dbmodels.ListNotificationEmailRecipientsRow, error)
	MarkNotificationEmailed(ctx context.Context, arg dbmodels.MarkNotificationEmailedParams) error
	MarkUserEmailUndeliverable(ctx context.Context, arg dbmodels.MarkUserEmailUndeliverableParams) error
	RecordOutboxEventProgress(ctx context.Context, arg dbmodels.RecordOutboxEventProgressParams) (int64, error)
}

// notificationEmailPaging is how the handler walks a notification's recipients
// within the time one outbox job is given.
type notificationEmailPaging struct {
	pageSize int32
	// sendTimeout bounds one mail, so the handler knows whether the job has
	// time for the next one.
	sendTimeout time.Duration
	// reserve is the time the run needs besides its sends: recording the
	// cursor, and the worker's own write once the run returns.
	reserve time.Duration
}

// The send timeout and the reserve together stay well inside the job's
// timeout, so a run whose first mail took as long as a mail may still has room
// for the next.
var defaultNotificationEmailPaging = notificationEmailPaging{
	pageSize:    100,
	sendTimeout: 10 * time.Second,
	reserve:     5 * time.Second,
}

// NewNotificationEmailHandler mails one reader notification to every
// recipient whose email cell for it is on, from the tenant's SMTP settings and
// in the tenant's language, as every mail to a reader is.
func NewNotificationEmailHandler(cfg EmailHandlerConfig) Handler {
	queries := dbmodels.New(cfg.DB)
	resolve := func(ctx context.Context, tenantID uuid.UUID) (tenantDelivery, error) {
		return resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
	}
	return newNotificationEmailHandler(cfg, queries, resolve, defaultNotificationEmailPaging)
}

func newNotificationEmailHandler(
	cfg EmailHandlerConfig,
	queries notificationEmailQuerier,
	resolve func(ctx context.Context, tenantID uuid.UUID) (tenantDelivery, error),
	paging notificationEmailPaging,
) Handler {
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.require("notification email"); err != nil {
			return err
		}
		if cfg.Unsubscribe == nil {
			return Blocked(errors.New("notification email unsubscribe signer is not configured"))
		}
		var payload NotificationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode notification email payload: %w", err))
		}
		tenantID, err := eventTenant(event, payload.TenantID)
		if err != nil {
			return err
		}
		notificationType := strings.TrimSpace(payload.NotificationType)
		subjectKey := strings.TrimSpace(payload.SubjectKey)
		if notificationType == "" || subjectKey == "" {
			return Permanent(errors.New("notification email payload names no notification"))
		}
		compose, ok := notificationEmailTemplates[notificationType]
		if !ok {
			return Permanent(fmt.Errorf("notification type %q is not mailed", notificationType))
		}

		delivery, err := resolve(ctx, tenantID)
		if err != nil {
			return err
		}
		settingsURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, notificationSettingsPath)
		if err != nil {
			return fmt.Errorf("build notification settings url: %w", err)
		}
		links := notificationEmailLinks{scheme: cfg.TenantURLScheme, tenant: delivery.tenant, settings: settingsURL, signer: cfg.Unsubscribe, now: time.Now()}
		references, err := mailReferences(ctx, queries, cfg.MailEvents, tenantID, delivery.settings.Platform)
		if err != nil {
			return err
		}

		cursor, err := parseNotificationEmailCursor(event.ProgressCursor)
		if err != nil {
			return Permanent(err)
		}
		record := func(cursor *notificationEmailCursor) error {
			progress := sql.NullString{}
			if cursor != nil {
				encoded, err := json.Marshal(cursor)
				if err != nil {
					return fmt.Errorf("encode notification email progress: %w", err)
				}
				progress = sql.NullString{String: string(encoded), Valid: true}
			}
			recorded, err := queries.RecordOutboxEventProgress(ctx, dbmodels.RecordOutboxEventProgressParams{
				ID:             event.ID,
				ProgressCursor: progress,
			})
			if err != nil {
				return fmt.Errorf("record notification email progress: %w", err)
			}
			if recorded == 0 {
				return errors.New("record notification email progress: the event is no longer claimed by this run")
			}
			return nil
		}

		// A mailed row is marked, so a retry mails nobody twice; the cursor only
		// keeps a run from asking again about a recipient it failed, and says
		// whether any run of this pass failed one. A pass that failed somebody
		// ends by starting the cursor over and failing, so the retry walks every
		// recipient again and mails the ones still owed.
		//
		// A recipient the relay refused is the relay's answer about that
		// mailbox, so it counts as the relay working: a mailbox refused for good
		// is passed over without failing the pass, and one refused for now is
		// failed like any other mail and asked about again on the retry. An
		// address that is not one is passed over the same way, before the relay
		// is asked about it at all. An address passed over is recorded on the
		// reader as one that does not take mail, so no later notification is
		// mailed to it until the reader proves it again.
		var failures []error
		attempted, sent, refused := 0, 0, 0
		// Every mail of the run so far failed without the relay answering for
		// a recipient, which is what a relay that is down looks like. The
		// recorded cursor is left where the run found it, so the retry asks
		// about the same recipients again.
		outage := func() error {
			return fmt.Errorf("send notification email to all %d recipients failed: %w",
				attempted, errors.Join(failures...))
		}
		relayDown := func() bool { return sent == 0 && refused == 0 && len(failures) > 0 }
		for {
			recipients, err := queries.ListNotificationEmailRecipients(ctx, dbmodels.ListNotificationEmailRecipientsParams{
				TenantID:         tenantID,
				NotificationType: notificationType,
				SubjectKey:       subjectKey,
				AfterUserID:      cursor.UserID,
				PageSize:         paging.pageSize,
			})
			if err != nil {
				return fmt.Errorf("list notification email recipients: %w", err)
			}
			for _, recipient := range recipients {
				if attempted > 0 && !notificationEmailHasRoom(ctx, paging) {
					if relayDown() {
						return outage()
					}
					if err := record(&cursor); err != nil {
						return err
					}
					return ErrResume
				}
				attempted++
				sentAt, err := sendNotificationEmail(ctx, cfg, queries, delivery, references, links, compose, recipient, paging.sendTimeout)
				if _, isRefusal := errors.AsType[*internalsmtp.RecipientRefusedError](err); isRefusal {
					refused++
				}
				switch {
				case IsUndeliverable(err):
					if cfg.Logger != nil {
						cfg.Logger.WarnContext(ctx, "notification email recipient refused",
							"event_id", event.ID,
							"user_id", recipient.UserID,
							"error", err,
						)
					}
					if err := queries.MarkUserEmailUndeliverable(ctx, dbmodels.MarkUserEmailUndeliverableParams{
						TenantID: tenantID,
						ID:       recipient.UserID,
						Email:    recipient.Email,
						SentAt:   sql.NullTime{Time: sentAt, Valid: true},
					}); err != nil {
						return fmt.Errorf("mark notification email recipient undeliverable: %w", err)
					}
				case IsPermanent(err):
					return err
				case err != nil:
					failures = append(failures, fmt.Errorf("mail %s: %w", recipient.UserID, err))
					cursor.Failed = true
				default:
					if err := queries.MarkNotificationEmailed(ctx, dbmodels.MarkNotificationEmailedParams{
						TenantID: tenantID,
						ID:       recipient.NotificationID,
					}); err != nil {
						return fmt.Errorf("mark notification emailed: %w", err)
					}
					sent++
				}
				cursor.UserID = recipient.UserID
			}
			if relayDown() {
				return outage()
			}
			if int32(len(recipients)) < paging.pageSize {
				break
			}
		}
		if !cursor.Failed {
			return nil
		}
		if err := record(nil); err != nil {
			return err
		}
		if len(failures) == 0 {
			return errors.New("notification email failed to reach some recipients in an earlier run")
		}
		return fmt.Errorf("notification email reached %d recipients and failed %d: %w",
			sent, len(failures), errors.Join(failures...))
	}
}

// mailReferences answers what puts a mail's Message-ID where the provider
// behind the relay gives it back in a report of a bounce or a complaint, for
// the relay the tenant's mail goes out through. A relay with no provider set up
// needs nothing beside the Message-ID.
func mailReferences(ctx context.Context, queries notificationEmailQuerier, registry *mailevent.Registry, tenantID uuid.UUID, platform bool) (func(messageID string) []internalsmtp.Header, error) {
	none := func(string) []internalsmtp.Header { return nil }
	if registry == nil {
		return none, nil
	}
	var id string
	var err error
	if platform {
		id, err = queries.GetEnabledPlatformMailEventProvider(ctx)
	} else {
		id, err = queries.GetEnabledTenantMailEventProvider(ctx, tenantID)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return none, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get the relay's mail event provider: %w", err)
	}
	provider, ok := registry.Lookup(id)
	if !ok {
		return none, nil
	}
	return provider.ReferenceHeaders, nil
}

// sendNotificationEmail mails one recipient their row, within the time one
// send is given, and answers when the attempt began. The attempt is recorded
// under the mail's Message-ID before the relay sees it: the relay's provider may
// report a bounce before the relay has answered, and the report names the mail
// by that id.
func sendNotificationEmail(
	ctx context.Context,
	cfg EmailHandlerConfig,
	queries notificationEmailQuerier,
	delivery tenantDelivery,
	references func(messageID string) []internalsmtp.Header,
	links notificationEmailLinks,
	compose notificationEmailComposer,
	recipient dbmodels.ListNotificationEmailRecipientsRow,
	timeout time.Duration,
) (time.Time, error) {
	email, err := compose(recipient, links)
	if err != nil {
		return time.Time{}, err
	}
	messageID, err := newTenantMessageID(delivery.tenant)
	if err != nil {
		return time.Time{}, err
	}
	deliveryID, err := uuid.NewV7()
	if err != nil {
		return time.Time{}, fmt.Errorf("allocate notification email delivery id: %w", err)
	}
	relay := mailrelay.Tenant
	if delivery.settings.Platform {
		relay = mailrelay.Platform
	}
	sendCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	sentAt, err := queries.CreateNotificationEmailDelivery(sendCtx, dbmodels.CreateNotificationEmailDeliveryParams{
		ID:        deliveryID,
		TenantID:  delivery.tenant.ID,
		UserID:    recipient.UserID,
		MessageID: messageID,
		Relay:     relay,
		Email:     recipient.Email,
	})
	if err != nil {
		return time.Time{}, fmt.Errorf("record notification email delivery: %w", err)
	}
	return sentAt, deliverEmailWithHeaders(sendCtx, cfg, delivery.settings, recipient.Email, notificationEmailRequest(delivery, email),
		mailHeaders{
			MessageID:           messageID,
			ListUnsubscribe:     email.unsubscribe,
			ListUnsubscribePost: email.unsubscribe != "",
			Extra:               references(messageID),
		})
}

// notificationEmailRequest brands one recipient's mail with the tenant it is
// from.
func notificationEmailRequest(delivery tenantDelivery, email notificationEmail) emailrenderer.Request {
	email.data["tenant_name"] = delivery.tenantName
	return emailrenderer.Request{
		Template: email.template,
		Locale:   delivery.locale,
		Data:     email.data,
		TimeZone: delivery.timeZone,
	}
}

// notificationEmailCursor is the last recipient a run asked about, and whether
// a run of the current pass failed to mail anybody.
type notificationEmailCursor struct {
	UserID uuid.UUID `json:"user_id"`
	Failed bool      `json:"failed,omitempty"`
}

// parseNotificationEmailCursor reads the recorded cursor; an event with none
// starts before every recipient.
func parseNotificationEmailCursor(recorded sql.NullString) (notificationEmailCursor, error) {
	var cursor notificationEmailCursor
	if !recorded.Valid {
		return cursor, nil
	}
	if err := json.Unmarshal([]byte(recorded.String), &cursor); err != nil {
		return cursor, fmt.Errorf("decode notification email progress cursor: %w", err)
	}
	return cursor, nil
}

// notificationEmailHasRoom reports whether the job has time for one more mail
// at its slowest. A run always sends its first mail, so every run moves on.
func notificationEmailHasRoom(ctx context.Context, paging notificationEmailPaging) bool {
	deadline, ok := ctx.Deadline()
	return !ok || time.Until(deadline) >= paging.sendTimeout+paging.reserve
}
