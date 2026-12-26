package maileventtest

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/maileventsettings"
	"github.com/publira/publira/server/internal/mailrelay"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

// Endpoint is one of the two RPCs a mail provider's reports reach, over a real
// database.
type Endpoint struct {
	PG       *testutil.PostgresEnv
	Fixtures map[string]Fixture
	Secrets  secretcrypto.SecretManager
	// Relay is the relay the endpoint takes reports about, as
	// notification_email_deliveries.relay names it.
	Relay string
	// Deliver posts one request to the endpoint, tenant's own where each
	// tenant has one.
	Deliver func(ctx context.Context, tenant testutil.Tenant, provider string, payload []byte, headers map[string]string) error

	seeded int
}

func (e *Endpoint) otherRelay() string {
	if e.Relay == mailrelay.Tenant {
		return mailrelay.Platform
	}
	return mailrelay.Tenant
}

// configure saves fixture's credentials on the endpoint a report about
// tenant's mail arrives at.
func (e *Endpoint) configure(t *testing.T, tenant testutil.Tenant, fixture Fixture, enabled bool) {
	t.Helper()
	owner := maileventsettings.Platform
	if e.Relay == mailrelay.Tenant {
		owner = maileventsettings.OfTenant(tenant.ID)
	}
	registry := Registry(e.Fixtures)
	current, err := maileventsettings.Get(t.Context(), dbmodels.New(e.PG.DB), registry, owner)
	if err != nil {
		t.Fatalf("get settings: %v", err)
	}
	params := maileventsettings.SaveParams{Provider: fixture.Provider().Declaration().ID, Enabled: enabled, ExpectedRevision: current.Revision}
	for name, value := range fixture.Credentials() {
		params.Fields = append(params.Fields, maileventsettings.FieldUpdate{Name: name, Mode: secretupdate.Replace, Value: value})
	}
	tx, err := e.PG.DB.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, _, err := maileventsettings.Save(t.Context(), dbmodels.New(tx), registry, e.Secrets, owner, params); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit settings: %v", err)
	}
}

func (e *Endpoint) tenant(t *testing.T) testutil.Tenant {
	t.Helper()
	e.seeded++
	return e.PG.SeedTenant(t, fmt.Sprintf("MAILEVT%05d", e.seeded), fmt.Sprintf("mail-events-%d.example.com", e.seeded), "Mail Event Tenant")
}

func (e *Endpoint) reader(t *testing.T, tenant testutil.Tenant, email string) testutil.TenantUser {
	t.Helper()
	e.seeded++
	reader := e.PG.SeedEndUser(t, tenant.ID, fmt.Sprintf("MAILRDR%05d", e.seeded), email, "Reader")
	e.exec(t, "INSERT INTO user_notification_settings (tenant_id, user_id, followed_episodes_web_push_enabled) VALUES ($1, $2, false)", tenant.ID, reader.ID)
	return reader
}

func (e *Endpoint) exec(t *testing.T, statement string, args ...any) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(t.Context(), statement, args...); err != nil {
		t.Fatalf("%s: %v", statement, err)
	}
}

// send records a notification mail to reader through relay, as the worker does
// before it hands one over, and answers its Message-ID.
func (e *Endpoint) send(t *testing.T, tenant testutil.Tenant, reader testutil.TenantUser, relay string) string {
	t.Helper()
	messageID := uuid.NewString() + "@" + tenant.Domain
	if _, err := dbmodels.New(e.PG.DB).CreateNotificationEmailDelivery(t.Context(), dbmodels.CreateNotificationEmailDeliveryParams{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  tenant.ID,
		UserID:    reader.ID,
		MessageID: messageID,
		Relay:     relay,
		Email:     reader.Email,
	}); err != nil {
		t.Fatalf("CreateNotificationEmailDelivery: %v", err)
	}
	return messageID
}

// report posts payload about the mail sent to recipient as messageID, signed
// with credentials.
func (e *Endpoint) report(t *testing.T, tenant testutil.Tenant, fixture Fixture, credentials map[string]string, payload, recipient, messageID string) error {
	t.Helper()
	body, headers := fixture.Post(t, credentials, payload, recipient, messageID)
	return e.Deliver(t.Context(), tenant, fixture.Provider().Declaration().ID, body, forwarded(headers))
}

