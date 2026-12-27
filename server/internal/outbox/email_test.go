package outbox

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/textproto"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// MailerSession is the session of a mailer a test stands in for: it hands the
// mailer each mail on its own.
type MailerSession struct {
	Mailer   internalsmtp.RenderedSender
	Settings emailsettings.SMTPSettings
}

func (s MailerSession) SendRenderedEmail(ctx context.Context, recipient string, email internalsmtp.RenderedEmail) error {
	return s.Mailer.SendRenderedEmail(ctx, s.Settings, recipient, email)
}

func (MailerSession) Close() {}

type recordingMailer struct {
	internalsmtp.RenderedSender
	sent []internalsmtp.RenderedEmail
}

func (m *recordingMailer) SendRenderedEmail(
	_ context.Context,
	_ emailsettings.SMTPSettings,
	_ string,
	email internalsmtp.RenderedEmail,
) error {
	m.sent = append(m.sent, email)
	return nil
}

type stubRenderer struct {
	html string
	err  error
}

func (r stubRenderer) Render(context.Context, emailrenderer.Request) (emailrenderer.Email, error) {
	return emailrenderer.Email{HTML: r.html}, r.err
}

const passwordResetURL = "https://reader.example.test/confirm-password?token=reset"

func passwordResetRequest() emailrenderer.Request {
	return emailrenderer.Request{
		Template: "reader_password_reset",
		Locale:   "en",
		Data: map[string]any{
			"expires_at":  "2030-01-15T12:00:00Z",
			"reset_url":   passwordResetURL,
			"tenant_name": "Aoto Press",
		},
		TimeZone: "UTC",
	}
}

// A worker started without a renderer is a deployment that runs none, so its
// mail goes out as the text the worker composed rather than waiting for a
// service that is not there.
func TestDeliverEmailWithoutARendererSendsTextOnly(t *testing.T) {
	mailer := &recordingMailer{}

	if err := deliverEmail(
		t.Context(),
		HandlerConfig{Mailer: mailer},
		emailsettings.SMTPSettings{},
		"reader@example.com",
		passwordResetRequest(),
	); err != nil {
		t.Fatalf("deliverEmail: %v", err)
	}

	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d emails, want 1", len(mailer.sent))
	}
	email := mailer.sent[0]
	if email.HTML != "" {
		t.Errorf("html = %q, want none", email.HTML)
	}
	if strings.TrimSpace(email.Subject) == "" {
		t.Error("the mail has no subject")
	}
	if !strings.Contains(email.Text, passwordResetURL) {
		t.Errorf("text = %q", email.Text)
	}
}

func TestDeliverEmailWithARendererSendsBothAlternatives(t *testing.T) {
	mailer := &recordingMailer{}

	if err := deliverEmail(
		t.Context(),
		HandlerConfig{Mailer: mailer, Renderer: stubRenderer{html: "<p>Reset</p>"}},
		emailsettings.SMTPSettings{},
		"reader@example.com",
		passwordResetRequest(),
	); err != nil {
		t.Fatalf("deliverEmail: %v", err)
	}

	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d emails, want 1", len(mailer.sent))
	}
	if got := mailer.sent[0].HTML; got != "<p>Reset</p>" {
		t.Errorf("html = %q", got)
	}
	if strings.TrimSpace(mailer.sent[0].Text) == "" {
		t.Error("the mail has no text alternative")
	}
}

// A renderer the worker was given and cannot use is a fault to retry, not a
// mail to quietly downgrade to text.
func TestDeliverEmailKeepsAConfiguredRendererRequired(t *testing.T) {
	for _, testCase := range []struct {
		name     string
		renderer stubRenderer
	}{
		{name: "the renderer is unreachable", renderer: stubRenderer{err: errors.New("connection refused")}},
		{name: "the renderer fails", renderer: stubRenderer{err: connect.NewError(connect.CodeInternal, "render failed")}},
		{name: "the renderer answers with no html", renderer: stubRenderer{html: "  "}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			mailer := &recordingMailer{}

			err := deliverEmail(
				t.Context(),
				HandlerConfig{Mailer: mailer, Renderer: testCase.renderer},
				emailsettings.SMTPSettings{},
				"reader@example.com",
				passwordResetRequest(),
			)
			if err == nil {
				t.Fatal("deliverEmail accepted a renderer that produced no html")
			}
			if IsPermanent(err) {
				t.Errorf("error = %v, want a retriable one", err)
			}
			if len(mailer.sent) != 0 {
				t.Errorf("sent %d emails, want none", len(mailer.sent))
			}
		})
	}
}

