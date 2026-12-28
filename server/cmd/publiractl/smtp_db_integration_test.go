package main

import (
	"bytes"
	"context"
	"database/sql"
	"strconv"
	"strings"
	"testing"

	"github.com/publira/publira/server/config"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformsmtp"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

// smtpCommand runs one smtp command against the database PUBLIRA_PLATFORM_DB_URL
// names, and returns its exit code and what it printed.
func smtpCommand(t *testing.T, stdin string, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = runGroup(t.Context(), &smtpGroup, args, pipedConsole(stdin, &errOut), &out)
	return code, out.String(), errOut.String()
}

func mustSMTPCommand(t *testing.T, stdin string, args ...string) string {
	t.Helper()
	code, stdout, stderr := smtpCommand(t, stdin, args...)
	if code != 0 {
		t.Fatalf("smtp %s: exit code = %d\n%s", strings.Join(args, " "), code, stderr)
	}
	return stdout
}

// smtpSetArgs saves the server at host:port, signed in to over STARTTLS.
func smtpSetArgs(server *testutil.SMTPServer, extra ...string) []string {
	return append([]string{
		"set",
		"--host", server.Host,
		"--port", strconv.Itoa(int(server.Port)),
		"--encryption", "starttls",
		"--username", "mailer",
		"--from-address", "no-reply@example.com",
	}, extra...)
}

func storedSMTPPassword(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var encrypted string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT password_encrypted FROM platform_smtp_config`).Scan(&encrypted); err != nil {
		t.Fatalf("read platform_smtp_config: %v", err)
	}
	cfg, err := config.New()
	if err != nil {
		t.Fatalf("config.New: %v", err)
	}
	servers, err := secretcrypto.NewManager(cfg.Encryption.Keys, cfg.Encryption.PrimaryKeyID)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	password, err := servers.DecryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), encrypted)
	if err != nil {
		t.Fatalf("DecryptString: %v", err)
	}
	return password
}

func TestDBSMTPSetKeepsThePasswordAndShowNeverPrintsIt(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)

	if got := mustSMTPCommand(t, "", "show"); got != "No SMTP settings are saved\n" {
		t.Fatalf("show before a save = %q", got)
	}
	if got := mustSMTPCommand(t, testSecretValue+"\n", smtpSetArgs(server, "--password-stdin")...); got != "Saved the SMTP settings for "+server.Host+":"+strconv.Itoa(int(server.Port))+", revision 1\n" {
		t.Fatalf("set = %q", got)
	}
	// No --password-stdin and no terminal to prompt on keeps the saved one.
	mustSMTPCommand(t, "", smtpSetArgs(server, "--reply-to", "support@example.com")...)
	if got := storedSMTPPassword(t, pg); got != testSecretValue {
		t.Fatalf("stored password = %q, want the one saved first", got)
	}

	show := mustSMTPCommand(t, "", "show")
	if strings.Contains(show, testSecretValue) {
		t.Fatalf("show printed the password:\n%s", show)
	}
	for _, want := range []string{
		"Host:          " + server.Host + "\n",
		"Encryption:    starttls\n",
		"Password:      saved\n",
		"Reply-To:      support@example.com\n",
		"Revision:      2\n",
	} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = \n%s\nwant a line %q", show, want)
		}
	}
	if got := platformActions(t, pg); got != "platform_email_settings_updated,platform_email_settings_updated" {
		t.Fatalf("audit actions = %s", got)
	}
}

// A refusal names the flag the Connect adapter names as a field, and nothing is
// written.
func TestDBSMTPSetNamesTheRefusedFlag(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	valid := map[string]string{
		"--host": "smtp.example.com", "--port": "587", "--encryption": "starttls",
		"--username": "mailer", "--from-address": "no-reply@example.com",
	}
	args := func(overrides ...string) []string {
		values := map[string]string{}
		for k, v := range valid {
			values[k] = v
		}
		for i := 0; i < len(overrides); i += 2 {
			values[overrides[i]] = overrides[i+1]
		}
		out := []string{"set"}
		for _, flag := range []string{"--host", "--port", "--encryption", "--username", "--from-address", "--reply-to"} {
			if v, ok := values[flag]; ok {
				out = append(out, flag, v)
			}
		}
		return out
	}

	for _, tc := range []struct {
		name string
		args []string
		want string
	}{
		{name: "missing host", args: args("--host", ""), want: "publiractl: --host: host is required\n"},
		{name: "port out of range", args: args("--port", "70000"), want: "publiractl: --port: port must be between 1 and 65535\n"},
		{name: "unknown encryption", args: args("--encryption", "ssl"), want: "publiractl: --encryption: encryption must be one of tls, starttls, none\n"},
		{name: "a username without encryption", args: args("--host", "smtp.internal.example", "--port", "25", "--encryption", "none"), want: "publiractl: --encryption: " + emailsettings.ErrUsernameWithoutEncryption.Error() + "\n"},
		{name: "malformed sender", args: args("--from-address", "nobody"), want: "publiractl: --from-address: from_address must be a bare email address\n"},
		{name: "malformed reply-to", args: args("--reply-to", "nobody"), want: "publiractl: --reply-to: reply_to must be a bare email address\n"},
		{name: "no password to keep", args: args(), want: "publiractl: --password-stdin: password is required\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr := smtpCommand(t, "", tc.args...)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1\n%s", code, stderr)
			}
			if stderr != tc.want {
				t.Fatalf("stderr = %q, want %q", stderr, tc.want)
			}
		})
	}

	code, _, stderr := smtpCommand(t, "", args("--port", "twenty-five")...)
	if code != 1 || stderr != "publiractl: --port: must be a whole number\n" {
		t.Fatalf("a malformed port: exit code = %d, stderr = %q; want 1 naming --port", code, stderr)
	}

	var rows int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM platform_smtp_config`).Scan(&rows); err != nil {
		t.Fatalf("count platform_smtp_config: %v", err)
	}
	if rows != 0 {
		t.Fatalf("platform_smtp_config rows = %d, want none", rows)
	}
}

