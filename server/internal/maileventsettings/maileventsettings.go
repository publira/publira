// Package maileventsettings stores the provider behind one relay that reports
// bounces and complaints, and the credentials its reports are verified with: a
// tenant's, for the SMTP settings of its own, and the platform's, for the
// relay every other tenant sends through.
//
// Credentials leave this package only through [LoadEnabled], the read of the
// webhooks. Callers must not log, persist, or attach what it answers to an RPC
// response or an audit entry. Every refusal of a save is a
// [*fielderr.Invalid] naming the request field at fault, [ErrConflict], or
// [ErrSecretManagerUnavailable].
package maileventsettings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
)

// The audit entry of a save.
const (
	ActionTenantUpdated   = "tenant_mail_event_settings_updated"
	ActionPlatformUpdated = "platform_mail_event_settings_updated"
	TargetType            = "mail_event_config"
)

// The request fields a refusal names.
const (
	FieldProvider         = "provider"
	FieldFields           = "fields"
	FieldExpectedRevision = "expected_revision"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("mail event settings have changed since they were read")
	// ErrSecretManagerUnavailable refuses to seal or open a credential on a
	// server without encryption keys.
	ErrSecretManagerUnavailable = errors.New("mail event secret encryption is not configured")
	// ErrNotReady reports settings the webhook must not accept a report for:
	// none saved, disabled, of a provider this build does not register, or
	// without a credential the provider requires.
	ErrNotReady = errors.New("mail event settings are not ready")

	ErrValueRequired  = errors.New("a value is required")
	ErrFieldsRequired = errors.New("every required credential field must be stored when mail events are enabled")
	ErrValueTooShort  = errors.New("credential is shorter than the provider allows")

	errUnknownProvider  = errors.New("provider is not registered")
	errUnknownField     = errors.New("credential field is not declared by the provider")
	errDuplicateField   = errors.New("credential field is updated twice")
	errNegativeRevision = errors.New("expected_revision must not be negative")
)

// SecretManager seals and opens the credentials.
type SecretManager interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// Owner is whose relay the settings are of: a tenant's own, or the platform's
// when Tenant is [uuid.Nil].
type Owner struct {
	Tenant uuid.UUID
}

// Platform is the owner of the relay every tenant without SMTP settings of its
// own sends through.
var Platform = Owner{}

// OfTenant is the owner of tenant's own relay.
func OfTenant(tenant uuid.UUID) Owner {
	return Owner{Tenant: tenant}
}

func (o Owner) isPlatform() bool {
	return o.Tenant == uuid.Nil
}

// binding is what the value of a provider's field is sealed for.
func (o Owner) binding(provider, field string) secretcrypto.Binding {
	if o.isPlatform() {
		return secretcrypto.ForPlatform(secretcrypto.PurposePlatformMailEventCredentials.Field(provider, field))
	}
	return secretcrypto.ForTenant(o.Tenant, secretcrypto.PurposeTenantMailEventCredentials.Field(provider, field))
}

// FieldState is what is stored for one field the provider declares.
type FieldState struct {
	Name       string
	Configured bool
	// Hint is the masked value of a secret field and the value itself of any
	// other.
	Hint string
}

// Settings is the non-secret view of one owner's settings, safe to return from
// an API and to log.
type Settings struct {
	// Provider is empty until one is saved.
	Provider string
	Enabled  bool
	// Ready is true when the settings are enabled and every field the provider
	// requires is stored: only then are its reports accepted.
	Ready bool
	// Fields has one entry per field the provider declares, in its order.
	Fields   []FieldState
	Revision int64
}

// record is a row of either table, with its documents decoded.
type record struct {
	provider  string
	enabled   bool
	encrypted map[string]string
	hints     map[string]string
	revision  int64
}

