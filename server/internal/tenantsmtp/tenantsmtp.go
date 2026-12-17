// Package tenantsmtp saves a tenant's own SMTP settings, which the worker sends
// the tenant's mail with while its override is on. The tenant console's
// AdminEmailSettingsService is an adapter over it.
//
// A refusal of what the caller asked for is a [*fielderr.Invalid] naming the
// field at fault or [ErrConflict]. [emailsettings.ErrSecretManagerUnavailable]
// is a server started without the secret encryption keys, which no request can
// put right; any other error is the database's or the encryptor's.
package tenantsmtp

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

// The fields refused here beside those of [emailsettings.Validate].
const (
	FieldPasswordUpdateMode = "password_update_mode"
	FieldExpectedRevision   = "expected_revision"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("tenant email settings have changed since they were read")

	errNegativeRevision = errors.New("expected_revision must not be negative")
)

// Writer writes the settings. [Save] issues several statements over the row it
// locks, so it is handed the querier of a transaction.
type Writer interface {
	LockTenantSMTPConfig(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantSmtpConfig, error)
	InsertTenantSMTPConfig(ctx context.Context, arg dbmodels.InsertTenantSMTPConfigParams) (dbmodels.TenantSmtpConfig, error)
	UpdateTenantSMTPConfig(ctx context.Context, arg dbmodels.UpdateTenantSMTPConfigParams) (dbmodels.TenantSmtpConfig, error)
}

// SaveParams replaces the tenant's saved settings. Settings.Password is
// ignored: the password is PasswordMode applied to Password, over the saved
// one, which is kept only for the server it was saved for.
//
// While OverrideEnabled is off, a field of Settings left empty keeps its stored
// value: the console posts none of the fields when it turns the override off,
// and the settings are kept for when it is turned back on.
type SaveParams struct {
	TenantID        uuid.UUID
	OverrideEnabled bool
	Settings        emailsettings.SMTPSettings
	PasswordMode    secretupdate.Mode
	Password        string
	// ExpectedRevision is the revision Settings were read at, 0 when none were
	// saved. Nil saves over whatever is stored, for the previous release's
	// console, which reads no revision.
	ExpectedRevision *int64
}

// Validate refuses p without reading anything. Settings that keep stored
// values are checked only once the row they keep them from is read.
func (p SaveParams) Validate() error {
	if p.OverrideEnabled {
		settings := p.Settings
		settings.Password = ""
		if err := emailsettings.Validate(settings, false); err != nil {
			return err
		}
	}
	if p.ExpectedRevision != nil && *p.ExpectedRevision < 0 {
		return &fielderr.Invalid{Field: FieldExpectedRevision, Err: errNegativeRevision}
	}
	return nil
}

// Save writes p through q, which has to be a transaction's, and reports
// whether it wrote anything. The row is locked first, so the password a save
// keeps is the one its revision was compared against rather than one another
// session has since replaced. A save that changes no stored value, the
// password included, writes nothing, and the caller files nothing for it.
func Save(ctx context.Context, q Writer, encryptor emailsettings.SecretManager, p SaveParams) (dbmodels.TenantSmtpConfig, bool, error) {
	if err := p.Validate(); err != nil {
		return dbmodels.TenantSmtpConfig{}, false, err
	}
	current, err := q.LockTenantSMTPConfig(ctx, p.TenantID)
	found := true
	switch {
	case errors.Is(err, sql.ErrNoRows):
		found = false
		// Any revision but zero was read from a row that has since been
		// deleted, and creating one would resurrect values nobody confirmed.
		if p.ExpectedRevision != nil && *p.ExpectedRevision != 0 {
			return dbmodels.TenantSmtpConfig{}, false, ErrConflict
		}
	case err != nil:
		return dbmodels.TenantSmtpConfig{}, false, fmt.Errorf("lock tenant smtp config: %w", err)
	case p.ExpectedRevision != nil && *p.ExpectedRevision != current.Revision:
		return dbmodels.TenantSmtpConfig{}, false, ErrConflict
	}

	params, err := configParams(p, current, found, encryptor)
	if err != nil {
		return dbmodels.TenantSmtpConfig{}, false, err
	}
	if !found {
		inserted, err := q.InsertTenantSMTPConfig(ctx, insertParams(params))
		// Two first saves both find nothing to lock; the primary key settles
		// which one wins.
		if dberr.IsUniqueViolation(err) {
			return dbmodels.TenantSmtpConfig{}, false, ErrConflict
		}
		if err != nil {
			return dbmodels.TenantSmtpConfig{}, false, fmt.Errorf("insert tenant smtp config: %w", err)
		}
		return inserted, true, nil
	}
	if params == storedParams(current) {
		return current, false, nil
	}
	updated, err := q.UpdateTenantSMTPConfig(ctx, params)
	if err != nil {
		return dbmodels.TenantSmtpConfig{}, false, fmt.Errorf("update tenant smtp config: %w", err)
	}
	return updated, true, nil
}

// SavedServer names the server the password stored in config was saved for,
// and none when nothing is saved.
func SavedServer(config dbmodels.TenantSmtpConfig) emailsettings.SMTPSettings {
	return emailsettings.SMTPSettings{
		Host:       config.Host.String,
		Port:       config.Port.Int32,
		Username:   config.Username.String,
		Encryption: config.Encryption.String,
	}
}

