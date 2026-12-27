package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/inboundemail"
	"github.com/publira/publira/server/internal/inboundprovider"
	"github.com/publira/publira/server/internal/inboundprovider/inboundprovidertest"
	inboundmime "github.com/publira/publira/server/internal/inboundprovider/mime"
	"github.com/publira/publira/server/internal/inboundprovider/mime/mimetest"
	inboundproviders "github.com/publira/publira/server/internal/inboundprovider/providers"
	"github.com/publira/publira/server/internal/inboundprovider/providers/providerstest"
	"github.com/publira/publira/server/internal/inboundprovider/ses"
	"github.com/publira/publira/server/internal/inboundprovider/ses/sestest"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

const inboundTestDomain = "reply.example.com"

// inboundHarness delivers inbound mail to the public API over a real database,
// one fresh tenant per scenario, for every registered provider.
type inboundHarness struct {
	pg        *testutil.PostgresEnv
	encryptor secretcrypto.SecretManager
	server    *apiServer
	client    publirav1connect.ContactServiceClient
	tenants   int
}

func newInboundHarness(t *testing.T) *inboundHarness {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newPublicTestEncryptor(t)
	db := pg.OpenPublicDB(t)
	server := newAPIServer(db, dbmodels.New(db), encryptor, testutil.TokenManager(), nil, slog.Default(), readerGuards{}, nil, nil)
	ts := httptest.NewServer(handlerFromServer(server))
	t.Cleanup(ts.Close)
	return &inboundHarness{
		pg:        pg,
		encryptor: encryptor,
		server:    server,
		client:    publirav1connect.NewContactServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))),
	}
}

// inboundTenant is one tenant with a contact message staff answered once.
type inboundTenant struct {
	tenant          testutil.Tenant
	messageID       uuid.UUID
	messagePublicID string
	// answerMessageID is the Message-ID the staff answer went out with.
	answerMessageID string
}

func (h *inboundHarness) newTenant(t *testing.T, fixture inboundprovidertest.Fixture, enabled bool) inboundTenant {
	t.Helper()
	h.tenants++
	n := h.tenants
	tenant := h.pg.SeedTenant(t, fmt.Sprintf("INBOUND%02d", n), fmt.Sprintf("inbound-%d.example.com", n), "Inbound tenant")
	staff := h.pg.SeedTenantAdmin(t, tenant.ID, fmt.Sprintf("INBSTAFF%02d", n), fmt.Sprintf("staff-%d@example.com", n), "Staff")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	declaration := fixture.Provider().Declaration()
	var fields []inboundemail.FieldUpdate
	for name, value := range fixture.Credentials() {
		fields = append(fields, inboundemail.FieldUpdate{Name: name, Mode: secretupdate.Replace, Value: value})
	}
	store := inboundemail.New(dbmodels.New(h.pg.DB), h.encryptor, inboundproviders.Registry(), nil, slog.Default())
	if _, err := store.Upsert(ctx, tenant.ID, inboundemail.UpdateInput{
		Provider: declaration.ID,
		Enabled:  enabled,
		Domain:   inboundTestDomain,
		Fields:   fields,
	}, inboundemail.AuditMeta{}); err != nil {
		t.Fatalf("upsert inbound email settings: %v", err)
	}

	// The message has been answered, so it is handled, and the answer is the
	// entry a reply names.
	messageID := uuid.New()
	publicID := fmt.Sprintf("InbMsg%06d", n)
	answerMessageID := fmt.Sprintf("answer-%d@inbound-%d.example.com", n, n)
	if _, err := h.pg.DB.ExecContext(ctx, `
		INSERT INTO contact_messages (id, tenant_id, public_id, reply_to_email, subject, body, handled_at, handled_by)
		VALUES ($1, $2, $3, 'reader@example.net', 'About my purchase', 'Episode 3 is still locked.', NOW(), $4)
	`, messageID, tenant.ID, publicID, staff.ID); err != nil {
		t.Fatalf("seed the contact message: %v", err)
	}
	if _, err := h.pg.DB.ExecContext(ctx, `
		INSERT INTO contact_message_entries (id, tenant_id, contact_message_id, direction, author_id, body, message_id)
		VALUES ($1, $2, $3, 'staff', $4, 'We have restored your purchase.', $5)
	`, uuid.New(), tenant.ID, messageID, staff.ID, answerMessageID); err != nil {
		t.Fatalf("seed the staff answer: %v", err)
	}
	subscribeToContactMessages(t, h.pg.DB, tenant.ID)
	return inboundTenant{tenant: tenant, messageID: messageID, messagePublicID: publicID, answerMessageID: answerMessageID}
}