func decode(provider string, enabled bool, encrypted, hints json.RawMessage, revision int64) (record, error) {
	r := record{provider: provider, enabled: enabled, encrypted: map[string]string{}, hints: map[string]string{}, revision: revision}
	if err := json.Unmarshal(encrypted, &r.encrypted); err != nil {
		return record{}, fmt.Errorf("decode stored mail event credentials: %w", err)
	}
	if err := json.Unmarshal(hints, &r.hints); err != nil {
		return record{}, fmt.Errorf("decode stored mail event credential hints: %w", err)
	}
	return r, nil
}

func (r record) settings(registry *mailevent.Registry) Settings {
	settings := Settings{Provider: r.provider, Enabled: r.enabled, Revision: r.revision}
	provider, ok := registry.Lookup(r.provider)
	if !ok {
		return settings
	}
	declaration := provider.Declaration()
	for _, field := range declaration.Fields {
		state := FieldState{Name: field.Name, Configured: r.encrypted[field.Name] != ""}
		if state.Configured {
			state.Hint = r.hints[field.Name]
		}
		settings.Fields = append(settings.Fields, state)
	}
	settings.Ready = r.enabled && len(declaration.Missing(r.encrypted)) == 0
	return settings
}

func tenantRecord(row dbmodels.TenantMailEventConfig, err error) (record, error) {
	if err != nil {
		return record{}, err
	}
	return decode(row.Provider, row.Enabled, row.CredentialsEncrypted, row.CredentialHints, row.Revision)
}

func platformRecord(row dbmodels.PlatformMailEventConfig, err error) (record, error) {
	if err != nil {
		return record{}, err
	}
	return decode(row.Provider, row.Enabled, row.CredentialsEncrypted, row.CredentialHints, row.Revision)
}

// Reader reads the settings of either owner.
type Reader interface {
	GetTenantMailEventConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantMailEventConfig, error)
	GetPlatformMailEventConfig(ctx context.Context) (dbmodels.PlatformMailEventConfig, error)
}

func (o Owner) get(ctx context.Context, q Reader) (record, error) {
	if o.isPlatform() {
		return platformRecord(q.GetPlatformMailEventConfig(ctx))
	}
	return tenantRecord(q.GetTenantMailEventConfig(ctx, o.Tenant))
}

// Get reads owner's settings, answering the zero value, which has no provider,
// when nothing is saved.
func Get(ctx context.Context, q Reader, registry *mailevent.Registry, owner Owner) (Settings, error) {
	stored, err := owner.get(ctx, q)
	if errors.Is(err, sql.ErrNoRows) {
		return Settings{}, nil
	}
	if err != nil {
		return Settings{}, fmt.Errorf("get mail event config: %w", err)
	}
	return stored.settings(registry), nil
}

// LoadEnabled answers the provider owner's settings name and its credentials,
// or [ErrNotReady] when the settings cannot verify a report. The credentials
// are plaintext.
func LoadEnabled(ctx context.Context, q Reader, registry *mailevent.Registry, secrets SecretManager, owner Owner) (mailevent.Provider, mailevent.Credentials, error) {
	stored, err := owner.get(ctx, q)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, fmt.Errorf("%w: none are saved", ErrNotReady)
	}
	if err != nil {
		return nil, nil, fmt.Errorf("get mail event config: %w", err)
	}
	if !stored.enabled {
		return nil, nil, fmt.Errorf("%w: they are disabled", ErrNotReady)
	}
	provider, ok := registry.Lookup(stored.provider)
	if !ok {
		return nil, nil, fmt.Errorf("%w: provider %q is not registered", ErrNotReady, stored.provider)
	}
	if secrets == nil {
		return nil, nil, fmt.Errorf("%w: %w", ErrNotReady, ErrSecretManagerUnavailable)
	}
	declaration := provider.Declaration()
	credentials := mailevent.Credentials{}
	for _, field := range declaration.Fields {
		encrypted := stored.encrypted[field.Name]
		if encrypted == "" {
			continue
		}
		value, err := secrets.DecryptString(owner.binding(declaration.ID, field.Name), encrypted)
		if err != nil {
			return nil, nil, fmt.Errorf("%w: field %q does not open: %w", ErrNotReady, field.Name, err)
		}
		// A bound a later build declares holds for what is stored already.
		if !field.TooShort(value) {
			credentials[field.Name] = value
		}
	}
	if missing := declaration.Missing(credentials); len(missing) > 0 {
		return nil, nil, fmt.Errorf("%w: %s not stored", ErrNotReady, strings.Join(missing, ", "))
	}
	return provider, credentials, nil
}