// configParams resolves what the row ends up holding from the stored row,
// which is the zero row when found is false.
func configParams(p SaveParams, current dbmodels.TenantSmtpConfig, found bool, encryptor emailsettings.SecretManager) (dbmodels.UpdateTenantSMTPConfigParams, error) {
	settings := p.Settings
	settings.Password = ""
	if !p.OverrideEnabled && found {
		settings = keepStored(settings, current)
	}
	// The stored password is kept beside the settings the row ends up holding,
	// so it stays with the server it was saved for whether or not the override
	// is on: one kept beside another host while the override is off would be
	// sent there once it is turned on.
	encryptedPassword, hasPassword, err := emailsettings.EncryptUpdatedPassword(settings, SavedServer(current), current.PasswordEncrypted.String, p.PasswordMode, p.Password, encryptor, secretcrypto.ForTenant(p.TenantID, secretcrypto.PurposeTenantSMTPPassword))
	if err != nil {
		return dbmodels.UpdateTenantSMTPConfigParams{}, passwordError(err)
	}
	if p.OverrideEnabled {
		if err := requireCredentialsTogether(settings, hasPassword); err != nil {
			return dbmodels.UpdateTenantSMTPConfigParams{}, err
		}
	} else if emailsettings.HasAnyValue(settings, hasPassword) {
		if err := emailsettings.ValidateOptional(settings, hasPassword); err != nil {
			return dbmodels.UpdateTenantSMTPConfigParams{}, err
		}
	}
	normalized := emailsettings.Normalize(settings)
	return dbmodels.UpdateTenantSMTPConfigParams{
		TenantID:            p.TenantID,
		SmtpOverrideEnabled: p.OverrideEnabled,
		Host:                nullableString(normalized.Host),
		Port:                nullableInt32(normalized.Port),
		Username:            nullableString(normalized.Username),
		PasswordEncrypted:   nullableString(encryptedPassword),
		Encryption:          nullableString(normalized.Encryption),
		FromName:            nullableString(normalized.FromName),
		FromAddress:         nullableString(normalized.FromAddress),
		ReplyTo:             nullableString(normalized.ReplyTo),
	}, nil
}

// keepStored fills every field settings leave empty from the stored row.
func keepStored(settings emailsettings.SMTPSettings, config dbmodels.TenantSmtpConfig) emailsettings.SMTPSettings {
	fill := func(field *string, stored sql.NullString) {
		if strings.TrimSpace(*field) == "" && stored.Valid {
			*field = stored.String
		}
	}
	fill(&settings.Host, config.Host)
	if settings.Port == 0 && config.Port.Valid {
		settings.Port = config.Port.Int32
	}
	fill(&settings.Username, config.Username)
	fill(&settings.Encryption, config.Encryption)
	fill(&settings.FromName, config.FromName)
	fill(&settings.FromAddress, config.FromAddress)
	fill(&settings.ReplyTo, config.ReplyTo)
	return settings
}

// requireCredentialsTogether refuses an override whose username and the
// password the row ends up holding, given or kept, do not come as a pair: an
// empty username is a relay that takes no credentials, and the sender
// authenticates exactly when one is saved.
func requireCredentialsTogether(settings emailsettings.SMTPSettings, hasPassword bool) error {
	username := emailsettings.Normalize(settings).Username
	switch {
	case username == "" && hasPassword:
		return &fielderr.Invalid{Field: emailsettings.FieldUsername, Err: emailsettings.ErrPasswordWithoutUsername}
	case username != "" && !hasPassword:
		return &fielderr.Invalid{Field: emailsettings.FieldPassword, Err: emailsettings.ErrPasswordRequired}
	}
	return nil
}

// passwordError names the field behind a password the caller stated wrongly.
// A server without the encryption keys is passed on as it is, and a failure to
// encrypt is not the caller's to fix.
func passwordError(err error) error {
	switch {
	case fielderr.Field(err) != "":
		return err
	case errors.Is(err, secretupdate.ErrInvalidMode):
		return &fielderr.Invalid{Field: FieldPasswordUpdateMode, Err: err}
	case errors.Is(err, emailsettings.ErrPasswordRequired):
		return &fielderr.Invalid{Field: emailsettings.FieldPassword, Err: err}
	case errors.Is(err, emailsettings.ErrSecretManagerUnavailable):
		return err
	}
	return fmt.Errorf("encrypt tenant smtp password: %w", err)
}

func storedParams(config dbmodels.TenantSmtpConfig) dbmodels.UpdateTenantSMTPConfigParams {
	return dbmodels.UpdateTenantSMTPConfigParams{
		TenantID:            config.TenantID,
		SmtpOverrideEnabled: config.SmtpOverrideEnabled,
		Host:                config.Host,
		Port:                config.Port,
		Username:            config.Username,
		PasswordEncrypted:   config.PasswordEncrypted,
		Encryption:          config.Encryption,
		FromName:            config.FromName,
		FromAddress:         config.FromAddress,
		ReplyTo:             config.ReplyTo,
	}
}

func insertParams(p dbmodels.UpdateTenantSMTPConfigParams) dbmodels.InsertTenantSMTPConfigParams {
	return dbmodels.InsertTenantSMTPConfigParams{
		TenantID:            p.TenantID,
		SmtpOverrideEnabled: p.SmtpOverrideEnabled,
		Host:                p.Host,
		Port:                p.Port,
		Username:            p.Username,
		PasswordEncrypted:   p.PasswordEncrypted,
		Encryption:          p.Encryption,
		FromName:            p.FromName,
		FromAddress:         p.FromAddress,
		ReplyTo:             p.ReplyTo,
	}
}

func nullableInt32(value int32) sql.NullInt32 {
	if value == 0 {
		return sql.NullInt32{}
	}
	return sql.NullInt32{Int32: value, Valid: true}
}

func nullableString(value string) sql.NullString {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: trimmed, Valid: true}
}