func (h *inboundHarness) deliver(t *testing.T, tenant testutil.Tenant, providerID string, payload []byte, headers http.Header) error {
	t.Helper()
	forwarded := make(map[string]string, len(headers))
	for name := range headers {
		forwarded[name] = headers.Get(name)
	}
	_, err := h.client.ProcessInboundEmailWebhook(context.Background(), &publirav1.ProcessInboundEmailWebhookRequest{
		Tenant:   tenantContext(tenant),
		Provider: providerID,
		Payload:  payload,
		Headers:  forwarded,
	})
	return err
}

type storedReaderEntry struct {
	contactMessageID uuid.UUID
	body             string
	messageID        sql.NullString
	deliveryKey      sql.NullString
	fromEmail        string
}

func (h *inboundHarness) readerEntries(t *testing.T, tenantID uuid.UUID) []storedReaderEntry {
	t.Helper()
	rows, err := h.pg.DB.QueryContext(context.Background(), `
		SELECT contact_message_id, body, message_id, delivery_key, from_email
		FROM contact_message_entries
		WHERE tenant_id = $1 AND direction = 'reader'
		ORDER BY created_at
	`, tenantID)
	if err != nil {
		t.Fatalf("read reader entries: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var entries []storedReaderEntry
	for rows.Next() {
		var entry storedReaderEntry
		if err := rows.Scan(&entry.contactMessageID, &entry.body, &entry.messageID, &entry.deliveryKey, &entry.fromEmail); err != nil {
			t.Fatalf("scan reader entry: %v", err)
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read reader entries: %v", err)
	}
	return entries
}

// staffNotices answers the payloads of the staff mails queued on tenantID.
func (h *inboundHarness) staffNotices(t *testing.T, tenantID uuid.UUID) []outbox.ContactMessageStaffEmailPayload {
	t.Helper()
	rows, err := h.pg.DB.QueryContext(context.Background(), `
		SELECT payload, idempotency_key
		FROM outbox_events
		WHERE tenant_id = $1 AND event_type = $2
	`, tenantID, outbox.EventTypeContactMessageStaffEmail)
	if err != nil {
		t.Fatalf("read queued staff mails: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var payloads []outbox.ContactMessageStaffEmailPayload
	for rows.Next() {
		var raw []byte
		var key string
		if err := rows.Scan(&raw, &key); err != nil {
			t.Fatalf("scan queued staff mail: %v", err)
		}
		var payload outbox.ContactMessageStaffEmailPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode queued staff mail: %v", err)
		}
		entryID, err := uuid.Parse(payload.EntryID)
		if err != nil || key != outbox.ContactMessageReplyStaffEmailIdempotencyKey(entryID) {
			t.Fatalf("staff mail key = %q for entry %q", key, payload.EntryID)
		}
		payloads = append(payloads, payload)
	}
	return payloads
}

func (h *inboundHarness) handledAt(t *testing.T, tenantID, messageID uuid.UUID) sql.NullTime {
	t.Helper()
	var handledAt sql.NullTime
	var handledBy uuid.NullUUID
	if err := h.pg.DB.QueryRowContext(context.Background(),
		`SELECT handled_at, handled_by FROM contact_messages WHERE tenant_id = $1 AND id = $2`,
		tenantID, messageID,
	).Scan(&handledAt, &handledBy); err != nil {
		t.Fatalf("read the contact message: %v", err)
	}
	if handledAt.Valid != handledBy.Valid {
		t.Fatalf("handled_at %v and handled_by %v disagree", handledAt, handledBy)
	}
	return handledAt
}

func TestDBEveryRegisteredInboundProviderStoresAReply(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	for _, provider := range inboundproviders.Registry().Providers() {
		id := provider.Declaration().ID
		t.Run(id, func(t *testing.T) {
			fixture, ok := providerstest.Fixture(t, id)
			if !ok {
				t.Fatalf("provider %q has no contract fixture in providerstest", id)
			}
			// The server has to read the fixture's fake of the provider's API.
			harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
			runInboundScenarios(t, harness, fixture, id)
		})
	}
}

func runInboundScenarios(t *testing.T, h *inboundHarness, fixture inboundprovidertest.Fixture, providerID string) {
	credentials := fixture.Credentials()
	reply := func(seeded inboundTenant) inboundprovidertest.Mail {
		return inboundprovidertest.Mail{
			From:      "reader.alt@example.org",
			To:        "contact+" + seeded.messagePublicID + "@" + inboundTestDomain,
			Subject:   "Re: About my purchase",
			Text:      "It opens now, thank you.\n\nOn Mon, Oct 5, 2026, Inbound tenant <contact+" + seeded.messagePublicID + "@" + inboundTestDomain + "> wrote:\n> We have restored your purchase.\n",
			MessageID: "reply-" + uuid.NewString() + "@example.org",
			InReplyTo: seeded.answerMessageID,
		}
	}

	t.Run("a reply to the message's address is stored under it and reopens it once", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		mail := reply(seeded)
		mail.InReplyTo = ""
		payload, headers := fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}

		entries := h.readerEntries(t, seeded.tenant.ID)
		if len(entries) != 1 {
			t.Fatalf("stored %d reader entries, want 1", len(entries))
		}
		entry := entries[0]
		if entry.contactMessageID != seeded.messageID {
			t.Errorf("entry is under message %s, want %s", entry.contactMessageID, seeded.messageID)
		}
		if entry.body != "It opens now, thank you." {
			t.Errorf("body = %q, want the reply without the quoted answer", entry.body)
		}
		if entry.fromEmail != mail.From {
			t.Errorf("from_email = %q, want %q", entry.fromEmail, mail.From)
		}
		if entry.messageID.String != mail.MessageID {
			t.Errorf("message_id = %q, want %q", entry.messageID.String, mail.MessageID)
		}
		if handledAt := h.handledAt(t, seeded.tenant.ID, seeded.messageID); handledAt.Valid {
			t.Errorf("the message is still handled at %v, want it waiting again", handledAt.Time)
		}
		notices := h.staffNotices(t, seeded.tenant.ID)
		if len(notices) != 1 || notices[0].MessageID != seeded.messageID.String() {
			t.Fatalf("queued staff mails = %+v, want one about message %s", notices, seeded.messageID)
		}
		// The seeded message was not sent through the form, so the reply is the
		// one event the tenant is owed.
		deliveries := contactMessageDeliveries(t, h.pg.DB, seeded.tenant.ID)
		if len(deliveries) != 1 {
			t.Fatalf("owed %d contact_message.received deliveries, want 1: %+v", len(deliveries), deliveries)
		}
		if got := deliveries[0]; got.MessagePublicID != seeded.messagePublicID || !got.Reply ||
			got.Subject != "About my purchase" || got.Body != "It opens now, thank you." ||
			got.ReaderPublicID != "" || got.ReaderName != "" || got.ReceivedAt == "" {
			t.Errorf("reply = %+v, want the reply to message %s", got, seeded.messagePublicID)
		}

		// A provider delivers the same mail again when it is not sure the first
		// delivery landed. It is acknowledged and changes nothing.
		payload, headers = fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook (again): %v", err)
		}
		if entries := h.readerEntries(t, seeded.tenant.ID); len(entries) != 1 {
			t.Fatalf("stored %d reader entries after a redelivery, want 1", len(entries))
		}
		if notices := h.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails after a redelivery, want 1", len(notices))
		}
		if deliveries := contactMessageDeliveries(t, h.pg.DB, seeded.tenant.ID); len(deliveries) != 1 {
			t.Fatalf("owed %d contact_message.received deliveries after a redelivery, want 1", len(deliveries))
		}
	})

	t.Run("a mail without a Message-ID is stored once however often it is delivered", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		mail := reply(seeded)
		mail.MessageID = ""
		mail.InReplyTo = ""
		payload, headers := fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		entries := h.readerEntries(t, seeded.tenant.ID)
		if len(entries) != 1 {
			t.Fatalf("stored %d reader entries, want 1", len(entries))
		}
		if entries[0].messageID.Valid {
			t.Fatalf("message_id = %q, want none", entries[0].messageID.String)
		}
		if !entries[0].deliveryKey.Valid {
			t.Skip("the provider names no delivery")
		}
		if !strings.HasPrefix(entries[0].deliveryKey.String, providerID+":") {
			t.Errorf("delivery_key = %q, want it prefixed with the provider", entries[0].deliveryKey.String)
		}

		// The same request again is the provider redelivering it, or a replay.
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook (again): %v", err)
		}
		if entries := h.readerEntries(t, seeded.tenant.ID); len(entries) != 1 {
			t.Fatalf("stored %d reader entries after a redelivery, want 1", len(entries))
		}
		if notices := h.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails after a redelivery, want 1", len(notices))
		}

		// The reader sending the same text again is another mail.
		payload, headers = fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook (another mail): %v", err)
		}
		if entries := h.readerEntries(t, seeded.tenant.ID); len(entries) != 2 {
			t.Fatalf("stored %d reader entries after another mail, want 2", len(entries))
		}
		// The first reply reopened the message and staff were mailed about it;
		// this one finds it waiting already.
		if notices := h.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails after another mail, want 1", len(notices))
		}
	})

	t.Run("a reply sent elsewhere is matched by the answer it names", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		mail := reply(seeded)
		mail.To = "staff-member@inbound.example.com"
		mail.InReplyTo = ""
		mail.References = []string{"unrelated@example.org", seeded.answerMessageID}
		payload, headers := fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		entries := h.readerEntries(t, seeded.tenant.ID)
		if len(entries) != 1 || entries[0].contactMessageID != seeded.messageID {
			t.Fatalf("reader entries = %+v, want one under message %s", entries, seeded.messageID)
		}
		if notices := h.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails, want 1", len(notices))
		}
	})

	t.Run("a mail that matches no message is acknowledged and dropped", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		mail := reply(seeded)
		mail.To = "contact+NoSuchMsg001@" + inboundTestDomain
		mail.InReplyTo = "unknown@example.org"
		payload, headers := fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		h.assertNothingStored(t, seeded)
	})

	t.Run("a mail to the address on another domain is not matched by it", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		mail := reply(seeded)
		mail.To = "contact+" + seeded.messagePublicID + "@elsewhere.example.com"
		mail.InReplyTo = ""
		payload, headers := fixture.Received(t, credentials, mail)
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		h.assertNothingStored(t, seeded)
	})

	// Every tenant receives on the same domain here, so only the tenant scope of
	// both lookups keeps this mail from matching another tenant's message.
	t.Run("a mail naming another tenant's message is not matched by it", func(t *testing.T) {
		named := h.newTenant(t, fixture, true)
		receiving := h.newTenant(t, fixture, true)
		payload, headers := fixture.Received(t, credentials, reply(named))
		if err := h.deliver(t, receiving.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		for _, seeded := range []inboundTenant{named, receiving} {
			h.assertNothingStored(t, seeded)
			if deliveries := contactMessageDeliveries(t, h.pg.DB, seeded.tenant.ID); len(deliveries) != 0 {
				t.Errorf("owed %d contact_message.received deliveries, want none", len(deliveries))
			}
		}
	})

	t.Run("a mail on a tenant whose inbound email is not ready is acknowledged and dropped", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, false)
		payload, headers := fixture.Received(t, credentials, reply(seeded))
		if err := h.deliver(t, seeded.tenant, providerID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		h.assertNothingStored(t, seeded)
	})

	t.Run("a mail from another provider than the tenant's is acknowledged and dropped", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		other := "sendgrid"
		if providerID == other {
			other = "resend"
		}
		h.server.inboundProviders = inboundproviders.Registry()
		defer func() { h.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider()) }()
		payload, headers := fixture.Received(t, credentials, reply(seeded))
		if err := h.deliver(t, seeded.tenant, other, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		h.assertNothingStored(t, seeded)
	})

	t.Run("a request that does not verify stores nothing", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		payload, headers := fixture.Received(t, fixture.OtherCredentials(), reply(seeded))
		err := h.deliver(t, seeded.tenant, providerID, payload, headers)
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("ProcessInboundEmailWebhook error = %v, want unauthenticated", err)
		}
		h.assertNothingStored(t, seeded)
	})

	t.Run("an unregistered provider is not found", func(t *testing.T) {
		seeded := h.newTenant(t, fixture, true)
		payload, headers := fixture.Received(t, credentials, reply(seeded))
		err := h.deliver(t, seeded.tenant, "postmark", payload, headers)
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("ProcessInboundEmailWebhook error = %v, want not_found", err)
		}
	})
}

