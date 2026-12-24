package paymentsettings

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
)

const (
	testSecretKey      = "sk_test_51LeakThisValueXXXX"
	testWebhookSecret  = "whsec_LeakThisWebhookYYYY"
	testCardSecretKey  = "card_secret_LeakThisZZZZ"
	testPublishableKey = "pk_test_ShownToTheBrowser"
	testShopID         = "shop-0042"
)

func stripeInput(enabled bool) ProviderInput {
	return ProviderInput{
		Provider: stripe.ID,
		Enabled:  enabled,
		Fields: []FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Replace, Value: testSecretKey},
			{Name: stripe.FieldWebhookSecret, Mode: secretupdate.Replace, Value: testWebhookSecret},
		},
	}
}

func cardInput(enabled bool) ProviderInput {
	return ProviderInput{
		Provider: cardProviderID,
		Enabled:  enabled,
		Fields: []FieldUpdate{
			{Name: cardSecretKey, Mode: secretupdate.Replace, Value: testCardSecretKey},
			{Name: cardPublishableKey, Mode: secretupdate.Replace, Value: testPublishableKey},
			{Name: cardShopID, Mode: secretupdate.Replace, Value: testShopID},
		},
	}
}

func storedMaps(t *testing.T, queries *memoryPaymentQueries, tenantID uuid.UUID, provider string) (map[string]string, map[string]string) {
	t.Helper()
	row, err := queries.GetTenantPaymentProvider(context.Background(), dbmodels.GetTenantPaymentProviderParams{TenantID: tenantID, Provider: provider})
	if err != nil {
		t.Fatalf("GetTenantPaymentProvider: %v", err)
	}
	stored, err := decodeStoredFields(row.CredentialsEncrypted, row.CredentialHints)
	if err != nil {
		t.Fatalf("decodeStoredFields: %v", err)
	}
	return stored.encrypted, stored.hints
}

func mustProvider(t *testing.T, providers Providers, provider string) ProviderConfig {
	t.Helper()
	cfg, ok := providers.Lookup(provider)
	if !ok {
		t.Fatalf("the tenant does not hold %q: %+v", provider, providers.List)
	}
	return cfg
}

func mustField(t *testing.T, cfg ProviderConfig, name string) FieldState {
	t.Helper()
	field, ok := cfg.Field(name)
	if !ok {
		t.Fatalf("config has no field %q: %+v", name, cfg.Fields)
	}
	return field
}

func TestStoreUpsertEncryptsAndMasks(t *testing.T) {
	queries := newMemoryPaymentQueries()
	audit := &memoryAuditQueries{}
	var logs bytes.Buffer
	store := newTestStore(t, queries, audit, &logs)
	tenantID := uuid.Must(uuid.NewV7())
	actorID := uuid.Must(uuid.NewV7())

	held, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(true), AuditMeta{
		ActorUserID: actorID,
		ActorRole:   auth.RoleTenantAdmin,
		TargetID:    "TENANTPUBLIC",
		ClientIP:    "203.0.113.8",
	})
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}

	cfg := mustProvider(t, held, stripe.ID)
	if !cfg.Enabled || !cfg.Ready {
		t.Fatalf("public config = %+v, want enabled and ready stripe", cfg)
	}
	for _, name := range []string{stripe.FieldSecretKey, stripe.FieldWebhookSecret} {
		field := mustField(t, cfg, name)
		if !field.Configured || field.Hint == "" || field.PublicValue != "" {
			t.Fatalf("field %s = %+v, want configured with a hint and no public value", name, field)
		}
		if containsAny(field.Hint, testSecretKey, testWebhookSecret) {
			t.Fatalf("hint of %s leaked plaintext: %q", name, field.Hint)
		}
	}

	encrypted, _ := storedMaps(t, queries, tenantID, stripe.ID)
	for _, name := range []string{stripe.FieldSecretKey, stripe.FieldWebhookSecret} {
		if !secretcrypto.IsEncryptedEnvelope(encrypted[name]) {
			t.Fatalf("stored %s is not an envelope: %q", name, encrypted[name])
		}
		if containsAny(encrypted[name], testSecretKey, testWebhookSecret) {
			t.Fatalf("stored %s contains plaintext", name)
		}
	}

	entries := audit.snapshot()
	if len(entries) != 1 {
		t.Fatalf("audit entries = %d, want 1", len(entries))
	}
	entry := entries[0]
	if entry.Action != ActionUpdated || entry.TargetType.String != TargetType || entry.Outcome != auditlog.OutcomeSuccess {
		t.Fatalf("audit entry = %+v", entry)
	}
	if want := "fields: stripe.secret_key, stripe.webhook_secret"; entry.Reason.String != want {
		t.Fatalf("audit reason = %q, want %q", entry.Reason.String, want)
	}

	if containsAny(logs.String(), testSecretKey, testWebhookSecret) {
		t.Fatalf("logs leaked a secret: %s", logs.String())
	}
}

