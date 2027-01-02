package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

func (e contactMessageEnv) receivedEvent(t *testing.T, quotesMessage bool) dbmodels.OutboxEvent {
	t.Helper()

	payload, err := json.Marshal(outbox.ContactMessageReceivedEmailPayload{
		TenantID:      e.tenantID.String(),
		MessageID:     e.messageID.String(),
		QuotesMessage: quotesMessage,
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: e.tenantID, Valid: true},
		EventType:      outbox.EventTypeContactMessageReceivedEmail,
		Payload:        payload,
		IdempotencyKey: outbox.ContactMessageReceivedEmailIdempotencyKey(e.messageID),
	}
}

func (e contactMessageEnv) receivedHandler(mailer internalsmtp.RenderedSender) outbox.Handler {
	return outbox.NewContactMessageReceivedEmailHandler(outbox.HandlerConfig{
		DB: e.pg.DB, Encryptor: e.encryptor, Mailer: mailer,
	})
}

// The acknowledgement carries the sender's own words only where the event says
// the address is theirs: any other may be a stranger's, and the mail would
// deliver to them whatever somebody typed into the form.
func TestDBContactMessageReceivedEmailQuotesTheMessageOnlyWhereItMay(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXRC001", "aoto.example.test", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTRCV01",
		Reference:    sql.NullString{String: "7K3MA-9QXTB", Valid: true},
		ReplyToEmail: "reader@example.test",
		Subject:      sql.NullString{String: "Wrong date\r\nof  birth", Valid: true},
		Body:         "The date of birth on my account is wrong.\nCould you correct it?",
	})
	setTenantDefaultLocale(t, env.pg, env.tenantID, "en")
	if _, err := env.pg.DB.ExecContext(ctx, `UPDATE contact_messages SET created_at = '2030-01-15T12:00:00Z' WHERE id = $1`, env.messageID); err != nil {
		t.Fatalf("date the contact message: %v", err)
	}
	if _, err := env.pg.DB.ExecContext(ctx, `UPDATE tenants SET timezone = 'UTC' WHERE id = $1`, env.tenantID); err != nil {
		t.Fatalf("set the tenant's time zone: %v", err)
	}

	const opening = "Aoto Press\n\nWe received your message\n\n" +
		"Thank you for contacting Aoto Press. Replies come to this email address.\n\n" +
		"Reference: 7K3MA-9QXTB\n\n" +
		"Received at Jan 15, 2030, 12:00 PM.\n\n" +
		"If you contact this site about this message again, include this reference so they can find it.\n\n"
	const closing = "If you did not send this message, you can ignore this email.\n\n" +
		"This email was sent by Aoto Press."
	for _, testCase := range []struct {
		name   string
		quotes bool
		want   string
	}{
		{name: "the account's confirmed address", quotes: true, want: opening +
			"Your message\n\nSubject: Wrong date of birth\n\n" +
			"> The date of birth on my account is wrong.\n> Could you correct it?\n\n" + closing},
		{name: "any other address", quotes: false, want: opening + closing},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			mailer := &recordingMailer{}
			if err := env.receivedHandler(mailer)(ctx, env.receivedEvent(t, testCase.quotes)); err != nil {
				t.Fatalf("contact message received email handler: %v", err)
			}
			if got := mailer.recipients(); len(got) != 1 || got[0] != "reader@example.test" {
				t.Fatalf("mailed %v, want the reply-to address alone", got)
			}
			sent := mailer.sent[0].email
			if sent.Subject != "Aoto Press received your message" {
				t.Errorf("subject = %q", sent.Subject)
			}
			if sent.Text != testCase.want {
				t.Errorf("text =\n%q\nwant\n%q", sent.Text, testCase.want)
			}
		})
	}
}

// One message is one acknowledgement through the worker: queueing it again is
// a no-op, the attempt that fails is retried, and the event the retry completes
// is not sent again.
func TestDBContactMessageReceivedEmailIsDeliveredOnceThroughRetries(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXRC002", "aoto.example.test", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTRCV02",
		Reference:    sql.NullString{String: "7K3MA-9QXTB", Valid: true},
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	event := env.receivedEvent(t, false)
	var queued dbmodels.OutboxEvent
	for range 2 {
		inserted, err := env.queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       event.TenantID,
			EventType:      event.EventType,
			Payload:        event.Payload,
			IdempotencyKey: event.IdempotencyKey,
			AvailableAt:    time.Now().UTC().Add(-time.Second),
		})
		switch {
		case err == nil:
			queued = inserted
		case !errors.Is(err, sql.ErrNoRows):
			t.Fatalf("InsertOutboxEvent: %v", err)
		}
	}

	mailer := &flakyMailer{}
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeContactMessageReceivedEmail, env.receivedHandler(mailer))
	startTestWorker(t, env.pg.DB, outbox.Config{Handlers: handlers})
	done := waitStatus(t, ctx, env.queries, queued.ID, outbox.StatusDone)
	if done.Attempts != 1 {
		t.Errorf("attempts = %d, want the one failed attempt before the send", done.Attempts)
	}
	if delivered := mailer.delivered(); len(delivered) != 1 {
		t.Fatalf("delivered %d mails for one message, want 1", len(delivered))
	}
}

func TestDBContactMessageReceivedEmailDropsAMessageThatIsGone(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXRC003", "aoto.example.test", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTRCV03",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	if _, err := env.pg.DB.ExecContext(ctx, `DELETE FROM contact_messages WHERE id = $1`, env.messageID); err != nil {
		t.Fatalf("delete the contact message: %v", err)
	}

	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	event := env.receivedEvent(t, true)
	if err := outbox.NewContactMessageReceivedEmailHandler(outbox.HandlerConfig{
		DB: env.pg.DB, Encryptor: env.encryptor, Logger: logger, Mailer: mailer,
	})(ctx, event); err != nil {
		t.Fatalf("contact message received email handler: %v", err)
	}
	if got := mailer.recipients(); len(got) != 0 {
		t.Fatalf("mailed %v, want nobody", got)
	}
	assertDropLog(t, logs, event, env.messageID.String(), "contact_message_not_found")
}
