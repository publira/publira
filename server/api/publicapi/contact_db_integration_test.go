package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/tenantwebhooks"
	"github.com/publira/publira/server/internal/testutil"
)

// The contact form is the one reader-writable RPC a guest reaches, and what it
// stores is what the tenant's staff read back through their own RLS-bound role.
// These run against a real database, the way a request does.

// adminContactConsole is the inbox as these tests drive it: AdminContactService
// on the admin role, reached with a staff token.
type adminContactConsole struct {
	client publiraadminv1connect.AdminContactServiceClient
	token  string
	tenant testutil.Tenant
}

func (e *publicDBEnv) openAdminContactConsole(t *testing.T, tenant testutil.Tenant, staff testutil.TenantUser) adminContactConsole {
	t.Helper()

	console := e.openAdminConsole(t, tenant, staff)
	return adminContactConsole{
		client: publiraadminv1connect.NewAdminContactServiceClient(connect.NewClient(connecthttp.NewTransport(console.server.Client(), console.server.URL))),
		token:  console.token,
		tenant: tenant,
	}
}

func (c adminContactConsole) list(t *testing.T) *publiraadminv1.ListContactMessagesResponse {
	t.Helper()

	res, err := c.client.ListContactMessages(testutil.WithBearer(context.Background(), c.token), &publiraadminv1.ListContactMessagesRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: c.tenant.ID.String()},
		Limit:  20,
	})
	if err != nil {
		t.Fatalf("ListContactMessages: %v", err)
	}
	return res
}

// submitContactMessage sends the form as a guest, which is how a reader who
// cannot sign in reaches the tenant.
func (e *publicDBEnv) submitContactMessage(
	t *testing.T,
	tenant testutil.Tenant,
	msg *publirav1.SubmitContactMessageRequest,
) error {
	t.Helper()

	msg.Tenant = tenantContext(tenant)
	_, err := e.contactClient().SubmitContactMessage(context.Background(), msg)
	return err
}

func TestDBContactMessageFromAGuestReachesTheInbox(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT1", "contact1.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF1", "staff@contact1.example.com", "Staff")

	if err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
		ReplyToEmail: "guest@example.test",
		Subject:      "  A question  ",
		Body:         "  Which episodes can I read without an account?  ",
	}); err != nil {
		t.Fatalf("SubmitContactMessage: %v", err)
	}

	console := env.openAdminContactConsole(t, tenant, staff)
	listed := console.list(t)
	if len(listed.Messages) != 1 {
		t.Fatalf("listed %d messages, want 1", len(listed.Messages))
	}

	message := listed.Messages[0]
	if message.ReplyToEmail != "guest@example.test" {
		t.Errorf("reply_to_email = %q", message.ReplyToEmail)
	}
	// Both fields are stored trimmed, so trailing whitespace neither reaches
	// staff nor counts towards the length limits.
	if message.Subject != "A question" {
		t.Errorf("subject = %q", message.Subject)
	}
	if message.Body != "Which episodes can I read without an account?" {
		t.Errorf("body = %q", message.Body)
	}
	if message.SenderPublicId != "" || message.SenderName != "" {
		t.Errorf("a guest was attributed to %q / %q", message.SenderPublicId, message.SenderName)
	}
	if message.HandledAt != "" {
		t.Errorf("a new message is already handled at %q", message.HandledAt)
	}
	if message.CreatedAt == "" {
		t.Error("the message carries no received time")
	}
}

