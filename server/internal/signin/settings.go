// Package signin signs readers in with Apple, Google, and Microsoft: the
// providers a tenant enables, the ID tokens they issue, and the Apple tokens
// the server keeps so that it can revoke them. The clients the Platform
// Console's operators sign in with are platformsignin's, which verifies their
// tokens with this package's [Verifier].
//
// The Sign in with Apple key leaves this package decrypted only through
// [Settings.LoadAppleCredentials], which the worker uses to exchange and
// revoke tokens. Reads for the consoles and the storefront return [Config].
package signin

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/x509"
	"database/sql"
	"encoding/pem"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secrethint"
	"github.com/publira/publira/server/internal/secretupdate"
)

// The values user_identities.provider takes, and platform_user_identities'
// except for Apple.
const (
	ProviderApple     = "apple"
	ProviderGoogle    = "google"
	ProviderMicrosoft = "microsoft"
)

// ActionSettingsUpdated is the audit action of a change to the settings.
const ActionSettingsUpdated = "tenant_sign_in_settings_updated"

var (
	ErrInvalidServicesID        = errors.New("services ID must be two or more dot-separated segments of letters, digits, and hyphens")
	ErrInvalidTeamID            = errors.New("team ID must be ten capital letters and digits")
	ErrInvalidKeyID             = errors.New("key ID must be ten capital letters and digits")
	ErrInvalidPrivateKey        = errors.New("private key must be a PKCS #8 P-256 key in PEM form")
	ErrAppleCredentialsRequired = errors.New("team ID, key ID, and private key are required when Apple sign-in is enabled")
	ErrInvalidGoogleClientID    = errors.New("client ID must end in .apps.googleusercontent.com")
	ErrGoogleClientRequired     = errors.New("a client ID is required when Google sign-in is enabled")
	ErrInvalidMicrosoftClientID = errors.New("application (client) ID must be a UUID")
	ErrMicrosoftClientRequired  = errors.New("an application (client) ID is required when Microsoft sign-in is enabled")
	ErrClientSecretRequired     = errors.New("client secret is required")
	// ErrInvalidClientSecretMode tells the Microsoft client secret's update
	// mode from the Apple key's, which fails with secretupdate.ErrInvalidMode.
	ErrInvalidClientSecretMode  = errors.New("invalid client secret update mode")
	ErrSecretManagerUnavailable = errors.New("secret manager is not configured")
	ErrPrivateKeyRequired       = errors.New("private key is required")
	ErrEncryptFailed            = errors.New("failed to encrypt a sign-in credential")
	ErrDecryptFailed            = errors.New("failed to decrypt a sign-in credential")
	ErrAppleNotConfigured       = errors.New("apple sign-in has no key to sign with")
)

var (
	servicesIDPattern = regexp.MustCompile(`^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`)
	appleIDPattern    = regexp.MustCompile(`^[A-Z0-9]{10}$`)
	// uuidPattern matches an ID of Microsoft's once it is in lower case.
	uuidPattern           = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	googleClientIDPattern = regexp.MustCompile(`^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$`)
)

// ValidGoogleClientID reports whether id has the form of a Google OAuth client
// ID.
func ValidGoogleClientID(id string) bool {
	return googleClientIDPattern.MatchString(id)
}

// NormalizeMicrosoftID answers an application or directory ID of Microsoft's in
// the lower case it is stored and compared in, and whether it is a UUID.
func NormalizeMicrosoftID(id string) (string, bool) {
	id = strings.ToLower(strings.TrimSpace(id))
	return id, uuidPattern.MatchString(id)
}

