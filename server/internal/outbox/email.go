package outbox

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantorigin"
)

// EmailHandlerConfig provides the worker-owned dependencies every mail handler
// needs. One type rather than one per handler family: the worker resolves them
// once at startup and hands the same set to each registration. Renderer is
// the one that may be absent, and a nil one means text-only mail.
type EmailHandlerConfig struct {
	DB        *sql.DB
	Encryptor secretcrypto.SecretManager
	Logger    *slog.Logger
	Mailer    internalsmtp.RenderedSender
	Renderer  emailrenderer.Renderer
	// PlatformAppURL is the origin the Platform Console's links are built on,
	// read once by [PlatformAppURLFromEnv]. A Platform Console mail handled
	// without one waits as [Blocked].
	PlatformAppURL *url.URL
	// TenantURLScheme is the scheme the links to a tenant's site and console
	// are built on, read once by tenantorigin.SchemeFromEnv.
	TenantURLScheme tenantorigin.Scheme
	// Unsubscribe is required by the notification email handler to sign its
	// one-click unsubscribe URLs.
	Unsubscribe EmailUnsubscribeSigner
	// MailEvents are the providers a relay may report bounces and complaints
	// through. The notification email handler sends each mail with what the
	// relay's provider needs to name the mail in a report.
	MailEvents *mailevent.Registry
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

// deliverEmail sends one mail. Its subject line and its plain-text alternative
// are composed here from the shared catalogs, so a failure to word the mail is
// permanent, while a renderer that is down is an attempt the worker can repeat.
// A worker started without a renderer adds no HTML part and sends the mail as
// text alone; one that answers with no HTML has failed and is retried.
//
// A renderer that refuses the request as invalid has judged data that is the
// same on every attempt, so a retry would only spend the event's budget and
// leave the recipient with nothing. The mail goes out as the text already
// composed, and the refusal is logged for an operator to look into.
//
// A recipient that is not an address, or that the SMTP server refuses with a
// 5yz reply, is [Undeliverable]: the same mail to the same address can never
// go through. A 4yz refusal is the server asking for another try, and is an
// ordinary failure. A 530 reply is the server wanting a sign-in the settings do
// not give, whatever the recipient, so the mail is [Blocked] until they do.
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
// it, whether a POST there stops it in one click, and what the relay reads.
type mailHeaders struct {
	ReplyTo             string
	MessageID           string
	InReplyTo           string
	References          []string
	ListUnsubscribe     string
	ListUnsubscribePost bool
	Extra               []internalsmtp.Header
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
	recipient, err := emailaddress.Parse(recipient)
	if err != nil {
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
	email.ListUnsubscribePost = headers.ListUnsubscribePost
	email.Headers = headers.Extra
	if cfg.Renderer != nil {
		rendered, err := cfg.Renderer.Render(ctx, request)
		switch {
		case connect.CodeOf(err) == connect.CodeInvalidArgument:
			logger := cfg.Logger
			if logger == nil {
				logger = slog.Default()
			}
			logger.WarnContext(ctx, "email renderer refused the mail; sending it as text alone",
				"template", request.Template,
				"locale", request.Locale,
				"error", err,
			)
		case err != nil:
			return fmt.Errorf("render %s email: %w", request.Template, err)
		case strings.TrimSpace(rendered.HTML) == "":
			return fmt.Errorf("render %s email: the renderer returned no html", request.Template)
		default:
			email.HTML = rendered.HTML
		}
	}

	if err := cfg.Mailer.SendRenderedEmail(ctx, settings, recipient, email); err != nil {
		err = fmt.Errorf("send %s email: %w", request.Template, err)
		if internalsmtp.AuthenticationRequired(err) {
			return Blocked(err)
		}
		if refusal, ok := errors.AsType[*internalsmtp.RecipientRefusedError](err); ok && refusal.Permanent() {
			return Undeliverable(err)
		}
		return err
	}
	return nil
}