func (h *inboundHarness) assertNothingStored(t *testing.T, seeded inboundTenant) {
	t.Helper()
	if entries := h.readerEntries(t, seeded.tenant.ID); len(entries) != 0 {
		t.Errorf("stored %d reader entries, want none", len(entries))
	}
	if notices := h.staffNotices(t, seeded.tenant.ID); len(notices) != 0 {
		t.Errorf("queued %d staff mails, want none", len(notices))
	}
	if handledAt := h.handledAt(t, seeded.tenant.ID, seeded.messageID); !handledAt.Valid {
		t.Error("the message was reopened")
	}
}

// The webhook is reached without a session, so a request larger than it
// reads is refused while it is read, before it is decoded into memory or the
// handler runs. A payload past what the webhook takes but inside that bound
// is acknowledged and dropped, since the provider would only deliver it again.
func TestDBInboundEmailWebhookBoundsWhatItReads(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	fixture, ok := providerstest.Fixture(t, "sendgrid")
	if !ok {
		t.Fatal("sendgrid has no contract fixture")
	}
	seeded := harness.newTenant(t, fixture, true)
	_, headers := fixture.Received(t, fixture.Credentials(), inboundprovidertest.Mail{From: "reader@example.net", To: "contact+" + seeded.messagePublicID + "@" + inboundTestDomain, Text: "Hello"})

	err := harness.deliver(t, seeded.tenant, "sendgrid", make([]byte, maxInboundEmailWebhookRequestBytes+1), headers)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a request past the read limit: error = %v, want resource_exhausted", err)
	}
	if err := harness.deliver(t, seeded.tenant, "sendgrid", make([]byte, maxInboundEmailWebhookPayload+1), headers); err != nil {
		t.Fatalf("a payload past the webhook's own limit: %v, want it acknowledged", err)
	}
	harness.assertNothingStored(t, seeded)
}