// SecretManager encrypts the Sign in with Apple key, the Microsoft client
// secret, and the refresh tokens.
type SecretManager interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// Querier is the persistence surface [Settings] uses. Its reads return
// ciphertext.
type Querier interface {
	GetTenantConfigByTenantID(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantConfig, error)
	GetTenantAppleSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantAppleSignInConfig, error)
	GetTenantGoogleSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantGoogleSignInConfig, error)
	GetTenantMicrosoftSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantMicrosoftSignInConfig, error)
	LockTenantAppleSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantAppleSignInConfig, error)
	LockTenantGoogleSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantGoogleSignInConfig, error)
	LockTenantMicrosoftSignInConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantMicrosoftSignInConfig, error)
	UpsertTenantAppleSignInConfig(ctx context.Context, arg dbmodels.UpsertTenantAppleSignInConfigParams) (dbmodels.TenantAppleSignInConfig, error)
	UpsertTenantGoogleSignInConfig(ctx context.Context, arg dbmodels.UpsertTenantGoogleSignInConfigParams) (dbmodels.TenantGoogleSignInConfig, error)
	UpsertTenantMicrosoftSignInConfig(ctx context.Context, arg dbmodels.UpsertTenantMicrosoftSignInConfigParams) (dbmodels.TenantMicrosoftSignInConfig, error)
}

// AppleConfig is the non-secret view of a tenant's Sign in with Apple
// settings. BundleIdentifier comes from the tenant's iOS app association.
type AppleConfig struct {
	Enabled              bool
	ServicesID           string
	TeamID               string
	KeyID                string
	PrivateKeyConfigured bool
	PrivateKeyHint       string
	BundleIdentifier     string
	Ready                bool
}

// Audiences are the client IDs an Apple ID token of the tenant is issued to.
func (c AppleConfig) Audiences() []string {
	return nonEmpty(c.ServicesID, c.BundleIdentifier)
}

// GoogleConfig is a tenant's Google sign-in settings, all of them public.
type GoogleConfig struct {
	Enabled     bool
	WebClientID string
	IOSClientID string
	Ready       bool
}

// Audiences are the client IDs a Google ID token of the tenant is issued to.
func (c GoogleConfig) Audiences() []string {
	return nonEmpty(c.WebClientID, c.IOSClientID)
}

// MicrosoftConfig is the non-secret view of a tenant's Microsoft sign-in
// settings.
type MicrosoftConfig struct {
	Enabled                bool
	ClientID               string
	ClientSecretConfigured bool
	ClientSecretHint       string
	Ready                  bool
}

// Audiences are the client IDs a Microsoft ID token of the tenant is issued to.
func (c MicrosoftConfig) Audiences() []string {
	return nonEmpty(c.ClientID)
}

// Config is how readers of a tenant sign in. It is safe to return from APIs
// and to log.
type Config struct {
	Apple     AppleConfig
	Google    GoogleConfig
	Microsoft MicrosoftConfig
}

type AppleUpdate struct {
	Enabled              bool
	ServicesID           string
	TeamID               string
	KeyID                string
	PrivateKey           string
	PrivateKeyUpdateMode secretupdate.Mode
}

type GoogleUpdate struct {
	Enabled     bool
	WebClientID string
	IOSClientID string
}

type MicrosoftUpdate struct {
	Enabled                bool
	ClientID               string
	ClientSecret           string
	ClientSecretUpdateMode secretupdate.Mode
}

type UpdateInput struct {
	Apple  AppleUpdate
	Google GoogleUpdate
	// Microsoft is nil in a save that says nothing about Microsoft, which
	// keeps what is stored.
	Microsoft *MicrosoftUpdate
}

// AppleCredentials sign the client secret Apple's token endpoints take. They
// are secret and are never logged or returned.
type AppleCredentials struct {
	TeamID     string
	KeyID      string
	PrivateKey string
}

// Settings reads and writes a tenant's sign-in settings.
type Settings struct {
	queries   Querier
	encryptor SecretManager
}

func NewSettings(queries Querier, encryptor SecretManager) *Settings {
	return &Settings{queries: queries, encryptor: encryptor}
}

// Get returns the non-secret view. A tenant that has saved nothing has every
// provider disabled.
func (s *Settings) Get(ctx context.Context, tenantID uuid.UUID) (Config, error) {
	rows, err := s.load(ctx, tenantID, false)
	if err != nil {
		return Config{}, err
	}
	return rows.config(), nil
}

