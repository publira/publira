package smtp

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/netip"
	"net/textproto"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/publicaddr"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func TestMain(m *testing.M) {
	os.Exit(testutil.MainTrustingSMTPServers(m))
}

// The reason follows the stage that failed and the type of its error, so
// words that happen to appear in a host name, a port, or the server's reply
// do not change it.
func TestTestFailureReasonClassifiesSMTPFailures(t *testing.T) {
	refusedAt := func(address string) error {
		addr, err := net.ResolveTCPAddr("tcp", address)
		if err != nil {
			t.Fatalf("resolve %s: %v", address, err)
		}
		return &net.OpError{Op: "dial", Net: "tcp", Addr: addr, Err: &os.SyscallError{Syscall: "connect", Err: syscall.ECONNREFUSED}}
	}
	reply := func(code int, msg string) error { return &textproto.Error{Code: code, Msg: msg} }
	certificate := &tls.CertificateVerificationError{Err: x509.UnknownAuthorityError{}}

	tests := []struct {
		name string
		err  error
		want string
	}{
		{name: "the deadline", err: context.DeadlineExceeded, want: rpcerrors.ReasonSMTPTestTimeout},
		{name: "a restricted address", err: &StageError{Stage: StageConnect, Err: fmt.Errorf("dial: %w", publicaddr.ErrRestricted)}, want: rpcerrors.ReasonSMTPTestRestrictedAddress},
		{name: "a refused connection on a port containing 535", err: &StageError{Stage: StageConnect, Err: refusedAt("10.0.0.5:5350")}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a host name containing tls that does not resolve", err: &StageError{Stage: StageConnect, Err: &net.DNSError{Err: "no such host", Name: "tls.example.com", IsNotFound: true}}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a greeting refusing service", err: &StageError{Stage: StageGreeting, Err: reply(554, "5.3.2 mailbox server busy")}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a certificate error on implicit TLS", err: &StageError{Stage: StageTLS, Err: certificate}, want: rpcerrors.ReasonSMTPTestTLS},
		{name: "a certificate error after STARTTLS", err: &StageError{Stage: StageSTARTTLS, Err: certificate}, want: rpcerrors.ReasonSMTPTestTLS},
		{name: "STARTTLS left out of the EHLO reply", err: &StageError{Stage: StageSTARTTLS, Err: ErrSTARTTLSNotOffered}, want: rpcerrors.ReasonSMTPTestStartTLS},
		{name: "STARTTLS refused", err: &StageError{Stage: StageSTARTTLS, Err: reply(454, "4.7.0 TLS not available")}, want: rpcerrors.ReasonSMTPTestStartTLS},
		{name: "a 535 reply to AUTH", err: &StageError{Stage: StageAuth, Err: reply(535, "5.7.8 credentials invalid")}, want: rpcerrors.ReasonSMTPTestAuthentication},
		{name: "AUTH left out of the EHLO reply", err: &StageError{Stage: StageAuth, Err: ErrAuthNotOffered}, want: rpcerrors.ReasonSMTPTestAuthentication},
		{name: "an unencrypted connection refusal", err: &StageError{Stage: StageAuth, Err: errors.New("unencrypted connection")}, want: rpcerrors.ReasonSMTPTestAuthentication},
		{name: "the connection lost during AUTH", err: &StageError{Stage: StageAuth, Err: io.EOF}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a sender that has to sign in first", err: &StageError{Stage: StageMail, Err: reply(530, "5.7.0 Authentication required")}, want: rpcerrors.ReasonSMTPTestAuthentication},
		{name: "a refused sender naming a mailbox", err: &StageError{Stage: StageMail, Err: reply(553, "5.7.1 mailbox name not allowed")}, want: rpcerrors.ReasonSMTPTestUnknown},
		{name: "a refused recipient", err: &RecipientRefusedError{Code: 550, Err: reply(550, "5.1.1 No such user")}, want: rpcerrors.ReasonSMTPTestRecipient},
		{name: "a recipient that has to sign in first", err: &StageError{Stage: StageRcpt, Err: reply(530, "5.7.0 Authentication required")}, want: rpcerrors.ReasonSMTPTestAuthentication},
		{name: "a server closing the connection at RCPT", err: &RecipientRefusedError{Code: 421, Err: reply(421, "4.3.2 Service shutting down")}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "the connection lost during RCPT", err: &StageError{Stage: StageRcpt, Err: io.ErrUnexpectedEOF}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a server closing the connection at DATA", err: &StageError{Stage: StageData, Err: reply(421, "4.3.2 Service shutting down")}, want: rpcerrors.ReasonSMTPTestConnection},
		{name: "a refused message", err: &StageError{Stage: StageData, Err: reply(554, "5.6.0 tls certificate authentication recipient")}, want: rpcerrors.ReasonSMTPTestUnknown},
		{name: "an error of no stage", err: errors.New("535 authentication failed over tls"), want: rpcerrors.ReasonSMTPTestUnknown},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := TestFailureReason(test.err); got != test.want {
				t.Fatalf("TestFailureReason(%v) = %q, want %q", test.err, got, test.want)
			}
		})
	}
}

// A refused connection is reported as one by the error a send returns, not
// only by an error built for the classification.
func TestSendTestEmailReportsARefusedConnection(t *testing.T) {
	// Nothing listens on the loopback's port 1, so the connection is refused.
	settings := emailsettings.SMTPSettings{Host: "127.0.0.1", Port: 1, Encryption: "starttls", FromAddress: "from@example.com", Platform: true}
	err := NewClient().SendTestEmail(t.Context(), settings, "to@example.com")
	if got := TestFailureReason(err); got != rpcerrors.ReasonSMTPTestConnection {
		t.Fatalf("a test send to a closed port = %v, read as %q; want %q", err, got, rpcerrors.ReasonSMTPTestConnection)
	}
}

func TestBuildMessageWithHTMLEncodesJapaneseAlternatives(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com"}, "to@example.com", RenderedEmail{
		Subject: "管理者招待",
		Text:    "招待を承諾してください。",
		HTML:    "<p>招待を承諾してください。</p>",
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}

	parsed, err := mail.ReadMessage(strings.NewReader(message))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
	if err != nil {
		t.Fatalf("DecodeHeader: %v", err)
	}
	if subject != "管理者招待" {
		t.Fatalf("subject = %q", subject)
	}
	mediaType, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil {
		t.Fatalf("ParseMediaType: %v", err)
	}
	if mediaType != "multipart/alternative" || params["boundary"] == "" {
		t.Fatalf("Content-Type = %q", parsed.Header.Get("Content-Type"))
	}
	if strings.Contains("招待を承諾してください。<p>招待を承諾してください。</p>", "--"+params["boundary"]) {
		t.Fatal("test body unexpectedly contains MIME boundary")
	}

	parts := strings.Split(message, "--"+params["boundary"])
	if len(parts) != 4 {
		t.Fatalf("MIME boundary count = %d, want 4", len(parts))
	}
	if got := decodeQuotedPrintablePart(t, parts[1]); got != "招待を承諾してください。" {
		t.Fatalf("text = %q", got)
	}
	if got := decodeQuotedPrintablePart(t, parts[2]); got != "<p>招待を承諾してください。</p>" {
		t.Fatalf("html = %q", got)
	}
}