// The mail is queued in the transaction that stores the message, so staff learn
// about it without the submission waiting on a mail server.
func TestDBContactMessageQueuesTheStaffMail(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT2", "contact2.example.com", "Aoto Press")

	if err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
		ReplyToEmail: "guest@example.test",
		Body:         "Please fix my date of birth.",
	}); err != nil {
		t.Fatalf("SubmitContactMessage: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	// Counted before it is read, because reading one row would pass just as
	// well on a submission that queued a second event under another key.
	var queued int
	if err := env.PG.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`,
		tenant.ID, outbox.EventTypeContactMessageStaffEmail,
	).Scan(&queued); err != nil {
		t.Fatalf("count the queued events: %v", err)
	}
	if queued != 1 {
		t.Fatalf("queued %d events, want 1", queued)
	}

	var eventType, idempotencyKey string
	if err := env.PG.DB.QueryRowContext(ctx, `
		SELECT event_type, idempotency_key
		FROM outbox_events
		WHERE tenant_id = $1 AND event_type = $2
	`, tenant.ID, outbox.EventTypeContactMessageStaffEmail).Scan(&eventType, &idempotencyKey); err != nil {
		t.Fatalf("read the queued event: %v", err)
	}
	if eventType != outbox.EventTypeContactMessageStaffEmail {
		t.Errorf("event_type = %q, want %q", eventType, outbox.EventTypeContactMessageStaffEmail)
	}
	if !strings.HasPrefix(idempotencyKey, outbox.EventTypeContactMessageStaffEmail+":") {
		t.Errorf("idempotency_key = %q", idempotencyKey)
	}
}

// contactAcknowledgement is one acknowledgement queued at a tenant, with the
// message it names.
type contactAcknowledgement struct {
	replyTo, reference string
	quotesMessage      bool
}

// contactAcknowledgements answers the acknowledgements queued at the tenant,
// in the order their messages were sent.
func (e *publicDBEnv) contactAcknowledgements(t *testing.T, tenant testutil.Tenant) []contactAcknowledgement {
	t.Helper()

	rows, err := e.PG.DB.QueryContext(t.Context(), `
		SELECT m.reply_to_email, m.reference, o.payload
		FROM outbox_events o
			JOIN contact_messages m ON m.tenant_id = o.tenant_id AND m.id = (o.payload->>'message_id')::uuid
		WHERE o.tenant_id = $1 AND o.event_type = $2
		ORDER BY m.id
	`, tenant.ID, outbox.EventTypeContactMessageReceivedEmail)
	if err != nil {
		t.Fatalf("read the queued acknowledgements: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []contactAcknowledgement
	for rows.Next() {
		var acknowledgement contactAcknowledgement
		var raw []byte
		if err := rows.Scan(&acknowledgement.replyTo, &acknowledgement.reference, &raw); err != nil {
			t.Fatalf("scan an acknowledgement: %v", err)
		}
		var payload outbox.ContactMessageReceivedEmailPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode an acknowledgement: %v", err)
		}
		if payload.TenantID != tenant.ID.String() {
			t.Errorf("tenant_id = %q, want %q", payload.TenantID, tenant.ID)
		}
		acknowledgement.quotesMessage = payload.QuotesMessage
		got = append(got, acknowledgement)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the queued acknowledgements: %v", err)
	}
	return got
}

// Each message is acknowledged once, to the address it gave and with the
// reference its sender was answered with. Only a mail to the confirmed address
// of the account that sent the message may quote it: a guest who gives a
// registered address has not shown it is theirs.
func TestDBContactMessageIsAcknowledgedToItsSender(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACTAK1", "contactak1.example.com", "Aoto Press")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTAKR1", "reader@contactak1.example.com", "Rin Amagai")
	unconfirmed := env.PG.SeedEndUser(t, tenant.ID, "CONTACTAKR2", "unconfirmed@contactak1.example.com", "Sora Kudo")
	if _, err := env.PG.DB.ExecContext(t.Context(), `UPDATE users SET email_verified_at = NULL WHERE id = $1`, unconfirmed.ID); err != nil {
		t.Fatalf("clear the confirmation of the reader's address: %v", err)
	}
	signedIn := testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader))

	var want []contactAcknowledgement
	for _, sent := range []struct {
		name    string
		ctx     context.Context
		replyTo string
		quotes  bool
	}{
		{name: "a guest", ctx: context.Background(), replyTo: "guest@example.test"},
		{name: "a guest giving a reader's address", ctx: context.Background(), replyTo: reader.Email},
		{name: "a reader at their own address", ctx: signedIn, replyTo: "Reader@ContactAK1.example.com", quotes: true},
		{name: "a reader at another address", ctx: signedIn, replyTo: "elsewhere@example.test"},
		{name: "a reader at an address they have not confirmed", ctx: testutil.WithBearer(context.Background(), tokenFor(t, tenant, unconfirmed)), replyTo: unconfirmed.Email},
	} {
		res, err := env.contactClient().SubmitContactMessage(sent.ctx, &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: sent.replyTo,
			Body:         "A question from " + sent.name + ".",
		})
		if err != nil {
			t.Fatalf("SubmitContactMessage from %s: %v", sent.name, err)
		}
		want = append(want, contactAcknowledgement{replyTo: sent.replyTo, reference: res.Reference, quotesMessage: sent.quotes})
	}

	if got := env.contactAcknowledgements(t, tenant); !slices.Equal(got, want) {
		t.Errorf("acknowledgements = %+v, want %+v", got, want)
	}
}

// A message past the mail allowance of the address it gives is refused whole:
// it is neither stored nor acknowledged, and the sender may send it again once
// the allowance is back. A reader's own confirmed address spends none of it.
func TestDBContactMessageRefusesPastTheMailAllowanceOfAnAddress(t *testing.T) {
	t.Parallel()

	policy := platformpolicy.Defaults()
	policy.MailRequestsPerAddress = platformpolicy.HourDay{PerHour: 1, PerDay: 1}
	env := newPublicDBEnvWithMailGuard(t, mailguard.New(testutil.Limiter(), platformpolicy.Fixed(policy), nil))
	tenant := env.seedTenant(t, "CONTACTAK2", "contactak2.example.com", "Aoto Press")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTAKR3", "reader@contactak2.example.com", "Rin Amagai")

	guest := func(body string) error {
		return env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{ReplyToEmail: reader.Email, Body: body})
	}
	if err := guest("The first question."); err != nil {
		t.Fatalf("the first SubmitContactMessage: %v", err)
	}
	// Refused alike both times: the refusal gives its claim on the message back,
	// so the second is not answered as a repeat of one that was stored.
	for range 2 {
		if err := guest("The second question."); connect.CodeOf(err) != connect.CodeResourceExhausted {
			t.Fatalf("the second SubmitContactMessage = %v, want resource_exhausted", err)
		}
	}
	for _, body := range []string{"A reader's question.", "Another."} {
		if _, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: reader.Email,
			Body:         body,
		}); err != nil {
			t.Fatalf("SubmitContactMessage(%q) from the address's own reader: %v", body, err)
		}
	}

	if got := len(env.contactAcknowledgements(t, tenant)); got != 3 {
		t.Errorf("queued %d acknowledgements, want 3", got)
	}
	if got := env.countContactStaffMails(t, tenant); got != 3 {
		t.Errorf("queued %d staff mails, want 3", got)
	}
}

// Every message is a row of its own, with a staff mail of its own, rather than
// the first one standing in for all that follow.
func TestDBContactMessagesAreStoredSeparately(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT9", "contact9.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF9", "staff@contact9.example.com", "Staff")

	for _, body := range []string{"Which episodes can I read without an account?", "Is there an app for phones?"} {
		if err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
			ReplyToEmail: "guest@example.test",
			Body:         body,
		}); err != nil {
			t.Fatalf("SubmitContactMessage(%q): %v", body, err)
		}
	}

	if listed := env.openAdminContactConsole(t, tenant, staff).list(t); len(listed.Messages) != 2 {
		t.Fatalf("listed %d messages, want 2", len(listed.Messages))
	}
	if mails := env.countContactStaffMails(t, tenant); mails != 2 {
		t.Fatalf("queued %d staff mails, want 2", mails)
	}
}

// countContactStaffMails counts the staff mails queued at the tenant, one per
// stored message.
func (e *publicDBEnv) countContactStaffMails(t *testing.T, tenant testutil.Tenant) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var mails int
	if err := e.PG.DB.QueryRowContext(ctx,
		`SELECT COUNT(DISTINCT idempotency_key) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2`,
		tenant.ID, outbox.EventTypeContactMessageStaffEmail,
	).Scan(&mails); err != nil {
		t.Fatalf("count the queued mails: %v", err)
	}
	return mails
}

// A message sent again is refused rather than stored and mailed twice, while
// the same text to another address is a reader correcting where the answer
// should go, and is a message of its own.
func TestDBContactMessageRefusesTheSameMessageFromAGuestAgain(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT17", "contact17.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF17", "staff@contact17.example.com", "Staff")

	send := func(replyTo, body string) error {
		return env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
			ReplyToEmail: replyTo,
			Body:         body,
		})
	}

	if err := send("guest@example.test", "Which episodes can I read without an account?"); err != nil {
		t.Fatalf("the first SubmitContactMessage: %v", err)
	}
	// Surrounding whitespace is trimmed before the comparison, as it is before
	// the message is stored.
	if err := send("guest@example.test", "  Which episodes can I read without an account?\n"); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("the repeated SubmitContactMessage = %v, want already_exists", err)
	}
	if err := send("other@example.test", "Which episodes can I read without an account?"); err != nil {
		t.Fatalf("SubmitContactMessage to another address: %v", err)
	}

	if listed := env.openAdminContactConsole(t, tenant, staff).list(t); len(listed.Messages) != 2 {
		t.Fatalf("listed %d messages, want 2", len(listed.Messages))
	}
	if mails := env.countContactStaffMails(t, tenant); mails != 2 {
		t.Fatalf("queued %d staff mails, want 2", mails)
	}
}

// A signed-in reader's repeat is told apart by the account rather than by the
// client, so two readers behind one address may send the same words, and one
// reader cannot send them twice.
func TestDBContactMessageRefusesTheSameMessageFromAReaderAgain(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT18", "contact18.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF18", "staff@contact18.example.com", "Staff")
	first := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRDR18", "first@contact18.example.com", "Rin Amagai")
	second := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRDR19", "second@contact18.example.com", "Sora Kudo")

	const body = "I cannot open the episode I bought."
	send := func(reader testutil.TenantUser) error {
		_, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: "shared@example.test",
			Body:         body,
		})
		return err
	}

	if err := send(first); err != nil {
		t.Fatalf("SubmitContactMessage from the first reader: %v", err)
	}
	if err := send(second); err != nil {
		t.Fatalf("SubmitContactMessage from the second reader: %v", err)
	}
	if err := send(first); connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("the first reader's repeated SubmitContactMessage = %v, want already_exists", err)
	}

	if listed := env.openAdminContactConsole(t, tenant, staff).list(t); len(listed.Messages) != 2 {
		t.Fatalf("listed %d messages, want 2", len(listed.Messages))
	}
}

func TestDBContactMessageFromASignedInReaderCarriesTheAccount(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT3", "contact3.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF3", "staff@contact3.example.com", "Staff")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRDR3", "reader@contact3.example.com", "Rin Amagai")

	// The reply-to address is the reader's to choose, and is deliberately not
	// the one on their account: staff answer where they were asked to.
	if _, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.SubmitContactMessageRequest{
		Tenant:       tenantContext(tenant),
		ReplyToEmail: "elsewhere@example.test",
		Body:         "The date of birth on my account is wrong.",
	}); err != nil {
		t.Fatalf("SubmitContactMessage: %v", err)
	}

	console := env.openAdminContactConsole(t, tenant, staff)
	listed := console.list(t)
	if len(listed.Messages) != 1 {
		t.Fatalf("listed %d messages, want 1", len(listed.Messages))
	}
	message := listed.Messages[0]
	if message.SenderPublicId != reader.PublicID {
		t.Errorf("sender_public_id = %q, want %q", message.SenderPublicId, reader.PublicID)
	}
	if message.SenderName != "Rin Amagai" {
		t.Errorf("sender_name = %q", message.SenderName)
	}
	if message.ReplyToEmail != "elsewhere@example.test" {
		t.Errorf("reply_to_email = %q", message.ReplyToEmail)
	}
}

// A session the API rejects sends the message as a guest's: the reader is not
// refused, and the message names no account the API could not confirm.
func TestDBContactMessageWithARejectedSessionIsSentAsAGuest(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT13", "contact13.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTSTF13", "staff@contact13.example.com", "Staff")
	expired := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRD13A", "expired@contact13.example.com", "Rin Amagai")
	suspended := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRD13B", "suspended@contact13.example.com", "Sora Kiyose")

	expiredToken, _, err := testutil.TokenManager().Issue(
		expired.PublicID,
		auth.AudiencePublic,
		tenant.ID.String(),
		expired.Role,
		expired.CredentialsVersion,
		time.Now().Add(-auth.AccessTokenTTL-time.Minute),
	)
	if err != nil {
		t.Fatalf("issue an expired access token: %v", err)
	}
	suspendedToken := tokenFor(t, tenant, suspended)
	env.suspendUser(t, suspended)

	for _, sent := range []struct {
		token string
		body  string
	}{
		{token: expiredToken, body: "My session ended before I could send this."},
		{token: suspendedToken, body: "Why was my account suspended?"},
	} {
		if _, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), sent.token), &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: "reader@example.test",
			Body:         sent.body,
		}); err != nil {
			t.Fatalf("SubmitContactMessage(%q): %v", sent.body, err)
		}
	}

	console := env.openAdminContactConsole(t, tenant, staff)
	listed := console.list(t)
	if len(listed.Messages) != 2 {
		t.Fatalf("listed %d messages, want 2", len(listed.Messages))
	}
	for _, message := range listed.Messages {
		if message.SenderPublicId != "" || message.SenderName != "" {
			t.Errorf("%q was attributed to %q / %q, want a guest", message.Body, message.SenderPublicId, message.SenderName)
		}
	}
}

func TestDBContactMessageRefusesWhatTheColumnsCannotHold(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACT4", "contact4.example.com", "Aoto Press")

	for _, testCase := range []struct {
		name    string
		message *publirav1.SubmitContactMessageRequest
	}{
		{
			name:    "no reply-to address",
			message: &publirav1.SubmitContactMessageRequest{Body: "Hello."},
		},
		{
			name:    "a reply-to address that is not one",
			message: &publirav1.SubmitContactMessageRequest{ReplyToEmail: "not-an-address", Body: "Hello."},
		},
		{
			// net/mail accepts `Name <a@b>`, which is not what a field labelled
			// "email address" asked the reader for.
			name:    "a reply-to address with a display name on it",
			message: &publirav1.SubmitContactMessageRequest{ReplyToEmail: "Rin <rin@example.test>", Body: "Hello."},
		},
		{
			name:    "a body of nothing but whitespace",
			message: &publirav1.SubmitContactMessageRequest{ReplyToEmail: "guest@example.test", Body: "   \n  "},
		},
		{
			name: "a body past the limit",
			message: &publirav1.SubmitContactMessageRequest{
				ReplyToEmail: "guest@example.test",
				Body:         strings.Repeat("あ", maxContactBodyRunes+1),
			},
		},
		{
			name: "a subject past the limit",
			message: &publirav1.SubmitContactMessageRequest{
				ReplyToEmail: "guest@example.test",
				Subject:      strings.Repeat("あ", maxContactSubjectRunes+1),
				Body:         "Hello.",
			},
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			err := env.submitContactMessage(t, tenant, testCase.message)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("SubmitContactMessage = %v, want invalid_argument", err)
			}
		})
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var stored int
	if err := env.PG.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM contact_messages WHERE tenant_id = $1`, tenant.ID).Scan(&stored); err != nil {
		t.Fatalf("count contact messages: %v", err)
	}
	if stored != 0 {
		t.Errorf("%d messages were stored by refused submissions", stored)
	}
}