func TestDBSMTPTestSendsTheTestMessageThroughTheSavedSettings(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)

	code, _, stderr := smtpCommand(t, "", "test", "--to", "operator@example.com")
	if code != 1 || stderr != "publiractl: platform SMTP settings are not saved\n" {
		t.Fatalf("test before a save: exit code = %d, stderr = %q", code, stderr)
	}

	mustSMTPCommand(t, testSecretValue, smtpSetArgs(server, "--password-stdin")...)
	if got := mustSMTPCommand(t, "", "test", "--to", "operator@example.com"); got != "Sent the test message to operator@example.com\n" {
		t.Fatalf("test = %q", got)
	}
	messages := server.Messages()
	if len(messages) != 1 {
		t.Fatalf("messages = %d, want 1", len(messages))
	}
	for _, want := range []string{"From: no-reply@example.com\r\n", "To: operator@example.com\r\n", "Subject: Publira SMTP test\r\n", "Publira SMTP connection test message."} {
		if !strings.Contains(messages[0], want) {
			t.Fatalf("message = %q, want %q in it", messages[0], want)
		}
	}

	code, _, stderr = smtpCommand(t, "", "test", "--to", "nobody")
	if code != 1 || stderr != "publiractl: --to: invalid recipient\n" {
		t.Fatalf("a malformed --to: exit code = %d, stderr = %q", code, stderr)
	}
}

