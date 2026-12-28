package paymentsettings_test

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	integrationPayjpSecretKey     = "sk_test_PayjpIntegrationPlain"
	integrationPayjpWebhookSecret = "whook_PayjpIntegrationPlain"
)

// beforePaymentProvidersVersion is the migration before the one that lets a
// tenant hold more than one provider.
const beforePaymentProvidersVersion = 20261112153026

// beforeProviderCopyDroppedVersion is the migration before the one that drops
// the copy of a tenant's first provider from tenant_payment_config.
const beforeProviderCopyDroppedVersion = 20261226215959

func stripeProvider(enabled bool) paymentsettings.ProviderInput {
	update := stripeUpdate(integrationSecretKey, integrationWebhookSecret)
	return paymentsettings.ProviderInput{Provider: update.Provider, Enabled: enabled, Currency: "JPY", Fields: update.Fields}
}

func payjpProvider(enabled bool) paymentsettings.ProviderInput {
	return paymentsettings.ProviderInput{
		Provider: payjp.ID,
		Enabled:  enabled,
		Fields: []paymentsettings.FieldUpdate{
			{Name: payjp.FieldSecretKey, Mode: secretupdate.Replace, Value: integrationPayjpSecretKey},
			{Name: payjp.FieldWebhookToken, Mode: secretupdate.Replace, Value: integrationPayjpWebhookSecret},
		},
	}
}

func heldIDs(providers paymentsettings.Providers) []string {
	var ids []string
	for _, config := range providers.List {
		id := config.Provider
		if config.Retired {
			id += " (retired)"
		}
		ids = append(ids, id)
	}
	return ids
}

func equalIDs(got []string, want ...string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

// retireLongAgo moves the retirement of the tenant's provider back past
// [paymentsettings.RetiredProviderGrace].
func retireLongAgo(t *testing.T, ctx context.Context, db *sql.DB, tenantID uuid.UUID, provider string) {
	t.Helper()
	if _, err := db.ExecContext(ctx, `
		UPDATE tenant_payment_providers SET retired_at = $3
		WHERE tenant_id = $1 AND provider = $2 AND retired_at IS NOT NULL
	`, tenantID, provider, time.Now().Add(-paymentsettings.RetiredProviderGrace-time.Hour)); err != nil {
		t.Fatalf("retire %s long ago: %v", provider, err)
	}
}

// A tenant holds Stripe and PAY.JP at once, each with its own credentials.
func TestDBStoreHoldsMoreThanOneProvider(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tenant := pg.SeedTenant(t, "PAYMULTI0001", "pay-multi.example.com", "Pay Multi")

	withAdminTenant(t, pg, tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		store := newIntegrationStore(t, conn, &bytes.Buffer{})
		if _, err := store.UpsertProvider(ctx, tenant.ID, stripeProvider(true), paymentsettings.AuditMeta{}); err != nil {
			t.Fatalf("UpsertProvider stripe: %v", err)
		}
		held, err := store.UpsertProvider(ctx, tenant.ID, payjpProvider(true), paymentsettings.AuditMeta{})
		if err != nil {
			t.Fatalf("UpsertProvider payjp: %v", err)
		}
		if got := heldIDs(held); !equalIDs(got, stripe.ID, payjp.ID) || held.Currency != "JPY" {
			t.Fatalf("held = %v in %s, want stripe then payjp in JPY", got, held.Currency)
		}
		for _, config := range held.List {
			if !config.Ready || !config.Sells() {
				t.Fatalf("%s = %+v, want ready and selling", config.Provider, config)
			}
		}

		_, stripeCredentials, err := store.LoadProvider(ctx, tenant.ID, stripe.ID)
		if err != nil || stripeCredentials[stripe.FieldSecretKey] != integrationSecretKey {
			t.Fatalf("LoadProvider stripe = %v, want its own secret key", err)
		}
		_, payjpCredentials, err := store.LoadProvider(ctx, tenant.ID, payjp.ID)
		if err != nil || payjpCredentials[payjp.FieldSecretKey] != integrationPayjpSecretKey {
			t.Fatalf("LoadProvider payjp = %v, want its own secret key", err)
		}

		// A checkout started before the removal may still be paid, so the
		// first removal retires Stripe and keeps its credentials.
		remaining, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{})
		if err != nil {
			t.Fatalf("RemoveProvider stripe: %v", err)
		}
		if !retired || !equalIDs(heldIDs(remaining), stripe.ID+" (retired)", payjp.ID) {
			t.Fatalf("after removing stripe: retired %v, held %v; want it retired beside payjp", retired, heldIDs(remaining))
		}
		if _, credentials, err := store.LoadProvider(ctx, tenant.ID, stripe.ID); err != nil || credentials[stripe.FieldSecretKey] != integrationSecretKey {
			t.Fatalf("LoadProvider of the retired provider = %v, want its credentials kept", err)
		}
		if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !retired {
			t.Fatalf("removing it again at once: retired %v, %v; want it kept retired", retired, err)
		}
	})

	// Once the grace has passed, removing it again deletes it.
	retireLongAgo(t, ctx, pg.DB, tenant.ID, stripe.ID)
	withAdminTenant(t, pg, tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		store := newIntegrationStore(t, conn, &bytes.Buffer{})
		remaining, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{})
		if err != nil || retired || !equalIDs(heldIDs(remaining), payjp.ID) {
			t.Fatalf("removing it past the grace: retired %v, held %v, %v; want it deleted and payjp left", retired, heldIDs(remaining), err)
		}
		if _, _, err := store.LoadProvider(ctx, tenant.ID, stripe.ID); !errors.Is(err, paymentsettings.ErrProviderNotHeld) {
			t.Fatalf("LoadProvider of the removed provider error = %v, want ErrProviderNotHeld", err)
		}
		if _, _, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); !errors.Is(err, paymentsettings.ErrProviderNotHeld) {
			t.Fatalf("removing it once more error = %v, want ErrProviderNotHeld", err)
		}
	})
}

