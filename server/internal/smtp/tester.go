package smtp

import (
	"context"
	crand "crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/netip"
	"net/smtp"
	"net/textproto"
	"net/url"
	"os"
	"strings"
	"time"

	"golang.org/x/net/idna"

	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/publicaddr"
	"github.com/publira/publira/server/internal/rpcerrors"
)

type Tester interface {
	SendTestEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient string) error
}

type Sender interface {
	SendEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient, subject, body string) error
}

// RenderedSender sends an email with a plain-text body and, when the sender
// composed one, an HTML alternative beside it.
type RenderedSender interface {
	SendRenderedEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient string, email RenderedEmail) error
}

type RenderedEmail struct {
	Subject string
	HTML    string
	Text    string
	// ReplyTo is where this one mail's answer goes. Empty leaves the Reply-To
	// of the SMTP settings in charge, which is every mail that names none.
	ReplyTo string
	// MessageID, InReplyTo and References place the mail in a thread. Each is
	// an RFC 5322 msg-id without its angle brackets. An empty InReplyTo or
	// References leaves its header out, and an empty MessageID gets one
	// generated under the From address's domain, which nothing stores and so
	// no answer can be matched to.
	MessageID  string
	InReplyTo  string
	References []string
	// ListUnsubscribe is the absolute http or https URL of the page where the
	// recipient stops mail like this one, written as the RFC 2369
	// List-Unsubscribe header a mail client offers beside the sender. Empty
	// leaves the header out, for a mail nobody can stop.
	ListUnsubscribe string
	// ListUnsubscribePost says that a POST of List-Unsubscribe=One-Click to
	// ListUnsubscribe stops the mail by itself, with no page in between, which
	// is written as the RFC 8058 List-Unsubscribe-Post header a mail client
	// unsubscribes with in one click. It is ignored without ListUnsubscribe.
	ListUnsubscribePost bool
	// Headers are extension headers for the relay to read, such as the one
	// SendGrid takes a mail's own arguments in.
	Headers []Header
}

// Header is one header of a mail, as it is written.
type Header struct {
	Name  string
	Value string
}

type Client struct {
	DialTimeout time.Duration
	// ConversationTimeout bounds a whole send, from the dial to the server's
	// answer to the message, whatever deadline the caller's context carries or
	// lacks. A server that takes the connection and then says nothing would
	// otherwise hold the connection and the goroutine for as long as it likes.
	ConversationTimeout time.Duration
	// AllowedAddresses are the addresses and ranges a tenant's SMTP server may
	// be reached at besides public ones. The platform's settings are dialled
	// wherever they point.
	AllowedAddresses []netip.Prefix
}

func NewClient() *Client {
	return &Client{DialTimeout: 10 * time.Second, ConversationTimeout: 30 * time.Second}
}

func (c *Client) SendTestEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient string) error {
	return c.SendEmail(ctx, settings, recipient, "Publira SMTP test", "Publira SMTP connection test message.\r\n")
}

func (c *Client) SendEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient, subject, body string) error {
	return c.SendRenderedEmail(ctx, settings, recipient, RenderedEmail{Subject: subject, Text: body})
}

func (c *Client) SendRenderedEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient string, email RenderedEmail) error {
	settings = emailsettings.Normalize(settings)
	if err := emailsettings.Validate(settings, true); err != nil {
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

	if c.ConversationTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, c.ConversationTimeout)
		defer cancel()
	}
	return conversationError(ctx, c.converse(ctx, settings, recipient, email))
}