// The client's allowance is the only one a guest spends, so it is what has to
// stop a form nobody is signed in to.
func TestDBContactMessageRefusesAGuestPastTheClientAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.Community.ContactMessagePerClient = platformpolicy.HourDay{PerHour: 1, PerDay: 1}
	}))
	tenant := env.seedTenant(t, "CONTACT5", "contact5.example.com", "Aoto Press")

	if err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
		ReplyToEmail: "guest@example.test",
		Body:         "The first question.",
	}); err != nil {
		t.Fatalf("the first SubmitContactMessage: %v", err)
	}

	err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
		ReplyToEmail: "guest@example.test",
		Body:         "The second question.",
	})
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second SubmitContactMessage = %v, want resource_exhausted", err)
	}
	if got := len(env.contactAcknowledgements(t, tenant)); got != 1 {
		t.Errorf("queued %d acknowledgements, want that of the first message alone", got)
	}
}

// The account's allowance is charged on top of the client's, so signing up does
// not widen what one client may send.
func TestDBContactMessageRefusesAReaderPastTheAccountAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.Community.ContactMessagePerAccount = platformpolicy.HourDay{PerHour: 1, PerDay: 1}
	}))
	tenant := env.seedTenant(t, "CONTACT6", "contact6.example.com", "Aoto Press")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRDR6", "reader@contact6.example.com", "Rin Amagai")
	token := tokenFor(t, tenant, reader)

	send := func(body string) error {
		_, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), token), &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: "reader@contact6.example.com",
			Body:         body,
		})
		return err
	}

	if err := send("The first question."); err != nil {
		t.Fatalf("the first SubmitContactMessage: %v", err)
	}
	if err := send("The second question."); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("the second SubmitContactMessage = %v, want resource_exhausted", err)
	}
}

