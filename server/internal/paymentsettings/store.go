package paymentsettings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/secretupdate"
)

// PaymentQuerier is the persistence surface Store uses. Handlers should not
// call these queries directly: they return ciphertext.
type PaymentQuerier interface {
	GetTenantPaymentConfigByTenantID(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantPaymentConfig, error)
	UpsertTenantPaymentConfig(ctx context.Context, arg dbmodels.UpsertTenantPaymentConfigParams) (dbmodels.TenantPaymentConfig, error)
	SaveTenantCurrency(ctx context.Context, arg dbmodels.SaveTenantCurrencyParams) error
	TenantHasPurchases(ctx context.Context, tenantID uuid.UUID) (bool, error)
	GetPlatformDefaultCurrency(ctx context.Context) (string, error)
	LockTenantCurrency(ctx context.Context, tenantID uuid.UUID) error
	ListTenantPaymentProviders(ctx context.Context, tenantID uuid.UUID) ([]dbmodels.TenantPaymentProvider, error)
	GetTenantPaymentProvider(ctx context.Context, arg dbmodels.GetTenantPaymentProviderParams) (dbmodels.TenantPaymentProvider, error)
	UpsertTenantPaymentProvider(ctx context.Context, arg dbmodels.UpsertTenantPaymentProviderParams) (dbmodels.TenantPaymentProvider, error)
	RetireTenantPaymentProvider(ctx context.Context, arg dbmodels.RetireTenantPaymentProviderParams) (dbmodels.TenantPaymentProvider, error)
	DeleteTenantPaymentProvider(ctx context.Context, arg dbmodels.DeleteTenantPaymentProviderParams) (int64, error)
	TenantPaymentProviderHasOpenPayments(ctx context.Context, arg dbmodels.TenantPaymentProviderHasOpenPaymentsParams) (bool, error)
}

// CurrencyQuerier is what [TenantCurrency] reads.
type CurrencyQuerier interface {
	GetTenantPaymentConfigByTenantID(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantPaymentConfig, error)
	platformconfig.CurrencyQuerier
}

// TenantCurrency answers the currency tenantID sells in: the one its payment
// settings store, whether or not they are enabled, or the platform's default
// when it has saved none.
func TenantCurrency(ctx context.Context, q CurrencyQuerier, tenantID uuid.UUID) (string, error) {
	row, err := q.GetTenantPaymentConfigByTenantID(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return platformconfig.Currency(ctx, q)
	}
	if err != nil {
		return "", fmt.Errorf("read tenant payment settings: %w", err)
	}
	return row.Currency, nil
}

// PriceCurrencyQuerier is what [CheckPriceCurrency] runs on: the queries of
// the transaction that writes the price.
type PriceCurrencyQuerier interface {
	LockTenantCurrencyShared(ctx context.Context, tenantID uuid.UUID) error
	CurrencyQuerier
}

// CheckPriceCurrency answers [ErrPriceCurrencyChanged] when currency, the one
// a price was entered in, is not the one tenantID sells in. It first holds
// off any change of the tenant's currency for the rest of q's transaction, so
// the price that transaction writes is in the currency checked here when it
// commits. An empty currency states none and is not checked.
func CheckPriceCurrency(ctx context.Context, q PriceCurrencyQuerier, tenantID uuid.UUID, currency string) error {
	currency = strings.ToUpper(strings.TrimSpace(currency))
	if currency == "" {
		return nil
	}
	if err := q.LockTenantCurrencyShared(ctx, tenantID); err != nil {
		return fmt.Errorf("hold the tenant currency: %w", err)
	}
	current, err := TenantCurrency(ctx, q, tenantID)
	if err != nil {
		return err
	}
	if currency != current {
		return fmt.Errorf("%w: %s, not %s", ErrPriceCurrencyChanged, current, currency)
	}
	return nil
}

type Store struct {
	queries   PaymentQuerier
	encryptor SecretManager
	providers *paymentprovider.Registry
	audit     auditlog.Querier
	logger    *slog.Logger
}

// New answers a Store that validates settings against the providers in
// registry, and writes the entry of each save on audit, which is the querier
// of the transaction queries saves on, so that the save and the entry saying
// who made it commit together or not at all. A nil audit writes no entry.
func New(queries PaymentQuerier, encryptor SecretManager, registry *paymentprovider.Registry, audit auditlog.Querier, logger *slog.Logger) *Store {
	if logger == nil {
		logger = slog.Default()
	}
	return &Store{
		queries:   queries,
		encryptor: encryptor,
		providers: registry,
		audit:     audit,
		logger:    logger,
	}
}

// storedFields are a row's two maps, keyed by field name.
type storedFields struct {
	encrypted map[string]string
	hints     map[string]string
}