// converse holds one SMTP conversation that delivers email to recipient.
func (c *Client) converse(ctx context.Context, settings emailsettings.SMTPSettings, recipient string, email RenderedEmail) error {
	addr := net.JoinHostPort(settings.Host, fmt.Sprintf("%d", settings.Port))
	client, conn, release, err := openClient(ctx, c.dialFor(settings), c.DialTimeout, addr, settings)
	if err != nil {
		return err
	}
	defer release()
	defer conn.Close()   //nolint:errcheck
	defer client.Close() //nolint:errcheck
	defer client.Quit()  //nolint:errcheck

	// A saved username the server offers no AUTH for is refused rather than
	// dropped, so a misconfigured relay does not silently take mail unauthenticated.
	if settings.Username != "" {
		if ok, _ := client.Extension("AUTH"); !ok {
			return &StageError{Stage: StageAuth, Err: ErrAuthNotOffered}
		}
		if err := client.Auth(smtp.PlainAuth("", settings.Username, settings.Password, settings.Host)); err != nil {
			return &StageError{Stage: StageAuth, Err: err}
		}
	}

	if err := client.Mail(settings.FromAddress); err != nil {
		return &StageError{Stage: StageMail, Err: err}
	}
	if err := client.Rcpt(recipient); err != nil {
		// A 530 answers for the server, which wants a sign-in before it relays
		// anything, rather than for the recipient's mailbox.
		if reply, ok := errors.AsType[*textproto.Error](err); ok && !AuthenticationRequired(err) {
			return &RecipientRefusedError{Code: reply.Code, Err: err}
		}
		return &StageError{Stage: StageRcpt, Err: err}
	}

	bodyWriter, err := client.Data()
	if err != nil {
		return &StageError{Stage: StageData, Err: err}
	}

	message, err := buildMessage(settings, recipient, email)
	if err != nil {
		return err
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

// RecipientRefusedError is the server's reply refusing the recipient of a
// mail. It answers for that one mailbox rather than for the server, which took
// the connection and the sender before it.
type RecipientRefusedError struct {
	Code int
	Err  error
}

func (e *RecipientRefusedError) Error() string { return e.Err.Error() }

func (e *RecipientRefusedError) Unwrap() error { return e.Err }

// Permanent reports whether the reply is a 5yz one, which RFC 5321 says not to
// repeat the same way.
func (e *RecipientRefusedError) Permanent() bool { return e.Code >= 500 }

// AuthenticationRequired reports whether err carries RFC 4954's 530 reply: the
// server refusing a command until the client signs in. Only the settings that
// are sending can clear it, whichever command it answered and whoever the
// mail was for.
func AuthenticationRequired(err error) bool {
	reply, ok := errors.AsType[*textproto.Error](err)
	return ok && reply.Code == 530
}

// Stage is the step of an SMTP conversation an error came from.
type Stage string

const (
	// StageConnect is reaching the server: resolving its host and dialling it.
	StageConnect Stage = "connect"
	// StageTLS is the handshake of a connection encrypted from its first byte.
	StageTLS Stage = "tls"
	// StageGreeting is reading the server's greeting.
	StageGreeting Stage = "greeting"
	// StageSTARTTLS is the STARTTLS command and the handshake that follows it.
	StageSTARTTLS Stage = "starttls"
	StageAuth     Stage = "auth"
	StageMail     Stage = "mail"
	StageRcpt     Stage = "rcpt"
	StageData     Stage = "data"
)

var (
	// ErrSTARTTLSNotOffered is a server that leaves STARTTLS out of its EHLO
	// reply to settings that ask for it.
	ErrSTARTTLSNotOffered = errors.New("starttls is not supported by smtp server")
	// ErrAuthNotOffered is a server that leaves AUTH out of its EHLO reply to
	// settings that carry a username.
	ErrAuthNotOffered = errors.New("authentication is not supported by smtp server")
)

// StageError is an error of one stage of an SMTP conversation. Its message is
// the error's own, so a reply the server gave reads as the server gave it.
type StageError struct {
	Stage Stage
	Err   error
}

func (e *StageError) Error() string { return e.Err.Error() }

func (e *StageError) Unwrap() error { return e.Err }

// TestFailureReason classifies an SMTP test failure into a stable API reason,
// by the stage that failed and by the type of its error and the server's reply
// code, never by the error's text: that carries the host, the port, and the
// server's own words, which can contain anything.
func TestFailureReason(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return rpcerrors.ReasonSMTPTestTimeout
	}
	if errors.Is(err, publicaddr.ErrRestricted) {
		return rpcerrors.ReasonSMTPTestRestrictedAddress
	}
	var stage Stage
	if stageErr, ok := errors.AsType[*StageError](err); ok {
		stage = stageErr.Stage
	}
	if _, ok := errors.AsType[*RecipientRefusedError](err); ok {
		stage = StageRcpt
	}
	reply, replied := errors.AsType[*textproto.Error](err)
	switch stage {
	case "":
		return rpcerrors.ReasonSMTPTestUnknown
	case StageConnect, StageGreeting:
		return rpcerrors.ReasonSMTPTestConnection
	case StageTLS:
		return rpcerrors.ReasonSMTPTestTLS
	case StageSTARTTLS:
		// A reply is the server refusing the command; anything else failed
		// the handshake after the server agreed to it.
		if replied || errors.Is(err, ErrSTARTTLSNotOffered) {
			return rpcerrors.ReasonSMTPTestStartTLS
		}
		return rpcerrors.ReasonSMTPTestTLS
	}
	switch {
	case replied && reply.Code == 421:
		// RFC 5321's reply for a server closing the connection, whatever the
		// command was.
		return rpcerrors.ReasonSMTPTestConnection
	case AuthenticationRequired(err):
		return rpcerrors.ReasonSMTPTestAuthentication
	case !replied && lostConnection(err):
		return rpcerrors.ReasonSMTPTestConnection
	case stage == StageAuth:
		// A refused AUTH, or net/smtp refusing to send the credentials at all.
		return rpcerrors.ReasonSMTPTestAuthentication
	case stage == StageRcpt:
		return rpcerrors.ReasonSMTPTestRecipient
	default:
		return rpcerrors.ReasonSMTPTestUnknown
	}
}

// lostConnection reports whether err is the connection failing rather than
// the server answering.
func lostConnection(err error) bool {
	if _, ok := errors.AsType[net.Error](err); ok {
		return true
	}
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}

func buildMessage(settings emailsettings.SMTPSettings, recipient string, email RenderedEmail) (string, error) {
	// The saved from and reply-to addresses are written into the header as
	// they are, so a line break in either would end its header early.
	if strings.ContainsAny(settings.FromAddress, "\r\n") || strings.ContainsAny(settings.ReplyTo, "\r\n") {
		return "", errors.New("from and reply-to addresses must not contain CR/LF")
	}
	text, err := encodeQuotedPrintable(email.Text)
	if err != nil {
		return "", err
	}
	html, err := encodeQuotedPrintable(email.HTML)
	if err != nil {
		return "", err
	}

	from := settings.FromAddress
	if settings.FromName != "" {
		from = (&mail.Address{Name: settings.FromName, Address: settings.FromAddress}).String()
	}
	messageID := email.MessageID
	if messageID == "" {
		if messageID, err = newMessageID(settings.FromAddress); err != nil {
			return "", err
		}
	}
	// Date and Message-ID are written for every mail rather than left to the
	// relay: RFC 5322 requires the first and recommends the second, receivers'
	// filters score a mail without them down, and whether a relay adds them is
	// its configuration's choice, which for a tenant's own server is not ours.
	headers := []string{
		fmt.Sprintf("Date: %s", time.Now().Format(time.RFC1123Z)),
		fmt.Sprintf("From: %s", from),
		fmt.Sprintf("To: %s", recipient),
		fmt.Sprintf("Subject: %s", mime.QEncoding.Encode("UTF-8", email.Subject)),
		fmt.Sprintf("Message-ID: <%s>", messageID),
		"MIME-Version: 1.0",
	}
	switch {
	case email.ReplyTo != "":
		headers = append(headers, fmt.Sprintf("Reply-To: %s", email.ReplyTo))
	case settings.ReplyTo != "":
		headers = append(headers, fmt.Sprintf("Reply-To: %s", settings.ReplyTo))
	}
	if email.InReplyTo != "" {
		headers = append(headers, fmt.Sprintf("In-Reply-To: <%s>", email.InReplyTo))
	}
	if len(email.References) > 0 {
		// One id per folded line, so a long thread cannot push the header past
		// the line length RFC 5322 allows.
		references := make([]string, 0, len(email.References))
		for _, id := range email.References {
			references = append(references, "<"+id+">")
		}
		headers = append(headers, "References: "+strings.Join(references, "\r\n "))
	}
	if email.ListUnsubscribe != "" {
		headers = append(headers, fmt.Sprintf("List-Unsubscribe: <%s>", email.ListUnsubscribe))
		if email.ListUnsubscribePost {
			headers = append(headers, "List-Unsubscribe-Post: List-Unsubscribe=One-Click")
		}
	}
	for _, header := range email.Headers {
		headers = append(headers, header.Name+": "+header.Value)
	}
	if email.HTML == "" {
		headers = append(headers, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: quoted-printable")
		return strings.Join(headers, "\r\n") + "\r\n\r\n" + text, nil
	}

	boundary, err := newMIMEBoundary(email.Text, email.HTML)
	if err != nil {
		return "", err
	}
	headers = append(headers, fmt.Sprintf("Content-Type: multipart/alternative; boundary=\"%s\"", boundary))
	parts := []string{
		"--" + boundary,
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: quoted-printable",
		"",
		text,
		"--" + boundary,
		"Content-Type: text/html; charset=UTF-8",
		"Content-Transfer-Encoding: quoted-printable",
		"",
		html,
		"--" + boundary + "--",
		"",
	}
	return strings.Join(headers, "\r\n") + "\r\n\r\n" + strings.Join(parts, "\r\n"), nil
}

// newMessageID generates a msg-id, without its angle brackets, under the
// domain of from, so the id is unique to a host the sender answers for as RFC
// 5322 recommends. A domain in Unicode is written in its ASCII form, since a
// msg-id is ASCII.
func newMessageID(from string) (string, error) {
	at := strings.LastIndexByte(from, '@')
	if at < 0 {
		return "", fmt.Errorf("%q has no domain to generate a message id under", from)
	}
	domain := from[at+1:]
	if ascii, err := idna.Lookup.ToASCII(domain); err == nil {
		domain = ascii
	}
	raw := make([]byte, 16)
	if _, err := crand.Read(raw); err != nil {
		return "", err
	}
	id := hex.EncodeToString(raw) + "@" + domain
	if !ValidMessageID(id) {
		return "", fmt.Errorf("%q has no domain to generate a message id under", from)
	}
	return id, nil
}

// validateMailHeaders refuses a per-mail header that would break the header
// block it is written into: an address that is not one, a msg-id carrying
// whitespace or the brackets the writer adds around it, or an unsubscribe URL
// that is not an absolute web URL or carries the same.
func validateMailHeaders(email RenderedEmail) error {
	if email.ListUnsubscribe != "" && !validUnsubscribeURL(email.ListUnsubscribe) {
		return fmt.Errorf("%q is not an unsubscribe url", email.ListUnsubscribe)
	}
	if email.ReplyTo != "" && !emailsettings.IsBareAddress(email.ReplyTo) {
		return errors.New("reply-to must be a bare email address")
	}
	ids := append([]string{email.MessageID, email.InReplyTo}, email.References...)
	for index, id := range ids {
		// The first two are optional; a References entry is not.
		if id == "" && index < 2 {
			continue
		}
		if !ValidMessageID(id) {
			return fmt.Errorf("%q is not a message id", id)
		}
	}
	for _, header := range email.Headers {
		if !validExtraHeader(header) {
			return fmt.Errorf("%q is not a header that can be written", header.Name)
		}
	}
	return nil
}

// maxHeaderLine is how long RFC 5322 lets one line of a header be. An extra
// header is written on one, unfolded, because its value is data the relay
// reads rather than prose.
const maxHeaderLine = 998

// validExtraHeader accepts an extension header, one whose name starts with
// "X-", of printable ASCII on one line. The headers the message is made of are
// written by buildMessage alone.
func validExtraHeader(header Header) bool {
	if len(header.Name) < 3 || !strings.EqualFold(header.Name[:2], "X-") {
		return false
	}
	for _, r := range header.Name {
		if r <= ' ' || r >= 0x7f || r == ':' {
			return false
		}
	}
	for _, r := range header.Value {
		if r < ' ' || r >= 0x7f {
			return false
		}
	}
	return len(header.Name)+len(": ")+len(header.Value) <= maxHeaderLine
}

// validUnsubscribeURL accepts an absolute http or https URL with nothing in it
// that would end the header or the bracketed URL early. A comma is refused as
// well, since RFC 2369 reads one as the end of a URL in the list.
func validUnsubscribeURL(raw string) bool {
	for _, r := range raw {
		if r <= ' ' || r >= 0x7f || r == '<' || r == '>' || r == ',' {
			return false
		}
	}
	parsed, err := url.Parse(raw)
	return err == nil && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.Host != ""
}

// ValidMessageID accepts the inside of an RFC 5322 msg-id: a left and a right
// part around one "@", with nothing in either that would end the header or
// the id early. It is the check every Message-ID, In-Reply-To, and References
// id of a mail has to pass for the mail to be sent.
func ValidMessageID(id string) bool {
	left, right, ok := strings.Cut(id, "@")
	if !ok || left == "" || right == "" || strings.Contains(right, "@") {
		return false
	}
	for _, r := range id {
		if r <= ' ' || r >= 0x7f || r == '<' || r == '>' {
			return false
		}
	}
	return true
}

func encodeQuotedPrintable(body string) (string, error) {
	var encoded strings.Builder
	writer := quotedprintable.NewWriter(&encoded)
	if _, err := writer.Write([]byte(body)); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}
	return encoded.String(), nil
}

func newMIMEBoundary(text, html string) (string, error) {
	for range 10 {
		raw := make([]byte, 24)
		if _, err := crand.Read(raw); err != nil {
			return "", err
		}
		boundary := "=_publira_" + hex.EncodeToString(raw)
		delimiter := "--" + boundary
		if !strings.Contains(text, delimiter) && !strings.Contains(html, delimiter) {
			return boundary, nil
		}
	}
	return "", errors.New("could not generate a MIME boundary that does not occur in the body")
}

type dialFunc func(ctx context.Context, network, address string) (net.Conn, error)

// dialFor is how the server named in settings is reached: the platform's
// wherever it points, a tenant's through [publicaddr.Dial], since the host is
// the tenant's choice.
func (c *Client) dialFor(settings emailsettings.SMTPSettings) dialFunc {
	dialer := &net.Dialer{Timeout: c.DialTimeout}
	if settings.Platform {
		return dialer.DialContext
	}
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		return publicaddr.Dial(ctx, dialer, network, address, c.AllowedAddresses)
	}
}