func TestBuildMessageWithoutHTMLRemainsPlainText(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com"}, "to@example.com", RenderedEmail{
		Subject: "Test",
		Text:    "Plain text",
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}
	if !strings.Contains(message, "Content-Type: text/plain; charset=UTF-8") {
		t.Fatalf("message = %q", message)
	}
	if !strings.Contains(message, "Content-Transfer-Encoding: quoted-printable") {
		t.Fatalf("message = %q", message)
	}
	if strings.Contains(message, "multipart/alternative") {
		t.Fatalf("message unexpectedly has alternatives: %q", message)
	}
}

func TestBuildMessageWritesTheThreadHeadersAMailNames(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com", ReplyTo: "desk@example.com"}, "to@example.com", RenderedEmail{
		Subject:    "Re: Wrong date of birth",
		Text:       "We have corrected it.",
		ReplyTo:    "staff@example.com",
		MessageID:  "third@aoto.example.test",
		InReplyTo:  "second@reader.example.test",
		References: []string{"first@aoto.example.test", "second@reader.example.test"},
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}

	parsed, err := mail.ReadMessage(strings.NewReader(message))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	for name, want := range map[string]string{
		"Reply-To":    "staff@example.com",
		"Message-ID":  "<third@aoto.example.test>",
		"In-Reply-To": "<second@reader.example.test>",
		"References":  "<first@aoto.example.test> <second@reader.example.test>",
	} {
		if got := parsed.Header.Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}

func TestBuildMessageFallsBackToTheSettingsReplyTo(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com", ReplyTo: "desk@example.com"}, "to@example.com", RenderedEmail{
		Subject: "Test",
		Text:    "Plain text",
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}

	parsed, err := mail.ReadMessage(strings.NewReader(message))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	if got := parsed.Header.Get("Reply-To"); got != "desk@example.com" {
		t.Errorf("Reply-To = %q, want the settings' address", got)
	}
	for _, name := range []string{"In-Reply-To", "References", "List-Unsubscribe"} {
		if got := parsed.Header.Get(name); got != "" {
			t.Errorf("%s = %q, want no header for a mail that names none", name, got)
		}
	}
}

