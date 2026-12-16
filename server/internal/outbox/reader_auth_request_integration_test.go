package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

// The sign-up, password reset, and verification resend forms record a request
// and answer; these handlers are where the address is looked up and the case it
// is in decides what gets written. They run as publira_outbox, the role the
// worker connects as, so the writes are checked against the grants that role
// really has.

type readerRequestEnv struct {
	pg     *testutil.PostgresEnv
	tenant testutil.Tenant
	cfg    outbox.EmailHandlerConfig
}

func newReaderRequestEnv(t *testing.T) readerRequestEnv {
	t.Helper()

	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	return readerRequestEnvOn(t, pg)
}

// newIsolatedReaderRequestEnv is [newReaderRequestEnv] on a database of the
// test's own, for a test that calls t.Parallel.
func newIsolatedReaderRequestEnv(t *testing.T) readerRequestEnv {
	t.Helper()

	return readerRequestEnvOn(t, testutil.StartIsolatedPostgres(t))
}

func readerRequestEnvOn(t *testing.T, pg *testutil.PostgresEnv) readerRequestEnv {
	t.Helper()

	tenant := pg.SeedTenant(t, "READERREQ001", "reader-request.example.com", "Reader Request Tenant")
	return readerRequestEnv{
		pg:     pg,
		tenant: tenant,
		cfg:    outbox.EmailHandlerConfig{DB: pg.OpenOutboxDB(t)},
	}
}

func (e readerRequestEnv) count(t *testing.T, query string, args ...any) int {
	t.Helper()

	var count int
	if err := e.pg.DB.QueryRow(query, args...).Scan(&count); err != nil {
		t.Fatalf("count rows: %v", err)
	}
	return count
}

func (e readerRequestEnv) signupEvent(t *testing.T, payload outbox.ReaderSignupRequestPayload) dbmodels.OutboxEvent {
	t.Helper()

	payload.TenantID = e.tenant.ID.String()
	if payload.UserID == "" {
		payload.UserID = uuid.Must(uuid.NewV7()).String()
	}
	if payload.Name == "" {
		payload.Name = "Newcomer"
	}
	if payload.PasswordHash == "" {
		hash, err := auth.HashPassword("newcomer-password")
		if err != nil {
			t.Fatalf("hash password: %v", err)
		}
		payload.PasswordHash = hash
	}
	return newReaderOutboxEvent(t, e.tenant.ID, outbox.EventTypeReaderSignupRequest, payload, "test:signup-request")
}

func (e readerRequestEnv) process(t *testing.T, handler outbox.Handler, event dbmodels.OutboxEvent) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := handler(ctx, event); err != nil {
		t.Fatalf("process %s: %v", event.EventType, err)
	}
}

func TestReaderSignupRequestOpensAnInactiveAccountForAFreeAddress(t *testing.T) {
	env := newReaderRequestEnv(t)
	terms := env.pg.SeedPage(t, env.tenant.ID, testutil.PageSeed{Slug: "tos", Title: "Terms of Service", Published: true})
	userID := uuid.Must(uuid.NewV7())
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{
		UserID:               userID.String(),
		Email:                "newcomer@reader-request.example.com",
		BirthDate:            "2000-04-02",
		AgreedPageVersionIDs: []string{terms.VersionID.String()},
	})

	env.process(t, outbox.NewReaderSignupRequestHandler(env.cfg), event)

	var status string
	var verified bool
	var birthDate sql.NullTime
	if err := env.pg.DB.QueryRow(`
		SELECT status, email_verified_at IS NOT NULL, birth_date FROM users WHERE id = $1
	`, userID).Scan(&status, &verified, &birthDate); err != nil {
		t.Fatalf("read the new account: %v", err)
	}
	if status != "inactive" || verified {
		t.Fatalf("account status = %q, verified = %v, want inactive and unverified", status, verified)
	}
	if !birthDate.Valid || birthDate.Time.Format(time.DateOnly) != "2000-04-02" {
		t.Fatalf("birth_date = %v, want 2000-04-02", birthDate)
	}
	if consents := env.count(t, `
		SELECT count(*) FROM user_page_consents WHERE user_id = $1 AND page_version_id = $2
	`, userID, terms.VersionID); consents != 1 {
		t.Fatalf("recorded consents = %d, want 1", consents)
	}
	if tokens := env.count(t, `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, userID); tokens != 1 {
		t.Fatalf("verification tokens = %d, want 1", tokens)
	}
	if mails := env.count(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_verification_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = 'reader_email_verification_email' AND token.user_id = $1
	`, userID); mails != 1 {
		t.Fatalf("queued verification mails = %d, want 1", mails)
	}
}

