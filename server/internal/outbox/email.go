package outbox

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/mail"
	"net/url"
	"strings"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// EmailHandlerConfig provides the worker-owned dependencies every mail handler
// needs. One type rather than one per handler family: the worker resolves them
// once at startup and hands the same set to each registration. Renderer is
// the one that may be absent, and a nil one means text-only mail.
type EmailHandlerConfig struct {
	DB        *sql.DB
	Encryptor emailsettings.SecretManager
	Logger    *slog.Logger
	Mailer    internalsmtp.RenderedSender
	Renderer  emailrenderer.Renderer
	// PlatformAppURL is the origin the Platform Console's links are built on,
	// read once by [PlatformAppURLFromEnv]. A Platform Console mail handled
	// without one waits as [Blocked].
	PlatformAppURL *url.URL
}

// require reports a dependency the process was started without. It is
// [Blocked] rather than [Permanent], because an operator who starts the worker
// with it makes a pending event deliverable again, and the event waits for that
// without spending its budget.
func (cfg EmailHandlerConfig) require(kind string) error {
	switch {
	case cfg.DB == nil:
		return Blocked(fmt.Errorf("%s handler database is not configured", kind))
	case cfg.Mailer == nil:
		return Blocked(fmt.Errorf("%s handler smtp sender is not configured", kind))
	default:
		return nil
	}
}

// logDroppedAuthEmail records an event the handler intentionally completes
// without delivering. A nil logger keeps direct handler tests and embedders
// that do not own a worker compatible; the outbox worker always supplies its
// configured logger.
func (cfg EmailHandlerConfig) logDroppedAuthEmail(
	ctx context.Context,
	event dbmodels.OutboxEvent,
	tokenID string,
	reason string,
) {
	if cfg.Logger == nil {
		return
	}
	cfg.Logger.WarnContext(ctx, "dropped auth email event",
		"event_id", event.ID,
		"event_type", event.EventType,
		"token_id", tokenID,
		"reason", reason,
	)
}

// deliverEmail sends one mail. Its subject line and its plain-text alternative
// are composed here from the shared catalogs, so a failure to word the mail is
// permanent, while a renderer that is down is an attempt the worker can repeat.
// A worker started without a renderer adds no HTML part and sends the mail as
// text alone; one that answers with no HTML has failed and is retried.
//
// A recipient that is not an address, or that the SMTP server refuses with a
// 5yz reply, is [Undeliverable]: the same mail to the same address can never
// go through. A 4yz refusal is the server asking for another try, and is an
// ordinary failure.
func deliverEmail(
	ctx context.Context,
	cfg EmailHandlerConfig,
	settings emailsettings.SMTPSettings,
	recipient string,
	request emailrenderer.Request,
) error {
	return deliverEmailWithHeaders(ctx, cfg, settings, recipient, request, mailHeaders{})
}

// mailHeaders are the headers one mail names for itself instead of taking them
// from the tenant's settings or leaving them to the relay: who the answer goes
// to, where the mail sits in a thread, and where the recipient stops mail like
// it.
type mailHeaders struct {
	ReplyTo         string
	MessageID       string
	InReplyTo       string
	References      []string
	ListUnsubscribe string
}

// deliverEmailWithHeaders is deliverEmail for a mail that names headers of its
// own: one that is part of an exchange, or one the recipient can stop.
func deliverEmailWithHeaders(
	ctx context.Context,
	cfg EmailHandlerConfig,
	settings emailsettings.SMTPSettings,
	recipient string,
	request emailrenderer.Request,
	headers mailHeaders,
) error {
	if _, err := mail.ParseAddress(strings.TrimSpace(recipient)); err != nil {
		return Undeliverable(fmt.Errorf("send %s email: the recipient is not an address: %w", request.Template, err))
	}
	email, err := emailCopy(request)
	if err != nil {
		return Permanent(err)
	}
	email.ReplyTo = headers.ReplyTo
	email.MessageID = headers.MessageID
	email.InReplyTo = headers.InReplyTo
	email.References = headers.References
	email.ListUnsubscribe = headers.ListUnsubscribe
	if cfg.Renderer != nil {
		rendered, err := cfg.Renderer.Render(ctx, request)
		if err != nil {
			return fmt.Errorf("render %s email: %w", request.Template, err)
		}
		if strings.TrimSpace(rendered.HTML) == "" {
			return fmt.Errorf("render %s email: the renderer returned no html", request.Template)
		}
		email.HTML = rendered.HTML
	}

	if err := cfg.Mailer.SendRenderedEmail(ctx, settings, recipient, email); err != nil {
		err = fmt.Errorf("send %s email: %w", request.Template, err)
		if refusal, ok := errors.AsType[*internalsmtp.RecipientRefusedError](err); ok && refusal.Permanent() {
			return Undeliverable(err)
		}
		return err
	}
	return nil
}
