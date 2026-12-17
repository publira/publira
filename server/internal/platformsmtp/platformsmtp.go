// Package platformsmtp saves the SMTP settings the worker sends the platform's
// mail with, and sends a test message through them. The platform API's
// PlatformEmailSettingsService and publiractl smtp are adapters over it.
//
// A refusal of what the caller asked for is a [*fielderr.Invalid] naming the
// field at fault, [ErrConflict], [ErrNotSaved], or a [*TestFailure].
// [emailsettings.ErrSecretManagerUnavailable] is a server started without the
// secret encryption keys, which no request can put right; any other error is
// the database's or the encryptor's.
package platformsmtp

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

// The fields refused here beside those of [emailsettings.Validate].
const (
	FieldPasswordUpdateMode = "password_update_mode"
	FieldExpectedRevision   = "expected_revision"
	FieldRecipientType      = "recipient_type"
	FieldRecipientEmail     = "recipient_email"
)

var (
	// ErrConflict refuses a save based on a revision the stored row has moved
	// past.
	ErrConflict = errors.New("platform email settings have changed since they were read")
	// ErrNotSaved is what a test of the saved settings finds when there are
	// none.
	ErrNotSaved = errors.New("platform SMTP settings are not saved")

	errNegativeRevision = errors.New("expected_revision must not be negative")
)

// Querier reads the saved settings.
type Querier interface {
	GetPlatformSMTPConfig(ctx context.Context) (dbmodels.PlatformSmtpConfig, error)
}

// Get reads the saved settings, reporting false when there are none.
func Get(ctx context.Context, q Querier) (dbmodels.PlatformSmtpConfig, bool, error) {
	config, err := q.GetPlatformSMTPConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformSmtpConfig{}, false, nil
	}
	if err != nil {
		return dbmodels.PlatformSmtpConfig{}, false, fmt.Errorf("get platform smtp config: %w", err)
	}
	return config, true, nil
}

// HasPassword reports whether config stores a password.
func HasPassword(config dbmodels.PlatformSmtpConfig) bool {
	return strings.TrimSpace(config.PasswordEncrypted) != ""
}

// settingsOf is config with password in place of its ciphertext.
func settingsOf(config dbmodels.PlatformSmtpConfig, password string) emailsettings.SMTPSettings {
	settings := emailsettings.SMTPSettings{
		Host:        config.Host,
		Port:        config.Port,
		Username:    config.Username,
		Password:    password,
		Encryption:  config.Encryption,
		FromAddress: config.FromAddress,
	}
	if config.ReplyTo.Valid {
		settings.ReplyTo = config.ReplyTo.String
	}
	return settings
}

// SaveParams replaces the saved settings. Settings.Password is ignored: the
// password is PasswordMode applied to Password, over the saved one, which is
// kept only for the server it was saved for.
type SaveParams struct {
	Settings     emailsettings.SMTPSettings
	PasswordMode secretupdate.Mode
	Password     string
	// ExpectedRevision is the revision Settings were read at, 0 when none were
	// saved. Nil saves over whatever is stored, for a caller that read nothing.
	ExpectedRevision *int64
}

// Validate refuses p without reading anything. A password kept from the stored
// row is checked against the username only once that row is read.
func (p SaveParams) Validate() error {
	settings := p.Settings
	settings.Password = ""
	if p.PasswordMode == secretupdate.Replace {
		settings.Password = p.Password
	}
	if err := emailsettings.Validate(settings, false); err != nil {
		return err
	}
	if p.ExpectedRevision != nil && *p.ExpectedRevision < 0 {
		return &fielderr.Invalid{Field: FieldExpectedRevision, Err: errNegativeRevision}
	}
	return nil
}

// Save writes p in one transaction on db, with its entry filed under actor.
// The row is locked first, so the password a save keeps is the one its
// revision was compared against rather than one another session has since
// replaced. A save that changes no stored value, the password included,
// writes nothing and files nothing.
func Save(
	ctx context.Context,
	db *sql.DB,
	logger *slog.Logger,
	encryptor emailsettings.SecretManager,
	actor auditlog.PlatformActor,
	p SaveParams,
) (dbmodels.PlatformSmtpConfig, error) {
	if err := p.Validate(); err != nil {
		return dbmodels.PlatformSmtpConfig{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return dbmodels.PlatformSmtpConfig{}, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck

	q := dbmodels.New(tx)
	saved, changed, err := write(ctx, q, encryptor, p)
	if err != nil || !changed {
		return saved, err
	}
	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		Action:     "platform_email_settings_updated",
		TargetType: "smtp_config",
		TargetID:   "platform",
		Outcome:    auditlog.OutcomeSuccess,
	})); err != nil {
		return dbmodels.PlatformSmtpConfig{}, fmt.Errorf("audit platform_email_settings_updated: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.PlatformSmtpConfig{}, fmt.Errorf("commit: %w", err)
	}
	return saved, nil
}

