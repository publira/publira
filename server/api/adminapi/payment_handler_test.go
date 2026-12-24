package adminapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	testPaymentSecretKey     = "sk_test_51AdminLeakXXXX"
	testPaymentWebhookSecret = "whsec_AdminLeakYYYY"
)

func TestTenantPaymentRevalidateTags(t *testing.T) {
	tags := tenantPaymentRevalidateTags(" tenant-id ")
	if len(tags) != 1 || tags[0] != "tenant:tenant-id:site" {
		t.Fatalf("tags = %v, want [tenant:tenant-id:site]", tags)
	}
}

func paymentProviderColumns() []string {
	return []string{"id", "tenant_id", "provider", "enabled", "credentials_encrypted", "credential_hints", "retired_at", "created_at", "updated_at"}
}

// expectSavedTenantCurrency answers the currency the tenant has saved, or that
// it has saved none when currency is empty.
func expectSavedTenantCurrency(mock sqlmock.Sqlmock, tenantID uuid.UUID, currency string) {
	query := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantCurrency)).WithArgs(tenantID)
	if currency == "" {
		query.WillReturnError(sql.ErrNoRows)
		return
	}
	query.WillReturnRows(sqlmock.NewRows([]string{"currency"}).AddRow(currency))
}

// expectPlatformDefaultCurrency answers the platform's default currency, which
// a tenant that has saved none sells in.
func expectPlatformDefaultCurrency(mock sqlmock.Sqlmock, currency string) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformDefaultCurrency)).
		WillReturnRows(sqlmock.NewRows([]string{"default_currency"}).AddRow(currency))
}

// expectNoPaymentProviders answers that the tenant holds no payment provider
// yet.
func expectNoPaymentProviders(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(paymentProviderColumns()))
}

// expectTenantHasPurchases answers whether the tenant has a purchase, which
// locks its currency.
func expectTenantHasPurchases(mock sqlmock.Sqlmock, tenantID uuid.UUID, has bool) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.TenantHasPurchases)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(has))
}

// expectTenantCurrencyLock is the lock a save of the payment settings holds
// the tenant currency under before it reads it.
func expectTenantCurrencyLock(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.LockTenantCurrency)).
		WithArgs(tenantID).
		WillReturnResult(sqlmock.NewResult(0, 0))
}

func newPaymentAdminServer(t *testing.T, logs *bytes.Buffer) (*httptest.Server, sqlmock.Sqlmock) {
	t.Helper()
	disableRevalidationUnlessRecorded(t)
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	logger := slog.Default()
	if logs != nil {
		logger = slog.New(slog.NewTextHandler(logs, nil))
	}
	handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, logger, newAdminTestEncryptor(t), nil)
	if err != nil {
		t.Fatalf("new admin handler: %v", err)
	}
	ts, _ := newReauthenticatedServer(t, handler)
	return ts, mock
}

// stripeFieldsJSON is a Stripe row's field map holding the values given for
// the secret key and the webhook secret.
func stripeFieldsJSON(t *testing.T, secretKey, webhookSecret string) []byte {
	t.Helper()
	encoded, err := json.Marshal(map[string]string{
		stripe.FieldSecretKey:     secretKey,
		stripe.FieldWebhookSecret: webhookSecret,
	})
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	return encoded
}

// expectStripeProvider answers query with the tenant's one provider, Stripe,
// enabled and holding the given ciphertexts and hints for its secret key and
// webhook secret.
func expectStripeProvider(t *testing.T, query *sqlmock.ExpectedQuery, tenantID uuid.UUID, secretEnc, webhookEnc, secretHint, webhookHint string, now time.Time) {
	t.Helper()
	query.WillReturnRows(sqlmock.NewRows(paymentProviderColumns()).AddRow(
		uuid.Must(uuid.NewV7()),
		tenantID,
		stripe.ID,
		true,
		stripeFieldsJSON(t, secretEnc, webhookEnc),
		stripeFieldsJSON(t, secretHint, webhookHint),
		nil,
		now,
		now,
	))
}

func stripeFieldState(t *testing.T, settings *publiraadminv1.TenantPaymentProviderSettings, name string) *publiraadminv1.PaymentCredentialFieldState {
	t.Helper()
	for _, field := range settings.Fields {
		if field.Name == name {
			return field
		}
	}
	t.Fatalf("settings have no field %q: %+v", name, settings.Fields)
	return nil
}

