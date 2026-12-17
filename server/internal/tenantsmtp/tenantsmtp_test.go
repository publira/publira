package tenantsmtp

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

// emptyWriter holds no saved settings and fails the test on any write.
type emptyWriter struct{ t *testing.T }

func (w emptyWriter) LockTenantSMTPConfig(context.Context, uuid.UUID) (dbmodels.TenantSmtpConfig, error) {
	return dbmodels.TenantSmtpConfig{}, sql.ErrNoRows
}

func (w emptyWriter) InsertTenantSMTPConfig(context.Context, dbmodels.InsertTenantSMTPConfigParams) (dbmodels.TenantSmtpConfig, error) {
	w.t.Fatal("InsertTenantSMTPConfig called")
	return dbmodels.TenantSmtpConfig{}, nil
}

func (w emptyWriter) UpdateTenantSMTPConfig(context.Context, dbmodels.UpdateTenantSMTPConfigParams) (dbmodels.TenantSmtpConfig, error) {
	w.t.Fatal("UpdateTenantSMTPConfig called")
	return dbmodels.TenantSmtpConfig{}, nil
}

type failingEncryptor struct{ err error }

func (e failingEncryptor) EncryptString(secretcrypto.Binding, string) (string, error) {
	return "", e.err
}

func (e failingEncryptor) DecryptString(secretcrypto.Binding, string) (string, error) {
	return "", e.err
}

func overrideWithPassword() SaveParams {
	return SaveParams{
		TenantID:        uuid.Must(uuid.NewV7()),
		OverrideEnabled: true,
		Settings: emailsettings.SMTPSettings{
			Host:        "relay.tenant.example.com",
			Port:        587,
			Username:    "mailer",
			Encryption:  "starttls",
			FromAddress: "mail@tenant.example.com",
		},
		PasswordMode: secretupdate.Replace,
		Password:     "mailer-password",
	}
}

// A password the encryptor fails to seal is the server's failure, not a
// refusal of what the caller sent, and a server without the encryption keys is
// told apart from both.
func TestSaveClassifiesWhatKeepsAPasswordFromBeingSealed(t *testing.T) {
	t.Parallel()

	sealErr := errors.New("seal failed")
	_, _, err := Save(context.Background(), emptyWriter{t}, failingEncryptor{err: sealErr}, overrideWithPassword())
	if !errors.Is(err, sealErr) || fielderr.Field(err) != "" || errors.Is(err, emailsettings.ErrSecretManagerUnavailable) {
		t.Fatalf("Save with a failing encryptor = %v, want %v naming no field", err, sealErr)
	}

	_, _, err = Save(context.Background(), emptyWriter{t}, nil, overrideWithPassword())
	if !errors.Is(err, emailsettings.ErrSecretManagerUnavailable) || fielderr.Field(err) != "" {
		t.Fatalf("Save without an encryptor = %v, want %v naming no field", err, emailsettings.ErrSecretManagerUnavailable)
	}

	params := overrideWithPassword()
	params.PasswordMode = secretupdate.Mode(99)
	if _, _, err := Save(context.Background(), emptyWriter{t}, nil, params); fielderr.Field(err) != FieldPasswordUpdateMode {
		t.Fatalf("Save with an unknown mode = %v, want a refusal on %s", err, FieldPasswordUpdateMode)
	}

	params = overrideWithPassword()
	params.Password = " "
	if _, _, err := Save(context.Background(), emptyWriter{t}, nil, params); fielderr.Field(err) != emailsettings.FieldPassword {
		t.Fatalf("Save with a blank replacement = %v, want a refusal on %s", err, emailsettings.FieldPassword)
	}
}

// A revision other than zero names a row that has since been deleted.
func TestSaveRefusesARevisionOfARowThatIsGone(t *testing.T) {
	t.Parallel()

	params := overrideWithPassword()
	revision := int64(3)
	params.ExpectedRevision = &revision
	if _, _, err := Save(context.Background(), emptyWriter{t}, nil, params); !errors.Is(err, ErrConflict) {
		t.Fatalf("Save = %v, want %v", err, ErrConflict)
	}
}