// GetPublic returns the non-secret configuration of the first provider
// tenantID holds that is not retired, which [Store.Upsert] saves. A missing
// row is an empty disabled config with no provider, in the platform's default
// currency, not an error.
func (s *Store) GetPublic(ctx context.Context, tenantID uuid.UUID) (PublicConfig, error) {
	row, ok, err := s.loadRow(ctx, tenantID)
	if err != nil {
		return PublicConfig{}, err
	}
	locked, err := s.currencyLocked(ctx, tenantID)
	if err != nil {
		return PublicConfig{}, err
	}
	if !ok {
		currency, err := platformconfig.Currency(ctx, s.queries)
		if err != nil {
			return PublicConfig{}, err
		}
		return PublicConfig{TenantID: tenantID, Currency: currency, CurrencyLocked: locked}, nil
	}
	stored, err := decodeStoredFields(row.CredentialsEncrypted, row.CredentialHints)
	if err != nil {
		return PublicConfig{}, err
	}
	config := s.publicConfig(row, stored)
	config.CurrencyLocked = locked
	return config, nil
}

// Currency answers the currency tenantID sells in, as [TenantCurrency] does.
func (s *Store) Currency(ctx context.Context, tenantID uuid.UUID) (string, error) {
	return TenantCurrency(ctx, s.queries, tenantID)
}

// Upsert saves the provider [Store.GetPublic] answers for tenantID: it
// encrypts replaced fields, persists the row, and records a tenant audit
// event naming the fields it touched. Naming another provider puts it in the
// first one's place, adding the fields saved to the ones the tenant holds for
// it, and retires the first one, which keeps its fields for what it already
// took; the database carries this over to the tenant's providers and leaves
// the others as they are. The returned view never includes ciphertext or a secret value.
func (s *Store) Upsert(ctx context.Context, tenantID uuid.UUID, input UpdateInput, audit AuditMeta) (PublicConfig, error) {
	provider, ok := s.providers.Lookup(strings.TrimSpace(input.Provider))
	if !ok {
		return PublicConfig{}, ErrInvalidProvider
	}
	declaration := provider.Declaration()

	// Taken before the current currency is read, so that a price written
	// against it (CheckPriceCurrency) cannot commit in between and be left an
	// amount of the currency this save changes it to.
	if err := s.queries.LockTenantCurrency(ctx, tenantID); err != nil {
		return PublicConfig{}, fmt.Errorf("hold the tenant currency: %w", err)
	}
	existing, found, err := s.loadRow(ctx, tenantID)
	if err != nil {
		return PublicConfig{}, err
	}
	currency, currencyChanged, locked, err := s.resolveCurrency(ctx, tenantID, existing, found, input.Currency)
	if err != nil {
		return PublicConfig{}, err
	}
	if !declaration.Charges(currency) {
		return PublicConfig{}, fmt.Errorf("%w: %s does not charge in %q", ErrUnsupportedCurrency, declaration.ID, currency)
	}
	held, err := s.queries.ListTenantPaymentProviders(ctx, tenantID)
	if err != nil {
		return PublicConfig{}, err
	}
	if err := s.othersCharge(held, currency, declaration.ID, existing.Provider); err != nil {
		return PublicConfig{}, err
	}

	stored := storedFields{encrypted: map[string]string{}, hints: map[string]string{}}
	var touched []string
	retiring := ""
	if found && existing.Provider == declaration.ID {
		if stored, err = decodeStoredFields(existing.CredentialsEncrypted, existing.CredentialHints); err != nil {
			return PublicConfig{}, err
		}
	} else if found && slices.ContainsFunc(held, func(row dbmodels.TenantPaymentProvider) bool {
		return row.Provider == existing.Provider && !row.RetiredAt.Valid
	}) {
		retiring = existing.Provider
	}

	updated, err := s.applyFieldUpdates(tenantID, declaration, stored, input.Fields)
	if err != nil {
		return PublicConfig{}, err
	}
	touched = append(touched, updated...)

	if input.Enabled {
		if missing := missingRequired(declaration, stored); len(missing) > 0 {
			return PublicConfig{}, fmt.Errorf("%w: %s", ErrFieldsRequired, strings.Join(missing, ", "))
		}
	}

	encrypted, hints, err := stored.marshal()
	if err != nil {
		return PublicConfig{}, err
	}
	row, err := s.queries.UpsertTenantPaymentConfig(ctx, dbmodels.UpsertTenantPaymentConfigParams{
		TenantID:             tenantID,
		Provider:             declaration.ID,
		Enabled:              input.Enabled,
		CredentialsEncrypted: encrypted,
		CredentialHints:      hints,
		Currency:             currency,
	})
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to persist tenant payment settings",
			"tenant_id", tenantID,
			"error", err,
		)
		return PublicConfig{}, err
	}

	if currencyChanged {
		touched = append(touched, "currency")
	}
	// A switch to a provider the tenant holds adds the fields saved to the
	// ones it has, which the database writes back to the row, so the view is
	// of the row as it now stands.
	if found && existing.Provider != declaration.ID {
		if row, _, err = s.loadRow(ctx, tenantID); err != nil {
			return PublicConfig{}, err
		}
		if stored, err = decodeStoredFields(row.CredentialsEncrypted, row.CredentialHints); err != nil {
			return PublicConfig{}, err
		}
	}
	reason := touchedReason(touched)
	if retiring != "" {
		reason = strings.TrimSuffix("retired: "+retiring+"; "+reason, "; ")
	}
	if err := s.writeUpdate(ctx, tenantID, audit, reason); err != nil {
		return PublicConfig{}, err
	}
	config := s.publicConfig(row, stored)
	config.CurrencyLocked = locked
	return config, nil
}