// A save whose entry cannot be written answers the error, which is what rolls
// the save back in the caller's transaction.
func TestStoreUpsertAnswersTheErrorOfAnEntryItCannotWrite(t *testing.T) {
	queries := newMemoryPaymentQueries()
	audit := &memoryAuditQueries{refuse: true}
	store := newTestStore(t, queries, audit, &bytes.Buffer{})

	if _, err := store.UpsertProvider(context.Background(), uuid.Must(uuid.NewV7()), stripeInput(true), AuditMeta{
		ActorUserID: uuid.Must(uuid.NewV7()),
		ActorRole:   auth.RoleTenantAdmin,
		TargetID:    "TENANTPUBLIC",
	}); err == nil {
		t.Fatal("UpsertProvider answered no error for an entry it could not write")
	}
}

func TestStoreUpdatesEachFieldOnItsOwn(t *testing.T) {
	queries := newMemoryPaymentQueries()
	audit := &memoryAuditQueries{}
	store := newTestStore(t, queries, audit, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantID, cardInput(true), AuditMeta{}); err != nil {
		t.Fatalf("initial UpsertProvider: %v", err)
	}
	before, _ := storedMaps(t, queries, tenantID, cardProviderID)

	const rotated = "card_secret_RotatedWWWW"
	held, err := store.UpsertProvider(context.Background(), tenantID, ProviderInput{
		Provider: cardProviderID,
		Enabled:  true,
		Fields: []FieldUpdate{
			{Name: cardSecretKey, Mode: secretupdate.Replace, Value: rotated},
			{Name: cardPublishableKey, Mode: secretupdate.Unchanged, Value: "ignored"},
			{Name: cardShopID, Mode: secretupdate.Clear},
		},
	}, AuditMeta{ActorUserID: uuid.Must(uuid.NewV7()), ActorRole: auth.RoleTenantAdmin})
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	cfg := mustProvider(t, held, cardProviderID)
	after, hints := storedMaps(t, queries, tenantID, cardProviderID)

	if after[cardSecretKey] == before[cardSecretKey] {
		t.Fatal("replace reused the secret key's ciphertext")
	}
	if hints[cardSecretKey] != secrethint.Mask(rotated) {
		t.Fatalf("replaced hint = %q, want %q", hints[cardSecretKey], secrethint.Mask(rotated))
	}
	if after[cardPublishableKey] != before[cardPublishableKey] {
		t.Fatal("unchanged publishable key was rewritten")
	}
	if _, ok := after[cardShopID]; ok {
		t.Fatal("cleared shop id is still stored")
	}
	if _, ok := hints[cardShopID]; ok {
		t.Fatal("cleared shop id still has a hint")
	}
	if field := mustField(t, cfg, cardShopID); field.Configured || field.Hint != "" {
		t.Fatalf("cleared field = %+v, want not configured", field)
	}
	if !cfg.Ready {
		t.Fatal("clearing an optional field made the settings not ready")
	}

	// A field the request leaves out is left as it is.
	if _, err := store.UpsertProvider(context.Background(), tenantID, ProviderInput{Provider: cardProviderID, Enabled: true}, AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider without fields: %v", err)
	}
	untouched, _ := storedMaps(t, queries, tenantID, cardProviderID)
	if untouched[cardSecretKey] != after[cardSecretKey] || untouched[cardPublishableKey] != after[cardPublishableKey] {
		t.Fatal("an update naming no field rewrote a stored one")
	}

	entries := audit.snapshot()
	if want := "fields: card.secret_key, card.shop_id"; len(entries) != 1 || entries[0].Reason.String != want {
		t.Fatalf("audit entries = %+v, want one with reason %q", entries, want)
	}
}