// openClient dials the server and binds the connection to ctx, since net/smtp
// reads and writes it without looking at a context: the connection carries
// ctx's deadline and is closed when ctx is done. For implicit TLS, timeout
// bounds the dial and the handshake together. The caller calls release once
// the conversation is over; on an error, openClient has already closed the
// connection and released it.
func openClient(ctx context.Context, dial dialFunc, timeout time.Duration, addr string, settings emailsettings.SMTPSettings) (*smtp.Client, net.Conn, func(), error) {
	switch settings.Encryption {
	case "tls", "starttls", "none":
	default:
		return nil, nil, nil, errors.New("unsupported smtp encryption")
	}
	connectCtx := ctx
	if settings.Encryption == "tls" && timeout > 0 {
		var cancel context.CancelFunc
		connectCtx, cancel = context.WithTimeout(ctx, timeout)
		defer cancel()
	}
	raw, err := dial(connectCtx, "tcp", addr)
	if err != nil {
		return nil, nil, nil, &StageError{Stage: StageConnect, Err: err}
	}
	release := bindToContext(ctx, raw)
	fail := func(err error) (*smtp.Client, net.Conn, func(), error) {
		_ = raw.Close()
		release()
		return nil, nil, nil, err
	}

	conn := raw
	if settings.Encryption == "tls" {
		tlsConn := tls.Client(raw, &tls.Config{MinVersion: tls.VersionTLS12, ServerName: settings.Host})
		if err := tlsConn.HandshakeContext(connectCtx); err != nil {
			return fail(&StageError{Stage: StageTLS, Err: err})
		}
		conn = tlsConn
	}
	client, err := smtp.NewClient(conn, settings.Host)
	if err != nil {
		return fail(&StageError{Stage: StageGreeting, Err: err})
	}
	if settings.Encryption == "starttls" {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return fail(&StageError{Stage: StageSTARTTLS, Err: ErrSTARTTLSNotOffered})
		}
		if err := client.StartTLS(&tls.Config{MinVersion: tls.VersionTLS12, ServerName: settings.Host}); err != nil {
			return fail(&StageError{Stage: StageSTARTTLS, Err: err})
		}
	}
	return client, conn, release, nil
}

// bindToContext gives conn ctx's deadline and closes it when ctx is done, so a
// cancelled send stops reading at once rather than at the deadline. The
// returned func undoes the second once the conversation no longer needs it.
func bindToContext(ctx context.Context, conn net.Conn) func() {
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	return func() { stop() }
}

// conversationError reports a conversation cut short by its deadline or its
// cancellation as that, rather than as the read or write on the connection
// that the deadline or the close interrupted.
func conversationError(ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	if ctxErr := ctx.Err(); ctxErr != nil && !errors.Is(err, ctxErr) {
		return fmt.Errorf("%w: %w", ctxErr, err)
	}
	if errors.Is(err, os.ErrDeadlineExceeded) && !errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("%w: %w", context.DeadlineExceeded, err)
	}
	return err
}