func forwarded(headers http.Header) map[string]string {
	flat := make(map[string]string, len(headers))
	for name := range headers {
		flat[name] = headers.Get(name)
	}
	return flat
}

// mailed answers whether the next ordinary notification mail and the next
// announcement to everyone reach reader.
func (e *Endpoint) mailed(t *testing.T, tenant testutil.Tenant, reader testutil.TenantUser) (ordinary, everyone bool) {
	t.Helper()
	reaches := func(category string) bool {
		subject := uuid.NewString()
		e.exec(t, `INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, category) VALUES ($1, $2, $3, 'announcement_posted', $4, $5)`,
			uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, subject, category)
		rows, err := dbmodels.New(e.PG.DB).ListNotificationEmailRecipients(t.Context(), dbmodels.ListNotificationEmailRecipientsParams{
			TenantID:         tenant.ID,
			NotificationType: "announcement_posted",
			SubjectKey:       subject,
			PageSize:         10,
		})
		if err != nil {
			t.Fatalf("ListNotificationEmailRecipients: %v", err)
		}
		return len(rows) == 1
	}
	return reaches("announcements"), reaches("everyone")
}

func (e *Endpoint) wantMailed(t *testing.T, tenant testutil.Tenant, reader testutil.TenantUser, want bool, when string) {
	t.Helper()
	if ordinary, everyone := e.mailed(t, tenant, reader); ordinary != want || everyone != want {
		t.Fatalf("%s: an ordinary mail reaches %s = %t and one to everyone = %t, want %t", when, reader.Email, ordinary, everyone, want)
	}
}

// state is everything a report may write to.
func (e *Endpoint) state(t *testing.T) string {
	t.Helper()
	var state string
	if err := e.PG.DB.QueryRowContext(t.Context(), `
		SELECT concat(
			(SELECT string_agg(to_jsonb(u)::text, E'\n' ORDER BY id) FROM users u),
			(SELECT string_agg(to_jsonb(d)::text, E'\n' ORDER BY id) FROM notification_email_deliveries d),
			(SELECT string_agg(to_jsonb(s)::text, E'\n' ORDER BY user_id) FROM user_notification_settings s)
		)`).Scan(&state); err != nil {
		t.Fatalf("read state: %v", err)
	}
	return state
}

// settings is what the reader chose to be notified of.
func (e *Endpoint) settings(t *testing.T, reader testutil.TenantUser) string {
	t.Helper()
	var settings string
	if err := e.PG.DB.QueryRowContext(t.Context(), "SELECT to_jsonb(s)::text FROM user_notification_settings s WHERE user_id = $1", reader.ID).Scan(&settings); err != nil {
		t.Fatalf("read notification settings: %v", err)
	}
	return settings
}

func (e *Endpoint) resetPassword(t *testing.T, tenant testutil.Tenant, reader testutil.TenantUser) {
	t.Helper()
	if _, err := dbmodels.New(e.PG.DB).ResetUserPasswordHashByID(t.Context(), dbmodels.ResetUserPasswordHashByIDParams{
		TenantID:     tenant.ID,
		ID:           reader.ID,
		PasswordHash: sql.NullString{String: "$argon2id$v=19$m=65536,t=1,p=1$c2FsdA$aGFzaA", Valid: true},
	}); err != nil {
		t.Fatalf("ResetUserPasswordHashByID: %v", err)
	}
}

func (e *Endpoint) changeEmail(t *testing.T, tenant testutil.Tenant, reader testutil.TenantUser, email string) testutil.TenantUser {
	t.Helper()
	if _, err := dbmodels.New(e.PG.DB).UpdateUserEmailByID(t.Context(), dbmodels.UpdateUserEmailByIDParams{TenantID: tenant.ID, ID: reader.ID, Email: email}); err != nil {
		t.Fatalf("UpdateUserEmailByID: %v", err)
	}
	reader.Email = email
	return reader
}