func TestStoreReadsAPublicFieldWithoutTheSecretManager(t *testing.T) {
	queries := newMemoryPaymentQueries()
	store := newTestStore(t, queries, &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantID, cardInput(true), AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}

	reader := New(queries, nil, testRegistry(), nil, nil)
	held, err := reader.Providers(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("Providers: %v", err)
	}
	cfg := mustProvider(t, held, cardProviderID)
	if got := mustField(t, cfg, cardPublishableKey); got.PublicValue != testPublishableKey || got.Hint != testPublishableKey {
		t.Fatalf("public field = %+v, want its value", got)
	}
	secret := mustField(t, cfg, cardSecretKey)
	if secret.PublicValue != "" || containsAny(secret.Hint, testCardSecretKey) {
		t.Fatalf("secret field = %+v, want a masked hint and no public value", secret)
	}
	if got := mustField(t, cfg, cardShopID); got.Hint != testShopID || got.PublicValue != "" {
		t.Fatalf("non-secret field = %+v, want its value as the hint only", got)
	}
	if !cfg.Ready {
		t.Fatal("config read without the secret manager is not ready")
	}
}

func TestStoreProvidersOfATenantThatSavedNothing(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	held, err := store.Providers(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("Providers: %v", err)
	}
	if len(held.List) != 0 || held.CurrencyLocked {
		t.Fatalf("providers = %+v, want none and an unlocked currency", held)
	}
	if held.Currency != testPlatformCurrency {
		t.Fatalf("currency = %q, want the platform's %q", held.Currency, testPlatformCurrency)
	}
	if held.TenantID != tenantID {
		t.Fatalf("tenant id = %s, want %s", held.TenantID, tenantID)
	}
}

func TestStoreRejectsEnableWithoutRequiredFields(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	_, err := store.UpsertProvider(context.Background(), tenantID, ProviderInput{
		Provider: cardProviderID,
		Enabled:  true,
		Fields: []FieldUpdate{
			{Name: cardSecretKey, Mode: secretupdate.Replace, Value: testCardSecretKey},
		},
	}, AuditMeta{})
	if !errors.Is(err, ErrFieldsRequired) {
		t.Fatalf("UpsertProvider error = %v, want ErrFieldsRequired", err)
	}
	if !strings.Contains(err.Error(), cardPublishableKey) {
		t.Fatalf("error %q does not name the missing field", err)
	}
}

func TestStoreRejectsWhatTheProviderDoesNotDeclare(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	tests := []struct {
		name  string
		input ProviderInput
		want  error
	}{
		{name: "unregistered provider", input: ProviderInput{Provider: "paypal"}, want: ErrInvalidProvider},
		{name: "no provider", input: ProviderInput{}, want: ErrInvalidProvider},
		{name: "undeclared field", input: ProviderInput{Provider: stripe.ID, Fields: []FieldUpdate{
			{Name: cardPublishableKey, Mode: secretupdate.Replace, Value: testPublishableKey},
		}}, want: ErrUnknownField},
		{name: "field updated twice", input: ProviderInput{Provider: stripe.ID, Fields: []FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Replace, Value: testSecretKey},
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Clear},
		}}, want: ErrDuplicateField},
		{name: "replace without a value", input: ProviderInput{Provider: stripe.ID, Fields: []FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Replace, Value: "  "},
		}}, want: ErrSecretRequired},
		{name: "unknown mode", input: ProviderInput{Provider: stripe.ID, Fields: []FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: 99},
		}}, want: secretupdate.ErrInvalidMode},
		{name: "undeclared currency", input: ProviderInput{Provider: cardProviderID, Currency: "USD"}, want: ErrUnsupportedCurrency},
		{name: "currency that is no code", input: ProviderInput{Provider: stripe.ID, Currency: "dollars"}, want: ErrUnsupportedCurrency},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := store.UpsertProvider(context.Background(), tenantID, tt.input, AuditMeta{}); !errors.Is(err, tt.want) {
				t.Fatalf("UpsertProvider error = %v, want %v", err, tt.want)
			}
		})
	}
}