// A mail forwarded or aliased on its way to the webhook no longer names the
// message's own address in its To header, and names no answer either; the
// envelope recipient the forwarding side posts beside it is what matches it.
func TestDBMIMEInboundEmailIsMatchedByItsEnvelopeRecipient(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	fixture := mimetest.Fixture{}
	harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
	token := fixture.Credentials()[inboundmime.FieldWebhookToken]
	forwarded := func() []byte {
		return mimetest.Raw(inboundprovidertest.Mail{
			From:      "reader.alt@example.org",
			To:        "support@comics.example.com",
			Subject:   "Re: About my purchase",
			Text:      "It opens on my phone too.\n",
			MessageID: "forwarded-" + uuid.NewString() + "@example.org",
		})
	}

	t.Run("the envelope recipient matches the message", func(t *testing.T) {
		seeded := harness.newTenant(t, fixture, true)
		payload, headers := mimetest.Post(token, forwarded(), "contact+"+seeded.messagePublicID+"@"+inboundTestDomain)
		if err := harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		entries := harness.readerEntries(t, seeded.tenant.ID)
		if len(entries) != 1 || entries[0].contactMessageID != seeded.messageID {
			t.Fatalf("reader entries = %+v, want one under message %s", entries, seeded.messageID)
		}
		if entries[0].body != "It opens on my phone too." {
			t.Errorf("body = %q", entries[0].body)
		}
		if handledAt := harness.handledAt(t, seeded.tenant.ID, seeded.messageID); handledAt.Valid {
			t.Errorf("the message is still handled at %v, want it waiting again", handledAt.Time)
		}
		if notices := harness.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails, want 1", len(notices))
		}
	})

	t.Run("without it the same mail matches nothing", func(t *testing.T) {
		seeded := harness.newTenant(t, fixture, true)
		payload, headers := mimetest.Post(token, forwarded())
		if err := harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		harness.assertNothingStored(t, seeded)
	})

	t.Run("a body that is not a mail is invalid", func(t *testing.T) {
		seeded := harness.newTenant(t, fixture, true)
		payload, headers := mimetest.Post(token, []byte("this is not a mail"), "contact+"+seeded.messagePublicID+"@"+inboundTestDomain)
		err := harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("ProcessInboundEmailWebhook error = %v, want invalid_argument", err)
		}
		harness.assertNothingStored(t, seeded)
	})
}