// subscribeToContactMessages saves an endpoint on the tenant that subscribed
// to contact_message.received, and one beside it that did not.
func subscribeToContactMessages(t *testing.T, db *sql.DB, tenantID uuid.UUID) {
	t.Helper()

	if _, err := db.ExecContext(context.Background(), `
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $3, 'https://helpdesk.example.com/publira', 'sealed', 'whsec_••••', ARRAY['contact_message.received']),
			($2, $3, 'https://cms.example.com/publira', 'sealed', 'whsec_••••', ARRAY['comment.posted'])
	`, uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), tenantID); err != nil {
		t.Fatalf("insert webhook endpoints: %v", err)
	}
}

// contactMessageDeliveries answers the data of every contact_message.received
// delivery owed on the tenant, oldest first, each to the endpoint that
// subscribed to it. It fails on data that names the address the reader asked
// to be answered at.
func contactMessageDeliveries(t *testing.T, db *sql.DB, tenantID uuid.UUID) []tenantwebhooks.ContactMessage {
	t.Helper()

	rows, err := db.QueryContext(context.Background(), `
		SELECT e.url, d.payload->'data'
		FROM webhook_deliveries d
			JOIN tenant_webhook_endpoints e ON e.tenant_id = d.tenant_id AND e.id = d.endpoint_id
		WHERE d.tenant_id = $1 AND d.event_type = 'contact_message.received'
		ORDER BY d.created_at, d.id
	`, tenantID)
	if err != nil {
		t.Fatalf("read webhook deliveries: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []tenantwebhooks.ContactMessage
	for rows.Next() {
		var url string
		var raw []byte
		if err := rows.Scan(&url, &raw); err != nil {
			t.Fatalf("scan webhook delivery: %v", err)
		}
		if url != "https://helpdesk.example.com/publira" {
			t.Errorf("a delivery is owed to %s, which did not subscribe to it", url)
		}
		if strings.Contains(string(raw), "@") {
			t.Errorf("data = %s, want no address in it", raw)
		}
		var data tenantwebhooks.ContactMessage
		if err := json.Unmarshal(raw, &data); err != nil {
			t.Fatalf("decode webhook delivery: %v", err)
		}
		got = append(got, data)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read webhook deliveries: %v", err)
	}
	return got
}

// A message sent through the form owes contact_message.received once, in the
// transaction that stores it: a guest's names no reader, a signed-in reader's
// names their account, and neither carries the address to answer at.
func TestDBContactMessageOwesContactMessageReceived(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACTWH1", "contact-webhook.example.com", "Aoto Press")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTWHR1", "reader@contact-webhook.example.com", "Rin Amagai")
	subscribeToContactMessages(t, env.PG.DB, tenant.ID)

	if err := env.submitContactMessage(t, tenant, &publirav1.SubmitContactMessageRequest{
		ReplyToEmail: "guest@example.test",
		Body:         "Which episodes can I read without an account?",
	}); err != nil {
		t.Fatalf("SubmitContactMessage (guest): %v", err)
	}
	if _, err := env.contactClient().SubmitContactMessage(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.SubmitContactMessageRequest{
		Tenant:       tenantContext(tenant),
		ReplyToEmail: "elsewhere@example.test",
		Subject:      "My date of birth",
		Body:         "The date of birth on my account is wrong.",
	}); err != nil {
		t.Fatalf("SubmitContactMessage (reader): %v", err)
	}

	var publicIDs []string
	rows, err := env.PG.DB.QueryContext(context.Background(), `
		SELECT public_id FROM contact_messages WHERE tenant_id = $1 ORDER BY created_at, id
	`, tenant.ID)
	if err != nil {
		t.Fatalf("read contact messages: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var publicID string
		if err := rows.Scan(&publicID); err != nil {
			t.Fatalf("scan contact message: %v", err)
		}
		publicIDs = append(publicIDs, publicID)
	}
	if len(publicIDs) != 2 {
		t.Fatalf("stored %d contact messages, want 2", len(publicIDs))
	}

	got := contactMessageDeliveries(t, env.PG.DB, tenant.ID)
	if len(got) != 2 {
		t.Fatalf("owed %d contact_message.received deliveries, want 2: %+v", len(got), got)
	}
	guest, signedIn := got[0], got[1]
	if guest.MessagePublicID != publicIDs[0] || guest.Reply || guest.Subject != "" ||
		guest.Body != "Which episodes can I read without an account?" ||
		guest.ReaderPublicID != "" || guest.ReaderName != "" || guest.ReceivedAt == "" {
		t.Errorf("guest's message = %+v, want message %s with no subject and no reader", guest, publicIDs[0])
	}
	if signedIn.MessagePublicID != publicIDs[1] || signedIn.Reply || signedIn.Subject != "My date of birth" ||
		signedIn.Body != "The date of birth on my account is wrong." ||
		signedIn.ReaderPublicID != reader.PublicID || signedIn.ReaderName != "Rin Amagai" || signedIn.ReceivedAt == "" {
		t.Errorf("reader's message = %+v, want message %s from %s", signedIn, publicIDs[1], reader.PublicID)
	}
}

func (c adminContactConsole) byReference(reference string) (*publiraadminv1.ContactMessage, error) {
	res, err := c.client.GetContactMessageByReference(testutil.WithBearer(context.Background(), c.token), &publiraadminv1.GetContactMessageByReferenceRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: c.tenant.ID.String()},
		Reference: reference,
	})
	if err != nil {
		return nil, err
	}
	return res.Message, nil
}

