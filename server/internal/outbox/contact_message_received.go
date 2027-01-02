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
)

// EventTypeContactMessageReceivedEmail acknowledges a message sent through the
// contact form to the address the sender asked to be answered at, with the
// reference the form answered them with.
const EventTypeContactMessageReceivedEmail = "contact_message_received_email"

// ContactMessageReceivedEmailPayload names the stored message the mail
// acknowledges. The worker reloads it, so a message deleted before the send is
// not acknowledged after it is gone.
//
// QuotesMessage says the mail may carry the sender's own subject and text: it
// goes to the confirmed address of the account that sent the message. Any other
// address is one the sender typed and may be a stranger's, whom a mail carrying
// that text would deliver whatever the sender wrote under the tenant's name.
type ContactMessageReceivedEmailPayload struct {
	TenantID      string `json:"tenant_id"`
	MessageID     string `json:"message_id"`
	QuotesMessage bool   `json:"quotes_message,omitempty"`
}

// ContactMessageReceivedEmailIdempotencyKey is the outbox key for one message's
// acknowledgement. It names the message, so one message is acknowledged once.
func ContactMessageReceivedEmailIdempotencyKey(messageID uuid.UUID) string {
	return EventTypeContactMessageReceivedEmail + ":" + messageID.String()
}

// NewContactMessageReceivedEmailHandler mails the sender of one contact message
// the acknowledgement that it arrived.
func NewContactMessageReceivedEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("contact message received email"); err != nil {
			return err
		}
		tenantID, messageID, quotesMessage, err := contactMessageReceivedEmailPayload(event)
		if err != nil {
			return Permanent(err)
		}

		tenant, err := resolveMailTenant(ctx, queries, tenantID)
		if err != nil {
			return err
		}
		message, err := queries.GetContactMessageByIDForTenant(ctx, dbmodels.GetContactMessageByIDForTenantParams{
			TenantID: tenantID,
			ID:       messageID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, messageID.String(), "contact_message_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load contact message: %w", err)
		}

		delivery, err := tenant.withSMTPSettings(ctx, queries, cfg.Encryptor)
		if err != nil {
			return err
		}
		request := contactMessageReceivedEmailRequest(tenant, message, quotesMessage)
		return deliverEmail(ctx, cfg, delivery.settings, message.ReplyToEmail, request)
	}
}

// contactMessageReceivedEmailPayload takes the tenant from the event row and
// checks the payload agrees, as contactMessageStaffEmailIDs does.
func contactMessageReceivedEmailPayload(event dbmodels.OutboxEvent) (tenantID, messageID uuid.UUID, quotesMessage bool, err error) {
	var payload ContactMessageReceivedEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, uuid.Nil, false, fmt.Errorf("decode contact message received email payload: %w", err)
	}
	tenantID, err = eventTenant(event, payload.TenantID)
	if err != nil {
		return uuid.Nil, uuid.Nil, false, err
	}
	messageID, err = uuid.Parse(strings.TrimSpace(payload.MessageID))
	if err != nil {
		return uuid.Nil, uuid.Nil, false, errors.New("contact message received email payload has an invalid message_id")
	}
	return tenantID, messageID, payload.QuotesMessage, nil
}

// contactMessageReceivedEmailRequest fills the mail in. The body and the
// subject reach it as the empty string unless the mail quotes the message,
// which is what the template leaves the quotation out on.
func contactMessageReceivedEmailRequest(
	tenant mailTenant,
	message dbmodels.GetContactMessageByIDForTenantRow,
	quotesMessage bool,
) emailrenderer.Request {
	var body, subject string
	if quotesMessage {
		body = message.Body
		subject = contactMessageSubjectLine(message.Subject.String)
	}
	return emailrenderer.Request{
		Template: "reader_contact_message_received",
		Locale:   tenant.locale,
		Data: map[string]any{
			"body":        body,
			"received_at": message.CreatedAt.UTC().Format(time.RFC3339Nano),
			"reference":   message.Reference.String,
			"subject":     subject,
			"tenant_name": tenant.tenantName,
		},
		TimeZone: tenant.timeZone,
	}
}
