package inboundemail

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/inboundprovider"
	"github.com/publira/publira/server/internal/inboundprovider/providers"
	"github.com/publira/publira/server/internal/inboundprovider/resend"
	"github.com/publira/publira/server/internal/inboundprovider/sendgrid"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

func testEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{5}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

type memoryQueries struct {
	mu       sync.Mutex
	byTenant map[uuid.UUID]dbmodels.TenantInboundEmailConfig
}

func newMemoryQueries() *memoryQueries {
	return &memoryQueries{byTenant: map[uuid.UUID]dbmodels.TenantInboundEmailConfig{}}
}

func (m *memoryQueries) GetTenantInboundEmailConfigByTenantID(_ context.Context, tenantID uuid.UUID) (dbmodels.TenantInboundEmailConfig, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	row, ok := m.byTenant[tenantID]
	if !ok {
		return dbmodels.TenantInboundEmailConfig{}, sql.ErrNoRows
	}
	return row, nil
}

func (m *memoryQueries) GetEnabledTenantInboundEmailConfigByTenantID(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantInboundEmailConfig, error) {
	row, err := m.GetTenantInboundEmailConfigByTenantID(ctx, tenantID)
	if err == nil && !row.Enabled {
		return dbmodels.TenantInboundEmailConfig{}, sql.ErrNoRows
	}
	return row, err
}

func (m *memoryQueries) UpsertTenantInboundEmailConfig(_ context.Context, arg dbmodels.UpsertTenantInboundEmailConfigParams) (dbmodels.TenantInboundEmailConfig, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	row := dbmodels.TenantInboundEmailConfig{
		TenantID:             arg.TenantID,
		Provider:             arg.Provider,
		Enabled:              arg.Enabled,
		Domain:               arg.Domain,
		CredentialsEncrypted: arg.CredentialsEncrypted,
		CredentialHints:      arg.CredentialHints,
	}
	m.byTenant[arg.TenantID] = row
	return row, nil
}

func newStore(t *testing.T) (*Store, *memoryQueries) {
	t.Helper()
	queries := newMemoryQueries()
	return New(queries, testEncryptor(t), providers.Registry(), nil, nil), queries
}

// webhookToken is a webhook token long enough to be stored.
const webhookToken = "webhook-token-0123456789abcdefghij"

func replace(name, value string) FieldUpdate {
	return FieldUpdate{Name: name, Mode: secretupdate.Replace, Value: value}
}

func TestStoreUpsertEncryptsMasksAndIsReady(t *testing.T) {
	store, queries := newStore(t)
	tenantID := uuid.New()
	cfg, err := store.Upsert(t.Context(), tenantID, UpdateInput{
		Provider: resend.ID,
		Enabled:  true,
		Domain:   " Reply.Example.COM. ",
		Fields: []FieldUpdate{
			replace(resend.FieldAPIKey, "re_LiveSecretKey1234"),
			replace(resend.FieldWebhookSecret, "whsec_abcdefgh5678"),
		},
	}, AuditMeta{})
	if err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	if !cfg.Ready || cfg.Domain != "reply.example.com" {
		t.Fatalf("config = %+v, want ready on reply.example.com", cfg)
	}
	if field, _ := cfg.Field(resend.FieldAPIKey); !field.Configured || field.Hint != "re_••••••••1234" {
		t.Fatalf("api_key = %+v", field)
	}
	row := queries.byTenant[tenantID]
	if bytes.Contains(row.CredentialsEncrypted, []byte("re_LiveSecretKey1234")) || bytes.Contains(row.CredentialHints, []byte("re_LiveSecretKey1234")) {
		t.Fatalf("the stored row holds a secret in plaintext")
	}

	loaded, credentials, err := store.LoadEnabledSecrets(t.Context(), tenantID)
	if err != nil {
		t.Fatalf("LoadEnabledSecrets: %v", err)
	}
	if credentials[resend.FieldAPIKey] != "re_LiveSecretKey1234" || credentials[resend.FieldWebhookSecret] != "whsec_abcdefgh5678" || !loaded.Ready {
		t.Fatalf("LoadEnabledSecrets = %+v, %v", loaded, credentials)
	}
}