// The account a sign-up opens owes the tenant's webhook endpoint that
// subscribed to it one reader.signed_up, its address not yet confirmed.
func TestReaderSignupRequestOwesTheWebhookEndpointItsSignUp(t *testing.T) {
	env := newReaderRequestEnv(t)
	if _, err := env.pg.DB.Exec(`
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://crm.example.com/publira', 'sealed', 'whsec_••••', ARRAY['reader.signed_up'])
	`, uuid.Must(uuid.NewV7()), env.tenant.ID); err != nil {
		t.Fatalf("insert webhook endpoint: %v", err)
	}
	userID := uuid.Must(uuid.NewV7())
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{
		UserID: userID.String(),
		Email:  "hooked@reader-request.example.com",
	})
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)
	env.process(t, handler, event)
	env.process(t, handler, event)

	var publicID string
	if err := env.pg.DB.QueryRow(`SELECT public_id FROM users WHERE id = $1`, userID).Scan(&publicID); err != nil {
		t.Fatalf("read the new account: %v", err)
	}
	if got := env.count(t, `
		SELECT count(*) FROM webhook_deliveries
		WHERE tenant_id = $1
			AND event_type = 'reader.signed_up'
			AND payload->'data'->>'reader_public_id' = $2
			AND payload->'data'->>'email' = 'hooked@reader-request.example.com'
			AND payload->'data'->>'email_verified' = 'false'
	`, env.tenant.ID, publicID); got != 1 {
		t.Fatalf("reader.signed_up deliveries = %d, want 1", got)
	}
}

func TestReaderSignupRequestNotifiesTheOwnerOfARegisteredAddress(t *testing.T) {
	env := newReaderRequestEnv(t)
	member := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "member@reader-request.example.com", "Member")
	var before string
	if err := env.pg.DB.QueryRow(`SELECT password_hash FROM users WHERE id = $1`, member.ID).Scan(&before); err != nil {
		t.Fatalf("read the account: %v", err)
	}
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: member.Email})

	env.process(t, outbox.NewReaderSignupRequestHandler(env.cfg), event)

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE email = $1`, member.Email); accounts != 1 {
		t.Fatalf("accounts for %s = %d, want 1", member.Email, accounts)
	}
	var after string
	if err := env.pg.DB.QueryRow(`SELECT password_hash FROM users WHERE id = $1`, member.ID).Scan(&after); err != nil {
		t.Fatalf("read the account: %v", err)
	}
	if after != before {
		t.Fatal("the sign-up changed the password of the account it collided with")
	}
	if notices := env.count(t, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_signup_attempt_notice_email' AND payload ->> 'user_id' = $1
	`, member.ID.String()); notices != 1 {
		t.Fatalf("queued notices = %d, want 1", notices)
	}
	if mails := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'`); mails != 0 {
		t.Fatalf("queued verification mails = %d, want none", mails)
	}
}

// The worker is at-least-once: a request whose writes committed can be handed
// over again when marking it done failed. The retry recognises the account it
// opened instead of mistaking it for somebody else's.
func TestReaderSignupRequestRetriedAfterItCommittedChangesNothing(t *testing.T) {
	env := newReaderRequestEnv(t)
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: "newcomer@reader-request.example.com"})
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)

	env.process(t, handler, event)
	env.process(t, handler, event)

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE email = 'newcomer@reader-request.example.com'`); accounts != 1 {
		t.Fatalf("accounts = %d, want 1", accounts)
	}
	if mails := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'`); mails != 1 {
		t.Fatalf("queued verification mails = %d, want 1", mails)
	}
	if notices := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_signup_attempt_notice_email'`); notices != 0 {
		t.Fatalf("queued notices = %d, want none", notices)
	}
}

// Two sign-ups for one free address: the first opens the account and the second
// finds it, so its owner hears about the second rather than getting a second
// account.
func TestReaderSignupRequestForAnAddressAnotherRequestJustTookSendsTheNotice(t *testing.T) {
	env := newReaderRequestEnv(t)
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)
	first := env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: "newcomer@reader-request.example.com"})
	second := env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: "newcomer@reader-request.example.com"})

	env.process(t, handler, first)
	env.process(t, handler, second)

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE email = 'newcomer@reader-request.example.com'`); accounts != 1 {
		t.Fatalf("accounts = %d, want 1", accounts)
	}
	if notices := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_signup_attempt_notice_email'`); notices != 1 {
		t.Fatalf("queued notices = %d, want 1", notices)
	}
}

