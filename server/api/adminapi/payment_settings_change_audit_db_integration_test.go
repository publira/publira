package adminapi

import (
	"context"
	"testing"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// paymentSettingsChangeAuditFixture is a tenant with an admin, on a server
// that registers Stripe and records through a recorder that drops everything.
type paymentSettingsChangeAuditFixture struct {
	env   *adminDBEnv
	admin adminDBTenant
}

func newPaymentSettingsChangeAuditFixture(t *testing.T) *paymentSettingsChangeAuditFixture {
	t.Helper()

	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.paymentProviders = paymentprovider.NewRegistry(stripe.New())
		server.recorder = discardRecorder{}
		server.requestScopedRecorder = false
	})
	return &paymentSettingsChangeAuditFixture{
		env:   env,
		admin: env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com"),
	}
}

func (f *paymentSettingsChangeAuditFixture) ctx() context.Context {
	return testutil.WithBearer(context.Background(), f.admin.token())
}

// stripeFields replaces both of Stripe's secrets with ones of suffix.
func stripeFields(suffix string) []*publiraadminv1.PaymentCredentialFieldUpdate {
	return []*publiraadminv1.PaymentCredentialFieldUpdate{
		{Name: stripe.FieldSecretKey, Mode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: "sk_test_51PaymentAudit" + suffix},
		{Name: stripe.FieldWebhookSecret, Mode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: "whsec_PaymentAudit" + suffix},
	}
}

// holdStripe saves Stripe as a provider the tenant holds.
func (f *paymentSettingsChangeAuditFixture) holdStripe(t *testing.T) {
	t.Helper()

	if _, err := f.env.paymentClient().UpsertTenantPaymentProvider(f.ctx(), &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Tenant: f.admin.tenantContext(), Provider: stripe.ID, Enabled: true, Currency: "JPY", Fields: stripeFields("AAAA"),
	}); err != nil {
		t.Fatalf("hold Stripe: %v", err)
	}
}

// paymentSettingsCalls are the saves of a tenant's payment settings, by name,
// in an order each of which changes something the one before left: Stripe's
// secrets replaced, Stripe disabled, Stripe retired, and the App Store's key
// stored.
func (f *paymentSettingsChangeAuditFixture) paymentSettingsCalls(t *testing.T) []struct {
	name string
	call func() error
} {
	t.Helper()

	client := f.env.paymentClient()
	tenant := f.admin.tenantContext()
	appStoreKey := testAppStorePrivateKey(t)
	return []struct {
		name string
		call func() error
	}{
		{"UpsertTenantPaymentProvider replacing the secrets", func() error {
			_, err := client.UpsertTenantPaymentProvider(f.ctx(), &publiraadminv1.UpsertTenantPaymentProviderRequest{
				Tenant: tenant, Provider: stripe.ID, Enabled: true, Currency: "JPY", Fields: stripeFields("BBBB"),
			})
			return err
		}},
		{"UpsertTenantPaymentProvider switching off", func() error {
			_, err := client.UpsertTenantPaymentProvider(f.ctx(), &publiraadminv1.UpsertTenantPaymentProviderRequest{
				Tenant: tenant, Provider: stripe.ID, Enabled: false, Currency: "JPY",
			})
			return err
		}},
		{"RemoveTenantPaymentProvider", func() error {
			_, err := client.RemoveTenantPaymentProvider(f.ctx(), &publiraadminv1.RemoveTenantPaymentProviderRequest{Tenant: tenant, Provider: stripe.ID})
			return err
		}},
		{"UpdateTenantStorePaymentSettings", func() error {
			_, err := updateDBStorePaymentSettings(f.env, f.admin, &publiraadminv1.UpdateTenantStorePaymentSettingsRequest{
				AppPurchaseRoute: routeExternalCheckout,
				AppStore: &publiraadminv1.AppStorePaymentSettingsUpdate{
					Enabled:              true,
					IssuerId:             testStoreIssuerID,
					KeyId:                testStoreKeyID,
					PrivateKeyUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
					PrivateKey:           appStoreKey,
				},
			})
			return err
		}},
	}
}

// paymentSettingsEntries counts the success entries of a save of the tenant's
// payment settings, which every save files under the same action and target.
func (f *paymentSettingsChangeAuditFixture) paymentSettingsEntries(t *testing.T) int {
	t.Helper()

	return f.env.changeAuditEntries(t, f.admin, paymentsettings.ActionUpdated, f.admin.Tenant.PublicID)
}

// paymentSettingsRows is every row of the tenant's payment settings, a web
// provider's and the stores', as text.
func (f *paymentSettingsChangeAuditFixture) paymentSettingsRows(t *testing.T) string {
	t.Helper()

	var rows string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `
		SELECT concat_ws(' | ',
			(SELECT string_agg(r::text, ',' ORDER BY r::text) FROM tenant_payment_config r WHERE r.tenant_id = $1),
			(SELECT string_agg(r::text, ',' ORDER BY r::text) FROM tenant_payment_providers r WHERE r.tenant_id = $1),
			(SELECT string_agg(r::text, ',' ORDER BY r::text) FROM tenant_app_store_config r WHERE r.tenant_id = $1),
			(SELECT string_agg(r::text, ',' ORDER BY r::text) FROM tenant_google_play_config r WHERE r.tenant_id = $1))
	`, f.admin.Tenant.ID).Scan(&rows); err != nil {
		t.Fatalf("read the payment settings: %v", err)
	}
	return rows
}

// Every save of the payment settings lands its own entry with nothing from
// the recorder.
func TestDBPaymentSettingsSavesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newPaymentSettingsChangeAuditFixture(t)
	f.holdStripe(t)
	for _, c := range f.paymentSettingsCalls(t) {
		before := f.paymentSettingsEntries(t)
		if err := c.call(); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got := f.paymentSettingsEntries(t) - before; got != 1 {
			t.Errorf("%s entries = %d, want 1", c.name, got)
		}
	}
}

// A save of the payment settings whose entry cannot be written saves nothing.
func TestDBPaymentSettingsSavesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newPaymentSettingsChangeAuditFixture(t)
	f.holdStripe(t)
	before := f.paymentSettingsRows(t)
	f.env.refuseAuditEntries(t)
	for _, c := range f.paymentSettingsCalls(t) {
		wantInternalWithoutEntry(t, c.name, c.call())
	}

	if after := f.paymentSettingsRows(t); after != before {
		t.Errorf("payment settings after the refused saves =\n%s\nwant as they were\n%s", after, before)
	}
}