func TestStoreRefusesToEnableWhatCannotReceiveMail(t *testing.T) {
	store, _ := newStore(t)
	token := []FieldUpdate{replace(sendgrid.FieldWebhookToken, webhookToken)}
	cases := map[string]struct {
		input UpdateInput
		want  error
	}{
		"no domain":            {UpdateInput{Provider: sendgrid.ID, Enabled: true, Fields: token}, ErrDomainRequired},
		"no token":             {UpdateInput{Provider: sendgrid.ID, Enabled: true, Domain: "reply.example.com"}, ErrFieldsRequired},
		"an unknown provider":  {UpdateInput{Provider: "postmark", Domain: "reply.example.com"}, ErrInvalidProvider},
		"an undeclared field":  {UpdateInput{Provider: sendgrid.ID, Fields: []FieldUpdate{replace("api_key", "x")}}, ErrUnknownField},
		"a field given twice":  {UpdateInput{Provider: sendgrid.ID, Fields: append(token, token...)}, ErrDuplicateField},
		"a blank replacement":  {UpdateInput{Provider: sendgrid.ID, Fields: []FieldUpdate{replace(sendgrid.FieldWebhookToken, " ")}}, ErrSecretRequired},
		"a short token":        {UpdateInput{Provider: sendgrid.ID, Fields: []FieldUpdate{replace(sendgrid.FieldWebhookToken, webhookToken[:31])}}, ErrValueTooShort},
		"a token padded long":  {UpdateInput{Provider: sendgrid.ID, Fields: []FieldUpdate{replace(sendgrid.FieldWebhookToken, " "+webhookToken[:31]+" ")}}, ErrValueTooShort},
		"a domain with a path": {UpdateInput{Provider: sendgrid.ID, Domain: "reply.example.com/inbound"}, ErrInvalidDomain},
		"a single label":       {UpdateInput{Provider: sendgrid.ID, Domain: "localhost"}, ErrInvalidDomain},
		"an address":           {UpdateInput{Provider: sendgrid.ID, Domain: "contact@reply.example.com"}, ErrInvalidDomain},
		"a label too long":     {UpdateInput{Provider: sendgrid.ID, Domain: strings.Repeat("a", 64) + ".example.com"}, ErrInvalidDomain},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := store.Upsert(t.Context(), uuid.New(), tc.input, AuditMeta{}); !errors.Is(err, tc.want) {
				t.Fatalf("Upsert error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestStoreStoresATokenOfTheMinimumLength(t *testing.T) {
	store, _ := newStore(t)
	tenantID := uuid.New()
	token := strings.Repeat("t", inboundprovider.MinWebhookTokenLength)
	if _, err := store.Upsert(t.Context(), tenantID, UpdateInput{
		Provider: sendgrid.ID,
		Enabled:  true,
		Domain:   "reply.example.com",
		Fields:   []FieldUpdate{replace(sendgrid.FieldWebhookToken, token)},
	}, AuditMeta{}); err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	if _, credentials, err := store.LoadEnabledSecrets(t.Context(), tenantID); err != nil || credentials[sendgrid.FieldWebhookToken] != token {
		t.Fatalf("LoadEnabledSecrets = %v, %v", credentials, err)
	}
}

// storeRow saves an enabled SendGrid row whose webhook token is stored as
// encrypted, the way a row saved before the token's minimum length was
// declared, or under another key, looks.
func storeRow(t *testing.T, queries *memoryQueries, tenantID uuid.UUID, encrypted string) {
	t.Helper()
	credentials, err := json.Marshal(map[string]string{sendgrid.FieldWebhookToken: encrypted})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	hints, err := json.Marshal(map[string]string{sendgrid.FieldWebhookToken: "****"})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	queries.byTenant[tenantID] = dbmodels.TenantInboundEmailConfig{
		TenantID:             tenantID,
		Provider:             sendgrid.ID,
		Enabled:              true,
		Domain:               sql.NullString{String: "reply.example.com", Valid: true},
		CredentialsEncrypted: credentials,
		CredentialHints:      hints,
	}
}

// A token stored before its field declared a minimum length reads as not set
// until a tenant admin replaces it: the webhook refuses it, the settings are
// not ready, and saving them enabled asks for a new one.
func TestStoreReadsATokenStoredBeforeTheMinimumAsNotSet(t *testing.T) {
	store, queries := newStore(t)
	tenantID := uuid.New()
	encrypted, err := testEncryptor(t).EncryptString(fieldBinding(tenantID, sendgrid.ID, sendgrid.FieldWebhookToken), "token")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	storeRow(t, queries, tenantID, encrypted)

	if _, loaded, err := store.LoadEnabledSecrets(t.Context(), tenantID); !errors.Is(err, ErrSecretMissing) || loaded != nil {
		t.Fatalf("LoadEnabledSecrets = %v, %v, want %v", loaded, err, ErrSecretMissing)
	}
	cfg, err := store.GetPublic(t.Context(), tenantID)
	if err != nil {
		t.Fatalf("GetPublic: %v", err)
	}
	if field, _ := cfg.Field(sendgrid.FieldWebhookToken); cfg.Ready || field.Configured || field.Hint != "" {
		t.Fatalf("config = %+v, want the token read as not set", cfg)
	}
	if _, err := store.Upsert(t.Context(), tenantID, UpdateInput{
		Provider: sendgrid.ID,
		Enabled:  true,
		Domain:   "reply.example.org",
	}, AuditMeta{}); !errors.Is(err, ErrFieldsRequired) {
		t.Fatalf("Upsert of the domain alone error = %v, want %v", err, ErrFieldsRequired)
	}
	cfg, err = store.Upsert(t.Context(), tenantID, UpdateInput{Provider: sendgrid.ID, Domain: "reply.example.org"}, AuditMeta{})
	if err != nil {
		t.Fatalf("Upsert of a disabled draft: %v", err)
	}
	if field, _ := cfg.Field(sendgrid.FieldWebhookToken); field.Configured {
		t.Fatalf("config = %+v, want the token read as not set", cfg)
	}

	cfg, err = store.Upsert(t.Context(), tenantID, UpdateInput{
		Provider: sendgrid.ID,
		Enabled:  true,
		Domain:   "reply.example.org",
		Fields:   []FieldUpdate{replace(sendgrid.FieldWebhookToken, webhookToken)},
	}, AuditMeta{})
	if err != nil {
		t.Fatalf("Upsert of a replacement: %v", err)
	}
	if !cfg.Ready {
		t.Fatalf("config = %+v, want ready", cfg)
	}
	if _, loaded, err := store.LoadEnabledSecrets(t.Context(), tenantID); err != nil || loaded[sendgrid.FieldWebhookToken] != webhookToken {
		t.Fatalf("LoadEnabledSecrets = %v, %v, want the replacement", loaded, err)
	}
}

// A stored token the store cannot decrypt authenticates nothing either, so it
// reads as not set rather than ready.
func TestStoreReadsAnUndecryptableTokenAsNotSet(t *testing.T) {
	other, err := secretcrypto.NewManager(map[string][]byte{"k2": bytes.Repeat([]byte{7}, 32)}, "k2")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	store, queries := newStore(t)
	tenantID := uuid.New()
	encrypted, err := other.EncryptString(fieldBinding(tenantID, sendgrid.ID, sendgrid.FieldWebhookToken), webhookToken)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	storeRow(t, queries, tenantID, encrypted)

	cfg, err := store.GetPublic(t.Context(), tenantID)
	if err != nil {
		t.Fatalf("GetPublic: %v", err)
	}
	if field, _ := cfg.Field(sendgrid.FieldWebhookToken); cfg.Ready || field.Configured {
		t.Fatalf("config = %+v, want the token read as not set", cfg)
	}
}

// GetPublic needs the encryptor to tell a usable token from one the webhook
// refuses, and says so rather than guess.
func TestStoreGetPublicWithoutAnEncryptor(t *testing.T) {
	queries := newMemoryQueries()
	tenantID := uuid.New()
	encrypted, err := testEncryptor(t).EncryptString(fieldBinding(tenantID, sendgrid.ID, sendgrid.FieldWebhookToken), webhookToken)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	storeRow(t, queries, tenantID, encrypted)

	store := New(queries, nil, providers.Registry(), nil, nil)
	if _, err := store.GetPublic(t.Context(), tenantID); !errors.Is(err, secretcrypto.ErrUnavailable) {
		t.Fatalf("GetPublic error = %v, want %v", err, secretcrypto.ErrUnavailable)
	}
	if _, err := store.GetPublic(t.Context(), uuid.New()); err != nil {
		t.Fatalf("GetPublic of a tenant with no row: %v", err)
	}
}

func TestStoreKeepsADisabledDraft(t *testing.T) {
	store, _ := newStore(t)
	tenantID := uuid.New()
	cfg, err := store.Upsert(t.Context(), tenantID, UpdateInput{Provider: sendgrid.ID}, AuditMeta{})
	if err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	if cfg.Ready || cfg.Enabled || cfg.Domain != "" {
		t.Fatalf("config = %+v, want a disabled draft", cfg)
	}
	if _, _, err := store.LoadEnabledSecrets(t.Context(), tenantID); !IsUnavailable(err) {
		t.Fatalf("LoadEnabledSecrets error = %v, want unavailable", err)
	}
}

func TestStoreSwitchingProviderClearsThePreviousFields(t *testing.T) {
	store, _ := newStore(t)
	tenantID := uuid.New()
	if _, err := store.Upsert(t.Context(), tenantID, UpdateInput{
		Provider: sendgrid.ID,
		Enabled:  true,
		Domain:   "reply.example.com",
		Fields:   []FieldUpdate{replace(sendgrid.FieldWebhookToken, webhookToken)},
	}, AuditMeta{}); err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	cfg, err := store.Upsert(t.Context(), tenantID, UpdateInput{Provider: resend.ID, Domain: "reply.example.com"}, AuditMeta{})
	if err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	for _, field := range cfg.Fields {
		if field.Configured {
			t.Fatalf("field %s is still stored after the provider changed", field.Name)
		}
	}
}

func TestStoreGetPublicOfATenantWithNoRow(t *testing.T) {
	store, _ := newStore(t)
	tenantID := uuid.New()
	cfg, err := store.GetPublic(t.Context(), tenantID)
	if err != nil {
		t.Fatalf("GetPublic: %v", err)
	}
	if cfg.TenantID != tenantID || cfg.Provider != "" || cfg.Ready {
		t.Fatalf("GetPublic = %+v", cfg)
	}
}

func TestReplyAddressRoundTrips(t *testing.T) {
	cfg := PublicConfig{Domain: "reply.example.com"}
	address := cfg.ReplyAddress("7Hn3QzW9kPfa")
	if address != "contact+7Hn3QzW9kPfa@reply.example.com" {
		t.Fatalf("ReplyAddress = %q", address)
	}
	for in, want := range map[string]string{
		address:                                   "7Hn3QzW9kPfa",
		"Contact+7Hn3QzW9kPfa@REPLY.example.com":  "7Hn3QzW9kPfa",
		"contact+7Hn3QzW9kPfa@other.example.com":  "",
		"support+7Hn3QzW9kPfa@reply.example.com":  "",
		"contact+@reply.example.com":              "",
		"contact+7Hn3-QzW9@reply.example.com":     "",
		"contact+7Hn3QzW9kPfa0@reply.example.com": "",
		"contact@reply.example.com":               "",
	} {
		got, ok := cfg.MessagePublicID(in)
		if got != want || ok != (want != "") {
			t.Errorf("MessagePublicID(%q) = (%q, %v), want %q", in, got, ok, want)
		}
	}
}

// The longest domain accepted is the longest whose per-message address still
// fits in a 254-byte mailbox.
func TestNormalizeDomainKeepsTheReplyAddressInAMailbox(t *testing.T) {
	longest := strings.Repeat("a", 63) + "." + strings.Repeat("b", 63) + "." + strings.Repeat("c", 63) + "." + strings.Repeat("d", 41)
	if len(longest) != 233 {
		t.Fatalf("the fixture is %d characters, want 233", len(longest))
	}
	domain, err := NormalizeDomain(longest)
	if err != nil {
		t.Fatalf("NormalizeDomain(233 characters): %v", err)
	}
	if address := (PublicConfig{Domain: domain}).ReplyAddress("ABCDEFGHJKLM"); len(address) != 254 {
		t.Fatalf("the reply address is %d bytes, want 254", len(address))
	}
	if _, err := NormalizeDomain(longest + "d"); !errors.Is(err, ErrInvalidDomain) {
		t.Fatalf("NormalizeDomain(234 characters) error = %v, want ErrInvalidDomain", err)
	}
}

func TestNormalizeDomainTakesAnInternationalizedName(t *testing.T) {
	// The handling of a non-ASCII name is what is under test.
	got, err := NormalizeDomain("返信.example.jp")
	if err != nil || got != "xn--vuqx27m.example.jp" {
		t.Fatalf("NormalizeDomain = (%q, %v)", got, err)
	}
}