func TestStoreKeepsTheCurrencyARequestDoesNotName(t *testing.T) {
	queries := newMemoryPaymentQueries()
	audit := &memoryAuditQueries{}
	store := newTestStore(t, queries, audit, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())
	meta := AuditMeta{ActorUserID: uuid.Must(uuid.NewV7()), ActorRole: auth.RoleTenantAdmin}

	first, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(false), meta)
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	if first.Currency != testPlatformCurrency {
		t.Fatalf("first save currency = %q, want %q", first.Currency, testPlatformCurrency)
	}

	input := stripeInput(true)
	input.Currency = " usd "
	changed, err := store.UpsertProvider(context.Background(), tenantID, input, meta)
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	if changed.Currency != "USD" {
		t.Fatalf("currency = %q, want USD", changed.Currency)
	}
	if got, err := store.Currency(context.Background(), tenantID); err != nil || got != "USD" {
		t.Fatalf("Currency = %q, %v, want USD", got, err)
	}

	kept, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(true), meta)
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	if kept.Currency != "USD" {
		t.Fatalf("currency after a save naming none = %q, want USD", kept.Currency)
	}

	// A provider that cannot charge in the stored currency is refused even
	// when the request names none.
	if _, err := store.UpsertProvider(context.Background(), tenantID, cardInput(true), meta); !errors.Is(err, ErrUnsupportedCurrency) {
		t.Fatalf("adding a provider without USD: error = %v, want ErrUnsupportedCurrency", err)
	}

	var reasons []string
	for _, entry := range audit.snapshot() {
		reasons = append(reasons, entry.Reason.String)
	}
	if len(reasons) != 3 || !strings.Contains(reasons[1], "currency") || strings.Contains(reasons[0], "currency") || strings.Contains(reasons[2], "currency") {
		t.Fatalf("audit reasons = %q, want only the second save to name the currency", reasons)
	}
}

// A tenant that has saved no settings sells in the platform's currency, and a
// first save naming none stores that one, which a later change of the
// platform's no longer reaches.
func TestStoreFollowsThePlatformCurrencyUntilOneIsSaved(t *testing.T) {
	queries := newMemoryPaymentQueries()
	queries.platformCurrency = "EUR"
	store := newTestStore(t, queries, &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	if got, err := store.Currency(context.Background(), tenantID); err != nil || got != "EUR" {
		t.Fatalf("Currency before any settings = %q, %v, want the platform's EUR", got, err)
	}
	saved, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(false), AuditMeta{})
	if err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	if saved.Currency != "EUR" {
		t.Fatalf("first save currency = %q, want the platform's EUR", saved.Currency)
	}
	queries.platformCurrency = "GBP"
	if got, err := store.Currency(context.Background(), tenantID); err != nil || got != "EUR" {
		t.Fatalf("Currency after the platform's changed = %q, %v, want the saved EUR", got, err)
	}
}