// A retired provider that still has a payment a refund may reach stays
// retired past the grace: it sells no more, and its credentials still serve
// what it took. Saving it again adds it back.
func TestDBStoreRetiresAProviderThatStillHasPayments(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tenant := pg.SeedTenant(t, "PAYRETIRE001", "pay-retire.example.com", "Pay Retire")
	reader := pg.SeedEndUser(t, tenant.ID, "PAYRETIREUS1", "retire@example.com", "Reader")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PAYRETIRESR1"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PAYRETIREEP1", Price: 500})

	store := newIntegrationStore(t, pg.DB, &bytes.Buffer{})
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeProvider(true), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider stripe: %v", err)
	}
	if _, err := store.UpsertProvider(ctx, tenant.ID, payjpProvider(true), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider payjp: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at,
			provider, provider_checkout_id, provider_payment_id)
		VALUES ($1, $2, $3, $4, 500, 'JPY', now(), 'stripe', 'cs_retire', 'pi_retire')
	`, uuid.New(), tenant.ID, reader.ID, episode.ID); err != nil {
		t.Fatalf("insert purchase: %v", err)
	}

	held, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{})
	if err != nil {
		t.Fatalf("RemoveProvider stripe: %v", err)
	}
	if !retired || !equalIDs(heldIDs(held), stripe.ID+" (retired)", payjp.ID) {
		t.Fatalf("retired %v, held %v; want stripe retired beside payjp", retired, heldIDs(held))
	}
	config, credentials, err := store.LoadProvider(ctx, tenant.ID, stripe.ID)
	if err != nil || !config.Retired || config.Sells() || credentials[stripe.FieldSecretKey] != integrationSecretKey {
		t.Fatalf("LoadProvider of the retired provider = %+v, %v; want its credentials and no sales", config, err)
	}

	retireLongAgo(t, ctx, pg.DB, tenant.ID, stripe.ID)
	if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !retired {
		t.Fatalf("removing it past the grace with a payment left: retired %v, %v; want it kept retired", retired, err)
	}

	// Once nothing is left for it to refund, removing it again deletes it.
	if _, err := pg.DB.ExecContext(ctx, `UPDATE purchases SET refunded_amount = 500, refunded_at = now(), revoked_at = now(), revocation_reason = 'refund' WHERE tenant_id = $1`, tenant.ID); err != nil {
		t.Fatalf("refund the purchase: %v", err)
	}
	if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || retired {
		t.Fatalf("RemoveProvider once refunded: retired %v, %v; want it deleted", retired, err)
	}

	// Saving a retired provider adds it back.
	if _, _, err := store.RemoveProvider(ctx, tenant.ID, payjp.ID, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("RemoveProvider payjp: %v", err)
	}
	if _, err := store.UpsertProvider(ctx, tenant.ID, paymentsettings.ProviderInput{Provider: payjp.ID, Enabled: true}, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider adding payjp back: %v", err)
	}
	if config, _, err := store.LoadProvider(ctx, tenant.ID, payjp.ID); err != nil || config.Retired || !config.Sells() {
		t.Fatalf("payjp saved again = %+v, %v; want it selling", config, err)
	}
}

// A test purchase and a sale older than [paymentsettings.RefundWindow] keep no
// retired provider's credentials, refunded or not, while a live sale younger
// than it does, and so does a refund staff asked for that the provider has yet
// to settle, however old the sale.
func TestDBStoreDeletesAProviderLeftWithTestAndOldSales(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tenant := pg.SeedTenant(t, "PAYOLDSALE01", "pay-old-sale.example.com", "Pay Old Sale")
	reader := pg.SeedEndUser(t, tenant.ID, "PAYOLDSALEU1", "old-sale@example.com", "Reader")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "PAYOLDSALES1"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "PAYOLDSALEE1", Price: 500})

	store := newIntegrationStore(t, pg.DB, &bytes.Buffer{})
	if _, err := store.UpsertProvider(ctx, tenant.ID, stripeProvider(true), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider stripe: %v", err)
	}
	insertSale := func(paymentID string, purchasedAt time.Time, isTest bool) uuid.UUID {
		t.Helper()
		id := uuid.New()
		if _, err := pg.DB.ExecContext(ctx, `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at,
				provider, provider_checkout_id, provider_payment_id, is_test)
			VALUES ($1, $2, $3, $4, 500, 'JPY', $5, 'stripe', $6, $6, $7)
		`, id, tenant.ID, reader.ID, episode.ID, purchasedAt, paymentID, isTest); err != nil {
			t.Fatalf("insert purchase %s: %v", paymentID, err)
		}
		return id
	}
	insertSale("pi_test_sale", time.Now(), true)
	old := insertSale("pi_old_sale", time.Now().Add(-paymentsettings.RefundWindow-time.Hour), false)
	recent := insertSale("pi_recent_sale", time.Now(), false)

	if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !retired {
		t.Fatalf("RemoveProvider stripe: retired %v, %v; want it retired", retired, err)
	}
	retireLongAgo(t, ctx, pg.DB, tenant.ID, stripe.ID)
	if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !retired {
		t.Fatalf("removing it past the grace with a live sale younger than the refund window: retired %v, %v; want it kept retired", retired, err)
	}

	// Once the young live sale is older than the window too, the test sale and
	// the old sale left unrefunded beside it no longer keep the provider.
	if _, err := pg.DB.ExecContext(ctx, `UPDATE purchases SET purchased_at = $2 WHERE id = $1`,
		recent, time.Now().Add(-paymentsettings.RefundWindow-time.Hour)); err != nil {
		t.Fatalf("age the recent sale: %v", err)
	}

	// A refund staff asked for on the old sale, in full or in part, keeps it
	// until the provider settles the refund.
	for _, pending := range []struct{ name, set, clear string }{
		{"in full", `revoked_at = now(), revocation_reason = 'staff'`, `revoked_at = NULL, revocation_reason = NULL`},
		{"in part", `staff_refund_requested_amount = 100`, `staff_refund_requested_amount = NULL`},
	} {
		if _, err := pg.DB.ExecContext(ctx, `UPDATE purchases SET `+pending.set+` WHERE id = $1`, old); err != nil {
			t.Fatalf("ask for a refund %s: %v", pending.name, err)
		}
		if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !retired {
			t.Fatalf("removing it with a refund %s waiting on an old sale: retired %v, %v; want it kept retired", pending.name, retired, err)
		}
		if _, err := pg.DB.ExecContext(ctx, `UPDATE purchases SET `+pending.clear+` WHERE id = $1`, old); err != nil {
			t.Fatalf("settle the refund %s: %v", pending.name, err)
		}
	}

	if _, retired, err := store.RemoveProvider(ctx, tenant.ID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || retired {
		t.Fatalf("removing it with only test and old sales left: retired %v, %v; want it deleted", retired, err)
	}
	if _, _, err := store.LoadProvider(ctx, tenant.ID, stripe.ID); !errors.Is(err, paymentsettings.ErrProviderNotHeld) {
		t.Fatalf("LoadProvider of the deleted provider: %v; want ErrProviderNotHeld", err)
	}
}

// Every provider the tenant sells through charges in the tenant's currency,
// so a provider that does not is refused beside it, and a currency one of
// them does not charge in is refused for all of them.
func TestDBStoreHoldsTheCurrencyToEveryProvider(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tenant := pg.SeedTenant(t, "PAYCURR00001", "pay-currency.example.com", "Pay Currency")

	store := newIntegrationStore(t, pg.DB, &bytes.Buffer{})
	usd := stripeProvider(true)
	usd.Currency = "USD"
	if _, err := store.UpsertProvider(ctx, tenant.ID, usd, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider stripe in USD: %v", err)
	}
	if _, err := store.UpsertProvider(ctx, tenant.ID, payjpProvider(true), paymentsettings.AuditMeta{}); !errors.Is(err, paymentsettings.ErrUnsupportedCurrency) {
		t.Fatalf("adding PAY.JP to a tenant selling in USD error = %v, want ErrUnsupportedCurrency", err)
	}
	jpy := payjpProvider(true)
	jpy.Currency = "JPY"
	if _, err := store.UpsertProvider(ctx, tenant.ID, jpy, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("adding PAY.JP in JPY: %v", err)
	}
	usd.Fields = nil
	if _, err := store.UpsertProvider(ctx, tenant.ID, usd, paymentsettings.AuditMeta{}); !errors.Is(err, paymentsettings.ErrUnsupportedCurrency) {
		t.Fatalf("moving back to USD beside PAY.JP error = %v, want ErrUnsupportedCurrency", err)
	}
}

// The migration copies each tenant's one provider into the tenant's
// providers, ready as it was.
func TestDBPaymentProvidersMigrationCopiesTheTenantsProvider(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.MigrateTo(t, beforePaymentProvidersVersion)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenantOnOlderSchema(t, "PAYMIGPRV001", "pay-migrate.example.com", "Pay Migrate")
	mgr := integrationEncryptor(t)
	secretEncrypted, err := mgr.EncryptString(secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposePaymentCredentials.Field(stripe.ID, stripe.FieldSecretKey)), integrationSecretKey)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	webhookEncrypted, err := mgr.EncryptString(secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposePaymentCredentials.Field(stripe.ID, stripe.FieldWebhookSecret)), integrationWebhookSecret)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_payment_config (tenant_id, provider, enabled, credentials_encrypted, credential_hints, currency)
		VALUES ($1, 'stripe', true, jsonb_build_object('secret_key', $2::text, 'webhook_secret', $3::text),
			jsonb_build_object('secret_key', $4::text, 'webhook_secret', $5::text), 'JPY')
	`, tenant.ID, secretEncrypted, webhookEncrypted,
		secrethint.Mask(integrationSecretKey), secrethint.Mask(integrationWebhookSecret)); err != nil {
		t.Fatalf("insert the previous release's settings: %v", err)
	}
	pg.MigrateUp(t)

	store := newIntegrationStore(t, pg.DB, &bytes.Buffer{})
	config, credentials, err := store.LoadProvider(ctx, tenant.ID, stripe.ID)
	if err != nil {
		t.Fatalf("LoadProvider: %v", err)
	}
	if !config.Ready || config.Retired || credentials[stripe.FieldSecretKey] != integrationSecretKey || credentials[stripe.FieldWebhookSecret] != integrationWebhookSecret {
		t.Fatalf("migrated provider = %+v, want Stripe ready with its credentials", config)
	}
	if currency, err := store.Currency(ctx, tenant.ID); err != nil || currency != "JPY" {
		t.Fatalf("Currency = %q, %v; want JPY kept", currency, err)
	}
}