// applyFieldUpdates applies updates to stored, the fields of declaration's
// provider, and answers the fields it replaced or cleared as provider.field.
func (s *Store) applyFieldUpdates(tenantID uuid.UUID, declaration paymentprovider.Declaration, stored storedFields, updates []FieldUpdate) ([]string, error) {
	var touched []string
	seen := make(map[string]bool, len(updates))
	for _, update := range updates {
		field, ok := declaration.Field(update.Name)
		if !ok {
			return nil, fmt.Errorf("%w: %q", ErrUnknownField, update.Name)
		}
		if seen[field.Name] {
			return nil, fmt.Errorf("%w: %q", ErrDuplicateField, field.Name)
		}
		seen[field.Name] = true
		mode, err := secretupdate.Resolve(update.Mode, update.Value, ErrSecretRequired)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", field.Name, err)
		}
		switch mode {
		case secretupdate.Replace:
			value := strings.TrimSpace(update.Value)
			encrypted, err := encryptValue(value, s.encryptor, fieldBinding(tenantID, declaration.ID, field.Name))
			if err != nil {
				return nil, err
			}
			stored.encrypted[field.Name] = encrypted
			stored.hints[field.Name] = hintFor(field, value)
			touched = append(touched, declaration.ID+"."+field.Name)
		case secretupdate.Clear:
			delete(stored.encrypted, field.Name)
			delete(stored.hints, field.Name)
			touched = append(touched, declaration.ID+"."+field.Name)
		}
	}
	return touched, nil
}

// resolveCurrency answers the currency an update stores, whether that changes
// the one the tenant sells in, and whether the tenant's purchases lock it. It
// is the one requested, or the current one when the request names none, which
// before any is saved is the platform's default. A change is refused once the
// tenant has a purchase, since its prices and the amounts it recorded are
// amounts in the current currency.
func (s *Store) resolveCurrency(ctx context.Context, tenantID uuid.UUID, existing dbmodels.TenantPaymentConfig, found bool, requested string) (currency string, changed, locked bool, err error) {
	current := existing.Currency
	if !found {
		if current, err = platformconfig.Currency(ctx, s.queries); err != nil {
			return "", false, false, err
		}
	}
	if locked, err = s.currencyLocked(ctx, tenantID); err != nil {
		return "", false, false, err
	}
	currency = strings.ToUpper(strings.TrimSpace(requested))
	if currency == "" || currency == current {
		return current, false, locked, nil
	}
	if locked {
		return "", false, false, fmt.Errorf("%w: %s is stored", ErrCurrencyLocked, current)
	}
	return currency, true, locked, nil
}

func (s *Store) currencyLocked(ctx context.Context, tenantID uuid.UUID) (bool, error) {
	locked, err := s.queries.TenantHasPurchases(ctx, tenantID)
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to check whether the tenant has a purchase",
			"tenant_id", tenantID,
			"error", err,
		)
		return false, err
	}
	return locked, nil
}

// decryptCredentials decrypts stored, the fields of declaration's provider,
// keyed by field name, and fails on a required field it does not hold.
func (s *Store) decryptCredentials(ctx context.Context, tenantID uuid.UUID, declaration paymentprovider.Declaration, stored storedFields) (paymentprovider.Credentials, error) {
	credentials := paymentprovider.Credentials{}
	for _, field := range declaration.Fields {
		encrypted, ok := stored.encrypted[field.Name]
		if !ok {
			if field.Required {
				s.logger.ErrorContext(ctx, "tenant payment credential is not configured",
					"tenant_id", tenantID,
					"provider", declaration.ID,
					"field", field.Name,
				)
				return nil, ErrSecretMissing
			}
			continue
		}
		value, err := decryptEnvelope(encrypted, s.encryptor, fieldBinding(tenantID, declaration.ID, field.Name))
		if err != nil {
			s.logger.ErrorContext(ctx, "failed to decrypt tenant payment credential",
				"tenant_id", tenantID,
				"provider", declaration.ID,
				"field", field.Name,
				"error", err,
			)
			return nil, err
		}
		credentials[field.Name] = value
	}
	return credentials, nil
}