func TestDBSMTPTestExitsOneWhenTheServerRefuses(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	// Nothing listens on the loopback's port 1, so the connection is refused.
	mustSMTPCommand(t, testSecretValue, "set", "--host", "127.0.0.1", "--port", "1", "--encryption", "starttls",
		"--username", "mailer", "--from-address", "no-reply@example.com", "--password-stdin")

	code, _, stderr := smtpCommand(t, "", "test", "--to", "operator@example.com")
	// The audit entry's log line precedes the failure on stderr.
	if code != 1 || !strings.Contains(stderr, "\npubliractl: the test message was not sent (SMTP_TEST_CONNECTION): ") {
		t.Fatalf("exit code = %d, stderr = %q; want the connection failure", code, stderr)
	}
	var outcome, reason string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT outcome, reason FROM platform_audit_logs WHERE action = 'platform_smtp_test_email_sent'`,
	).Scan(&outcome, &reason); err != nil {
		t.Fatalf("read the test's audit entry: %v", err)
	}
	if outcome != "failure" || reason != "SMTP_TEST_CONNECTION" {
		t.Fatalf("audit entry = %s (%s), want a connection failure", outcome, reason)
	}
}

// The saved password is kept only for the server it was saved for: a save that
// names another one with no password is refused naming the password flag and
// leaves the settings as they were.
func TestDBSMTPSetToAnotherServerNeedsThePassword(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	first, second := testutil.StartSMTPServer(t), testutil.StartSMTPServer(t)

	mustSMTPCommand(t, testSecretValue, smtpSetArgs(first, "--password-stdin")...)
	stored := storedSMTPPassword(t, pg)

	code, _, stderr := smtpCommand(t, "", smtpSetArgs(second)...)
	if code != 1 || !strings.Contains(stderr, "publiractl: --password-stdin: the saved password belongs to another server; give the password as well\n") {
		t.Fatalf("exit code = %d, stderr = %q; want the refusal naming the password flag", code, stderr)
	}
	var port int32
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT port FROM platform_smtp_config`).Scan(&port); err != nil {
		t.Fatalf("read platform_smtp_config: %v", err)
	}
	if port != first.Port || storedSMTPPassword(t, pg) != stored {
		t.Fatalf("saved port = %d, want the first server's %d with its password left alone", port, first.Port)
	}

	mustSMTPCommand(t, testSecretValue, smtpSetArgs(second, "--password-stdin")...)
}

type invitationRenderer struct{}

func (invitationRenderer) Render(context.Context, emailrenderer.Request) (emailrenderer.Email, error) {
	return emailrenderer.Email{HTML: "<p>Invitation</p>"}, nil
}

// The worker resolves the platform's settings for every mail it sends, so a
// handler built before a save sends the next mail through what was saved.
func TestDBSMTPSetReachesARunningWorker(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	first, second := testutil.StartSMTPServer(t), testutil.StartSMTPServer(t)

	mustSMTPCommand(t, testSecretValue, smtpSetArgs(first, "--password-stdin")...)
	tenantCommand(t, "", "create", "--name", "Example Comics", "--domain", "comics.example.com", "--default-locale", "en",
		"--initial-admin-email", "owner@comics.example.com", "--initial-admin-email", "editor@comics.example.com")

	cfg, err := config.New()
	if err != nil {
		t.Fatalf("config.New: %v", err)
	}
	encryptor, err := secretcrypto.NewManager(cfg.Encryption.Keys, cfg.Encryption.PrimaryKeyID)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	db := pg.OpenOutboxDB(t)
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: db, Encryptor: encryptor, Mailer: internalsmtp.NewClient(), Renderer: invitationRenderer{},
	})
	events := invitationEvents(t, pg.DB)

	if err := handler(context.Background(), events[0]); err != nil {
		t.Fatalf("deliver the first invitation: %v", err)
	}
	mustSMTPCommand(t, testSecretValue, smtpSetArgs(second, "--password-stdin")...)
	if err := handler(context.Background(), events[1]); err != nil {
		t.Fatalf("deliver the second invitation: %v", err)
	}

	if len(first.Messages()) != 1 || len(second.Messages()) != 1 {
		t.Fatalf("messages = %d on the first server and %d on the second, want one each", len(first.Messages()), len(second.Messages()))
	}
	if !strings.Contains(second.Messages()[0], "To: editor@comics.example.com\r\n") {
		t.Fatalf("the second server got %q, want the second invitation", second.Messages()[0])
	}
}