func TestListPaymentProvidersAnswersEachProvidersDeclaration(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.ListPaymentProvidersRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	resp, err := client.ListPaymentProviders(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListPaymentProviders: %v", err)
	}
	var found *publiraadminv1.PaymentProvider
	for _, provider := range resp.Providers {
		if provider.Id == stripe.ID {
			found = provider
		}
	}
	if found == nil {
		t.Fatalf("providers = %+v, want stripe among them", resp.Providers)
	}
	if found.DisplayName != "Stripe" || found.WebhookPath != "/api/v1/webhook/payment/stripe" {
		t.Fatalf("stripe = %+v", found)
	}
	var names []string
	for _, field := range found.Fields {
		if !field.Secret || field.Public || !field.Required {
			t.Fatalf("stripe field %+v, want secret, not public, required", field)
		}
		names = append(names, field.Name)
	}
	if strings.Join(names, ",") != stripe.FieldSecretKey+","+stripe.FieldWebhookSecret {
		t.Fatalf("stripe fields = %v", names)
	}
	if !slices.Contains(found.Currencies, "JPY") || !slices.Contains(found.Currencies, "USD") {
		t.Fatalf("stripe currencies = %v, want JPY and USD among them", found.Currencies)
	}
	assertExpectations(t, mock)
}