func (s *Store) loadRow(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantPaymentConfig, bool, error) {
	row, err := s.queries.GetTenantPaymentConfigByTenantID(ctx, tenantID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.TenantPaymentConfig{}, false, nil
		}
		s.logger.ErrorContext(ctx, "failed to load tenant payment settings",
			"tenant_id", tenantID,
			"error", err,
		)
		return dbmodels.TenantPaymentConfig{}, false, err
	}
	return row, true, nil
}

func (s *Store) writeUpdate(ctx context.Context, tenantID uuid.UUID, audit AuditMeta, reason string) error {
	if s.audit == nil {
		return nil
	}
	return WriteUpdate(ctx, s.audit, s.logger, tenantID, audit, reason)
}

// WriteUpdate writes the entry of a save of a tenant's payment settings, a
// web provider's or the stores', on queries, which is the querier of the
// transaction that saves them, and answers the error that has to roll the
// save back when it cannot. A save with no actor writes none.
func WriteUpdate(ctx context.Context, queries auditlog.Querier, logger *slog.Logger, tenantID uuid.UUID, audit AuditMeta, reason string) error {
	if audit.ActorUserID == uuid.Nil {
		return nil
	}
	targetID := strings.TrimSpace(audit.TargetID)
	if targetID == "" {
		targetID = tenantID.String()
	}
	if err := auditlog.WriteTenant(ctx, queries, logger, auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: audit.ActorUserID,
		ActorRole:   audit.ActorRole,
		Action:      ActionUpdated,
		TargetType:  TargetType,
		TargetID:    targetID,
		Outcome:     auditlog.OutcomeSuccess,
		Reason:      reason,
		ClientIP:    audit.ClientIP,
	}); err != nil {
		return fmt.Errorf("write the audit entry of the payment settings: %w", err)
	}
	return nil
}

// touchedReason names the fields an update replaced or cleared, as
// provider.field, and "currency" when it changed the currency, never a value.
func touchedReason(touched []string) string {
	if len(touched) == 0 {
		return ""
	}
	return "fields: " + strings.Join(touched, ", ")
}

// publicConfig describes row by the fields its provider declares.
func (s *Store) publicConfig(row dbmodels.TenantPaymentConfig, stored storedFields) PublicConfig {
	fields, ready := s.describe(row.Provider, row.Enabled, stored)
	return PublicConfig{
		TenantID:  row.TenantID,
		Provider:  row.Provider,
		Enabled:   row.Enabled,
		Currency:  row.Currency,
		Fields:    fields,
		Ready:     ready,
		CreatedAt: row.CreatedAt,
		UpdatedAt: row.UpdatedAt,
	}
}

// describe answers the state of every field providerID declares, and whether
// the provider is ready: enabled, with every required field stored. A
// provider this build does not register has no fields and is never ready.
func (s *Store) describe(providerID string, enabled bool, stored storedFields) ([]FieldState, bool) {
	provider, ok := s.providers.Lookup(providerID)
	if !ok {
		return nil, false
	}
	declaration := provider.Declaration()
	var fields []FieldState
	for _, field := range declaration.Fields {
		_, configured := stored.encrypted[field.Name]
		state := FieldState{Name: field.Name, Configured: configured}
		if configured {
			state.Hint = stored.hints[field.Name]
			if field.Public {
				state.PublicValue = stored.hints[field.Name]
			}
		}
		fields = append(fields, state)
	}
	return fields, enabled && len(missingRequired(declaration, stored)) == 0
}

// missingRequired names the required fields of declaration that stored does
// not hold.
func missingRequired(declaration paymentprovider.Declaration, stored storedFields) []string {
	return declaration.Missing(paymentprovider.Credentials(stored.encrypted))
}

func decodeStoredFields(encrypted, hints json.RawMessage) (storedFields, error) {
	stored := storedFields{encrypted: map[string]string{}, hints: map[string]string{}}
	if len(encrypted) > 0 {
		if err := json.Unmarshal(encrypted, &stored.encrypted); err != nil {
			return storedFields{}, fmt.Errorf("decode stored payment credentials: %w", err)
		}
	}
	if len(hints) > 0 {
		if err := json.Unmarshal(hints, &stored.hints); err != nil {
			return storedFields{}, fmt.Errorf("decode stored payment credential hints: %w", err)
		}
	}
	return stored, nil
}

func nullableString(value string) sql.NullString {
	if strings.TrimSpace(value) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}

func nullStringValue(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return value.String
}
