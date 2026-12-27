package smtp

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/smtp"
	"net/textproto"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailsettings"
)

// Session sends mails through one SMTP server one after another, over one
// connection for as long as the server keeps it. A mail that fails leaves the
// session usable for the next. It is not safe for concurrent use.
type Session interface {
	SendRenderedEmail(ctx context.Context, recipient string, email RenderedEmail) error
	// Close ends the connection, if one is open.
	Close()
}

// quitTimeout bounds how long closing a connection waits for the server to
// answer QUIT. Every mail is settled by then, so there is nothing to learn from
// a server that does not.
const quitTimeout = time.Second

func (c *Client) NewSession(settings emailsettings.SMTPSettings) Session {
	return &session{client: c, settings: emailsettings.Normalize(settings)}
}

type session struct {
	client   *Client
	settings emailsettings.SMTPSettings
	// open is nil while no connection is.
	open *connection
}

func (s *session) SendRenderedEmail(ctx context.Context, recipient string, email RenderedEmail) error {
	if err := emailsettings.Validate(s.settings, true); err != nil {
		return err
	}
	recipient, err := emailaddress.Parse(recipient)
	if err != nil {
		return err
	}
	if strings.TrimSpace(email.Subject) == "" {
		return errors.New("subject is required")
	}
	if strings.ContainsAny(email.Subject, "\r\n") {
		return errors.New("subject must not contain CR/LF")
	}
	if strings.TrimSpace(email.Text) == "" {
		return errors.New("body is required")
	}
	if err := validateMailHeaders(email); err != nil {
		return err
	}
	message, err := buildMessage(s.settings, recipient, email)
	if err != nil {
		return err
	}

	if s.client.ConversationTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, s.client.ConversationTimeout)
		defer cancel()
	}
	return conversationError(ctx, s.deliver(ctx, recipient, message))
}

// deliver sends message over the open connection, or over a new one when none
// is.
//
// A server ends a connection it has had enough of whenever it likes, such as
// after so many mails, and says so by refusing to start the next one. That
// answers for the connection rather than for the mail, of which the server has
// seen nothing yet, so the mail is sent once more over a new connection.
func (s *session) deliver(ctx context.Context, recipient, message string) error {
	reused := s.open != nil
	if !reused {
		open, err := s.client.connect(ctx, s.settings)
		if err != nil {
			return err
		}
		s.open = open
	}
	err := s.open.send(ctx, reused, s.settings.FromAddress, recipient, message)
	if err == nil {
		return nil
	}
	if refusal, ok := errors.AsType[*RecipientRefusedError](err); ok && refusal.Code != 421 {
		return err
	}
	_, answered := errors.AsType[*textproto.Error](err)
	s.open.close(answered)
	s.open = nil
	if stage, ok := errors.AsType[*StageError](err); reused && ok && stage.Stage == StageMail && ctx.Err() == nil {
		return s.deliver(ctx, recipient, message)
	}
	return err
}

func (s *session) Close() {
	if s.open == nil {
		return
	}
	s.open.close(true)
	s.open = nil
}

// connection is one connection to an SMTP server, signed in.
type connection struct {
	client *smtp.Client
	conn   net.Conn
}

// connect reaches the server settings name and signs in to it.
func (c *Client) connect(ctx context.Context, settings emailsettings.SMTPSettings) (*connection, error) {
	addr := net.JoinHostPort(settings.Host, fmt.Sprintf("%d", settings.Port))
	client, conn, release, err := openClient(ctx, c.dialFor(settings), c.DialTimeout, addr, settings)
	if err != nil {
		return nil, err
	}
	defer release()
	open := &connection{client: client, conn: conn}

	// A saved username the server offers no AUTH for is refused rather than
	// dropped, so a misconfigured relay does not silently take mail unauthenticated.
	if settings.Username != "" {
		if ok, _ := client.Extension("AUTH"); !ok {
			open.close(true)
			return nil, &StageError{Stage: StageAuth, Err: ErrAuthNotOffered}
		}
		if err := client.Auth(smtp.PlainAuth("", settings.Username, settings.Password, settings.Host)); err != nil {
			_, answered := errors.AsType[*textproto.Error](err)
			open.close(answered)
			return nil, &StageError{Stage: StageAuth, Err: err}
		}
	}
	return open, nil
}

// send holds the part of the conversation that delivers one message. With
// reset, it first clears what the mail before it on the connection left behind.
func (c *connection) send(ctx context.Context, reset bool, from, recipient, message string) error {
	release := bindToContext(ctx, c.conn)
	defer release()

	if reset {
		if err := c.client.Reset(); err != nil {
			return &StageError{Stage: StageMail, Err: err}
		}
	}
	if err := c.client.Mail(from); err != nil {
		return &StageError{Stage: StageMail, Err: err}
	}
	if err := c.client.Rcpt(recipient); err != nil {
		// A 530 answers for the server, which wants a sign-in before it relays
		// anything, rather than for the recipient's mailbox.
		if reply, ok := errors.AsType[*textproto.Error](err); ok && !AuthenticationRequired(err) {
			return &RecipientRefusedError{Code: reply.Code, Err: err}
		}
		return &StageError{Stage: StageRcpt, Err: err}
	}

	bodyWriter, err := c.client.Data()
	if err != nil {
		return &StageError{Stage: StageData, Err: err}
	}
	if _, err := io.WriteString(bodyWriter, message); err != nil {
		_ = bodyWriter.Close()
		return &StageError{Stage: StageData, Err: err}
	}
	if err := bodyWriter.Close(); err != nil {
		return &StageError{Stage: StageData, Err: err}
	}
	return nil
}

// close ends the connection, taking leave of the server first when quit says
// it still answers.
func (c *connection) close(quit bool) {
	if quit {
		_ = c.conn.SetDeadline(time.Now().Add(quitTimeout))
		_ = c.client.Quit()
	}
	_ = c.client.Close()
	_ = c.conn.Close()
}