// FieldUpdate changes one credential field.
type FieldUpdate struct {
	Name string
	Mode secretupdate.Mode
	// Value is read only when Mode is [secretupdate.Replace].
	Value string
}

// SaveParams replaces the provider and the enabled flag, and the fields it
// names.
type SaveParams struct {
	Provider string
	Enabled  bool
	// Fields left out are kept as they are stored, unless the provider
	// changes, which clears every field stored for the previous one.
	Fields []FieldUpdate
	// ExpectedRevision is the revision the save was derived from, 0 when
	// nothing was saved.
	ExpectedRevision int64
}

// Save writes p through q, which has to be a transaction's, and answers what
// is stored and, for the audit entry the caller files in the same transaction,
// which values changed. It changed nothing when changes is empty, and there is
// nothing to file. The row is locked first, so the credentials a save keeps
// are the ones its revision was compared against.
func Save(ctx context.Context, q *dbmodels.Queries, registry *mailevent.Registry, secrets SecretManager, owner Owner, p SaveParams) (saved Settings, changes string, err error) {
	provider, ok := registry.Lookup(strings.TrimSpace(p.Provider))
	if !ok {
		return Settings{}, "", &fielderr.Invalid{Field: FieldProvider, Err: errUnknownProvider}
	}
	if p.ExpectedRevision < 0 {
		return Settings{}, "", &fielderr.Invalid{Field: FieldExpectedRevision, Err: errNegativeRevision}
	}
	current, err := owner.lock(ctx, q)
	found := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Settings{}, "", fmt.Errorf("lock mail event config: %w", err)
	}
	if p.ExpectedRevision != current.revision {
		return Settings{}, "", ErrConflict
	}

	next, changed, err := apply(owner, provider.Declaration(), current, secrets, p)
	if err != nil {
		return Settings{}, "", err
	}
	if len(changed) == 0 {
		return current.settings(registry), "", nil
	}
	written, err := owner.write(ctx, q, next, found)
	// Two first saves both find nothing to lock; the primary key settles which
	// one wins.
	if !found && dberr.IsUniqueViolation(err) {
		return Settings{}, "", ErrConflict
	}
	if err != nil {
		return Settings{}, "", fmt.Errorf("write mail event config: %w", err)
	}
	return written.settings(registry), "fields: " + strings.Join(changed, ", "), nil
}