func write(ctx context.Context, q *dbmodels.Queries, encryptor emailsettings.SecretManager, p SaveParams) (dbmodels.PlatformSmtpConfig, bool, error) {
	current, err := q.LockPlatformSMTPConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		// Any revision but zero was read from a row that has since been
		// deleted, and creating one would resurrect values nobody confirmed.
		if p.ExpectedRevision != nil && *p.ExpectedRevision != 0 {
			return dbmodels.PlatformSmtpConfig{}, false, ErrConflict
		}
		params, err := configParams(p, dbmodels.PlatformSmtpConfig{}, encryptor)
		if err != nil {
			return dbmodels.PlatformSmtpConfig{}, false, err
		}
		inserted, err := q.InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams(params))
		// Two first saves both find nothing to lock; the primary key settles
		// which one wins.
		if dberr.IsUniqueViolation(err) {
			return dbmodels.PlatformSmtpConfig{}, false, ErrConflict
		}
		if err != nil {
			return dbmodels.PlatformSmtpConfig{}, false, fmt.Errorf("insert platform smtp config: %w", err)
		}
		return inserted, true, nil
	}
	if err != nil {
		return dbmodels.PlatformSmtpConfig{}, false, fmt.Errorf("lock platform smtp config: %w", err)
	}
	if p.ExpectedRevision != nil && *p.ExpectedRevision != current.Revision {
		return dbmodels.PlatformSmtpConfig{}, false, ErrConflict
	}
	params, err := configParams(p, current, encryptor)
	if err != nil {
		return dbmodels.PlatformSmtpConfig{}, false, err
	}
	if params == storedParams(current) {
		return current, false, nil
	}
	updated, err := q.UpdatePlatformSMTPConfig(ctx, params)
	if err != nil {
		return dbmodels.PlatformSmtpConfig{}, false, fmt.Errorf("update platform smtp config: %w", err)
	}
	return updated, true, nil
}

func storedParams(config dbmodels.PlatformSmtpConfig) dbmodels.UpdatePlatformSMTPConfigParams {
	return dbmodels.UpdatePlatformSMTPConfigParams{
		Host:              config.Host,
		Port:              config.Port,
		Username:          config.Username,
		PasswordEncrypted: config.PasswordEncrypted,
		Encryption:        config.Encryption,
		FromAddress:       config.FromAddress,
		ReplyTo:           config.ReplyTo,
	}
}

// configParams resolves the password the row ends up holding from the stored
// row, which is the zero row when nothing is saved yet. The stored password is
// kept only for the server it was saved for.
func configParams(p SaveParams, current dbmodels.PlatformSmtpConfig, encryptor emailsettings.SecretManager) (dbmodels.UpdatePlatformSMTPConfigParams, error) {
	encryptedPassword, hasPassword, err := emailsettings.EncryptUpdatedPassword(p.Settings, settingsOf(current, ""), current.PasswordEncrypted, p.PasswordMode, p.Password, encryptor, secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword))
	if err != nil {
		return dbmodels.UpdatePlatformSMTPConfigParams{}, passwordError(err)
	}
	settings := emailsettings.Normalize(p.Settings)
	switch {
	case settings.Username == "" && hasPassword:
		return dbmodels.UpdatePlatformSMTPConfigParams{}, &fielderr.Invalid{Field: emailsettings.FieldUsername, Err: emailsettings.ErrPasswordWithoutUsername}
	case settings.Username != "" && !hasPassword:
		return dbmodels.UpdatePlatformSMTPConfigParams{}, passwordError(emailsettings.ErrPasswordRequired)
	}
	return dbmodels.UpdatePlatformSMTPConfigParams{
		Host:              settings.Host,
		Port:              settings.Port,
		Username:          settings.Username,
		PasswordEncrypted: encryptedPassword,
		Encryption:        settings.Encryption,
		FromAddress:       settings.FromAddress,
		ReplyTo:           sql.NullString{String: settings.ReplyTo, Valid: settings.ReplyTo != ""},
	}, nil
}