// Update writes the providers and reports whether the save changed what was
// stored. Every field of input is written; a secret is kept, replaced, or
// cleared as its update mode says, and a replaced one is a change even when it
// is the one already stored, since what is stored is its new sealing.
//
// It is handed the querier of a transaction, whose rows it locks before
// comparing: a save found to change nothing writes nothing, and without the
// lock a concurrent save could change the rows between the comparison and the
// commit, so that the unchanged save would answer values no longer stored.
func (s *Settings) Update(ctx context.Context, tenantID uuid.UUID, input UpdateInput) (Config, bool, error) {
	rows, err := s.load(ctx, tenantID, true)
	if err != nil {
		return Config{}, false, err
	}
	appleParams, err := s.appleParams(tenantID, rows.apple, input.Apple)
	if err != nil {
		return Config{}, false, err
	}
	googleParams, err := googleParams(tenantID, input.Google)
	if err != nil {
		return Config{}, false, err
	}
	var microsoftParams dbmodels.UpsertTenantMicrosoftSignInConfigParams
	if input.Microsoft != nil {
		microsoftParams, err = s.microsoftParams(tenantID, rows.microsoft, *input.Microsoft)
		if err != nil {
			return Config{}, false, err
		}
	}
	if appleUnchanged(rows.apple, appleParams) && googleUnchanged(rows.google, googleParams) &&
		(input.Microsoft == nil || microsoftUnchanged(rows.microsoft, microsoftParams)) {
		return rows.config(), false, nil
	}
	rows.apple, err = s.queries.UpsertTenantAppleSignInConfig(ctx, appleParams)
	if err != nil {
		return Config{}, false, err
	}
	rows.google, err = s.queries.UpsertTenantGoogleSignInConfig(ctx, googleParams)
	if err != nil {
		return Config{}, false, err
	}
	if input.Microsoft != nil {
		rows.microsoft, err = s.queries.UpsertTenantMicrosoftSignInConfig(ctx, microsoftParams)
		if err != nil {
			return Config{}, false, err
		}
	}
	return rows.config(), true, nil
}

// appleUnchanged reports whether writing params would leave row, the zero row
// for a tenant that has saved nothing, as it is.
func appleUnchanged(row dbmodels.TenantAppleSignInConfig, params dbmodels.UpsertTenantAppleSignInConfigParams) bool {
	return row.Enabled == params.Enabled &&
		row.ServicesID == params.ServicesID &&
		row.TeamID == params.TeamID &&
		row.KeyID == params.KeyID &&
		row.PrivateKeyEncrypted == params.PrivateKeyEncrypted &&
		row.PrivateKeyHint == params.PrivateKeyHint
}

// googleUnchanged is appleUnchanged for the Google row.
func googleUnchanged(row dbmodels.TenantGoogleSignInConfig, params dbmodels.UpsertTenantGoogleSignInConfigParams) bool {
	return row.Enabled == params.Enabled &&
		row.WebClientID == params.WebClientID &&
		row.IosClientID == params.IosClientID
}

// microsoftUnchanged is appleUnchanged for the Microsoft row.
func microsoftUnchanged(row dbmodels.TenantMicrosoftSignInConfig, params dbmodels.UpsertTenantMicrosoftSignInConfigParams) bool {
	return row.Enabled == params.Enabled &&
		row.ClientID == params.ClientID &&
		row.ClientSecretEncrypted == params.ClientSecretEncrypted &&
		row.ClientSecretHint == params.ClientSecretHint
}