// apply resolves what the row ends up holding, and names what differs from the
// stored one, never with a value.
func apply(owner Owner, declaration mailevent.Declaration, current record, secrets SecretManager, p SaveParams) (record, []string, error) {
	next := record{provider: declaration.ID, enabled: p.Enabled, encrypted: map[string]string{}, hints: map[string]string{}}
	var changed []string
	if current.provider == declaration.ID {
		next.encrypted, next.hints = maps.Clone(current.encrypted), maps.Clone(current.hints)
	} else {
		changed = append(changed, "provider")
		for _, name := range slices.Sorted(maps.Keys(current.encrypted)) {
			changed = append(changed, current.provider+"."+name)
		}
	}
	if current.enabled != p.Enabled {
		changed = append(changed, "enabled")
	}

	seen := make(map[string]bool, len(p.Fields))
	for _, update := range p.Fields {
		field, ok := declaration.Field(update.Name)
		if !ok {
			return record{}, nil, &fielderr.Invalid{Field: FieldFields, Err: fmt.Errorf("%w: %q", errUnknownField, update.Name)}
		}
		if seen[field.Name] {
			return record{}, nil, &fielderr.Invalid{Field: FieldFields, Err: fmt.Errorf("%w: %q", errDuplicateField, field.Name)}
		}
		seen[field.Name] = true
		mode, err := secretupdate.Resolve(update.Mode, update.Value, ErrValueRequired)
		if err != nil {
			return record{}, nil, &fielderr.Invalid{Field: FieldFields, Err: fmt.Errorf("%s: %w", field.Name, err)}
		}
		value := strings.TrimSpace(update.Value)
		stored, binding := next.encrypted[field.Name], owner.binding(declaration.ID, field.Name)
		if mode == secretupdate.Replace {
			if field.TooShort(value) {
				return record{}, nil, &fielderr.Invalid{Field: FieldFields, Err: fmt.Errorf("%s: %w: it needs at least %d characters", field.Name, ErrValueTooShort, field.MinLength)}
			}
			if secrets == nil {
				return record{}, nil, ErrSecretManagerUnavailable
			}
			decrypter, _ := secrets.(secretupdate.Decrypter)
			mode = secretupdate.KeepIfSame(mode, value, stored, decrypter, binding)
		}
		switch {
		case mode == secretupdate.Replace:
			encrypted, err := secrets.EncryptString(binding, value)
			if err != nil {
				return record{}, nil, fmt.Errorf("encrypt mail event credential %q: %w", field.Name, err)
			}
			next.encrypted[field.Name] = encrypted
			next.hints[field.Name] = hint(field, value)
		case mode == secretupdate.Clear && stored != "":
			delete(next.encrypted, field.Name)
			delete(next.hints, field.Name)
		default:
			continue
		}
		changed = append(changed, declaration.ID+"."+field.Name)
	}
	if missing := declaration.Missing(next.encrypted); p.Enabled && len(missing) > 0 {
		return record{}, nil, &fielderr.Invalid{Field: FieldFields, Err: fmt.Errorf("%w: %s", ErrFieldsRequired, strings.Join(missing, ", "))}
	}
	return next, changed, nil
}

func hint(field mailevent.Field, value string) string {
	if field.Secret {
		return secrethint.Mask(value)
	}
	return value
}

func (o Owner) lock(ctx context.Context, q *dbmodels.Queries) (record, error) {
	if o.isPlatform() {
		return platformRecord(q.LockPlatformMailEventConfig(ctx))
	}
	return tenantRecord(q.LockTenantMailEventConfig(ctx, o.Tenant))
}

func (o Owner) write(ctx context.Context, q *dbmodels.Queries, next record, found bool) (record, error) {
	encrypted, err := json.Marshal(next.encrypted)
	if err != nil {
		return record{}, err
	}
	hints, err := json.Marshal(next.hints)
	if err != nil {
		return record{}, err
	}
	if o.isPlatform() {
		params := dbmodels.InsertPlatformMailEventConfigParams{
			Provider:             next.provider,
			Enabled:              next.enabled,
			CredentialsEncrypted: encrypted,
			CredentialHints:      hints,
		}
		if found {
			return platformRecord(q.UpdatePlatformMailEventConfig(ctx, dbmodels.UpdatePlatformMailEventConfigParams(params)))
		}
		return platformRecord(q.InsertPlatformMailEventConfig(ctx, params))
	}
	if found {
		return tenantRecord(q.UpdateTenantMailEventConfig(ctx, dbmodels.UpdateTenantMailEventConfigParams{
			TenantID:             o.Tenant,
			Provider:             next.provider,
			Enabled:              next.enabled,
			CredentialsEncrypted: encrypted,
			CredentialHints:      hints,
		}))
	}
	return tenantRecord(q.InsertTenantMailEventConfig(ctx, dbmodels.InsertTenantMailEventConfigParams{
		TenantID:             o.Tenant,
		Provider:             next.provider,
		Enabled:              next.enabled,
		CredentialsEncrypted: encrypted,
		CredentialHints:      hints,
	}))
}