// A reply whose Message-ID the SMTP writer refuses is stored without it, so the
// next answer staff write is sent, naming the thread as it stood before.
func TestDBInboundEmailWithAMalformedMessageIDLeavesTheNextAnswerSendable(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	fixture := mimetest.Fixture{}
	harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
	token := fixture.Credentials()[inboundmime.FieldWebhookToken]

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	queries := dbmodels.New(harness.pg.DB)
	password, err := harness.encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := queries.InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}

	for name, malformed := range map[string]string{
		"no domain":     "abc",
		"a space in it": "reply 1@example.org",
	} {
		t.Run(name, func(t *testing.T) {
			seeded := harness.newTenant(t, fixture, true)
			payload, headers := mimetest.Post(token, mimetest.Raw(inboundprovidertest.Mail{
				From:      "reader@example.net",
				To:        "contact+" + seeded.messagePublicID + "@" + inboundTestDomain,
				Subject:   "Re: About my purchase",
				Text:      "One more thing.\n",
				MessageID: malformed,
			}))
			if err := harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers); err != nil {
				t.Fatalf("ProcessInboundEmailWebhook: %v", err)
			}
			entries := harness.readerEntries(t, seeded.tenant.ID)
			if len(entries) != 1 {
				t.Fatalf("stored %d reader entries, want 1", len(entries))
			}
			if entries[0].messageID.Valid {
				t.Errorf("message_id = %q, want none", entries[0].messageID.String)
			}

			answerID := uuid.New()
			if _, err := harness.pg.DB.ExecContext(ctx, `
				INSERT INTO contact_message_entries (id, tenant_id, contact_message_id, direction, author_id, body, message_id)
				SELECT $1, tenant_id, contact_message_id, 'staff', author_id, 'It is unlocked on every device.', $3
				FROM contact_message_entries
				WHERE contact_message_id = $2 AND direction = 'staff'
			`, answerID, seeded.messageID, "answer-next@"+seeded.tenant.Domain); err != nil {
				t.Fatalf("store the next answer: %v", err)
			}
			raw, err := json.Marshal(outbox.ContactMessageReplyEmailPayload{
				TenantID: seeded.tenant.ID.String(),
				EntryID:  answerID.String(),
			})
			if err != nil {
				t.Fatalf("marshal payload: %v", err)
			}
			mailer := &recordingReplyMailer{}
			send := outbox.NewContactMessageReplyEmailHandler(outbox.HandlerConfig{
				DB: harness.pg.DB, Encryptor: harness.encryptor, Mailer: mailer,
			})
			if err := send(ctx, dbmodels.OutboxEvent{
				ID:             uuid.New(),
				TenantID:       uuid.NullUUID{UUID: seeded.tenant.ID, Valid: true},
				EventType:      outbox.EventTypeContactMessageReplyEmail,
				Payload:        raw,
				IdempotencyKey: outbox.ContactMessageReplyEmailIdempotencyKey(answerID),
			}); err != nil {
				t.Fatalf("contact message reply email handler: %v", err)
			}
			if len(mailer.sent) != 1 {
				t.Fatalf("sent %d mails, want the answer", len(mailer.sent))
			}
			sent := mailer.sent[0]
			if sent.InReplyTo != seeded.answerMessageID {
				t.Errorf("In-Reply-To = %q, want the earlier answer, %q", sent.InReplyTo, seeded.answerMessageID)
			}
			if want := []string{seeded.answerMessageID}; !slices.Equal(sent.References, want) {
				t.Errorf("References = %v, want %v", sent.References, want)
			}
		})
	}
}