// The reference a reader is answered with is what staff find the message by,
// in the tenant it was sent to and nowhere else.
func TestDBContactMessageIsFoundByTheReferenceItsReaderWasGiven(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "CONTACTREF1", "contactref1.example.com", "Aoto Press")
	staff := env.PG.SeedTenantAdmin(t, tenant.ID, "CONTACTRFS1", "staff@contactref1.example.com", "Staff")
	reader := env.PG.SeedEndUser(t, tenant.ID, "CONTACTRFR1", "mika@contactref1.example.com", "Mika")
	other := env.seedTenant(t, "CONTACTREF2", "contactref2.example.com", "Other Press")
	otherStaff := env.PG.SeedTenantAdmin(t, other.ID, "CONTACTRFS2", "staff@contactref2.example.com", "Staff")

	submit := func(ctx context.Context, body string) string {
		t.Helper()
		res, err := env.contactClient().SubmitContactMessage(ctx, &publirav1.SubmitContactMessageRequest{
			Tenant:       tenantContext(tenant),
			ReplyToEmail: reader.Email,
			Body:         body,
		})
		if err != nil {
			t.Fatalf("SubmitContactMessage: %v", err)
		}
		if res.Reference == "" {
			t.Fatal("the submission was answered without a reference")
		}
		return res.Reference
	}
	signedIn := submit(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), "My ticket does not work.")
	// A guest who gives the reader's address is still a guest.
	guest := submit(context.Background(), "I cannot sign in.")
	if signedIn == guest {
		t.Fatalf("two messages share the reference %q", guest)
	}

	console := env.openAdminContactConsole(t, tenant, staff)
	message, err := console.byReference(" " + strings.ToLower(strings.ReplaceAll(signedIn, "-", " ")))
	if err != nil {
		t.Fatalf("GetContactMessageByReference: %v", err)
	}
	if message.Body != "My ticket does not work." || message.Reference != signedIn || message.SenderUserId != reader.ID.String() {
		t.Errorf("found (%q, %q, sender %q), want the reader's own message", message.Body, message.Reference, message.SenderUserId)
	}
	if message.PublicId == signedIn || message.Id == signedIn {
		t.Errorf("the reference %q is an identifier of the message", signedIn)
	}
	message, err = console.byReference(guest)
	if err != nil {
		t.Fatalf("GetContactMessageByReference for a guest: %v", err)
	}
	if message.Body != "I cannot sign in." || message.SenderUserId != "" || message.SenderPublicId != "" {
		t.Errorf("found (%q, sender %q / %q), want the guest's message with no sender", message.Body, message.SenderUserId, message.SenderPublicId)
	}

	if _, err := env.openAdminContactConsole(t, other, otherStaff).byReference(signedIn); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("another tenant's lookup: %v, want not_found", err)
	}
	if _, err := console.byReference("00000-00000"); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("an unused reference: %v, want not_found", err)
	}
	if _, err := console.byReference(message.PublicId); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a public id as the reference: %v, want invalid_argument", err)
	}
}