// A tagged variant of an account's address reaches the same inbox, so a
// sign-up with one opens nothing and is answered the way a sign-up with the
// account's own address is: by a notice, sent to the address typed, in the
// form emailaddress.Normalize answers.
func TestReaderSignupRequestForATaggedVariantOfARegisteredAddressSendsTheNotice(t *testing.T) {
	env := newReaderRequestEnv(t)
	member := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "john@reader-request.example.com", "John")
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: "John+2@Reader-Request.example.com"})

	env.process(t, outbox.NewReaderSignupRequestHandler(env.cfg), event)

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE tenant_id = $1`, env.tenant.ID); accounts != 1 {
		t.Fatalf("accounts = %d, want only the one already there", accounts)
	}
	if notices := env.count(t, `
		SELECT count(*) FROM outbox_events
		WHERE event_type = 'reader_signup_attempt_notice_email'
			AND payload ->> 'user_id' = $1
			AND payload ->> 'email' = 'john+2@reader-request.example.com'
	`, member.ID.String()); notices != 1 {
		t.Fatalf("queued notices to the typed address = %d, want 1", notices)
	}
	if mails := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'`); mails != 0 {
		t.Fatalf("queued verification mails = %d, want none", mails)
	}
}

// A tag is only a reason to look for the inbox, not a reason to refuse: with no
// account holding it, the account opens with the address stored as typed.
func TestReaderSignupRequestForATaggedAddressOfAFreeInboxOpensTheAccountAsTyped(t *testing.T) {
	env := newReaderRequestEnv(t)
	userID := uuid.Must(uuid.NewV7())
	event := env.signupEvent(t, outbox.ReaderSignupRequestPayload{UserID: userID.String(), Email: "jane+news@reader-request.example.com"})

	env.process(t, outbox.NewReaderSignupRequestHandler(env.cfg), event)

	var email string
	if err := env.pg.DB.QueryRow(`SELECT email FROM users WHERE id = $1`, userID).Scan(&email); err != nil {
		t.Fatalf("read the new account: %v", err)
	}
	if email != "jane+news@reader-request.example.com" {
		t.Fatalf("stored email = %q, want the address as typed", email)
	}
	if mails := env.count(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_verification_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = 'reader_email_verification_email' AND token.user_id = $1
	`, userID); mails != 1 {
		t.Fatalf("queued verification mails = %d, want 1", mails)
	}
}

// Accounts that already share an inbox stay as they are: a sign-up for either
// address, or for a third tag of it, opens nothing and removes nothing.
func TestReaderSignupRequestLeavesAccountsThatAlreadyShareAnInbox(t *testing.T) {
	env := newReaderRequestEnv(t)
	plain := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "john@reader-request.example.com", "John")
	tagged := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU02", "john+a@reader-request.example.com", "John A")
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)

	env.process(t, handler, env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: tagged.Email}))
	env.process(t, handler, env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: "john+b@reader-request.example.com"}))

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE id IN ($1, $2)`, plain.ID, tagged.ID); accounts != 2 {
		t.Fatalf("accounts left = %d, want both", accounts)
	}
	if accounts := env.count(t, `SELECT count(*) FROM users WHERE tenant_id = $1`, env.tenant.ID); accounts != 2 {
		t.Fatalf("accounts = %d, want no new one", accounts)
	}
	// The address the tenant holds exactly is the account a sign-up with it
	// collided with; a tag neither holds falls to the older account.
	for _, want := range []struct {
		user  uuid.UUID
		email string
	}{
		{user: tagged.ID, email: tagged.Email},
		{user: plain.ID, email: "john+b@reader-request.example.com"},
	} {
		if notices := env.count(t, `
			SELECT count(*) FROM outbox_events
			WHERE event_type = 'reader_signup_attempt_notice_email'
				AND payload ->> 'user_id' = $1 AND payload ->> 'email' = $2
		`, want.user.String(), want.email); notices != 1 {
			t.Fatalf("notices to %s for %s = %d, want 1", want.email, want.user, notices)
		}
	}
}