func TestStoreRefusesACurrencyChangeOnceTheTenantHasAPurchase(t *testing.T) {
	queries := newMemoryPaymentQueries()
	store := newTestStore(t, queries, &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(true), AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	queries.purchased[tenantID] = true

	held, err := store.Providers(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("Providers: %v", err)
	}
	if !held.CurrencyLocked {
		t.Fatal("a tenant with a purchase reads its currency as unlocked")
	}

	input := stripeInput(true)
	input.Currency = "USD"
	if _, err := store.UpsertProvider(context.Background(), tenantID, input, AuditMeta{}); !errors.Is(err, ErrCurrencyLocked) {
		t.Fatalf("UpsertProvider error = %v, want ErrCurrencyLocked", err)
	}
	if got, _ := store.Currency(context.Background(), tenantID); got != testPlatformCurrency {
		t.Fatalf("currency = %q after a refused change, want %q", got, testPlatformCurrency)
	}

	// Naming the stored currency again changes nothing, so it is no change.
	input.Currency = testPlatformCurrency
	saved, err := store.UpsertProvider(context.Background(), tenantID, input, AuditMeta{})
	if err != nil {
		t.Fatalf("UpsertProvider with the stored currency: %v", err)
	}
	if !saved.CurrencyLocked {
		t.Fatal("UpsertProvider answered the currency as unlocked")
	}
}

func TestStoreLoadProviderDecrypts(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantID, cardInput(true), AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}

	cfg, credentials, err := store.LoadProvider(context.Background(), tenantID, cardProviderID)
	if err != nil {
		t.Fatalf("LoadProvider: %v", err)
	}
	if credentials[cardSecretKey] != testCardSecretKey || credentials[cardPublishableKey] != testPublishableKey || credentials[cardShopID] != testShopID {
		t.Fatal("decrypted credentials do not match what was stored")
	}
	if cfg.Provider != cardProviderID || !cfg.Ready {
		t.Fatalf("loaded config = %+v, want ready card", cfg)
	}
	if containsAny(cfg.Fields[0].Hint, testCardSecretKey) {
		t.Fatal("public config from LoadProvider leaked plaintext")
	}
}

// putRow stores an enabled row holding only the fields named in values, as a
// row saved before a provider declared another required field would be.
func putRow(t *testing.T, queries *memoryPaymentQueries, tenantID uuid.UUID, provider string, values map[string]string) {
	t.Helper()
	mgr := testEncryptor(t)
	encrypted := map[string]string{}
	hints := map[string]string{}
	for name, value := range values {
		envelope, err := mgr.EncryptString(fieldBinding(tenantID, provider, name), value)
		if err != nil {
			t.Fatalf("EncryptString: %v", err)
		}
		encrypted[name] = envelope
		hints[name] = secrethint.Mask(value)
	}
	encryptedJSON, err := json.Marshal(encrypted)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	hintsJSON, err := json.Marshal(hints)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	if _, err := queries.UpsertTenantPaymentProvider(context.Background(), dbmodels.UpsertTenantPaymentProviderParams{
		TenantID:             tenantID,
		Provider:             provider,
		Enabled:              true,
		CredentialsEncrypted: encryptedJSON,
		CredentialHints:      hintsJSON,
	}); err != nil {
		t.Fatalf("UpsertTenantPaymentProvider: %v", err)
	}
}

func TestStoreLoadProviderMissingRequiredFieldIsUnavailable(t *testing.T) {
	queries := newMemoryPaymentQueries()
	var logs bytes.Buffer
	store := newTestStore(t, queries, &memoryAuditQueries{}, &logs)
	tenantID := uuid.Must(uuid.NewV7())
	putRow(t, queries, tenantID, cardProviderID, map[string]string{cardSecretKey: testCardSecretKey})

	_, credentials, err := store.LoadProvider(context.Background(), tenantID, cardProviderID)
	if !errors.Is(err, ErrSecretMissing) || !IsUnavailable(err) {
		t.Fatalf("error = %v, want an unavailable ErrSecretMissing", err)
	}
	if credentials != nil {
		t.Fatal("failed load returned credentials")
	}
	if containsAny(logs.String(), testCardSecretKey) {
		t.Fatalf("logs leaked a secret: %s", logs.String())
	}

	held, err := store.Providers(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("Providers: %v", err)
	}
	if mustProvider(t, held, cardProviderID).Ready {
		t.Fatal("settings missing a required field are ready")
	}
}