// RunEndpoint checks what e does about the reports of every provider.
func RunEndpoint(t *testing.T, e *Endpoint) {
	for id, fixture := range e.Fixtures {
		t.Run(id, func(t *testing.T) {
			runProvider(t, e, fixture)
		})
	}
}

func runProvider(t *testing.T, e *Endpoint, fixture Fixture) {
	credentials := fixture.Credentials()
	tenant := e.tenant(t)
	e.configure(t, tenant, fixture, true)
	mustReport := func(t *testing.T, payload, recipient, messageID string) {
		t.Helper()
		if err := e.report(t, tenant, fixture, credentials, payload, recipient, messageID); err != nil {
			t.Fatalf("report %s: %v", payload, err)
		}
	}

	t.Run("a temporary bounce changes nothing", func(t *testing.T) {
		reader := e.reader(t, tenant, "temporary@example.net")
		messageID := e.send(t, tenant, reader, e.Relay)
		before := e.state(t)
		mustReport(t, TemporaryBounce, reader.Email, messageID)
		if e.state(t) != before {
			t.Fatal("a temporary bounce wrote something")
		}
		e.wantMailed(t, tenant, reader, true, "after a temporary bounce")
	})

	t.Run("a permanent bounce holds until the address is proven again", func(t *testing.T) {
		reader := e.reader(t, tenant, "bounce@example.net")
		messageID := e.send(t, tenant, reader, e.Relay)
		settings := e.settings(t, reader)
		// Providers report the address in the case the relay saw it in.
		mustReport(t, Bounce, "Bounce@Example.net", messageID)
		e.wantMailed(t, tenant, reader, false, "after a bounce")
		if e.settings(t, reader) != settings {
			t.Fatal("the bounce changed the reader's notification settings")
		}

		late := e.send(t, tenant, reader, e.Relay)
		e.resetPassword(t, tenant, reader)
		e.wantMailed(t, tenant, reader, true, "after a password reset")
		mustReport(t, Bounce, reader.Email, messageID)
		e.wantMailed(t, tenant, reader, true, "after the same bounce again")
		mustReport(t, Bounce, reader.Email, late)
		e.wantMailed(t, tenant, reader, true, "after a late bounce of a mail sent before the reset")

		mustReport(t, Bounce, reader.Email, e.send(t, tenant, reader, e.Relay))
		e.wantMailed(t, tenant, reader, false, "after a bounce of a mail sent since the reset")
	})

	t.Run("a complaint holds until the address is replaced", func(t *testing.T) {
		reader := e.reader(t, tenant, "complaint@example.net")
		first, second := e.send(t, tenant, reader, e.Relay), e.send(t, tenant, reader, e.Relay)
		settings := e.settings(t, reader)
		mustReport(t, Complaint, reader.Email, first)
		mustReport(t, Bounce, reader.Email, first)
		e.wantMailed(t, tenant, reader, false, "after a complaint")
		if e.settings(t, reader) != settings {
			t.Fatal("the complaint changed the reader's notification settings")
		}
		complainedAt := e.complainedAt(t, reader)
		mustReport(t, Complaint, reader.Email, second)
		if again := e.complainedAt(t, reader); !again.Time.Equal(complainedAt.Time) {
			t.Fatalf("a second complaint moved the first from %v to %v", complainedAt.Time, again.Time)
		}

		e.resetPassword(t, tenant, reader)
		if e.undeliverable(t, reader) || !e.complainedAt(t, reader).Valid {
			t.Fatal("a password reset has to clear the bounce and keep the complaint")
		}
		e.wantMailed(t, tenant, reader, false, "after a password reset")

		previous := reader.Email
		third := e.send(t, tenant, reader, e.Relay)
		reader = e.changeEmail(t, tenant, reader, "replaced@example.net")
		e.wantMailed(t, tenant, reader, true, "after the address was replaced")
		mustReport(t, Complaint, previous, third)
		mustReport(t, Bounce, previous, third)
		e.wantMailed(t, tenant, reader, true, "after late reports about the previous address")

		fourth := e.send(t, tenant, reader, e.Relay)
		reader = e.changeEmail(t, tenant, reader, previous)
		reader = e.changeEmail(t, tenant, reader, "replaced@example.net")
		mustReport(t, Complaint, reader.Email, fourth)
		mustReport(t, Bounce, reader.Email, fourth)
		e.wantMailed(t, tenant, reader, true, "after late reports about an earlier use of the address")
	})

	t.Run("only the reader the mail went to is affected", func(t *testing.T) {
		other := e.tenant(t)
		reported, neighbour := e.reader(t, tenant, "shared@example.net"), e.reader(t, other, "shared@example.net")
		messageID := e.send(t, tenant, reported, e.Relay)
		e.send(t, other, neighbour, e.Relay)
		mustReport(t, Complaint, reported.Email, messageID)
		mustReport(t, Bounce, reported.Email, messageID)
		e.wantMailed(t, tenant, reported, false, "after the reports")
		e.wantMailed(t, other, neighbour, true, "after reports about another tenant's reader")
	})

	t.Run("a report that matches no mail of the endpoint writes nothing", func(t *testing.T) {
		other := e.tenant(t)
		reader, foreign := e.reader(t, tenant, "scope@example.net"), e.reader(t, other, "foreign@example.net")
		messageID := e.send(t, tenant, reader, e.Relay)
		otherRelay := e.send(t, tenant, reader, e.otherRelay())
		foreignMail := e.send(t, other, foreign, e.Relay)
		before := e.state(t)
		for _, payload := range []string{Bounce, Complaint} {
			mustReport(t, payload, reader.Email, "unknown@"+tenant.Domain)
			mustReport(t, payload, reader.Email, "")
			mustReport(t, payload, "someone-else@example.net", messageID)
			mustReport(t, payload, "not an address", messageID)
			mustReport(t, payload, reader.Email, otherRelay)
			if e.Relay == mailrelay.Tenant {
				mustReport(t, payload, foreign.Email, foreignMail)
			}
		}
		if e.state(t) != before {
			t.Fatal("a report that names no mail of the endpoint wrote something")
		}
	})

	t.Run("a request that does not verify writes nothing", func(t *testing.T) {
		reader := e.reader(t, tenant, "signature@example.net")
		messageID := e.send(t, tenant, reader, e.Relay)
		before := e.state(t)
		if err := e.report(t, tenant, fixture, fixture.OtherCredentials(), Bounce, reader.Email, messageID); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("a request signed with other credentials = %v, want unauthenticated", err)
		}
		body, headers := fixture.Post(t, credentials, Bounce, reader.Email, messageID)
		if err := e.Deliver(t.Context(), tenant, "unregistered", body, forwarded(headers)); connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("a request to an unregistered provider's webhook = %v, want not_found", err)
		}
		if e.state(t) != before {
			t.Fatal("a refused request wrote something")
		}
	})

	t.Run("an endpoint that is not ready drops its reports", func(t *testing.T) {
		e.configure(t, tenant, fixture, false)
		defer e.configure(t, tenant, fixture, true)
		reader := e.reader(t, tenant, "disabled@example.net")
		messageID := e.send(t, tenant, reader, e.Relay)
		before := e.state(t)
		mustReport(t, Bounce, reader.Email, messageID)
		if e.state(t) != before {
			t.Fatal("a disabled endpoint wrote something")
		}
	})
}

func (e *Endpoint) complainedAt(t *testing.T, reader testutil.TenantUser) sql.NullTime {
	t.Helper()
	var at sql.NullTime
	if err := e.PG.DB.QueryRowContext(t.Context(), "SELECT email_complained_at FROM users WHERE id = $1", reader.ID).Scan(&at); err != nil {
		t.Fatalf("read email_complained_at: %v", err)
	}
	return at
}

func (e *Endpoint) undeliverable(t *testing.T, reader testutil.TenantUser) bool {
	t.Helper()
	var at sql.Null[time.Time]
	if err := e.PG.DB.QueryRowContext(t.Context(), "SELECT email_undeliverable_at FROM users WHERE id = $1", reader.ID).Scan(&at); err != nil {
		t.Fatalf("read email_undeliverable_at: %v", err)
	}
	return at.Valid
}