func TestBuildMessageWritesADateAndAMessageIDOnEveryMail(t *testing.T) {
	tests := map[string]struct {
		from       string
		wantDomain string
	}{
		"an ascii domain":   {from: "from@aoto.example.test", wantDomain: "@aoto.example.test>"},
		"a unicode domain":  {from: "from@例え.テスト", wantDomain: "@xn--r8jz45g.xn--zckzah>"},
		"a domain literal":  {from: "from@[192.0.2.1]", wantDomain: "@[192.0.2.1]>"},
		"a quoted local at": {from: `"a@b"@aoto.example.test`, wantDomain: "@aoto.example.test>"},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			settings := emailsettings.SMTPSettings{FromAddress: tc.from}
			email := RenderedEmail{Subject: "Verify your email", Text: "Open the link."}
			before := time.Now().Truncate(time.Second)
			message, err := buildMessage(settings, "to@example.com", email)
			if err != nil {
				t.Fatalf("buildMessage: %v", err)
			}
			after := time.Now()

			parsed, err := mail.ReadMessage(strings.NewReader(message))
			if err != nil {
				t.Fatalf("ReadMessage: %v", err)
			}
			date, err := parsed.Header.Date()
			if err != nil {
				t.Fatalf("Date = %q: %v", parsed.Header.Get("Date"), err)
			}
			if date.Before(before) || date.After(after) {
				t.Errorf("Date = %v, want the time the mail was built", date)
			}
			id := parsed.Header.Get("Message-ID")
			if !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, tc.wantDomain) || !ValidMessageID(strings.Trim(id, "<>")) {
				t.Fatalf("Message-ID = %q, want a msg-id ending in %q", id, tc.wantDomain)
			}

			again, err := buildMessage(settings, "to@example.com", email)
			if err != nil {
				t.Fatalf("buildMessage: %v", err)
			}
			parsedAgain, err := mail.ReadMessage(strings.NewReader(again))
			if err != nil {
				t.Fatalf("ReadMessage: %v", err)
			}
			if got := parsedAgain.Header.Get("Message-ID"); got == id {
				t.Errorf("Message-ID = %q on two mails, want one of its own on each", got)
			}
		})
	}
}

func TestBuildMessageWritesTheUnsubscribeURLAMailNames(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com"}, "to@example.com", RenderedEmail{
		Subject:         "New episode",
		Text:            "Read it now.",
		ListUnsubscribe: "https://aoto.example.test/settings/notifications",
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}

	parsed, err := mail.ReadMessage(strings.NewReader(message))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	if got, want := parsed.Header.Get("List-Unsubscribe"), "<https://aoto.example.test/settings/notifications>"; got != want {
		t.Errorf("List-Unsubscribe = %q, want %q", got, want)
	}
	// A URL that asks for a page in between is not the POST RFC 8058 promises
	// a mail client will unsubscribe with by itself.
	if got := parsed.Header.Get("List-Unsubscribe-Post"); got != "" {
		t.Errorf("List-Unsubscribe-Post = %q, want no one-click header", got)
	}
}