func invitationEvents(t *testing.T, db *sql.DB) []dbmodels.OutboxEvent {
	t.Helper()
	rows, err := db.QueryContext(context.Background(),
		`SELECT id, tenant_id, event_type, payload, idempotency_key FROM outbox_events WHERE event_type = $1 ORDER BY created_at, id`,
		outbox.EventTypeTenantAdminInvitationEmail)
	if err != nil {
		t.Fatalf("read outbox_events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var events []dbmodels.OutboxEvent
	for rows.Next() {
		var e dbmodels.OutboxEvent
		if err := rows.Scan(&e.ID, &e.TenantID, &e.EventType, &e.Payload, &e.IdempotencyKey); err != nil {
			t.Fatalf("scan outbox_events: %v", err)
		}
		events = append(events, e)
	}
	if len(events) != 2 {
		t.Fatalf("invitation events = %d, want 2", len(events))
	}
	return events
}

func TestSMTPSetHelpSaysABlankPasswordKeepsTheSavedOne(t *testing.T) {
	code, _, stderr := smtpCommand(t, "", "set", "--help")
	if code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	for _, want := range []string{"\n  --port number\n", "\n  --password-stdin\n", "The saved SMTP password is kept when it is left blank at the prompt"} {
		if !strings.Contains(stderr, want) {
			t.Fatalf("usage = %q, want %q in it", stderr, want)
		}
	}
}

// A password in a file is stored as it would be from stdin, and giving it
// through both flags writes nothing.
func TestDBSMTPSetReadsThePasswordFromAFile(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)
	file := writeSecretFile(t, testSecretValue+"\n")

	code, _, stderr := smtpCommand(t, "other", smtpSetArgs(server, "--password-file", file, "--password-stdin")...)
	if code != 2 || !strings.HasPrefix(stderr, "publiractl: --password-stdin and --password-file cannot be given together\n") {
		t.Fatalf("both flags: exit code = %d, stderr = %q", code, stderr)
	}
	var rows int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM platform_smtp_config`).Scan(&rows); err != nil {
		t.Fatalf("count platform_smtp_config: %v", err)
	}
	if rows != 0 {
		t.Fatalf("platform_smtp_config rows = %d after a usage error, want 0", rows)
	}

	mustSMTPCommand(t, "", smtpSetArgs(server, "--password-file", file)...)
	if got := storedSMTPPassword(t, pg); got != testSecretValue {
		t.Fatalf("stored password = %q, want the file's contents", got)
	}
}

// A password in a variable is stored as it would be from a file. Giving it
// through a second flag, or naming a variable that holds nothing, writes
// nothing and names the variable rather than its value.
func TestDBSMTPSetReadsThePasswordFromAVariable(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)
	t.Setenv("SMTP_PASSWORD", testSecretValue)
	t.Setenv("EMPTY_SMTP_PASSWORD", "")

	for _, tc := range []struct {
		name  string
		stdin string
		args  []string
		code  int
		want  string
	}{
		{name: "with a file", code: 2, args: []string{"--password-env", "SMTP_PASSWORD", "--password-file", writeSecretFile(t, "other")}, want: "--password-file and --password-env cannot be given together"},
		{name: "with stdin", code: 2, stdin: "other", args: []string{"--password-env", "SMTP_PASSWORD", "--password-stdin"}, want: "--password-stdin and --password-env cannot be given together"},
		{name: "unset", code: 1, args: []string{"--password-env", "UNSET_SMTP_PASSWORD"}, want: "--password-env names UNSET_SMTP_PASSWORD, which is not set"},
		{name: "empty", code: 1, args: []string{"--password-env", "EMPTY_SMTP_PASSWORD"}, want: "--password-env names EMPTY_SMTP_PASSWORD, which is empty"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr := smtpCommand(t, tc.stdin, smtpSetArgs(server, tc.args...)...)
			if code != tc.code || !strings.HasPrefix(stderr, "publiractl: "+tc.want+"\n") {
				t.Fatalf("exit code = %d, stderr = %q; want %d and %q", code, stderr, tc.code, tc.want)
			}
			if strings.Contains(stderr, testSecretValue) {
				t.Fatalf("stderr = %q, which holds the variable's value", stderr)
			}
		})
	}
	var rows int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM platform_smtp_config`).Scan(&rows); err != nil {
		t.Fatalf("count platform_smtp_config: %v", err)
	}
	if rows != 0 {
		t.Fatalf("platform_smtp_config rows = %d after a usage error, want 0", rows)
	}

	mustSMTPCommand(t, "", smtpSetArgs(server, "--password-env", "SMTP_PASSWORD")...)
	if got := storedSMTPPassword(t, pg); got != testSecretValue {
		t.Fatalf("stored password = %q, want the variable's value", got)
	}
}