// LoadAppleCredentials decrypts the tenant's Sign in with Apple key. It does
// not ask whether Apple sign-in is enabled: a tenant that switched it off
// still owes Apple the revocation of the tokens it holds.
func (s *Settings) LoadAppleCredentials(ctx context.Context, tenantID uuid.UUID) (AppleCredentials, error) {
	row, err := s.queries.GetTenantAppleSignInConfig(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return AppleCredentials{}, ErrAppleNotConfigured
	}
	if err != nil {
		return AppleCredentials{}, err
	}
	if !row.TeamID.Valid || !row.KeyID.Valid || !row.PrivateKeyEncrypted.Valid {
		return AppleCredentials{}, ErrAppleNotConfigured
	}
	privateKey, err := Open(s.encryptor, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleSignInPrivateKey), row.PrivateKeyEncrypted.String)
	if err != nil {
		return AppleCredentials{}, err
	}
	return AppleCredentials{TeamID: row.TeamID.String, KeyID: row.KeyID.String, PrivateKey: privateKey}, nil
}

// Seal encrypts a credential, such as a refresh token, for storage as b.
func Seal(mgr SecretManager, b secretcrypto.Binding, plaintext string) (string, error) {
	if mgr == nil {
		return "", ErrSecretManagerUnavailable
	}
	encrypted, err := mgr.EncryptString(b, plaintext)
	if err != nil || !secretcrypto.IsEncryptedEnvelope(encrypted) {
		return "", ErrEncryptFailed
	}
	return encrypted, nil
}

// Open decrypts a credential [Seal] encrypted for b.
func Open(mgr SecretManager, b secretcrypto.Binding, sealed string) (string, error) {
	if mgr == nil {
		return "", ErrSecretManagerUnavailable
	}
	if !secretcrypto.IsEncryptedEnvelope(sealed) {
		return "", ErrDecryptFailed
	}
	plaintext, err := mgr.DecryptString(b, sealed)
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrDecryptFailed, err)
	}
	if strings.TrimSpace(plaintext) == "" {
		return "", ErrDecryptFailed
	}
	return plaintext, nil
}

func (s *Settings) appleParams(tenantID uuid.UUID, existing dbmodels.TenantAppleSignInConfig, update AppleUpdate) (dbmodels.UpsertTenantAppleSignInConfigParams, error) {
	servicesID := strings.TrimSpace(update.ServicesID)
	if servicesID != "" && !servicesIDPattern.MatchString(servicesID) {
		return dbmodels.UpsertTenantAppleSignInConfigParams{}, ErrInvalidServicesID
	}
	teamID := strings.ToUpper(strings.TrimSpace(update.TeamID))
	if teamID != "" && !appleIDPattern.MatchString(teamID) {
		return dbmodels.UpsertTenantAppleSignInConfigParams{}, ErrInvalidTeamID
	}
	keyID := strings.ToUpper(strings.TrimSpace(update.KeyID))
	if keyID != "" && !appleIDPattern.MatchString(keyID) {
		return dbmodels.UpsertTenantAppleSignInConfigParams{}, ErrInvalidKeyID
	}

	encrypted, hint := existing.PrivateKeyEncrypted.String, existing.PrivateKeyHint.String
	mode, err := secretupdate.Resolve(update.PrivateKeyUpdateMode, update.PrivateKey, ErrPrivateKeyRequired)
	if err != nil {
		return dbmodels.UpsertTenantAppleSignInConfigParams{}, err
	}
	switch mode {
	case secretupdate.Replace:
		if _, err := ParsePrivateKey(update.PrivateKey); err != nil {
			return dbmodels.UpsertTenantAppleSignInConfigParams{}, err
		}
		encrypted, err = Seal(s.encryptor, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeAppleSignInPrivateKey), strings.TrimSpace(update.PrivateKey))
		if err != nil {
			return dbmodels.UpsertTenantAppleSignInConfigParams{}, err
		}
		hint = secrethint.PrivateKey(update.PrivateKey)
	case secretupdate.Clear:
		encrypted, hint = "", ""
	}
	if update.Enabled && (teamID == "" || keyID == "" || encrypted == "") {
		return dbmodels.UpsertTenantAppleSignInConfigParams{}, ErrAppleCredentialsRequired
	}
	return dbmodels.UpsertTenantAppleSignInConfigParams{
		TenantID:            tenantID,
		Enabled:             update.Enabled,
		ServicesID:          nullable(servicesID),
		TeamID:              nullable(teamID),
		KeyID:               nullable(keyID),
		PrivateKeyEncrypted: nullable(encrypted),
		PrivateKeyHint:      nullable(hint),
	}, nil
}