// Sign-ups for different tags of one free inbox handled at once open one
// account between them, which the unique index on the address alone could not
// guarantee.
func TestReaderSignupRequestsForTagsOfOneInboxOpenOneAccountUnderConcurrentProcessing(t *testing.T) {
	env := newReaderRequestEnv(t)
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)
	events := make([]dbmodels.OutboxEvent, testutil.ConcurrentRequests)
	for i := range events {
		events[i] = env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: fmt.Sprintf("newcomer+%d@reader-request.example.com", i)})
	}
	var next atomic.Int32

	testutil.RunConcurrently(t, testutil.ConcurrentRequests, func() error {
		return handler(context.Background(), events[next.Add(1)-1])
	})

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE tenant_id = $1`, env.tenant.ID); accounts != 1 {
		t.Fatalf("accounts = %d, want 1", accounts)
	}
	if notices := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_signup_attempt_notice_email'`); notices != testutil.ConcurrentRequests-1 {
		t.Fatalf("queued notices = %d, want %d", notices, testutil.ConcurrentRequests-1)
	}
}

func (e readerRequestEnv) addressEvent(t *testing.T, eventType, email string) dbmodels.OutboxEvent {
	t.Helper()

	return newReaderOutboxEvent(t, e.tenant.ID, eventType, map[string]string{
		"tenant_id": e.tenant.ID.String(),
		"email":     email,
	}, "test:"+eventType)
}

// queuedEvent reads back the one event of a type a handler queued, so the
// handler for it can take it the way the worker would.
func (e readerRequestEnv) queuedEvent(t *testing.T, eventType string) dbmodels.OutboxEvent {
	t.Helper()

	var event dbmodels.OutboxEvent
	if err := e.pg.DB.QueryRow(`
		SELECT id, tenant_id, event_type, payload, idempotency_key
		FROM outbox_events
		WHERE event_type = $1
	`, eventType).Scan(&event.ID, &event.TenantID, &event.EventType, &event.Payload, &event.IdempotencyKey); err != nil {
		t.Fatalf("read the queued %s: %v", eventType, err)
	}
	event.Status = outbox.StatusPending
	event.AvailableAt = time.Now()
	return event
}

func TestReaderPasswordResetRequestIssuesALinkOnlyForARegisteredAddress(t *testing.T) {
	env := newReaderRequestEnv(t)
	member := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "member@reader-request.example.com", "Member")
	handler := outbox.NewReaderPasswordResetRequestHandler(env.cfg)

	env.process(t, handler, env.addressEvent(t, outbox.EventTypeReaderPasswordResetRequest, "stranger@reader-request.example.com"))
	if rows := env.count(t, `SELECT count(*) FROM outbox_events`); rows != 0 {
		t.Fatalf("queued events for an unknown address = %d, want none", rows)
	}

	registered := env.addressEvent(t, outbox.EventTypeReaderPasswordResetRequest, member.Email)
	env.process(t, handler, registered)
	// A retry of the committed request finds its mail queued and stops there.
	env.process(t, handler, registered)

	if tokens := env.count(t, `
		SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1 AND id = $2
	`, member.ID, registered.ID); tokens != 1 {
		t.Fatalf("reset tokens named after the request = %d, want 1", tokens)
	}
	if mails := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_password_reset_email'`); mails != 1 {
		t.Fatalf("queued reset mails = %d, want 1", mails)
	}
}

func TestReaderEmailVerificationRequestIssuesALinkOnlyForAnUnconfirmedAccount(t *testing.T) {
	env := newReaderRequestEnv(t)
	pending := env.pg.SeedUnverifiedEndUser(t, env.tenant.ID, "READERREQU01", "pending@reader-request.example.com", "Pending")
	member := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU02", "member@reader-request.example.com", "Member")
	handler := outbox.NewReaderEmailVerificationRequestHandler(env.cfg)

	for _, email := range []string{"stranger@reader-request.example.com", member.Email, pending.Email} {
		env.process(t, handler, env.addressEvent(t, outbox.EventTypeReaderEmailVerificationRequest, email))
	}

	if tokens := env.count(t, `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, member.ID); tokens != 0 {
		t.Fatalf("verification tokens for the confirmed account = %d, want none", tokens)
	}
	mails := env.count(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_verification_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = 'reader_email_verification_email' AND token.user_id = $1
	`, pending.ID)
	if mails != 1 {
		t.Fatalf("queued verification mails for the unconfirmed account = %d, want 1", mails)
	}
	if all := env.count(t, `SELECT count(*) FROM outbox_events`); all != 1 {
		t.Fatalf("queued events = %d, want only the one for the unconfirmed account", all)
	}
}