// recordingReplyMailer keeps the mails it is handed instead of sending them.
type recordingReplyMailer struct {
	internalsmtp.RenderedSender
	sent []internalsmtp.RenderedEmail
}

func (m *recordingReplyMailer) SendRenderedEmail(_ context.Context, _ emailsettings.SMTPSettings, _ string, email internalsmtp.RenderedEmail) error {
	m.sent = append(m.sent, email)
	return nil
}

// A message staff are already mailed about is not announced again for every
// reply that follows, and what one message or one tenant stores is bounded by
// the platform policy.
func TestDBInboundEmailRepliesAreAnnouncedOnceAndBounded(t *testing.T) {
	t.Parallel()

	fixture := mimetest.Fixture{}
	token := fixture.Credentials()[inboundmime.FieldWebhookToken]
	newHarness := func(t *testing.T, adjust func(*platformpolicy.Policy)) *inboundHarness {
		t.Helper()
		harness := newInboundHarness(t)
		harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
		harness.server.guards = guardsWith(adjust)
		return harness
	}
	replyTo := func(publicID string) []byte {
		return mimetest.Raw(inboundprovidertest.Mail{
			From:      "reader@example.net",
			To:        "contact+" + publicID + "@" + inboundTestDomain,
			Subject:   "Re: About my purchase",
			Text:      "One more thing.\n",
			MessageID: "reply-" + uuid.NewString() + "@example.net",
		})
	}
	deliver := func(t *testing.T, harness *inboundHarness, seeded inboundTenant, raw []byte) {
		t.Helper()
		payload, headers := mimetest.Post(token, raw)
		if err := harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v, want it acknowledged", err)
		}
	}

	t.Run("staff are mailed when a reply reopens the message and not for the replies after it", func(t *testing.T) {
		harness := newHarness(t, func(*platformpolicy.Policy) {})
		seeded := harness.newTenant(t, fixture, true)

		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		if entries := harness.readerEntries(t, seeded.tenant.ID); len(entries) != 2 {
			t.Fatalf("stored %d reader entries, want 2", len(entries))
		}
		if notices := harness.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails for two replies to a message, want 1", len(notices))
		}
		// The tenant's endpoints are owed every reply stored.
		if deliveries := contactMessageDeliveries(t, harness.pg.DB, seeded.tenant.ID); len(deliveries) != 2 {
			t.Fatalf("owed %d contact_message.received deliveries, want 2", len(deliveries))
		}

		// Once staff have dealt with it, the next reply reopens it again.
		if _, err := harness.pg.DB.ExecContext(context.Background(), `
			UPDATE contact_messages
			SET handled_at = NOW(),
				handled_by = (SELECT author_id FROM contact_message_entries WHERE contact_message_id = $2 AND direction = 'staff')
			WHERE tenant_id = $1 AND id = $2
		`, seeded.tenant.ID, seeded.messageID); err != nil {
			t.Fatalf("mark the message handled: %v", err)
		}
		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		if notices := harness.staffNotices(t, seeded.tenant.ID); len(notices) != 2 {
			t.Fatalf("queued %d staff mails after a reply reopened the message again, want 2", len(notices))
		}
	})

	t.Run("replies arriving at once are all stored and announce the message once", func(t *testing.T) {
		harness := newHarness(t, func(*platformpolicy.Policy) {})
		seeded := harness.newTenant(t, fixture, true)

		const replies = 8
		errs := make(chan error, replies)
		var wg sync.WaitGroup
		for range replies {
			payload, headers := mimetest.Post(token, replyTo(seeded.messagePublicID))
			wg.Go(func() {
				errs <- harness.deliver(t, seeded.tenant, inboundmime.ID, payload, headers)
			})
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Errorf("ProcessInboundEmailWebhook: %v, want every reply acknowledged", err)
			}
		}
		if entries := harness.readerEntries(t, seeded.tenant.ID); len(entries) != replies {
			t.Fatalf("stored %d reader entries, want %d", len(entries), replies)
		}
		if notices := harness.staffNotices(t, seeded.tenant.ID); len(notices) != 1 {
			t.Fatalf("queued %d staff mails for replies that reopened the message together, want 1", len(notices))
		}
	})

	t.Run("replies past one message's allowance are acknowledged and dropped", func(t *testing.T) {
		harness := newHarness(t, func(p *platformpolicy.Policy) {
			p.InboundEmailRepliesPerMessage = platformpolicy.HourDay{PerHour: 2, PerDay: 2}
		})
		seeded := harness.newTenant(t, fixture, true)

		first := replyTo(seeded.messagePublicID)
		deliver(t, harness, seeded, first)
		// A redelivery stores nothing, so it spends nothing either.
		deliver(t, harness, seeded, first)
		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		if entries := harness.readerEntries(t, seeded.tenant.ID); len(entries) != 2 {
			t.Fatalf("stored %d reader entries, want the 2 the allowance holds", len(entries))
		}
		if deliveries := contactMessageDeliveries(t, harness.pg.DB, seeded.tenant.ID); len(deliveries) != 2 {
			t.Fatalf("owed %d contact_message.received deliveries, want 2", len(deliveries))
		}
	})

	t.Run("replies past the tenant's allowance are dropped whichever message they answer", func(t *testing.T) {
		harness := newHarness(t, func(p *platformpolicy.Policy) {
			p.InboundEmailRepliesPerTenant = platformpolicy.HourDay{PerHour: 1, PerDay: 1}
		})
		seeded := harness.newTenant(t, fixture, true)
		otherID := uuid.New()
		otherPublicID := "InbOther" + seeded.messagePublicID[len(seeded.messagePublicID)-4:]
		if _, err := harness.pg.DB.ExecContext(context.Background(), `
			INSERT INTO contact_messages (id, tenant_id, public_id, reply_to_email, subject, body)
			VALUES ($1, $2, $3, 'reader@example.net', 'Another question', 'Is volume 2 out?')
		`, otherID, seeded.tenant.ID, otherPublicID); err != nil {
			t.Fatalf("seed another contact message: %v", err)
		}

		deliver(t, harness, seeded, replyTo(seeded.messagePublicID))
		deliver(t, harness, seeded, replyTo(otherPublicID))
		entries := harness.readerEntries(t, seeded.tenant.ID)
		if len(entries) != 1 || entries[0].contactMessageID != seeded.messageID {
			t.Fatalf("reader entries = %+v, want only the first reply, under message %s", entries, seeded.messageID)
		}
	})
}