// smtpRelayArgs saves the plaintext relay at host:port, which takes no
// credentials, clearing any saved username.
func smtpRelayArgs(server *testutil.SMTPServer, extra ...string) []string {
	return append([]string{
		"set",
		"--host", server.Host,
		"--port", strconv.Itoa(int(server.Port)),
		"--encryption", "none",
		"--username", "",
		"--from-address", "no-reply@example.com",
	}, extra...)
}

// A save with an empty --username asks for no password, even on a terminal,
// and removes the saved one, so settings that signed in move to a relay that takes
// no credentials in one step.
func TestDBSMTPSetWithoutAUsernameClearsTheSavedPassword(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	relay := testutil.StartSMTPRelay(t)

	mustSMTPCommand(t, testSecretValue, smtpSetArgs(relay, "--password-stdin")...)

	// No password is left to type, so a prompt would fail the save.
	var out, errOut bytes.Buffer
	if code := runGroup(t.Context(), &smtpGroup, smtpRelayArgs(relay), terminalConsole(&errOut, ""), &out); code != 0 {
		t.Fatalf("set with an empty --username: exit code = %d\n%s", code, errOut.String())
	}
	if strings.Contains(errOut.String(), "SMTP password") {
		t.Fatalf("set with an empty --username prompted for the password:\n%s", errOut.String())
	}
	var username, encrypted string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT username, password_encrypted FROM platform_smtp_config`,
	).Scan(&username, &encrypted); err != nil {
		t.Fatalf("read platform_smtp_config: %v", err)
	}
	if username != "" || encrypted != "" {
		t.Fatalf("stored username = %q, password = %q; want both cleared", username, encrypted)
	}

	show := mustSMTPCommand(t, "", "show")
	for _, want := range []string{"Username:      none\n", "Password:      not saved\n", "Revision:      2\n"} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = \n%s\nwant a line %q", show, want)
		}
	}

	mustSMTPCommand(t, "", "test", "--to", "operator@example.com")
	if len(relay.Messages()) != 1 {
		t.Fatalf("messages = %d, want 1", len(relay.Messages()))
	}
	if logins := relay.Logins(); len(logins) != 0 {
		t.Fatalf("logins = %v, want the relay sent through without AUTH", logins)
	}
}

// A password has no username to go with when --username is cleared, so it is
// refused naming --username, as the Platform Console refuses it, and the saved
// settings are left as they were.
func TestDBSMTPSetRefusesAPasswordWithoutAUsername(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)
	mustSMTPCommand(t, testSecretValue, smtpSetArgs(server, "--password-stdin")...)

	for _, tc := range []struct {
		name  string
		stdin string
		args  []string
	}{
		{name: "from stdin", stdin: "other", args: smtpRelayArgs(server, "--password-stdin")},
		{name: "from a file", args: smtpRelayArgs(server, "--password-file", writeSecretFile(t, "other\n"))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr := smtpCommand(t, tc.stdin, tc.args...)
			if code != 1 || stderr != "publiractl: --username: username is required with a password\n" {
				t.Fatalf("exit code = %d, stderr = %q; want the refusal naming --username", code, stderr)
			}
		})
	}

	show := mustSMTPCommand(t, "", "show")
	for _, want := range []string{"Username:      mailer\n", "Revision:      1\n"} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = \n%s\nwant a line %q", show, want)
		}
	}
	if got := storedSMTPPassword(t, pg); got != testSecretValue {
		t.Fatalf("stored password = %q, want the one saved first", got)
	}
}

// Settings for a relay hold no password, so they are saved and tested without
// the encryption keys, which smtp test asks for only once a password is saved.
func TestDBSMTPRelayNeedsNoEncryptionKeys(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_KEYS", "")
	relay := testutil.StartSMTPRelay(t)

	mustSMTPCommand(t, "", smtpRelayArgs(relay)...)
	mustSMTPCommand(t, "", "test", "--to", "operator@example.com")
	if len(relay.Messages()) != 1 {
		t.Fatalf("messages = %d, want 1", len(relay.Messages()))
	}

	setEncryptionKeys(t)
	mustSMTPCommand(t, testSecretValue, smtpSetArgs(relay, "--password-stdin")...)
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_KEYS", "")
	t.Setenv("PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID", "")
	code, _, stderr := smtpCommand(t, "", "test", "--to", "operator@example.com")
	if code != 1 || stderr != "publiractl: "+errNoEncryptionKeys.Error()+"\n" {
		t.Fatalf("test of a saved password without the keys: exit code = %d, stderr = %q", code, stderr)
	}
}

// A set changes only what its flags name: the reply-to address and the
// username with its password stay as saved. An empty flag clears its setting.
func TestDBSMTPSetKeepsWhatItsFlagsLeaveOut(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	server := testutil.StartSMTPServer(t)
	mustSMTPCommand(t, testSecretValue, smtpSetArgs(server, "--reply-to", "support@example.com", "--password-stdin")...)

	mustSMTPCommand(t, "", "set", "--from-address", "news@example.com")
	show := mustSMTPCommand(t, "", "show")
	for label, want := range map[string]string{
		"Host":         server.Host,
		"Port":         strconv.Itoa(int(server.Port)),
		"Encryption":   "starttls",
		"Username":     "mailer",
		"Password":     "saved",
		"From address": "news@example.com",
		"Reply-To":     "support@example.com",
		"Revision":     "2",
	} {
		if got := showValue(show, label); got != want {
			t.Fatalf("%s = %q after set --from-address, want %q\n%s", label, got, want, show)
		}
	}
	if got := storedSMTPPassword(t, pg); got != testSecretValue {
		t.Fatalf("stored password = %q, want the one saved first", got)
	}

	mustSMTPCommand(t, "", "set", "--reply-to", "")
	if got := showValue(mustSMTPCommand(t, "", "show"), "Reply-To"); got != "the sender" {
		t.Fatalf("Reply-To = %q after --reply-to \"\", want it cleared", got)
	}
}

// A set refuses to save over settings another session saved after it read
// them, and leaves that session's save as it was.
func TestDBSMTPSetRefusesSettingsChangedSinceItReadThem(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	relay := testutil.StartSMTPRelay(t)
	mustSMTPCommand(t, "", smtpRelayArgs(relay)...)

	code, stderr := runDuringAConcurrentSave(t, pg, "platform_smtp_config", func() (int, string, string) {
		return smtpCommand(t, "", "set", "--from-address", "news@example.com")
	})
	if code != 1 || !strings.Contains(stderr, platformsmtp.ErrConflict.Error()) {
		t.Fatalf("exit code = %d, stderr = %q; want the save refused as a conflict", code, stderr)
	}
	show := mustSMTPCommand(t, "", "show")
	if got := showValue(show, "From address"); got != "no-reply@example.com" {
		t.Fatalf("From address = %q, want the refused save to have written nothing\n%s", got, show)
	}
	if got := showValue(show, "Revision"); got != "2" {
		t.Fatalf("Revision = %q, want the concurrent save's 2\n%s", got, show)
	}
}