// Saving the currency alone adds no provider, and the provider added after it
// is the only one the tenant holds.
func TestDBSavingTheCurrencyAddsNoProvider(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PAYCURNEW001", "pay-currency-new.example.com", "Pay Currency New")

	withAdminTenant(t, pg, tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		store := newIntegrationStore(t, conn, &bytes.Buffer{})
		if err := dbmodels.New(conn).SaveTenantCurrency(ctx, dbmodels.SaveTenantCurrencyParams{TenantID: tenant.ID, Currency: "JPY"}); err != nil {
			t.Fatalf("SaveTenantCurrency: %v", err)
		}
		held, err := store.Providers(ctx, tenant.ID)
		if err != nil || len(held.List) != 0 || held.Currency != "JPY" {
			t.Fatalf("Providers after the currency alone = %+v, %v; want none in JPY", held, err)
		}

		held, err = store.UpsertProvider(ctx, tenant.ID, payjpProvider(true), paymentsettings.AuditMeta{})
		if err != nil || !equalIDs(heldIDs(held), payjp.ID) || !held.List[0].Sells() {
			t.Fatalf("UpsertProvider payjp = %+v, %v; want PAY.JP alone, selling", held, err)
		}
	})
}

// Dropping the copy of the first provider from tenant_payment_config leaves
// every tenant's providers, credentials, and currency as they were, and taking
// the migration back fills the copy in again.
func TestDBProviderCopyMigrationKeepsProvidersAndCurrency(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	selling := pg.SeedTenant(t, "PAYDROPSELL1", "pay-drop-selling.example.com", "Pay Drop Selling")
	retired := pg.SeedTenant(t, "PAYDROPRET01", "pay-drop-retired.example.com", "Pay Drop Retired")
	currencyOnly := pg.SeedTenant(t, "PAYDROPCUR01", "pay-drop-currency.example.com", "Pay Drop Currency")

	store := newIntegrationStore(t, pg.DB, &bytes.Buffer{})
	for _, input := range []paymentsettings.ProviderInput{stripeProvider(true), payjpProvider(true)} {
		if _, err := store.UpsertProvider(ctx, selling.ID, input, paymentsettings.AuditMeta{}); err != nil {
			t.Fatalf("UpsertProvider %s: %v", input.Provider, err)
		}
	}
	if _, err := store.UpsertProvider(ctx, retired.ID, stripeProvider(true), paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider stripe: %v", err)
	}
	for _, tenantID := range []uuid.UUID{selling.ID, retired.ID} {
		if _, kept, err := store.RemoveProvider(ctx, tenantID, stripe.ID, paymentsettings.AuditMeta{}); err != nil || !kept {
			t.Fatalf("RemoveProvider stripe: retired %v, %v; want it retired", kept, err)
		}
	}
	if err := dbmodels.New(pg.DB).SaveTenantCurrency(ctx, dbmodels.SaveTenantCurrencyParams{TenantID: currencyOnly.ID, Currency: "USD"}); err != nil {
		t.Fatalf("SaveTenantCurrency: %v", err)
	}

	settings := func() string {
		t.Helper()
		var rows string
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT concat_ws(' | ',
				(SELECT string_agg(p::text, ',' ORDER BY p.id) FROM tenant_payment_providers p),
				(SELECT string_agg(concat_ws(' ', c.tenant_id, c.currency, c.created_at, c.updated_at), ',' ORDER BY c.tenant_id) FROM tenant_payment_config c))
		`).Scan(&rows); err != nil {
			t.Fatalf("read the payment settings: %v", err)
		}
		return rows
	}
	before := settings()

	pg.MigrateTo(t, beforeProviderCopyDroppedVersion)
	if got := settings(); got != before {
		t.Fatalf("settings after the migration was taken back = %s, want %s", got, before)
	}
	for _, want := range []struct {
		name      string
		tenantID  uuid.UUID
		provider  string
		enabled   bool
		secretKey string
	}{
		{"selling", selling.ID, payjp.ID, true, secrethint.Mask(integrationPayjpSecretKey)},
		{"retired", retired.ID, stripe.ID, false, secrethint.Mask(integrationSecretKey)},
		{"currency only", currencyOnly.ID, "", false, ""},
	} {
		var provider, secretKey string
		var enabled, sameCredentials bool
		if err := pg.DB.QueryRowContext(ctx, `
			SELECT c.provider, c.enabled, COALESCE(c.credential_hints ->> 'secret_key', ''),
				c.credentials_encrypted = COALESCE(p.credentials_encrypted, '{}'::jsonb)
			FROM tenant_payment_config c
				LEFT JOIN tenant_payment_providers p ON p.tenant_id = c.tenant_id AND p.provider = c.provider
			WHERE c.tenant_id = $1
		`, want.tenantID).Scan(&provider, &enabled, &secretKey, &sameCredentials); err != nil {
			t.Fatalf("read the copy of the %s tenant: %v", want.name, err)
		}
		if provider != want.provider || enabled != want.enabled || secretKey != want.secretKey || !sameCredentials {
			t.Fatalf("the copy of the %s tenant = %q enabled %v secret key %q same credentials %v, want %+v", want.name, provider, enabled, secretKey, sameCredentials, want)
		}
	}

	pg.MigrateUp(t)
	if got := settings(); got != before {
		t.Fatalf("settings after the migration = %s, want %s", got, before)
	}
	var columns string
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT string_agg(column_name, ',' ORDER BY column_name)
		FROM information_schema.columns
		WHERE table_schema = 'public' AND table_name = 'tenant_payment_config'
	`).Scan(&columns); err != nil {
		t.Fatalf("read the columns: %v", err)
	}
	if want := "created_at,currency,tenant_id,updated_at"; columns != want {
		t.Fatalf("tenant_payment_config columns = %s, want %s", columns, want)
	}
	var triggers int
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT count(*)
		FROM pg_trigger
		WHERE NOT tgisinternal
			AND tgrelid IN ('tenant_payment_config'::regclass, 'tenant_payment_providers'::regclass)
	`).Scan(&triggers); err != nil {
		t.Fatalf("count the triggers: %v", err)
	}
	if triggers != 0 {
		t.Fatalf("triggers left on the payment settings = %d, want none", triggers)
	}
}
