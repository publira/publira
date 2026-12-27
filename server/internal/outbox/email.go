package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// requireMail reports a dependency of every mail handler the process was
// started without. It is [Blocked] rather than [Permanent], because an operator
// who starts the worker with it makes a pending event deliverable again, and
// the event waits for that without spending its budget.
func (cfg HandlerConfig) requireMail(kind string) error {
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
	cfg HandlerConfig,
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
	cfg HandlerConfig,
	settings emailsettings.SMTPSettings,
	recipient string,
	request emailrenderer.Request,
	headers mailHeaders,
) error {
	compose := func() (internalsmtp.RenderedEmail, error) { return composeEmail(ctx, cfg, request) }
	send := func(recipient string, email internalsmtp.RenderedEmail) error {
		return cfg.Mailer.SendRenderedEmail(ctx, settings, recipient, email)
	}
	return deliverComposed(recipient, request.Template, headers, compose, send)
}

// mailRun delivers the mails one run of a handler sends to several people, as
// [deliverEmailWithHeaders] delivers one: over one connection to the SMTP
// server, and composing the mails of equal requests once. Its handler closes it
// when the run ends.
type mailRun struct {
	cfg     HandlerConfig
	session internalsmtp.Session
	// composed is every mail composed so far, by its request as JSON.
	composed map[string]internalsmtp.RenderedEmail
}

func newMailRun(cfg HandlerConfig, settings emailsettings.SMTPSettings) *mailRun {
	return &mailRun{
		cfg:      cfg,
		session:  cfg.Mailer.NewSession(settings),
		composed: map[string]internalsmtp.RenderedEmail{},
	}
}

func (r *mailRun) close() { r.session.Close() }

func (r *mailRun) deliver(ctx context.Context, recipient string, request emailrenderer.Request, headers mailHeaders) error {
	compose := func() (internalsmtp.RenderedEmail, error) { return r.compose(ctx, request) }
	send := func(recipient string, email internalsmtp.RenderedEmail) error {
		return r.session.SendRenderedEmail(ctx, recipient, email)
	}
	return deliverComposed(recipient, request.Template, headers, compose, send)
}

// compose is composeEmail, answering a request it composed before with the
// same mail. A request that failed is composed again.
func (r *mailRun) compose(ctx context.Context, request emailrenderer.Request) (internalsmtp.RenderedEmail, error) {
	key, err := json.Marshal(request)
	if err != nil {
		return internalsmtp.RenderedEmail{}, Permanent(fmt.Errorf("encode %s email request: %w", request.Template, err))
	}
	if email, ok := r.composed[string(key)]; ok {
		return email, nil
	}
	email, err := composeEmail(ctx, r.cfg, request)
	if err != nil {
		return internalsmtp.RenderedEmail{}, err
	}
	r.composed[string(key)] = email
	return email, nil
}

// composeEmail words the mail request asks for, in text and, with a renderer
// that takes the request, in HTML.
func composeEmail(ctx context.Context, cfg HandlerConfig, request emailrenderer.Request) (internalsmtp.RenderedEmail, error) {
	email, err := emailCopy(request)
	if err != nil {
		return internalsmtp.RenderedEmail{}, Permanent(err)
	}
	if cfg.Renderer == nil {
		return email, nil
	}
	rendered, err := cfg.Renderer.Render(ctx, request)
	switch {
	case connect.CodeOf(err) == connect.CodeInvalidArgument:
		cfg.Logger.WarnContext(ctx, "email renderer refused the mail; sending it as text alone",
			"template", request.Template,
			"locale", request.Locale,
			"error", err,
		)
	case err != nil:
		return internalsmtp.RenderedEmail{}, fmt.Errorf("render %s email: %w", request.Template, err)
	case strings.TrimSpace(rendered.HTML) == "":
		return internalsmtp.RenderedEmail{}, fmt.Errorf("render %s email: the renderer returned no html", request.Template)
	default:
		email.HTML = rendered.HTML
	}
	return email, nil
}

// deliverComposed hands the mail compose answers to send under headers, and
// answers a failure as [deliverEmail] says.
func deliverComposed(
	recipient, template string,
	headers mailHeaders,
	compose func() (internalsmtp.RenderedEmail, error),
	send func(recipient string, email internalsmtp.RenderedEmail) error,
) error {
	recipient, err := emailaddress.Parse(recipient)
	if err != nil {
		return Undeliverable(fmt.Errorf("send %s email: the recipient is not an address: %w", template, err))
	}
	email, err := compose()
	if err != nil {
		return err
	}
	email.ReplyTo = headers.ReplyTo
	email.MessageID = headers.MessageID
	email.InReplyTo = headers.InReplyTo
	email.References = headers.References
	email.ListUnsubscribe = headers.ListUnsubscribe
	email.ListUnsubscribePost = headers.ListUnsubscribePost
	email.Headers = headers.Extra

	if err := send(recipient, email); err != nil {
		err = fmt.Errorf("send %s email: %w", template, err)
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