// The sign-up attempt notice is mailed to the address the sign-up typed, tag
// and all, and sends the reader to these forms with it. Typed there, it reaches
// the account the notice was about, and the link goes to the address that
// account holds rather than to the one typed.
func TestReaderAddressRequestsForATaggedVariantReachTheAccountOfTheInbox(t *testing.T) {
	cases := []struct {
		name        string
		requestType string
		request     func(outbox.EmailHandlerConfig) outbox.Handler
		mailType    string
		mail        func(outbox.EmailHandlerConfig) outbox.Handler
		seed        func(*testing.T, *testutil.PostgresEnv, uuid.UUID) testutil.TenantUser
	}{
		{
			name:        "password reset",
			requestType: outbox.EventTypeReaderPasswordResetRequest,
			request:     outbox.NewReaderPasswordResetRequestHandler,
			mailType:    outbox.EventTypeReaderPasswordResetEmail,
			mail:        outbox.NewReaderPasswordResetEmailHandler,
			seed: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID) testutil.TenantUser {
				return pg.SeedEndUser(t, tenantID, "READERREQU01", "reader@reader-request.example.com", "Reader")
			},
		},
		{
			name:        "email verification",
			requestType: outbox.EventTypeReaderEmailVerificationRequest,
			request:     outbox.NewReaderEmailVerificationRequestHandler,
			mailType:    outbox.EventTypeReaderEmailVerificationEmail,
			mail:        outbox.NewReaderEmailVerificationEmailHandler,
			seed: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID) testutil.TenantUser {
				return pg.SeedUnverifiedEndUser(t, tenantID, "READERREQU01", "reader@reader-request.example.com", "Reader")
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(tenantorigin.SchemeEnv, "")
			env := newReaderRequestEnv(t)
			encryptor := newInvitationEncryptor(t)
			seedPlatformSMTPConfig(t, env.pg, encryptor)
			reader := tc.seed(t, env.pg, env.tenant.ID)

			env.process(t, tc.request(env.cfg), env.addressEvent(t, tc.requestType, "Reader+Books@reader-request.example.com"))

			mailer := &recordingReaderMailer{}
			mail := tc.mail(outbox.EmailHandlerConfig{
				DB: env.cfg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
			})
			env.process(t, mail, env.queuedEvent(t, tc.mailType))
			if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
			}
		})
	}
}

// An inbox a tenant already holds under several tags is reached through the
// account holding the address exactly as typed, not through the oldest one.
func TestReaderPasswordResetRequestPrefersTheAccountHoldingTheTypedAddress(t *testing.T) {
	env := newReaderRequestEnv(t)
	plain := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "john@reader-request.example.com", "John")
	tagged := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU02", "john+a@reader-request.example.com", "John A")

	env.process(t, outbox.NewReaderPasswordResetRequestHandler(env.cfg),
		env.addressEvent(t, outbox.EventTypeReaderPasswordResetRequest, "John+A@reader-request.example.com"))

	if tokens := env.count(t, `SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1`, tagged.ID); tokens != 1 {
		t.Fatalf("reset tokens for %s = %d, want 1", tagged.Email, tokens)
	}
	if tokens := env.count(t, `SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1`, plain.ID); tokens != 0 {
		t.Fatalf("reset tokens for %s = %d, want none", plain.Email, tokens)
	}
}

// Requests for one address handled at once still leave one live link. The
// worker runs several handlers in parallel, and a reader who submits the form
// twice is the ordinary way two of them name the same account.
func TestReaderAddressRequestsKeepOneLinkUnderConcurrentProcessing(t *testing.T) {
	cases := []struct {
		name      string
		eventType string
		handler   func(outbox.EmailHandlerConfig) outbox.Handler
		live      string
	}{
		{
			name:      "password reset",
			eventType: outbox.EventTypeReaderPasswordResetRequest,
			handler:   outbox.NewReaderPasswordResetRequestHandler,
			live:      `SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1 AND completed_at IS NULL`,
		},
		{
			name:      "email verification",
			eventType: outbox.EventTypeReaderEmailVerificationRequest,
			handler:   outbox.NewReaderEmailVerificationRequestHandler,
			live:      `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1 AND used_at IS NULL`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newReaderRequestEnv(t)
			pending := env.pg.SeedUnverifiedEndUser(t, env.tenant.ID, "READERREQU01", "pending@reader-request.example.com", "Pending")
			handler := tc.handler(env.cfg)

			for range testutil.ConcurrentBursts {
				testutil.RunConcurrently(t, testutil.ConcurrentRequests, func() error {
					return handler(context.Background(), env.addressEvent(t, tc.eventType, pending.Email))
				})
				// Every burst is checked on its own: the next burst would replace
				// the tokens a race left behind.
				if live := env.count(t, tc.live, pending.ID); live != 1 {
					t.Fatalf("live tokens = %d, want 1", live)
				}
			}
		})
	}
}

