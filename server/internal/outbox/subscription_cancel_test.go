package outbox_test

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
)

// runSubscriptionCancel hands the cancellation of subscriptionID to a handler
// that knows providers and reads what expect sets up.
func runSubscriptionCancel(
	t *testing.T,
	tenantID uuid.UUID,
	subscriptionID string,
	providers *paymentprovider.Registry,
	expect func(sqlmock.Sqlmock),
) error {
	t.Helper()
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	expect(mock)

	payload, err := json.Marshal(outbox.SubscriptionCancelPayload{TenantID: tenantID.String(), SubscriptionID: subscriptionID})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	handle := outbox.NewSubscriptionCancelHandler(outbox.HandlerConfig{DB: db, PaymentProviders: providers})
	handled := handle(context.Background(), dbmodels.OutboxEvent{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType: outbox.EventTypeSubscriptionCancel,
		Payload:   payload,
	})
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("database expectations: %v", err)
	}
	return handled
}

// expectReadyStripe answers the tenant's providers with one row, a Stripe that
// is enabled and holds every credential.
func expectReadyStripe(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	now := time.Now().UTC()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "tenant_id", "provider", "enabled", "credentials_encrypted",
			"credential_hints", "retired_at", "created_at", "updated_at",
		}).AddRow(
			uuid.Must(uuid.NewV7()), tenantID, stripe.ID, true,
			[]byte(`{"`+stripe.FieldSecretKey+`":"sealed","`+stripe.FieldWebhookSecret+`":"sealed"}`),
			[]byte(`{}`), nil, now, now,
		))
}

func TestSubscriptionCancelRefusesAPayloadThatNamesNoSubscription(t *testing.T) {
	for name, subscriptionID := range map[string]string{"empty": "", "blank": "  "} {
		t.Run(name, func(t *testing.T) {
			err := runSubscriptionCancel(t, uuid.Must(uuid.NewV7()), subscriptionID,
				paymentprovider.NewRegistry(stripe.New()), func(sqlmock.Sqlmock) {})
			if !outbox.IsPermanent(err) {
				t.Fatalf("handle = %v, want a permanent error", err)
			}
		})
	}
}

// A build that does not register Stripe leaves the cancellation owed for one
// that does.
func TestSubscriptionCancelWaitsForABuildThatRegistersStripe(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	err := runSubscriptionCancel(t, tenantID, "sub_unregistered", paymentprovider.NewRegistry(),
		func(mock sqlmock.Sqlmock) { expectReadyStripe(mock, tenantID) })
	if !outbox.IsBlocked(err) {
		t.Fatalf("handle = %v, want it blocked", err)
	}
}

// A database that does not answer says nothing about the tenant's settings, so
// the event is retried rather than left waiting for the tenant to change them.
func TestSubscriptionCancelIsRetriedWhenThePaymentSettingsCannotBeRead(t *testing.T) {
	errDatabase := errors.New("the database did not answer")
	tenantID := uuid.Must(uuid.NewV7())
	for _, tc := range []struct {
		name   string
		expect func(sqlmock.Sqlmock)
	}{
		{"the tenant's providers", func(mock sqlmock.Sqlmock) {
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
				WithArgs(tenantID).WillReturnError(errDatabase)
		}},
		{"the provider's credentials", func(mock sqlmock.Sqlmock) {
			expectReadyStripe(mock, tenantID)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
				WithArgs(tenantID, stripe.ID).WillReturnError(errDatabase)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := runSubscriptionCancel(t, tenantID, "sub_unread", paymentprovider.NewRegistry(stripe.New()), tc.expect)
			if !errors.Is(err, errDatabase) || outbox.IsPermanent(err) || outbox.IsBlocked(err) {
				t.Fatalf("handle = %v, want the database's error, to retry", err)
			}
		})
	}
}