func TestListPaymentProvidersRejectsEditorRole(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.ListPaymentProvidersRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	if _, err := client.ListPaymentProviders(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ListPaymentProviders code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestListTenantPaymentProvidersRejectsEditorRole(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.ListTenantPaymentProvidersRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	_, err := client.ListTenantPaymentProviders(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("ListTenantPaymentProviders code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestListTenantPaymentProvidersReturnsNoneWhenNothingIsSaved(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	expectNoPaymentProviders(mock, tenantID)
	expectSavedTenantCurrency(mock, tenantID, "")
	expectPlatformDefaultCurrency(mock, "JPY")
	expectTenantHasPurchases(mock, tenantID, false)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.ListTenantPaymentProvidersRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	resp, err := client.ListTenantPaymentProviders(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListTenantPaymentProviders: %v", err)
	}
	if len(resp.Providers) != 0 {
		t.Fatalf("providers = %+v, want none", resp.Providers)
	}
	if resp.Currency != "JPY" || resp.CurrencyLocked {
		t.Fatalf("currency = %q locked %v, want an unlocked JPY", resp.Currency, resp.CurrencyLocked)
	}
	assertExpectations(t, mock)
}

func TestListTenantPaymentProvidersOmitsPlaintextSecrets(t *testing.T) {
	var logs bytes.Buffer
	ts, mock := newPaymentAdminServer(t, &logs)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	secretHint := secrethint.Mask(testPaymentSecretKey)
	webhookHint := secrethint.Mask(testPaymentWebhookSecret)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	expectStripeProvider(t, mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).WithArgs(tenantID),
		tenantID, "enc:v1:k1:ciphertext", "enc:v1:k1:webhook", secretHint, webhookHint, now)
	expectSavedTenantCurrency(mock, tenantID, "JPY")
	expectTenantHasPurchases(mock, tenantID, true)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.ListTenantPaymentProvidersRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	resp, err := client.ListTenantPaymentProviders(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("ListTenantPaymentProviders: %v", err)
	}
	if len(resp.Providers) != 1 || resp.Providers[0].Provider != stripe.ID || !resp.Providers[0].Enabled || !resp.Providers[0].Ready {
		t.Fatalf("providers = %+v, want ready enabled stripe alone", resp.Providers)
	}
	if resp.Currency != "JPY" || !resp.CurrencyLocked {
		t.Fatalf("currency = %q locked %v, want JPY locked by the tenant's purchase", resp.Currency, resp.CurrencyLocked)
	}
	for name, hint := range map[string]string{stripe.FieldSecretKey: secretHint, stripe.FieldWebhookSecret: webhookHint} {
		field := stripeFieldState(t, resp.Providers[0], name)
		if !field.Configured || field.Hint != hint || field.PublicValue != "" {
			t.Fatalf("field %s = %+v, want configured with hint %q", name, field, hint)
		}
	}
	dump := resp.String() + logs.String()
	if strings.Contains(dump, testPaymentSecretKey) || strings.Contains(dump, testPaymentWebhookSecret) {
		t.Fatalf("response or logs leaked a secret: %s", dump)
	}
	assertExpectations(t, mock)
}

func TestUpsertTenantPaymentProviderRejectsEditorRole(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	_, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("UpsertTenantPaymentProvider code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestUpsertTenantPaymentProviderRejectsEnableWithoutSecrets(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectTenantCurrencyLock(mock, tenantID)
	expectSavedTenantCurrency(mock, tenantID, "")
	expectPlatformDefaultCurrency(mock, "JPY")
	expectNoPaymentProviders(mock, tenantID)
	mock.ExpectRollback()

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Provider: stripe.ID,
		Enabled:  true,
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	_, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpsertTenantPaymentProvider code = %v, want invalid_argument", connect.CodeOf(err))
	}
	if err == nil || !strings.Contains(err.Error(), "required") {
		t.Fatalf("error = %v, want secrets-required message", err)
	}
	if strings.Contains(err.Error(), testPaymentSecretKey) {
		t.Fatalf("error leaked a secret: %v", err)
	}
	assertExpectations(t, mock)
}

func TestUpsertTenantPaymentProviderRejectsUnknownProvider(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	mock.ExpectRollback()

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Provider: "paypal",
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	_, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpsertTenantPaymentProvider code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestUpsertTenantPaymentProviderEncryptsAndReturnsPublicView(t *testing.T) {
	var logs bytes.Buffer
	ts, mock := newPaymentAdminServer(t, &logs)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	secretHint := secrethint.Mask(testPaymentSecretKey)
	webhookHint := secrethint.Mask(testPaymentWebhookSecret)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectTenantCurrencyLock(mock, tenantID)
	expectSavedTenantCurrency(mock, tenantID, "")
	expectPlatformDefaultCurrency(mock, "JPY")
	expectNoPaymentProviders(mock, tenantID)
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.SaveTenantCurrency)).
		WithArgs(tenantID, "JPY").
		WillReturnResult(sqlmock.NewResult(0, 1))
	expectStripeProvider(t, mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpsertTenantPaymentProvider)).
		WithArgs(tenantID, stripe.ID, true, sqlmock.AnyArg(), stripeFieldsJSON(t, secretHint, webhookHint)),
		tenantID, "enc:v1:k1:ciphertext", "enc:v1:k1:webhook", secretHint, webhookHint, now)
	expectAdminAuditLogInsert(mock)
	expectStripeProvider(t, mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).WithArgs(tenantID),
		tenantID, "enc:v1:k1:ciphertext", "enc:v1:k1:webhook", secretHint, webhookHint, now)
	expectSavedTenantCurrency(mock, tenantID, "JPY")
	expectTenantHasPurchases(mock, tenantID, false)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Provider: stripe.ID,
		Enabled:  true,
		Fields: []*publiraadminv1.PaymentCredentialFieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: testPaymentSecretKey},
			{Name: stripe.FieldWebhookSecret, Mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: testPaymentWebhookSecret},
		},
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	resp, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("UpsertTenantPaymentProvider: %v", err)
	}
	if len(resp.Providers) != 1 || !resp.Providers[0].Ready || stripeFieldState(t, resp.Providers[0], stripe.FieldSecretKey).Hint != secretHint {
		t.Fatalf("providers = %+v, want ready stripe alone with its hint", resp.Providers)
	}
	dump := resp.String() + logs.String() + errString(err)
	if strings.Contains(dump, testPaymentSecretKey) || strings.Contains(dump, testPaymentWebhookSecret) {
		t.Fatalf("response or logs leaked a secret: %s", dump)
	}
	assertExpectations(t, mock)
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func TestUpsertTenantPaymentProviderRefusesACurrencyChangeOnceTheTenantHasAPurchase(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectTenantCurrencyLock(mock, tenantID)
	expectSavedTenantCurrency(mock, tenantID, "JPY")
	expectTenantHasPurchases(mock, tenantID, true)
	mock.ExpectRollback()

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Provider: stripe.ID,
		Enabled:  true,
		Currency: "USD",
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpsertTenantPaymentProvider code = %v, want failed_precondition", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestUpsertTenantPaymentProviderRefusesACurrencyTheProviderDoesNotDeclare(t *testing.T) {
	ts, mock := newPaymentAdminServer(t, nil)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectBegin()
	expectTenantCurrencyLock(mock, tenantID)
	expectSavedTenantCurrency(mock, tenantID, "")
	expectPlatformDefaultCurrency(mock, "JPY")
	expectTenantHasPurchases(mock, tenantID, false)
	mock.ExpectRollback()

	client := publiraadminv1connect.NewAdminPaymentSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Provider: payjp.ID,
		Currency: "USD",
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpsertTenantPaymentProvider code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}