// A worker that dies while it holds a sign-up leaves the request behind, and
// the next worker opens the account from it. Once the request is done, the
// password hash and the form's contents it carried are gone from the row.
func TestReaderSignupRequestSurvivesAWorkerThatDiesHoldingIt(t *testing.T) {
	env := newReaderRequestEnv(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	userID := uuid.Must(uuid.NewV7())
	hash, err := auth.HashPassword("newcomer-password")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	body, err := json.Marshal(outbox.ReaderSignupRequestPayload{
		TenantID:     env.tenant.ID.String(),
		UserID:       userID.String(),
		Email:        "newcomer@reader-request.example.com",
		Name:         "Newcomer",
		PasswordHash: hash,
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	queries := dbmodels.New(env.pg.DB)
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: env.tenant.ID, Valid: true},
		EventType:      outbox.EventTypeReaderSignupRequest,
		Payload:        body,
		IdempotencyKey: "test:signup-request",
		AvailableAt:    time.Now().UTC().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}
	if _, err := env.pg.DB.ExecContext(ctx, `
		UPDATE outbox_events
		SET status = 'processing', updated_at = NOW() - interval '1 minute'
		WHERE id = $1
	`, event.ID); err != nil {
		t.Fatalf("leave the request claimed: %v", err)
	}

	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeReaderSignupRequest, outbox.NewReaderSignupRequestHandler(env.cfg))
	startTestWorker(t, env.pg.DB, outbox.Config{Handlers: handlers, StaleProcessing: 50 * time.Millisecond})
	done := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE id = $1`, userID); accounts != 1 {
		t.Fatalf("accounts opened from the request = %d, want 1", accounts)
	}
	assertPayloadDropsFormContents(t, done.Payload)
}

func assertPayloadDropsFormContents(t *testing.T, payload json.RawMessage) {
	t.Helper()

	var body map[string]any
	if err := json.Unmarshal(payload, &body); err != nil {
		t.Fatalf("decode payload %s: %v", payload, err)
	}
	for _, key := range []string{"password_hash", "email", "name", "birth_date"} {
		if _, ok := body[key]; ok {
			t.Fatalf("payload of the done request still holds %s: %s", key, payload)
		}
	}
	if body["tenant_id"] == nil {
		t.Fatalf("payload of the done request lost its tenant_id: %s", payload)
	}
}

// An address someone typed into the reset or the resend form is not kept once
// the request is done, whether or not an account holds it.
func TestReaderAddressRequestsDropTheAddressOnceDone(t *testing.T) {
	env := newReaderRequestEnv(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	member := env.pg.SeedEndUser(t, env.tenant.ID, "READERREQU01", "member@reader-request.example.com", "Member")

	queries := dbmodels.New(env.pg.DB)
	var events []dbmodels.OutboxEvent
	for _, eventType := range []string{outbox.EventTypeReaderPasswordResetRequest, outbox.EventTypeReaderEmailVerificationRequest} {
		for _, email := range []string{member.Email, "stranger@reader-request.example.com"} {
			body, err := json.Marshal(map[string]string{"tenant_id": env.tenant.ID.String(), "email": email})
			if err != nil {
				t.Fatalf("marshal payload: %v", err)
			}
			id := uuid.Must(uuid.NewV7())
			event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
				ID:             id,
				TenantID:       uuid.NullUUID{UUID: env.tenant.ID, Valid: true},
				EventType:      eventType,
				Payload:        body,
				IdempotencyKey: eventType + ":" + id.String(),
				AvailableAt:    time.Now().UTC().Add(-time.Second),
			})
			if err != nil {
				t.Fatalf("InsertOutboxEvent: %v", err)
			}
			events = append(events, event)
		}
	}

	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeReaderPasswordResetRequest, outbox.NewReaderPasswordResetRequestHandler(env.cfg))
	handlers.Register(outbox.EventTypeReaderEmailVerificationRequest, outbox.NewReaderEmailVerificationRequestHandler(env.cfg))
	startTestWorker(t, env.pg.DB, outbox.Config{Handlers: handlers})
	for _, event := range events {
		done := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
		if strings.Contains(string(done.Payload), "@reader-request.example.com") {
			t.Fatalf("payload of the done %s still holds the address: %s", event.EventType, done.Payload)
		}
		assertPayloadDropsFormContents(t, done.Payload)
	}
}

// Sign-ups for one free address handled at once open one account, and the ones
// that lost the race reach its owner as notices.
func TestReaderSignupRequestsForOneAddressOpenOneAccountUnderConcurrentProcessing(t *testing.T) {
	env := newReaderRequestEnv(t)
	handler := outbox.NewReaderSignupRequestHandler(env.cfg)
	const email = "newcomer@reader-request.example.com"

	testutil.RunConcurrently(t, testutil.ConcurrentRequests, func() error {
		return handler(context.Background(), env.signupEvent(t, outbox.ReaderSignupRequestPayload{Email: email}))
	})

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE email = $1`, email); accounts != 1 {
		t.Fatalf("accounts = %d, want 1", accounts)
	}
	if notices := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_signup_attempt_notice_email'`); notices != testutil.ConcurrentRequests-1 {
		t.Fatalf("queued notices = %d, want %d", notices, testutil.ConcurrentRequests-1)
	}
}