// The registered SES fixture reads each mail from S3; a receipt rule whose
// action is SNS publishes the mail in the notification instead, and the same
// scenarios hold for it.
func TestDBSESInboundEmailIsStoredFromTheNotification(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	fixture := sestest.NewFixture(t, sestest.ActionSNS)
	harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
	runInboundScenarios(t, harness, fixture, ses.ID)
}

// Subscribing the tenant's topic to the webhook posts a confirmation, which
// is confirmed with SNS and stores nothing; one that does not carry the
// tenant's token, or names another topic, is neither confirmed nor accepted.
func TestDBSESSubscriptionIsConfirmedForTheTenantsTopicOnly(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)

	t.Run("the tenant's topic is confirmed", func(t *testing.T) {
		fixture := sestest.NewFixture(t, sestest.ActionSNS)
		harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
		seeded := harness.newTenant(t, fixture, true)
		message, token := fixture.Confirmation(t, sestest.TopicARN)
		payload, headers := fixture.Post(t, sestest.Token, message)
		if err := harness.deliver(t, seeded.tenant, ses.ID, payload, headers); err != nil {
			t.Fatalf("ProcessInboundEmailWebhook: %v", err)
		}
		if got := fixture.Confirmed(); len(got) != 1 || got[0] != token {
			t.Errorf("confirmed %q, want the confirmation's token", got)
		}
		harness.assertNothingStored(t, seeded)
	})

	refused := map[string]struct {
		token, topic string
	}{
		"another token": {token: "another-token", topic: sestest.TopicARN},
		"no token":      {topic: sestest.TopicARN},
		"another topic": {token: sestest.Token, topic: "arn:aws:sns:us-east-1:210987654321:another-inbound"},
	}
	for name, tc := range refused {
		t.Run("a confirmation with "+name+" is refused", func(t *testing.T) {
			fixture := sestest.NewFixture(t, sestest.ActionSNS)
			harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
			seeded := harness.newTenant(t, fixture, true)
			message, _ := fixture.Confirmation(t, tc.topic)
			payload, headers := fixture.Post(t, tc.token, message)
			err := harness.deliver(t, seeded.tenant, ses.ID, payload, headers)
			if connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Fatalf("ProcessInboundEmailWebhook error = %v, want unauthenticated", err)
			}
			if got := fixture.Confirmed(); len(got) != 0 {
				t.Errorf("confirmed %q, want nothing", got)
			}
		})
	}
}

// A mail the S3 action wrote that cannot be read is answered as unavailable,
// which SNS delivers again, and stores nothing.
func TestDBSESInboundEmailItCannotReadIsRetried(t *testing.T) {
	t.Parallel()

	harness := newInboundHarness(t)
	fixture := sestest.NewFixture(t, sestest.ActionS3)
	harness.server.inboundProviders = inboundprovider.NewRegistry(fixture.Provider())
	seeded := harness.newTenant(t, fixture, true)
	to := "contact+" + seeded.messagePublicID + "@" + inboundTestDomain
	notification := sestest.S3Notification(t, sestest.TopicARN, "missing", sestest.Bucket, sestest.ObjectKeyPrefix+"missing", to)
	payload, headers := fixture.Post(t, sestest.Token, fixture.Notification(t, sestest.TopicARN, notification))
	err := harness.deliver(t, seeded.tenant, ses.ID, payload, headers)
	if connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("ProcessInboundEmailWebhook error = %v, want unavailable", err)
	}
	harness.assertNothingStored(t, seeded)
}