func TestStoreLoadProviderUnregisteredProviderIsUnavailable(t *testing.T) {
	queries := newMemoryPaymentQueries()
	store := newTestStore(t, queries, &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())
	putRow(t, queries, tenantID, "retired", map[string]string{"api_key": "retired_key_0001"})

	if _, _, err := store.LoadProvider(context.Background(), tenantID, "retired"); !errors.Is(err, ErrProviderUnavailable) || !IsUnavailable(err) {
		t.Fatalf("error = %v, want an unavailable ErrProviderUnavailable", err)
	}
	held, err := store.Providers(context.Background(), tenantID)
	if err != nil {
		t.Fatalf("Providers: %v", err)
	}
	if cfg := mustProvider(t, held, "retired"); cfg.Ready || len(cfg.Fields) != 0 {
		t.Fatalf("config = %+v, want no fields and not ready", cfg)
	}
}

func TestStoreLoadProviderTheTenantDoesNotHold(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	_, _, err := store.LoadProvider(context.Background(), uuid.Must(uuid.NewV7()), stripe.ID)
	if !errors.Is(err, ErrProviderNotHeld) || !IsUnavailable(err) {
		t.Fatalf("error = %v, want an unavailable ErrProviderNotHeld", err)
	}
}

func TestStoreLoadProviderDisabled(t *testing.T) {
	store := newTestStore(t, newMemoryPaymentQueries(), &memoryAuditQueries{}, &bytes.Buffer{})
	tenantID := uuid.Must(uuid.NewV7())
	if _, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(false), AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	if _, _, err := store.LoadProvider(context.Background(), tenantID, stripe.ID); !errors.Is(err, ErrNotEnabled) {
		t.Fatalf("error = %v, want ErrNotEnabled", err)
	}
}

func TestStoreTenantIsolationOnQueries(t *testing.T) {
	queries := newMemoryPaymentQueries()
	store := newTestStore(t, queries, &memoryAuditQueries{}, &bytes.Buffer{})
	tenantA := uuid.Must(uuid.NewV7())
	tenantB := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantA, stripeInput(true), AuditMeta{}); err != nil {
		t.Fatalf("upsert A: %v", err)
	}

	heldB, err := store.Providers(context.Background(), tenantB)
	if err != nil {
		t.Fatalf("Providers B: %v", err)
	}
	if len(heldB.List) != 0 {
		t.Fatalf("tenant B saw tenant A config: %+v", heldB)
	}

	_, _, err = store.LoadProvider(context.Background(), tenantB, stripe.ID)
	if !errors.Is(err, ErrProviderNotHeld) {
		t.Fatalf("LoadProvider B error = %v, want ErrProviderNotHeld", err)
	}
}

func TestStoreDecryptFailureDoesNotLeakCiphertextOrPlaintext(t *testing.T) {
	queries := newMemoryPaymentQueries()
	var logs bytes.Buffer
	store := newTestStore(t, queries, &memoryAuditQueries{}, &logs)
	tenantID := uuid.Must(uuid.NewV7())

	if _, err := store.UpsertProvider(context.Background(), tenantID, stripeInput(true), AuditMeta{}); err != nil {
		t.Fatalf("UpsertProvider: %v", err)
	}
	encrypted, _ := storedMaps(t, queries, tenantID, stripe.ID)

	other, err := secretcrypto.NewManager(map[string][]byte{
		"k2": bytes.Repeat([]byte{9}, 32),
	}, "k2")
	if err != nil {
		t.Fatalf("other manager: %v", err)
	}
	store.encryptor = other

	_, credentials, err := store.LoadProvider(context.Background(), tenantID, stripe.ID)
	if !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("error = %v, want ErrDecryptFailed", err)
	}
	if credentials != nil {
		t.Fatal("failed load returned credentials")
	}
	if containsAny(err.Error(), testSecretKey, testWebhookSecret, encrypted[stripe.FieldSecretKey]) {
		t.Fatalf("error leaked secret material: %v", err)
	}
	if containsAny(logs.String(), testSecretKey, testWebhookSecret) {
		t.Fatalf("logs leaked a secret: %s", logs.String())
	}
}