// otherTenantReader seeds a second tenant whose reader holds the address the
// test sends requests for, unconfirmed so that every request type would write
// something for it if the lookup reached across tenants.
func (e readerRequestEnv) otherTenantReader(t *testing.T, email string) (testutil.Tenant, testutil.TenantUser) {
	t.Helper()

	other := e.pg.SeedTenant(t, "READERREQ002", "other-request.example.com", "Other Tenant")
	reader := e.pg.SeedUnverifiedEndUser(t, other.ID, "READERREQU91", email, "Other Reader")
	return other, reader
}

// An address belongs to a tenant: one held only in another tenant is a free
// address here, so the sign-up opens its account and nobody is told of a
// collision that did not happen.
func TestReaderSignupRequestForAnAddressHeldOnlyInAnotherTenantOpensTheAccount(t *testing.T) {
	t.Parallel()
	env := newIsolatedReaderRequestEnv(t)
	const email = "shared@reader-request.example.com"
	_, otherReader := env.otherTenantReader(t, email)
	userID := uuid.Must(uuid.NewV7())

	env.process(t, outbox.NewReaderSignupRequestHandler(env.cfg), env.signupEvent(t, outbox.ReaderSignupRequestPayload{
		UserID: userID.String(),
		Email:  email,
	}))

	if accounts := env.count(t, `SELECT count(*) FROM users WHERE id = $1 AND tenant_id = $2 AND email = $3`, userID, env.tenant.ID, email); accounts != 1 {
		t.Fatalf("accounts opened in the event's tenant = %d, want 1", accounts)
	}
	if notices := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_signup_attempt_notice_email'`); notices != 0 {
		t.Fatalf("queued notices = %d, want none", notices)
	}
	if mails := env.count(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_verification_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = 'reader_email_verification_email' AND event.tenant_id = $1 AND token.user_id = $2
	`, env.tenant.ID, userID); mails != 1 {
		t.Fatalf("queued verification mails for the new account = %d, want 1", mails)
	}
	if tokens := env.count(t, `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, otherReader.ID); tokens != 0 {
		t.Fatalf("verification tokens for the other tenant's reader = %d, want none", tokens)
	}
}