func TestBuildMessageWritesTheOneClickUnsubscribeAMailOffers(t *testing.T) {
	const unsubscribe = "https://aoto.example.test/api/v1/unsubscribe?token=a.b.c"
	tests := map[string]struct {
		email RenderedEmail
		want  string
	}{
		"one click with its url": {
			email: RenderedEmail{ListUnsubscribe: unsubscribe, ListUnsubscribePost: true},
			want:  "List-Unsubscribe=One-Click",
		},
		"one click without a url": {
			email: RenderedEmail{ListUnsubscribePost: true},
			want:  "",
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			tc.email.Subject = "New episode"
			tc.email.Text = "Read it now."
			message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com"}, "to@example.com", tc.email)
			if err != nil {
				t.Fatalf("buildMessage: %v", err)
			}
			parsed, err := mail.ReadMessage(strings.NewReader(message))
			if err != nil {
				t.Fatalf("ReadMessage: %v", err)
			}
			if got := parsed.Header.Get("List-Unsubscribe-Post"); got != tc.want {
				t.Errorf("List-Unsubscribe-Post = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestBuildMessageWritesTheExtraHeadersAMailCarries(t *testing.T) {
	message, err := buildMessage(emailsettings.SMTPSettings{FromAddress: "from@example.com"}, "to@example.com", RenderedEmail{
		Subject: "New episode",
		Text:    "Body",
		Headers: []Header{{Name: "X-SMTPAPI", Value: `{"unique_args":{"id":"1"}}`}},
	})
	if err != nil {
		t.Fatalf("buildMessage: %v", err)
	}
	head, _, _ := strings.Cut(message, "\r\n\r\n")
	if !strings.Contains(head+"\r\n", "\r\nX-SMTPAPI: {\"unique_args\":{\"id\":\"1\"}}\r\n") {
		t.Fatalf("headers = %q, want the extra one", head)
	}
}

func TestSendRenderedEmailRejectsMailHeaderInjection(t *testing.T) {
	settings := emailsettings.SMTPSettings{
		Host:        "smtp.example.com",
		Port:        587,
		Encryption:  "starttls",
		FromAddress: "from@example.com",
	}
	for name, email := range map[string]RenderedEmail{
		"reply-to with a header":         {ReplyTo: "staff@example.com\r\nBcc: victim@example.com"},
		"reply-to with a name":           {ReplyTo: "Staff <staff@example.com>"},
		"message id with a header":       {MessageID: "id@example.com>\r\nBcc: victim@example.com"},
		"message id with no domain":      {MessageID: "id"},
		"in-reply-to with brackets":      {InReplyTo: "<id@example.com>"},
		"an empty references entry":      {References: []string{""}},
		"a references entry spacing":     {References: []string{"id@example.com other@example.com"}},
		"unsubscribe with a header":      {ListUnsubscribe: "https://example.com/>\r\nBcc: victim@example.com"},
		"unsubscribe with a comma":       {ListUnsubscribe: "https://example.com/a,b"},
		"unsubscribe as mailto":          {ListUnsubscribe: "mailto:leave@example.com"},
		"unsubscribe with no host":       {ListUnsubscribe: "/settings/notifications"},
		"an extra header with another":   {Headers: []Header{{Name: "X-SMTPAPI", Value: "{}\r\nBcc: victim@example.com"}}},
		"an extra header name with one":  {Headers: []Header{{Name: "X-A: b\r\nBcc", Value: "victim@example.com"}}},
		"an extra header of the message": {Headers: []Header{{Name: "Bcc", Value: "victim@example.com"}}},
		"an extra header past one line":  {Headers: []Header{{Name: "X-SMTPAPI", Value: strings.Repeat("a", 998)}}},
	} {
		t.Run(name, func(t *testing.T) {
			email.Subject = "Re: Question"
			email.Text = "Answer"
			// The check runs before the dial, so no server is needed to see it.
			err := NewClient().SendRenderedEmail(t.Context(), settings, "to@example.com", email)
			if err == nil || (!strings.Contains(err.Error(), "reply-to must be") &&
				!strings.Contains(err.Error(), "is not a message id") &&
				!strings.Contains(err.Error(), "is not a header that can be written") &&
				!strings.Contains(err.Error(), "is not an unsubscribe url")) {
				t.Fatalf("SendRenderedEmail error = %v, want the header refused", err)
			}
		})
	}
}

// Settings saved before the from and reply-to addresses were held to an
// address alone are refused when a mail is sent through them, and the writer
// refuses a line break in either even when it is handed one directly.
func TestSendRenderedEmailRefusesSavedAddressesThatAreNotAnAddressAlone(t *testing.T) {
	base := emailsettings.SMTPSettings{Host: "smtp.example.com", Port: 587, Encryption: "starttls"}
	email := RenderedEmail{Subject: "Test", Text: "Plain text"}
	for _, tc := range []struct {
		name, from, replyTo, field string
	}{
		{name: "reply-to with a comment", from: "from@example.com", replyTo: "desk@example.com (\r\nX-Test: value)", field: emailsettings.FieldReplyTo},
		{name: "reply-to with a name", from: "from@example.com", replyTo: "Desk <desk@example.com>", field: emailsettings.FieldReplyTo},
		{name: "from with a name", from: "Desk <from@example.com>", field: emailsettings.FieldFromAddress},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := base
			settings.FromAddress, settings.ReplyTo = tc.from, tc.replyTo
			// The check runs before the dial, so no server is needed to see it.
			err := NewClient().SendRenderedEmail(t.Context(), settings, "to@example.com", email)
			if fielderr.Field(err) != tc.field {
				t.Fatalf("SendRenderedEmail error = %v, want the saved address refused on %q", err, tc.field)
			}
		})
	}

	for name, settings := range map[string]emailsettings.SMTPSettings{
		"reply-to": {FromAddress: "from@example.com", ReplyTo: "desk@example.com\r\nX-Test: value"},
		"from":     {FromAddress: "from@example.com\nX-Test: value"},
	} {
		t.Run("buildMessage with a line break in the "+name, func(t *testing.T) {
			if message, err := buildMessage(settings, "to@example.com", email); err == nil {
				t.Fatalf("buildMessage = %q, want the line break refused", message)
			}
		})
	}
}

func TestSendEmailRejectsSubjectHeaderInjection(t *testing.T) {
	err := NewClient().SendEmail(t.Context(), emailsettings.SMTPSettings{
		Host:        "smtp.example.com",
		Port:        587,
		Username:    "mailer",
		Password:    "password",
		Encryption:  "starttls",
		FromAddress: "from@example.com",
	}, "to@example.com", "Invitation\r\nBcc: victim@example.com", "body")
	if err == nil || err.Error() != "subject must not contain CR/LF" {
		t.Fatalf("SendEmail error = %v", err)
	}
}

// settingsFor are the platform's settings, which reach the loopback server
// these tests run without an allowed address, over STARTTLS, since a username
// is refused without encryption.
func settingsFor(server *testutil.SMTPServer, username, password string) emailsettings.SMTPSettings {
	return emailsettings.SMTPSettings{
		Host:        server.Host,
		Port:        server.Port,
		Username:    username,
		Password:    password,
		Encryption:  "starttls",
		FromAddress: "from@example.com",
		Platform:    true,
	}
}

// A tenant's server is reached only at a public address or one the client
// allows, whichever encryption the settings name, and a refusal comes before
// anything is written to the server.
func TestSendTestEmailReachesATenantsServerOnlyAtAnAllowedAddress(t *testing.T) {
	relay := testutil.StartSMTPRelay(t)
	tenantSettings := func(host, encryption string) emailsettings.SMTPSettings {
		settings := settingsFor(relay, "", "")
		settings.Host, settings.Encryption, settings.Platform = host, encryption, false
		return settings
	}

	for _, host := range []string{relay.Host, "localhost"} {
		for _, encryption := range []string{"none", "starttls", "tls"} {
			for _, allowed := range [][]netip.Prefix{nil, {netip.MustParsePrefix("10.0.0.0/8")}} {
				client := NewClient()
				client.AllowedAddresses = allowed
				err := client.SendTestEmail(t.Context(), tenantSettings(host, encryption), "to@example.com")
				if !errors.Is(err, publicaddr.ErrRestricted) {
					t.Errorf("a test send to %s over %s with %v allowed = %v, want %v", host, encryption, allowed, err, publicaddr.ErrRestricted)
				}
				if got := TestFailureReason(err); got != rpcerrors.ReasonSMTPTestRestrictedAddress {
					t.Errorf("TestFailureReason(%v) = %q, want %q", err, got, rpcerrors.ReasonSMTPTestRestrictedAddress)
				}
			}
		}
	}
	if got := len(relay.Messages()); got != 0 {
		t.Fatalf("messages = %d, want none before the address is allowed", got)
	}

	client := NewClient()
	client.AllowedAddresses = []netip.Prefix{netip.MustParsePrefix(relay.Host + "/32")}
	if err := client.SendTestEmail(t.Context(), tenantSettings(relay.Host, "none"), "to@example.com"); err != nil {
		t.Fatalf("a test send to an allowed address = %v, want it sent", err)
	}
	if got := len(relay.Messages()); got != 1 {
		t.Fatalf("messages = %d, want the one sent to the allowed address", got)
	}
}

// Both encrypted paths sign in and deliver to a server whose certificate a
// trusted authority issued for the settings' host.
func TestSendTestEmailDeliversOverEitherEncryption(t *testing.T) {
	for encryption, options := range map[string][]testutil.SMTPServerOption{
		"tls":      {testutil.SMTPImplicitTLS()},
		"starttls": nil,
	} {
		t.Run(encryption, func(t *testing.T) {
			server := testutil.StartSMTPServer(t, options...)
			settings := settingsFor(server, "mailer", "password")
			settings.Encryption = encryption
			if err := NewClient().SendTestEmail(t.Context(), settings, "to@example.com"); err != nil {
				t.Fatalf("SendTestEmail: %v", err)
			}
			// The server offers AUTH only over an encrypted connection.
			want := testutil.SMTPLogin{Username: "mailer", Password: "password"}
			if logins := server.Logins(); len(logins) != 1 || logins[0] != want {
				t.Fatalf("logins = %v, want %v", logins, want)
			}
			if got := len(server.Messages()); got != 1 {
				t.Fatalf("messages = %d, want 1", got)
			}
		})
	}
}

// Settings that name an encryption are refused by a server that cannot speak
// it, before the username and password are sent: starttls by a server that does
// not offer STARTTLS, as a server on the path stripping it from the EHLO reply
// would not, and tls by a server that answers in clear.
func TestSendTestEmailRefusesAServerThatDoesNotEncrypt(t *testing.T) {
	for _, tc := range []struct {
		encryption string
		reason     string
	}{
		{encryption: "starttls", reason: rpcerrors.ReasonSMTPTestStartTLS},
		{encryption: "tls", reason: rpcerrors.ReasonSMTPTestTLS},
	} {
		t.Run(tc.encryption, func(t *testing.T) {
			server := testutil.StartSMTPServer(t, testutil.SMTPWithoutSTARTTLS())
			settings := settingsFor(server, "mailer", "password")
			settings.Encryption = tc.encryption
			err := NewClient().SendTestEmail(t.Context(), settings, "to@example.com")
			if got := TestFailureReason(err); got != tc.reason {
				t.Fatalf("a test send over %s to a server in clear = %v, read as %q; want %q", tc.encryption, err, got, tc.reason)
			}
			if logins, messages := server.Logins(), server.Messages(); len(logins) != 0 || len(messages) != 0 {
				t.Fatalf("logins = %v, messages = %d; want the credentials and the message never sent", logins, len(messages))
			}
		})
	}
}

// Both encrypted paths verify the server before signing in: its certificate
// has to be issued by a trusted authority for the settings' host, and the
// connection has to speak TLS 1.2 or newer.
func TestSendTestEmailRefusesAServerItCannotVerify(t *testing.T) {
	servers := []struct {
		name        string
		option      testutil.SMTPServerOption
		certificate bool
	}{
		{name: "an untrusted certificate", option: testutil.SMTPUntrustedCertificate(), certificate: true},
		{name: "a certificate for another host", option: testutil.SMTPMisnamedCertificate(), certificate: true},
		{name: "TLS 1.1", option: testutil.SMTPMaxTLSVersion(tls.VersionTLS11)},
	}
	for _, encryption := range []string{"tls", "starttls"} {
		for _, tc := range servers {
			t.Run(encryption+" with "+tc.name, func(t *testing.T) {
				options := []testutil.SMTPServerOption{tc.option}
				if encryption == "tls" {
					options = append(options, testutil.SMTPImplicitTLS())
				}
				server := testutil.StartSMTPServer(t, options...)
				settings := settingsFor(server, "mailer", "password")
				settings.Encryption = encryption
				err := NewClient().SendTestEmail(t.Context(), settings, "to@example.com")
				if _, ok := errors.AsType[*tls.CertificateVerificationError](err); tc.certificate && !ok {
					t.Fatalf("a test send over %s to a server with %s = %v, want a certificate verification error", encryption, tc.name, err)
				}
				if got := TestFailureReason(err); got != rpcerrors.ReasonSMTPTestTLS {
					t.Fatalf("a test send over %s to a server with %s = %v, read as %q; want %q", encryption, tc.name, err, got, rpcerrors.ReasonSMTPTestTLS)
				}
				if logins, messages := server.Logins(), server.Messages(); len(logins) != 0 || len(messages) != 0 {
					t.Fatalf("logins = %v, messages = %d; want the credentials and the message never sent", logins, len(messages))
				}
			})
		}
	}
}

func TestSendTestEmailAuthenticatesOnlyWithAUsername(t *testing.T) {
	t.Run("a relay without AUTH takes the message from settings with no username", func(t *testing.T) {
		relay := testutil.StartSMTPRelay(t)
		if err := NewClient().SendTestEmail(t.Context(), settingsFor(relay, "", ""), "to@example.com"); err != nil {
			t.Fatalf("SendTestEmail: %v", err)
		}
		if got := len(relay.Messages()); got != 1 {
			t.Fatalf("messages = %d, want 1", got)
		}
	})

	t.Run("a server offering AUTH is not asked to authenticate settings with no username", func(t *testing.T) {
		server := testutil.StartSMTPServer(t)
		if err := NewClient().SendTestEmail(t.Context(), settingsFor(server, "", ""), "to@example.com"); err != nil {
			t.Fatalf("SendTestEmail: %v", err)
		}
		if logins := server.Logins(); len(logins) != 0 {
			t.Fatalf("logins = %v, want none", logins)
		}
		if got := len(server.Messages()); got != 1 {
			t.Fatalf("messages = %d, want 1", got)
		}
	})

	t.Run("a saved username signs in", func(t *testing.T) {
		server := testutil.StartSMTPServer(t)
		if err := NewClient().SendTestEmail(t.Context(), settingsFor(server, "mailer", "password"), "to@example.com"); err != nil {
			t.Fatalf("SendTestEmail: %v", err)
		}
		want := []testutil.SMTPLogin{{Username: "mailer", Password: "password"}}
		if logins := server.Logins(); len(logins) != 1 || logins[0] != want[0] {
			t.Fatalf("logins = %v, want %v", logins, want)
		}
	})

	t.Run("a saved username is refused by a relay without AUTH rather than dropped", func(t *testing.T) {
		relay := testutil.StartSMTPRelay(t)
		err := NewClient().SendTestEmail(t.Context(), settingsFor(relay, "mailer", "password"), "to@example.com")
		if TestFailureReason(err) != rpcerrors.ReasonSMTPTestAuthentication {
			t.Fatalf("SendTestEmail error = %v, want an authentication failure", err)
		}
		if got := len(relay.Messages()); got != 0 {
			t.Fatalf("messages = %d, want none", got)
		}
	})

	t.Run("a password without a username is refused before connecting", func(t *testing.T) {
		relay := testutil.StartSMTPRelay(t)
		err := NewClient().SendTestEmail(t.Context(), settingsFor(relay, "", "password"), "to@example.com")
		if !errors.Is(err, emailsettings.ErrPasswordWithoutUsername) {
			t.Fatalf("SendTestEmail error = %v, want ErrPasswordWithoutUsername", err)
		}
	})
}

// A username over a connection in clear is refused on the encryption before
// anything is dialled, under a server name that is not a loopback one as under
// one that is. net/smtp sends PLAIN credentials in clear only to localhost,
// 127.0.0.1, and ::1, so such settings could sign in nowhere else, and
// refusing them on the loopback too keeps a test from passing on that
// exception alone.
func TestSendTestEmailRefusesAUsernameWithoutEncryption(t *testing.T) {
	server := testutil.StartSMTPServer(t)
	for _, host := range []string{"smtp.internal.example", server.Host, "localhost"} {
		settings := settingsFor(server, "mailer", "password")
		settings.Host, settings.Encryption = host, "none"
		err := NewClient().SendTestEmail(t.Context(), settings, "to@example.com")
		if !errors.Is(err, emailsettings.ErrUsernameWithoutEncryption) || fielderr.Field(err) != emailsettings.FieldEncryption {
			t.Fatalf("a test send to %s with a username over none = %v on %q, want %v on %q", host, err, fielderr.Field(err), emailsettings.ErrUsernameWithoutEncryption, emailsettings.FieldEncryption)
		}
	}
	if logins, messages := server.Logins(), server.Messages(); len(logins) != 0 || len(messages) != 0 {
		t.Fatalf("logins = %v, messages = %d; want the server never reached", logins, len(messages))
	}
}

func decodeQuotedPrintablePart(t *testing.T, part string) string {
	t.Helper()
	sections := strings.SplitN(part, "\r\n\r\n", 2)
	if len(sections) != 2 {
		t.Fatalf("MIME part has no body: %q", part)
	}
	if !strings.Contains(sections[0], "Content-Transfer-Encoding: quoted-printable") {
		t.Fatalf("MIME part has unexpected headers: %q", sections[0])
	}
	decoded, err := io.ReadAll(quotedprintable.NewReader(strings.NewReader(strings.TrimSuffix(sections[1], "\r\n"))))
	if err != nil {
		t.Fatalf("decode quoted-printable: %v", err)
	}
	return string(decoded)
}

// The server's reply to RCPT TO is its answer about that mailbox, and says
// whether trying again could change it.
func TestSendRenderedEmailTellsARefusedRecipientApart(t *testing.T) {
	relay := testutil.StartSMTPRelay(t)
	relay.RefuseRecipient("gone@example.com", "550 5.1.1 No such user")
	relay.RefuseRecipient("full@example.com", "452 4.2.2 Mailbox full")
	email := RenderedEmail{Subject: "Subject", Text: "Body"}

	for _, tc := range []struct {
		recipient string
		permanent bool
	}{
		{recipient: "gone@example.com", permanent: true},
		{recipient: "full@example.com", permanent: false},
	} {
		t.Run(tc.recipient, func(t *testing.T) {
			err := NewClient().SendRenderedEmail(t.Context(), settingsFor(relay, "", ""), tc.recipient, email)
			refusal, ok := errors.AsType[*RecipientRefusedError](err)
			if !ok {
				t.Fatalf("SendRenderedEmail error = %v, want a RecipientRefusedError", err)
			}
			if refusal.Permanent() != tc.permanent {
				t.Fatalf("Permanent() = %v, want %v", refusal.Permanent(), tc.permanent)
			}
		})
	}
	if got := len(relay.Messages()); got != 0 {
		t.Fatalf("messages = %d, want none", got)
	}
}

// A 530 reply to RCPT TO is the server wanting a sign-in before it relays,
// which says nothing about the recipient's mailbox.
func TestSendRenderedEmailTellsAServerWantingASignInFromARefusedRecipient(t *testing.T) {
	relay := testutil.StartSMTPRelay(t)
	relay.RefuseRecipient("reader@example.com", "530 5.7.0 Authentication required")

	err := NewClient().SendRenderedEmail(t.Context(), settingsFor(relay, "", ""), "reader@example.com", RenderedEmail{Subject: "Subject", Text: "Body"})
	if !AuthenticationRequired(err) {
		t.Fatalf("SendRenderedEmail error = %v, want a 530 reply", err)
	}
	if refusal, ok := errors.AsType[*RecipientRefusedError](err); ok {
		t.Fatalf("SendRenderedEmail error = %v, a refusal of the recipient with code %d", err, refusal.Code)
	}
	if got := len(relay.Messages()); got != 0 {
		t.Fatalf("messages = %d, want none", got)
	}
}

// An implicit TLS server that takes the connection and never answers the
// handshake is given up on at the client's dial timeout, even when the
// context has no deadline of its own.
func TestSendTestEmailBoundsTheImplicitTLSHandshakeByTheDialTimeout(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { _ = conn.Close() })
		}
	}()
	addr, ok := ln.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatalf("listener address = %T, want *net.TCPAddr", ln.Addr())
	}
	settings := emailsettings.SMTPSettings{
		Host: addr.IP.String(), Port: int32(addr.Port), //nolint:gosec // a TCP port fits
		Encryption: "tls", FromAddress: "from@example.com", Platform: true,
	}

	client := NewClient()
	client.DialTimeout = 200 * time.Millisecond
	done := make(chan error, 1)
	go func() {
		done <- client.SendTestEmail(context.Background(), settings, "to@example.com")
	}()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("a test send to a server that never finishes the handshake = %v, want %v", err, context.DeadlineExceeded)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("SendTestEmail was still waiting for the handshake after the dial timeout")
	}
}

