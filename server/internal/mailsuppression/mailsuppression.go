// Package mailsuppression stops notification mail to a reader whose mail
// provider reports, after a relay took a mail for them, that it bounced for
// good or that they marked it as spam.
//
// A report reaches a reader only through the delivery it names. The worker
// records every notification mail in notification_email_deliveries under the
// Message-ID it sends the mail with, and a report is acted on when its
// Message-ID and its recipient match one delivery of the relay whose endpoint
// it arrived at. The address alone is never enough: readers of several tenants
// may share one, and only the one the mail went to is reported.
package mailsuppression

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/maileventsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// ErrUnknownProvider refuses a request to the webhook of a provider this build
// does not register.
var ErrUnknownProvider = errors.New("mail event provider is not registered")

// Receiver takes the webhook requests of the mail event providers.
type Receiver struct {
	Providers *mailevent.Registry
	Secrets   secretcrypto.SecretManager
	Logger    *slog.Logger
}

// Webhook is one request to the endpoint of one relay.
type Webhook struct {
	Owner    maileventsettings.Owner
	Provider string
	Payload  []byte
	Headers  map[string]string
}

// Database is where a request's reports are applied. For a tenant's endpoint
// both are on a connection scoped to the tenant.
type Database struct {
	Queries maileventsettings.Reader
	Begin   func(ctx context.Context) (*sql.Tx, error)
}

// Receive verifies w against the credentials of the endpoint it arrived at and
// applies the reports it carries, each in a transaction of its own, so a
// request that fails part way is safe to deliver again.
//
// It answers [ErrUnknownProvider], one of the errors a [mailevent.Provider]
// answers, or a failure of the database. Everything that can never become
// applicable is nil, because a provider redelivers what it is refused: a
// request while the settings are not ready or name another provider, and a
// report that matches no delivery.
func (r Receiver) Receive(ctx context.Context, db Database, w Webhook) error {
	if _, ok := r.Providers.Lookup(w.Provider); !ok {
		return ErrUnknownProvider
	}
	logger := r.Logger.With("tenant_id", w.Owner.Tenant, "provider", w.Provider)
	provider, credentials, err := maileventsettings.LoadEnabled(ctx, db.Queries, r.Providers, r.Secrets, w.Owner)
	if errors.Is(err, maileventsettings.ErrNotReady) {
		logger.WarnContext(ctx, "mail event arrived on a relay whose settings are not ready and was dropped", "reason", err)
		return nil
	}
	if err != nil {
		return err
	}
	if configured := provider.Declaration().ID; configured != w.Provider {
		logger.WarnContext(ctx, "mail event arrived from a provider the relay does not use and was dropped", "configured_provider", configured)
		return nil
	}

	headers := make(http.Header, len(w.Headers))
	for name, value := range w.Headers {
		headers.Set(name, value)
	}
	events, err := provider.ParseWebhook(ctx, w.Payload, headers, credentials)
	if err != nil {
		return err
	}
	for _, event := range events {
		applied, err := apply(ctx, db, w.Owner, event)
		if err != nil {
			return fmt.Errorf("apply mail event: %w", err)
		}
		logger.InfoContext(ctx, "mail event received", "kind", event.Kind, "message_id", event.MessageID, "applied", applied)
	}
	return nil
}

// delivery is one recorded notification mail, of either relay.
type delivery dbmodels.GetTenantRelayEmailDeliveryRow

// find answers the delivery event names among those of owner's relay, or
// [sql.ErrNoRows].
func find(ctx context.Context, q *dbmodels.Queries, owner maileventsettings.Owner, event mailevent.Event) (delivery, error) {
	recipient, err := emailaddress.Parse(event.Recipient)
	if err != nil || !internalsmtp.ValidMessageID(event.MessageID) {
		return delivery{}, sql.ErrNoRows
	}
	if owner == maileventsettings.Platform {
		row, err := q.GetPlatformRelayEmailDeliveryAcrossTenants(ctx, dbmodels.GetPlatformRelayEmailDeliveryAcrossTenantsParams{
			MessageID: event.MessageID,
			Recipient: recipient,
		})
		return delivery(row), err
	}
	row, err := q.GetTenantRelayEmailDelivery(ctx, dbmodels.GetTenantRelayEmailDeliveryParams{
		TenantID:  owner.Tenant,
		MessageID: event.MessageID,
		Recipient: recipient,
	})
	return delivery(row), err
}

// apply records event on its delivery and on the delivery's reader, and
// reports whether it was the first of its kind about that delivery. The
// delivery is claimed even when the reader's row refuses the report as older
// than what they have done about the address since: delivered again, it would
// be no newer.
func apply(ctx context.Context, db Database, owner maileventsettings.Owner, event mailevent.Event) (bool, error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	q := dbmodels.New(tx)

	found, err := find(ctx, q, owner, event)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("find delivery: %w", err)
	}
	claim, suppress, err := statements(q, found, event.Kind)
	if err != nil {
		return false, err
	}
	claimed, err := claim(ctx)
	if err != nil {
		return false, fmt.Errorf("claim %s of delivery %s: %w", event.Kind, found.ID, err)
	}
	if claimed == 0 {
		return false, nil
	}
	if err := suppress(ctx); err != nil {
		return false, fmt.Errorf("record %s on user %s: %w", event.Kind, found.UserID, err)
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("commit: %w", err)
	}
	return true, nil
}

// statements are the two writes of a report of kind about d.
func statements(q *dbmodels.Queries, d delivery, kind mailevent.Kind) (claim func(context.Context) (int64, error), suppress func(context.Context) error, err error) {
	sentAt := sql.NullTime{Time: d.SentAt, Valid: true}
	switch kind {
	case mailevent.PermanentBounce:
		return func(ctx context.Context) (int64, error) {
				return q.MarkNotificationEmailDeliveryBounced(ctx, dbmodels.MarkNotificationEmailDeliveryBouncedParams{TenantID: d.TenantID, ID: d.ID})
			}, func(ctx context.Context) error {
				return q.MarkUserEmailUndeliverable(ctx, dbmodels.MarkUserEmailUndeliverableParams{TenantID: d.TenantID, ID: d.UserID, Email: d.Email, SentAt: sentAt})
			}, nil
	case mailevent.Complaint:
		return func(ctx context.Context) (int64, error) {
				return q.MarkNotificationEmailDeliveryComplained(ctx, dbmodels.MarkNotificationEmailDeliveryComplainedParams{TenantID: d.TenantID, ID: d.ID})
			}, func(ctx context.Context) error {
				return q.MarkUserEmailComplained(ctx, dbmodels.MarkUserEmailComplainedParams{TenantID: d.TenantID, ID: d.UserID, Email: d.Email, SentAt: sentAt})
			}, nil
	default:
		return nil, nil, fmt.Errorf("mail event of kind %d", kind)
	}
}