func googleParams(tenantID uuid.UUID, update GoogleUpdate) (dbmodels.UpsertTenantGoogleSignInConfigParams, error) {
	webClientID := strings.TrimSpace(update.WebClientID)
	iosClientID := strings.TrimSpace(update.IOSClientID)
	for _, id := range []string{webClientID, iosClientID} {
		if id != "" && !ValidGoogleClientID(id) {
			return dbmodels.UpsertTenantGoogleSignInConfigParams{}, ErrInvalidGoogleClientID
		}
	}
	if update.Enabled && webClientID == "" && iosClientID == "" {
		return dbmodels.UpsertTenantGoogleSignInConfigParams{}, ErrGoogleClientRequired
	}
	return dbmodels.UpsertTenantGoogleSignInConfigParams{
		TenantID:    tenantID,
		Enabled:     update.Enabled,
		WebClientID: nullable(webClientID),
		IosClientID: nullable(iosClientID),
	}, nil
}

func (s *Settings) microsoftParams(tenantID uuid.UUID, existing dbmodels.TenantMicrosoftSignInConfig, update MicrosoftUpdate) (dbmodels.UpsertTenantMicrosoftSignInConfigParams, error) {
	clientID, ok := NormalizeMicrosoftID(update.ClientID)
	if clientID != "" && !ok {
		return dbmodels.UpsertTenantMicrosoftSignInConfigParams{}, ErrInvalidMicrosoftClientID
	}
	if update.Enabled && clientID == "" {
		return dbmodels.UpsertTenantMicrosoftSignInConfigParams{}, ErrMicrosoftClientRequired
	}

	encrypted, hint := existing.ClientSecretEncrypted.String, existing.ClientSecretHint.String
	mode, err := secretupdate.Resolve(update.ClientSecretUpdateMode, update.ClientSecret, ErrClientSecretRequired)
	if errors.Is(err, secretupdate.ErrInvalidMode) {
		return dbmodels.UpsertTenantMicrosoftSignInConfigParams{}, ErrInvalidClientSecretMode
	}
	if err != nil {
		return dbmodels.UpsertTenantMicrosoftSignInConfigParams{}, err
	}
	switch mode {
	case secretupdate.Replace:
		secret := strings.TrimSpace(update.ClientSecret)
		encrypted, err = Seal(s.encryptor, secretcrypto.ForTenant(tenantID, secretcrypto.PurposeMicrosoftSignInClientSecret), secret)
		if err != nil {
			return dbmodels.UpsertTenantMicrosoftSignInConfigParams{}, err
		}
		hint = secrethint.Mask(secret)
	case secretupdate.Clear:
		encrypted, hint = "", ""
	}
	return dbmodels.UpsertTenantMicrosoftSignInConfigParams{
		TenantID:              tenantID,
		Enabled:               update.Enabled,
		ClientID:              nullable(clientID),
		ClientSecretEncrypted: nullable(encrypted),
		ClientSecretHint:      nullable(hint),
	}, nil
}

type settingsRows struct {
	bundleIdentifier string
	apple            dbmodels.TenantAppleSignInConfig
	google           dbmodels.TenantGoogleSignInConfig
	microsoft        dbmodels.TenantMicrosoftSignInConfig
}

func (r settingsRows) config() Config {
	return Config{
		Apple:     appleConfigFromRow(r.apple, r.bundleIdentifier),
		Google:    googleConfigFromRow(r.google),
		Microsoft: microsoftConfigFromRow(r.microsoft),
	}
}