// A server that takes the connection and then says nothing is given up on at
// the context's deadline, which net/smtp would otherwise wait past.
func TestSendRenderedEmailGivesUpAtTheContextDeadline(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { _ = conn.Close() })
		}
	}()
	addr := ln.Addr().(*net.TCPAddr)
	settings := emailsettings.SMTPSettings{
		Host: addr.IP.String(), Port: int32(addr.Port), //nolint:gosec // a TCP port fits
		Encryption: "none", FromAddress: "from@example.com", Platform: true,
	}

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- NewClient().SendRenderedEmail(ctx, settings, "to@example.com", RenderedEmail{Subject: "Subject", Text: "Body"})
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("SendRenderedEmail returned no error for a server that never greeted")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("SendRenderedEmail was still waiting for the greeting after the deadline")
	}
}

// silentSMTPServer takes connections and never says anything on them. Each
// accepted connection is sent on the returned channel.
func silentSMTPServer(t *testing.T) (emailsettings.SMTPSettings, <-chan net.Conn) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	accepted := make(chan net.Conn, 1)
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { _ = conn.Close() })
			accepted <- conn
		}
	}()
	addr, ok := ln.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatalf("listener address = %T, want *net.TCPAddr", ln.Addr())
	}
	return emailsettings.SMTPSettings{
		Host: addr.IP.String(), Port: int32(addr.Port), //nolint:gosec // a TCP port fits
		Encryption: "none", FromAddress: "from@example.com", Platform: true,
	}, accepted
}