// A reset or a fresh activation link asked for in one tenant is never issued to
// the account another tenant holds under the same address.
func TestReaderAddressRequestsLeaveAnotherTenantsAccountAlone(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name      string
		eventType string
		handler   func(outbox.EmailHandlerConfig) outbox.Handler
		tokens    string
	}{
		{
			name:      "password reset",
			eventType: outbox.EventTypeReaderPasswordResetRequest,
			handler:   outbox.NewReaderPasswordResetRequestHandler,
			tokens:    `SELECT count(*) FROM user_password_reset_tokens WHERE user_id = $1`,
		},
		{
			name:      "email verification",
			eventType: outbox.EventTypeReaderEmailVerificationRequest,
			handler:   outbox.NewReaderEmailVerificationRequestHandler,
			tokens:    `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := newIsolatedReaderRequestEnv(t)
			_, otherReader := env.otherTenantReader(t, "shared@reader-request.example.com")

			env.process(t, tc.handler(env.cfg), env.addressEvent(t, tc.eventType, otherReader.Email))

			if tokens := env.count(t, tc.tokens, otherReader.ID); tokens != 0 {
				t.Fatalf("tokens for the other tenant's reader = %d, want none", tokens)
			}
			if rows := env.count(t, `SELECT count(*) FROM outbox_events`); rows != 0 {
				t.Fatalf("queued events = %d, want none", rows)
			}
		})
	}
}

// One tenant's event must never reach another tenant's rows, so a request
// whose payload names a different tenant than its row is refused outright,
// before the payload's tenant is looked into.
func TestReaderRequestsRejectAMismatchedTenant(t *testing.T) {
	t.Parallel()
	hash, err := auth.HashPassword("newcomer-password")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	cases := []struct {
		name      string
		eventType string
		handler   func(outbox.EmailHandlerConfig) outbox.Handler
		payload   func(otherTenantID uuid.UUID, email string) any
	}{
		{
			name:      "sign-up",
			eventType: outbox.EventTypeReaderSignupRequest,
			handler:   outbox.NewReaderSignupRequestHandler,
			payload: func(otherTenantID uuid.UUID, email string) any {
				return outbox.ReaderSignupRequestPayload{
					TenantID:     otherTenantID.String(),
					UserID:       uuid.Must(uuid.NewV7()).String(),
					Email:        email,
					Name:         "Newcomer",
					PasswordHash: hash,
				}
			},
		},
		{
			name:      "password reset",
			eventType: outbox.EventTypeReaderPasswordResetRequest,
			handler:   outbox.NewReaderPasswordResetRequestHandler,
			payload: func(otherTenantID uuid.UUID, email string) any {
				return outbox.ReaderPasswordResetRequestPayload{TenantID: otherTenantID.String(), Email: email}
			},
		},
		{
			name:      "email verification",
			eventType: outbox.EventTypeReaderEmailVerificationRequest,
			handler:   outbox.NewReaderEmailVerificationRequestHandler,
			payload: func(otherTenantID uuid.UUID, email string) any {
				return outbox.ReaderEmailVerificationRequestPayload{TenantID: otherTenantID.String(), Email: email}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := newIsolatedReaderRequestEnv(t)
			other, otherReader := env.otherTenantReader(t, "shared@reader-request.example.com")
			event := newReaderOutboxEvent(t, env.tenant.ID, tc.eventType, tc.payload(other.ID, otherReader.Email), "test:"+tc.eventType)

			err := tc.handler(env.cfg)(context.Background(), event)
			if err == nil {
				t.Fatal("handler returned no error for a payload naming another tenant")
			}
			if !outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want a permanent failure", err)
			}
			if accounts := env.count(t, `SELECT count(*) FROM users`); accounts != 1 {
				t.Fatalf("accounts = %d, want only the other tenant's reader", accounts)
			}
			for _, table := range []string{"user_password_reset_tokens", "user_email_verification_tokens", "outbox_events"} {
				if rows := env.count(t, `SELECT count(*) FROM `+table); rows != 0 {
					t.Fatalf("%s rows = %d, want none", table, rows)
				}
			}
		})
	}
}

// The worker is at-least-once, so a resend request whose writes committed can
// be handed over again; the retry finds its mail queued and leaves the link it
// issued in place rather than replacing it.
func TestReaderEmailVerificationRequestRetriedAfterItCommittedChangesNothing(t *testing.T) {
	t.Parallel()
	env := newIsolatedReaderRequestEnv(t)
	pending := env.pg.SeedUnverifiedEndUser(t, env.tenant.ID, "READERREQU01", "pending@reader-request.example.com", "Pending")
	handler := outbox.NewReaderEmailVerificationRequestHandler(env.cfg)
	event := env.addressEvent(t, outbox.EventTypeReaderEmailVerificationRequest, pending.Email)

	env.process(t, handler, event)
	env.process(t, handler, event)

	if tokens := env.count(t, `
		SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1 AND id = $2
	`, pending.ID, event.ID); tokens != 1 {
		t.Fatalf("verification tokens named after the request = %d, want 1", tokens)
	}
	if all := env.count(t, `SELECT count(*) FROM user_email_verification_tokens WHERE user_id = $1`, pending.ID); all != 1 {
		t.Fatalf("verification tokens = %d, want 1", all)
	}
	if mails := env.count(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'reader_email_verification_email'`); mails != 1 {
		t.Fatalf("queued verification mails = %d, want 1", mails)
	}
}