// load reads the provider rows, locked when lock is set. A tenant with no row
// has nothing to lock, and its first save inserts the rows, which the upserts
// do safely on their own.
func (s *Settings) load(ctx context.Context, tenantID uuid.UUID, lock bool) (settingsRows, error) {
	getApple, getGoogle, getMicrosoft := s.queries.GetTenantAppleSignInConfig, s.queries.GetTenantGoogleSignInConfig, s.queries.GetTenantMicrosoftSignInConfig
	if lock {
		getApple, getGoogle, getMicrosoft = s.queries.LockTenantAppleSignInConfig, s.queries.LockTenantGoogleSignInConfig, s.queries.LockTenantMicrosoftSignInConfig
	}
	var rows settingsRows
	config, err := s.queries.GetTenantConfigByTenantID(ctx, tenantID)
	switch {
	case err == nil:
		rows.bundleIdentifier = config.IosBundleIdentifier.String
	case !errors.Is(err, sql.ErrNoRows):
		return settingsRows{}, err
	}
	rows.apple, err = getApple(ctx, tenantID)
	switch {
	case lock && errors.Is(err, sql.ErrNoRows):
		// Update never writes another row without the Apple row, so a tenant
		// without it has none of them. Reading them anyway could see what a
		// concurrent first save committed after the Apple row was found
		// missing, and compare against a mix of the two saves.
		return rows, nil
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		return settingsRows{}, err
	}
	rows.google, err = getGoogle(ctx, tenantID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return settingsRows{}, err
	}
	rows.microsoft, err = getMicrosoft(ctx, tenantID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return settingsRows{}, err
	}
	return rows, nil
}

func appleConfigFromRow(row dbmodels.TenantAppleSignInConfig, bundleIdentifier string) AppleConfig {
	cfg := AppleConfig{
		Enabled:              row.Enabled,
		ServicesID:           row.ServicesID.String,
		TeamID:               row.TeamID.String,
		KeyID:                row.KeyID.String,
		PrivateKeyConfigured: row.PrivateKeyEncrypted.Valid,
		PrivateKeyHint:       row.PrivateKeyHint.String,
		BundleIdentifier:     bundleIdentifier,
	}
	cfg.Ready = cfg.Enabled && cfg.PrivateKeyConfigured && len(cfg.Audiences()) > 0
	return cfg
}

func googleConfigFromRow(row dbmodels.TenantGoogleSignInConfig) GoogleConfig {
	cfg := GoogleConfig{
		Enabled:     row.Enabled,
		WebClientID: row.WebClientID.String,
		IOSClientID: row.IosClientID.String,
	}
	cfg.Ready = cfg.Enabled && len(cfg.Audiences()) > 0
	return cfg
}

func microsoftConfigFromRow(row dbmodels.TenantMicrosoftSignInConfig) MicrosoftConfig {
	cfg := MicrosoftConfig{
		Enabled:                row.Enabled,
		ClientID:               row.ClientID.String,
		ClientSecretConfigured: row.ClientSecretEncrypted.Valid,
		ClientSecretHint:       row.ClientSecretHint.String,
	}
	cfg.Ready = cfg.Enabled && len(cfg.Audiences()) > 0
	return cfg
}

// ParsePrivateKey reads what the Apple Developer account issues for Sign in
// with Apple: an EC key on P-256 in a PKCS #8 "PRIVATE KEY" block.
func ParsePrivateKey(value string) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(value)))
	if block == nil || block.Type != "PRIVATE KEY" {
		return nil, ErrInvalidPrivateKey
	}
	key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, ErrInvalidPrivateKey
	}
	ecKey, ok := key.(*ecdsa.PrivateKey)
	if !ok || ecKey.Curve != elliptic.P256() {
		return nil, ErrInvalidPrivateKey
	}
	return ecKey, nil
}

func nullable(value string) sql.NullString {
	return sql.NullString{String: value, Valid: value != ""}
}

func nonEmpty(values ...string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value != "" {
			out = append(out, value)
		}
	}
	return out
}