// A server that takes the connection and never greets is given up on at the
// client's conversation timeout, even when the context has no deadline of its
// own, and the failure reads as a timeout.
func TestSendTestEmailGivesUpOnASilentServerWithoutAContextDeadline(t *testing.T) {
	for _, encryption := range []string{"none", "starttls"} {
		t.Run(encryption, func(t *testing.T) {
			settings, _ := silentSMTPServer(t)
			settings.Encryption = encryption
			client := NewClient()
			client.ConversationTimeout = 200 * time.Millisecond
			done := make(chan error, 1)
			go func() {
				done <- client.SendTestEmail(context.Background(), settings, "to@example.com")
			}()
			select {
			case err := <-done:
				if !errors.Is(err, context.DeadlineExceeded) {
					t.Fatalf("a test send to a server that never greets = %v, want %v", err, context.DeadlineExceeded)
				}
				if got := TestFailureReason(err); got != rpcerrors.ReasonSMTPTestTimeout {
					t.Fatalf("TestFailureReason(%v) = %q, want %q", err, got, rpcerrors.ReasonSMTPTestTimeout)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("SendTestEmail was still waiting for the greeting after the conversation timeout")
			}
		})
	}
}

// A send whose context is cancelled stops at once and closes its connection,
// rather than waiting out the deadline for a server that says nothing.
func TestSendTestEmailClosesTheConnectionWhenTheContextIsCancelled(t *testing.T) {
	settings, accepted := silentSMTPServer(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- NewClient().SendTestEmail(ctx, settings, "to@example.com")
	}()

	var server net.Conn
	select {
	case server = <-accepted:
	case <-time.After(5 * time.Second):
		t.Fatal("the server was never reached")
	}
	cancel()

	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("a cancelled test send = %v, want %v", err, context.Canceled)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("SendTestEmail was still waiting for the greeting after its context was cancelled")
	}
	_ = server.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := server.Read(make([]byte, 1)); !errors.Is(err, io.EOF) {
		t.Fatalf("reading the server's end of a cancelled send = %v, want %v", err, io.EOF)
	}
}
