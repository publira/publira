package smtp

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/testutil"
)

// sessionMail is the nth mail of a session, told apart by its subject.
func sessionMail(n int) RenderedEmail {
	return RenderedEmail{Subject: fmt.Sprintf("Mail %d", n), Text: "Body"}
}

func assertSubjects(t *testing.T, messages []string, want ...string) {
	t.Helper()
	if len(messages) != len(want) {
		t.Fatalf("messages = %d, want %d", len(messages), len(want))
	}
	for index, subject := range want {
		if !strings.Contains(messages[index], "Subject: "+subject+"\r\n") {
			t.Errorf("message %d is not %q:\n%s", index, subject, messages[index])
		}
	}
}

// A session signs in once and sends every mail over that connection, the ones
// after a recipient the server refuses included.
func TestSessionSendsEveryMailOverOneConnection(t *testing.T) {
	server := testutil.StartSMTPServer(t)
	server.RefuseRecipient("gone@example.com", "550 5.1.1 No such user")
	session := NewClient().NewSession(settingsFor(server, "mailer", "password"))
	defer session.Close()

	for n, recipient := range []string{"a@example.com", "gone@example.com", "b@example.com", "c@example.com"} {
		err := session.SendRenderedEmail(t.Context(), recipient, sessionMail(n))
		if _, refused := errors.AsType[*RecipientRefusedError](err); refused != (recipient == "gone@example.com") || (err != nil && !refused) {
			t.Fatalf("send to %s = %v", recipient, err)
		}
	}
	if connections, logins := server.Connections(), len(server.Logins()); connections != 1 || logins != 1 {
		t.Fatalf("connections = %d, logins = %d, want 1 of each", connections, logins)
	}
	assertSubjects(t, server.Messages(), "Mail 0", "Mail 2", "Mail 3")
}

// A server that caps the mails of a connection still gets every mail once,
// over as many connections as that takes.
func TestSessionReconnectsWhenTheServerEndsTheConnection(t *testing.T) {
	server := testutil.StartSMTPServer(t, testutil.SMTPMailsPerConnection(2))
	session := NewClient().NewSession(settingsFor(server, "", ""))
	defer session.Close()

	for n := range 5 {
		if err := session.SendRenderedEmail(t.Context(), "to@example.com", sessionMail(n)); err != nil {
			t.Fatalf("send mail %d: %v", n, err)
		}
	}
	if got := server.Connections(); got != 3 {
		t.Fatalf("connections = %d, want 3", got)
	}
	assertSubjects(t, server.Messages(), "Mail 0", "Mail 1", "Mail 2", "Mail 3", "Mail 4")
}

// A connection lost after the message was handed over may have delivered it,
// so the mail fails instead of being sent a second time. The mail after it goes
// out over a new connection.
func TestSessionDoesNotRepeatAMailTheServerMayHaveTaken(t *testing.T) {
	server := testutil.StartSMTPServer(t, testutil.SMTPUnansweredMail(2))
	session := NewClient().NewSession(settingsFor(server, "", ""))
	defer session.Close()

	for n := range 3 {
		if err := session.SendRenderedEmail(t.Context(), "to@example.com", sessionMail(n)); (err != nil) != (n == 1) {
			t.Fatalf("send mail %d = %v, want only mail 1 to fail", n, err)
		}
	}
	if got := server.Connections(); got != 2 {
		t.Fatalf("connections = %d, want 2", got)
	}
	assertSubjects(t, server.Messages(), "Mail 0", "Mail 1", "Mail 2")
}
