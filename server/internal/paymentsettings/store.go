package paymentsettings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

// PaymentQuerier is the persistence surface Store uses. Handlers should not
// call these queries directly: they return ciphertext.
type PaymentQuerier interface {
	GetTenantCurrency(ctx context.Context, tenantID uuid.UUID) (string, error)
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
	GetTenantCurrency(ctx context.Context, tenantID uuid.UUID) (string, error)
	platformconfig.CurrencyQuerier
}

// TenantCurrency answers the currency tenantID sells in: the one its payment
// settings store, whether or not a provider is enabled, or the platform's
// default when it has saved none.
func TenantCurrency(ctx context.Context, q CurrencyQuerier, tenantID uuid.UUID) (string, error) {
	currency, _, err := tenantCurrency(ctx, q, tenantID)
	return currency, err
}

// tenantCurrency answers what [TenantCurrency] does, and whether it is one the
// tenant has saved.
func tenantCurrency(ctx context.Context, q CurrencyQuerier, tenantID uuid.UUID) (currency string, saved bool, err error) {
	currency, err = q.GetTenantCurrency(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		currency, err = platformconfig.Currency(ctx, q)
		return currency, false, err
	}
	if err != nil {
		return "", false, fmt.Errorf("read the tenant currency: %w", err)
	}
	return currency, true, nil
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
	encryptor secretcrypto.SecretManager
	providers *paymentprovider.Registry
	audit     auditlog.Querier
	logger    *slog.Logger
}

// New answers a Store that validates settings against the providers in
// registry, and writes the entry of each save on audit, which is the querier
// of the transaction queries saves on, so that the save and the entry saying
// who made it commit together or not at all. A nil audit writes no entry.
func New(queries PaymentQuerier, encryptor secretcrypto.SecretManager, registry *paymentprovider.Registry, audit auditlog.Querier, logger *slog.Logger) *Store {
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

// Currency answers the currency tenantID sells in, as [TenantCurrency] does.
func (s *Store) Currency(ctx context.Context, tenantID uuid.UUID) (string, error) {
	return TenantCurrency(ctx, s.queries, tenantID)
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

// resolveCurrency answers the currency an update stores in place of current,
// and whether that changes it. It is the one requested, or current when the
// request names none. A change is refused once the tenant has a purchase,
// since its prices and the amounts it recorded are amounts in current.
func (s *Store) resolveCurrency(ctx context.Context, tenantID uuid.UUID, current, requested string) (currency string, changed bool, err error) {
	currency = strings.ToUpper(strings.TrimSpace(requested))
	if currency == "" || currency == current {
		return current, false, nil
	}
	locked, err := s.currencyLocked(ctx, tenantID)
	if err != nil {
		return "", false, err
	}
	if locked {
		return "", false, fmt.Errorf("%w: %s is stored", ErrCurrencyLocked, current)
	}
	return currency, true, nil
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