// A renderer that refuses the data has given the answer every retry would get,
// so the mail goes out as the text the worker composed rather than ending dead
// with nothing sent, and the refusal is left in the log.
func TestDeliverEmailSendsTextWhenTheRendererRefusesTheData(t *testing.T) {
	mailer := &recordingMailer{}
	var logged bytes.Buffer

	if err := deliverEmail(
		t.Context(),
		HandlerConfig{
			Logger:   slog.New(slog.NewJSONHandler(&logged, nil)),
			Mailer:   mailer,
			Renderer: stubRenderer{err: connect.NewError(connect.CodeInvalidArgument, "series_title is required")},
		},
		emailsettings.SMTPSettings{},
		"reader@example.com",
		passwordResetRequest(),
	); err != nil {
		t.Fatalf("deliverEmail: %v", err)
	}

	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d emails, want 1", len(mailer.sent))
	}
	email := mailer.sent[0]
	if email.HTML != "" {
		t.Errorf("html = %q, want none", email.HTML)
	}
	if strings.TrimSpace(email.Subject) == "" {
		t.Error("the mail has no subject")
	}
	if !strings.Contains(email.Text, passwordResetURL) {
		t.Errorf("text = %q", email.Text)
	}
	for _, want := range []string{`"level":"WARN"`, `"template":"reader_password_reset"`, "series_title is required"} {
		if !strings.Contains(logged.String(), want) {
			t.Errorf("log = %s, want it to contain %s", logged.String(), want)
		}
	}
}

// An address the server refuses for good, and one that is not an address at
// all, can never receive the mail, so the attempt ends there instead of
// spending the retry budget and ending dead. A refusal for now is the server
// asking for another try.
func TestDeliverEmailEndsAMailItsRecipientCannotReceive(t *testing.T) {
	for _, testCase := range []struct {
		name              string
		recipient         string
		refusal           error
		wantSends         int
		wantUndeliverable bool
	}{
		{
			name:              "refused for good",
			recipient:         "gone@example.com",
			refusal:           &internalsmtp.RecipientRefusedError{Code: 550, Err: errors.New("550 mailbox unavailable")},
			wantSends:         1,
			wantUndeliverable: true,
		},
		{
			name:              "not an address",
			recipient:         "not an address",
			wantSends:         0,
			wantUndeliverable: true,
		},
		{
			name:      "refused for now",
			recipient: "full@example.com",
			refusal:   &internalsmtp.RecipientRefusedError{Code: 452, Err: errors.New("452 mailbox full")},
			wantSends: 1,
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			mailer := &refusingMailer{err: testCase.refusal}

			err := deliverEmail(
				t.Context(),
				HandlerConfig{Mailer: mailer},
				emailsettings.SMTPSettings{},
				testCase.recipient,
				passwordResetRequest(),
			)
			if err == nil {
				t.Fatal("deliverEmail succeeded for a recipient that cannot receive the mail")
			}
			if got := IsUndeliverable(err); got != testCase.wantUndeliverable {
				t.Errorf("IsUndeliverable(%v) = %t, want %t", err, got, testCase.wantUndeliverable)
			}
			if IsPermanent(err) {
				t.Errorf("error = %v, want one the worker does not mark dead", err)
			}
			if mailer.sends != testCase.wantSends {
				t.Errorf("sends = %d, want %d", mailer.sends, testCase.wantSends)
			}
		})
	}
}

// A server that wants a sign-in before it relays refuses every mail the
// settings send, so the mail waits for the settings to be fixed instead of
// ending as a bounce. A 530 reply to RCPT TO answers for the server too; a
// 550 one still answers for the mailbox.
func TestDeliverEmailBlocksOnAServerWantingASignIn(t *testing.T) {
	signIn := &textproto.Error{Code: 530, Msg: "5.7.0 Authentication required"}
	for _, testCase := range []struct {
		name              string
		refusal           error
		wantBlocked       bool
		wantUndeliverable bool
	}{
		{
			name:        "530 to RCPT TO",
			refusal:     &internalsmtp.StageError{Stage: internalsmtp.StageRcpt, Err: signIn},
			wantBlocked: true,
		},
		{
			name:        "530 to MAIL FROM",
			refusal:     &internalsmtp.StageError{Stage: internalsmtp.StageMail, Err: signIn},
			wantBlocked: true,
		},
		{
			name:              "550 5.1.1 to RCPT TO",
			refusal:           &internalsmtp.RecipientRefusedError{Code: 550, Err: &textproto.Error{Code: 550, Msg: "5.1.1 No such user"}},
			wantUndeliverable: true,
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			err := deliverEmail(
				t.Context(),
				HandlerConfig{Mailer: &refusingMailer{err: testCase.refusal}},
				emailsettings.SMTPSettings{},
				"reader@example.com",
				passwordResetRequest(),
			)
			if got := IsBlocked(err); got != testCase.wantBlocked {
				t.Errorf("IsBlocked(%v) = %t, want %t", err, got, testCase.wantBlocked)
			}
			if got := IsUndeliverable(err); got != testCase.wantUndeliverable {
				t.Errorf("IsUndeliverable(%v) = %t, want %t", err, got, testCase.wantUndeliverable)
			}
		})
	}
}

// refusingMailer answers every mail with err.
type refusingMailer struct {
	internalsmtp.RenderedSender
	err   error
	sends int
}

func (m *refusingMailer) SendRenderedEmail(context.Context, emailsettings.SMTPSettings, string, internalsmtp.RenderedEmail) error {
	m.sends++
	return m.err
}