// passwordError names the field behind a password the caller stated wrongly.
// A server without the encryption keys is passed on as it is, and a failure to
// encrypt or decrypt is not the caller's to fix.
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
	return fmt.Errorf("resolve platform smtp password: %w", err)
}

// TestFailure is a test message the SMTP server did not take. Reason
// classifies it as [internalsmtp.TestFailureReason] does.
type TestFailure struct {
	Reason string
	Err    error
}

func (e *TestFailure) Error() string {
	return fmt.Sprintf("the test message was not sent (%s): %v", e.Reason, e.Err)
}

func (e *TestFailure) Unwrap() error { return e.Err }

// TestParams sends the test message through settings that may not be saved.
// The password is PasswordMode applied to Password, over the saved one, which
// is sent only to the server it was saved for.
type TestParams struct {
	Settings       emailsettings.SMTPSettings
	PasswordMode   secretupdate.Mode
	Password       string
	RecipientType  int32
	RecipientEmail string
	// SelfEmail is where [emailsettings.TestRecipientTypeSelf] sends.
	SelfEmail string
}

// Tester sends the test message and files an entry for every attempt.
type Tester struct {
	Encryptor emailsettings.SecretManager
	SMTP      internalsmtp.Tester
	Recorder  auditlog.Recorder
}

// Send sends the test message through p's settings and answers where it went.
func (t Tester) Send(ctx context.Context, q Querier, actor auditlog.PlatformActor, p TestParams) (string, error) {
	saved, _, err := Get(ctx, q)
	if err != nil {
		return "", err
	}
	password, err := emailsettings.ResolvePasswordForTest(p.Settings, settingsOf(saved, ""), saved.PasswordEncrypted, p.PasswordMode, p.Password, t.Encryptor, secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword))
	if err != nil {
		return "", passwordError(err)
	}
	settings := p.Settings
	settings.Password = password
	if err := emailsettings.Validate(settings, true); err != nil {
		return "", err
	}
	recipient, err := emailsettings.ResolveRecipient(p.RecipientType, p.RecipientEmail, p.SelfEmail)
	if err != nil {
		field := FieldRecipientType
		if p.RecipientType == emailsettings.TestRecipientTypeCustom {
			field = FieldRecipientEmail
		}
		return "", &fielderr.Invalid{Field: field, Err: err}
	}
	return recipient, t.send(ctx, actor, settings, recipient)
}

// SendSaved sends the test message through the saved settings, as the worker
// would send its next mail, to recipient.
func (t Tester) SendSaved(ctx context.Context, q Querier, actor auditlog.PlatformActor, recipient string) error {
	saved, found, err := Get(ctx, q)
	if err != nil {
		return err
	}
	if !found {
		return ErrNotSaved
	}
	recipient, err = emailsettings.ResolveRecipient(emailsettings.TestRecipientTypeCustom, recipient, "")
	if err != nil {
		return &fielderr.Invalid{Field: FieldRecipientEmail, Err: err}
	}
	password, err := emailsettings.DecryptPassword(saved.PasswordEncrypted, t.Encryptor, secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword))
	if err != nil {
		return passwordError(err)
	}
	settings := settingsOf(saved, password)
	if err := emailsettings.Validate(settings, true); err != nil {
		return err
	}
	return t.send(ctx, actor, settings, recipient)
}

func (t Tester) send(ctx context.Context, actor auditlog.PlatformActor, settings emailsettings.SMTPSettings, recipient string) error {
	settings.Platform = true
	entry := auditlog.PlatformEntry{
		Action:     "platform_smtp_test_email_sent",
		TargetType: "smtp_config",
		TargetID:   "platform",
		Outcome:    auditlog.OutcomeSuccess,
	}
	if err := t.SMTP.SendTestEmail(ctx, settings, recipient); err != nil {
		failure := &TestFailure{Reason: internalsmtp.TestFailureReason(err), Err: err}
		entry.Outcome, entry.Reason = auditlog.OutcomeFailure, failure.Reason
		t.Recorder.RecordPlatform(ctx, actor.Entry(entry))
		return failure
	}
	t.Recorder.RecordPlatform(ctx, actor.Entry(entry))
	return nil
}
