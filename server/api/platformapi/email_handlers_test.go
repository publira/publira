package platformapi

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"net/textproto"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

type smtpTesterStub struct {
	settings  emailsettings.SMTPSettings
	recipient string
	err       error
}

func (s *smtpTesterStub) SendTestEmail(_ context.Context, settings emailsettings.SMTPSettings, recipient string) error {
	s.settings = settings
	s.recipient = recipient
	return s.err
}

func newTestEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{1}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

func platformSMTPColumns() []string {
	return []string{"singleton", "host", "port", "username", "password_encrypted", "encryption", "from_address", "reply_to", "created_at", "updated_at", "revision"}
}

func newEmailSettingsActorContext() context.Context {
	return context.WithValue(context.Background(), platformActorContextKey{}, platformActor{
		UserID: uuid.Must(uuid.NewV7()),
		Role:   "platform_operator",
		Email:  "platform@example.com",
	})
}

// emailUpdateRequest keeps the stored password, which is the save a form that
// was opened before another session's password change would send.
func emailUpdateRequest(revision int64) *publirasplatformv1.UpdatePlatformEmailSettingsRequest {
	return &publirasplatformv1.UpdatePlatformEmailSettingsRequest{
		Host:               "smtp.example.com",
		Port:               587,
		Username:           "mailer",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		Encryption:         "starttls",
		FromAddress:        "no-reply@example.com",
		ReplyTo:            "reply@example.com",
		ExpectedRevision:   revision,
	}
}

func TestGetPlatformEmailSettingsDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).
		WillReturnError(errors.New(`pq: relation "platform_smtp_configs" does not exist`))

	_, err := server.GetPlatformEmailSettings(context.Background(), &publirasplatformv1.GetPlatformEmailSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetPlatformEmailSettings code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformEmailSettingsKeepsExistingPassword(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	now := time.Now()
	existingEncrypted, err := server.encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "existing-secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", existingEncrypted, "starttls", "old@example.com", "reply-old@example.com", now, now, 3))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSMTPConfig)).
		WithArgs("smtp.example.com", int32(587), "mailer", existingEncrypted, "starttls", "no-reply@example.com", sql.NullString{String: "reply@example.com", Valid: true}).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", existingEncrypted, "starttls", "no-reply@example.com", "reply@example.com", now, now, 4))
	expectOperatorAuditLogInsert(mock, "platform_email_settings_updated", "smtp_config", "platform")
	mock.ExpectCommit()

	resp, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), emailUpdateRequest(3))
	if err != nil {
		t.Fatalf("UpdatePlatformEmailSettings: %v", err)
	}
	if !resp.Settings.HasPassword {
		t.Fatal("settings.has_password = false, want true")
	}
	if resp.Settings.ReplyTo != "reply@example.com" {
		t.Fatalf("settings.reply_to = %q, want reply@example.com", resp.Settings.ReplyTo)
	}
	if resp.Settings.Revision != 4 {
		t.Fatalf("settings.revision = %d, want 4", resp.Settings.Revision)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformEmailSettingsRejectsAStaleRevision(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", "enc:v1:k1:nonce:replaced", "starttls", "no-reply@example.com", "reply@example.com", now, now, 4))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), emailUpdateRequest(3))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	// No update and no audit entry: the conflict is refused before anything is
	// written.
	assertOperatorHandlerExpectations(t, mock)
}

// Revision zero states that no settings row is expected yet, which is the only
// way one gets created here.
func TestUpdatePlatformEmailSettingsCreatesTheRowForRevisionZero(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertPlatformSMTPConfig)).
		WithArgs("smtp.example.com", int32(587), "mailer", sqlmock.AnyArg(), "starttls", "no-reply@example.com", sql.NullString{String: "reply@example.com", Valid: true}).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", "enc:v1:k1:nonce:ciphertext", "starttls", "no-reply@example.com", "reply@example.com", now, now, 1))
	expectOperatorAuditLogInsert(mock, "platform_email_settings_updated", "smtp_config", "platform")
	mock.ExpectCommit()

	req := emailUpdateRequest(0)
	req.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	req.Password = "new-secret"
	resp, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
	if err != nil {
		t.Fatalf("UpdatePlatformEmailSettings: %v", err)
	}
	if resp.Settings.Revision != 1 {
		t.Fatalf("settings.revision = %d, want 1", resp.Settings.Revision)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A revision other than zero was read from a row, so finding none means it was
// deleted, and recreating it would bring back values nobody confirmed.
func TestUpdatePlatformEmailSettingsRejectsARevisionWhenNoRowExists(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	req := emailUpdateRequest(2)
	req.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	req.Password = "new-secret"
	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformEmailSettingsReportsALostInsertRaceAsAConflict(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertPlatformSMTPConfig)).
		WillReturnError(&pgconn.PgError{Code: "23505", ConstraintName: "platform_smtp_config_pkey"})
	mock.ExpectRollback()

	req := emailUpdateRequest(0)
	req.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	req.Password = "new-secret"
	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A server started without the encryption keys cannot store any password, so
// the save is refused as a precondition the operator fixes, not as a password
// the caller could state differently.
func TestUpdatePlatformEmailSettingsWithoutSecretManagerIsAFailedPrecondition(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	req := emailUpdateRequest(0)
	req.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	req.Password = "new-secret"
	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

type failingEncryptor struct{}

func (failingEncryptor) EncryptString(secretcrypto.Binding, string) (string, error) {
	return "", errors.New("encryptor failed")
}

func (failingEncryptor) DecryptString(secretcrypto.Binding, string) (string, error) {
	return "", errors.New("encryptor failed")
}

func TestUpdatePlatformEmailSettingsEncryptorFailureIsInternal(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = failingEncryptor{}
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	req := emailUpdateRequest(0)
	req.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
	req.Password = "new-secret"
	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestSendPlatformSmtpTestEmailDecryptionFailureIsInternal(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = failingEncryptor{}
	tester := &smtpTesterStub{}
	server.tester = tester
	now := time.Now()

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", "enc:v1:k1:nonce:ciphertext", "starttls", "no-reply@example.com", "reply@example.com", now, now, 1))

	_, err := server.SendPlatformSmtpTestEmail(newEmailSettingsActorContext(), &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
		RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		Host:               "smtp.example.com",
		Port:               587,
		Username:           "mailer",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		Encryption:         "starttls",
		FromAddress:        "no-reply@example.com",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("SendPlatformSmtpTestEmail code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	if tester.recipient != "" {
		t.Fatalf("tester.recipient = %q, want nothing sent", tester.recipient)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformEmailSettingsRejectsANegativeRevision(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), emailUpdateRequest(-1))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdatePlatformEmailSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	// Rejected before the transaction is opened at all.
	assertOperatorHandlerExpectations(t, mock)
}

func TestSendPlatformSmtpTestEmailWithoutSecretManagerIsAFailedPrecondition(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.tester = &smtpTesterStub{}
	now := time.Now()
	actorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).
		WillReturnRows(sqlmock.NewRows(platformSMTPColumns()).
			AddRow(true, "smtp.example.com", 587, "mailer", "enc:v1:k1:nonce:ciphertext", "starttls", "no-reply@example.com", "reply@example.com", now, now, 1))

	ctx := context.WithValue(context.Background(), platformActorContextKey{}, platformActor{
		UserID: actorID,
		Role:   "platform_operator",
		Email:  "operator@example.com",
	})
	_, err := server.SendPlatformSmtpTestEmail(ctx, &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
		RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		Host:               "smtp.example.com",
		Port:               587,
		Username:           "mailer",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		Encryption:         "starttls",
		FromAddress:        "no-reply@example.com",
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SendPlatformSmtpTestEmail code = %v, want %v", connect.CodeOf(err), connect.CodeFailedPrecondition)
	}
	if !errors.Is(err, emailsettings.ErrSecretManagerUnavailable) {
		t.Fatalf("SendPlatformSmtpTestEmail error = %v, want ErrSecretManagerUnavailable", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestSendPlatformSmtpTestEmailUsesRequestSettings(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	tester := &smtpTesterStub{}
	server.tester = tester
	actorID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	expectOperatorAuditLogInsert(mock, "platform_smtp_test_email_sent", "smtp_config", "platform")

	ctx := context.WithValue(context.Background(), platformActorContextKey{}, platformActor{
		UserID: actorID,
		Role:   "platform_operator",
		Email:  "operator@example.com",
	})
	resp, err := server.SendPlatformSmtpTestEmail(ctx, &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
		RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		Host:               "smtp.test.example",
		Port:               465,
		Username:           "test-user",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		Password:           "new-secret",
		Encryption:         "tls",
		FromAddress:        "no-reply@test.example",
		ReplyTo:            "support@test.example",
	})
	if err != nil {
		t.Fatalf("SendPlatformSmtpTestEmail: %v", err)
	}
	if resp.RecipientEmail != "operator@example.com" {
		t.Fatalf("recipient_email = %q, want operator@example.com", resp.RecipientEmail)
	}
	if tester.recipient != "operator@example.com" {
		t.Fatalf("tester.recipient = %q, want operator@example.com", tester.recipient)
	}
	settings := tester.settings
	if settings.Host != "smtp.test.example" || settings.Password != "new-secret" || settings.Encryption != "tls" {
		t.Fatalf("tester settings = %#v, want request values", settings)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A test of a username over encryption none is refused on the encryption, and
// nothing is sent.
func TestSendPlatformSmtpTestEmailRefusesAUsernameWithoutEncryption(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.encryptor = newTestEncryptor(t)
	tester := &smtpTesterStub{}
	server.tester = tester

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)

	ctx := context.WithValue(context.Background(), platformActorContextKey{}, platformActor{
		UserID: uuid.Must(uuid.NewV7()),
		Role:   "platform_operator",
		Email:  "operator@example.com",
	})
	_, err := server.SendPlatformSmtpTestEmail(ctx, &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
		RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		Host:               "smtp.internal.example",
		Port:               25,
		Username:           "mailer",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		Password:           "relay-password",
		Encryption:         "none",
		FromAddress:        "no-reply@example.com",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SendPlatformSmtpTestEmail code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeInvalidArgument, err)
	}
	assertFieldViolation(t, err, emailsettings.FieldEncryption)
	if tester.recipient != "" {
		t.Fatalf("tester.recipient = %q, want no test message sent", tester.recipient)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestGetPlatformEmailSettingsRejectsNonPlatformRole(t *testing.T) {
	ts, mock := newIntegrationTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())
	token := expectOperatorAuth(mock, userID, auth.RoleTenantAdmin, now)

	client := publirasplatformv1connect.NewPlatformEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.GetPlatformEmailSettings(testutil.WithBearer(context.Background(), token), &publirasplatformv1.GetPlatformEmailSettingsRequest{})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("GetPlatformEmailSettings code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertIntegrationExpectations(t, mock)
}

// Each refusal names the request field publiractl smtp names as a flag, and
// writes nothing.
func TestPlatformEmailSettingsRPCsNameTheRefusedField(t *testing.T) {
	for _, tc := range []struct {
		name   string
		field  string
		update func(*publirasplatformv1.UpdatePlatformEmailSettingsRequest)
	}{
		{name: "no host", field: "host", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.Host = " " }},
		{name: "port out of range", field: "port", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.Port = 70000 }},
		{name: "a password with no username", field: "username", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) {
			r.Username = ""
			r.PasswordUpdateMode = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
			r.Password = "smtp-password"
		}},
		{name: "unknown encryption", field: "encryption", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.Encryption = "ssl" }},
		{name: "malformed sender", field: "from_address", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.FromAddress = "nobody" }},
		{name: "malformed reply-to", field: "reply_to", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.ReplyTo = "nobody" }},
		{name: "negative revision", field: "expected_revision", update: func(r *publirasplatformv1.UpdatePlatformEmailSettingsRequest) { r.ExpectedRevision = -1 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			req := emailUpdateRequest(0)
			tc.update(req)
			_, err := server.UpdatePlatformEmailSettings(newEmailSettingsActorContext(), req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("code = %v, want invalid_argument (err = %v)", connect.CodeOf(err), err)
			}
			assertFieldViolation(t, err, tc.field)
			assertOperatorHandlerExpectations(t, mock)
		})
	}

	t.Run("custom recipient that is no address", func(t *testing.T) {
		server, mock := newOperatorHandlerTestServer(t)
		server.tester = &smtpTesterStub{}
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
		_, err := server.SendPlatformSmtpTestEmail(newEmailSettingsActorContext(), &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
			RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
			RecipientEmail:     "nobody",
			Host:               "smtp.example.com",
			Port:               587,
			Username:           "mailer",
			PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
			Password:           "new-secret",
			Encryption:         "starttls",
			FromAddress:        "no-reply@example.com",
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("code = %v, want invalid_argument (err = %v)", connect.CodeOf(err), err)
		}
		assertFieldViolation(t, err, "recipient_email")
		assertOperatorHandlerExpectations(t, mock)
	})
}

// A message the server refuses is reported with a reason the console can
// explain, and recorded as a failed attempt.
func TestSendPlatformSmtpTestEmailReportsTheFailureReason(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	server.tester = &smtpTesterStub{err: &internalsmtp.StageError{Stage: internalsmtp.StageAuth, Err: &textproto.Error{Code: 535, Msg: "5.7.8 authentication failed"}}}
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformSMTPConfig)).WillReturnError(sql.ErrNoRows)
	expectOperatorAuditLogInsert(mock, "platform_smtp_test_email_sent", "smtp_config", "platform")

	_, err := server.SendPlatformSmtpTestEmail(newEmailSettingsActorContext(), &publirasplatformv1.SendPlatformSmtpTestEmailRequest{
		RecipientType:      publirasplatformv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		Host:               "smtp.example.com",
		Port:               587,
		Username:           "mailer",
		PasswordUpdateMode: publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
		Password:           "wrong-secret",
		Encryption:         "starttls",
		FromAddress:        "no-reply@example.com",
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("code = %v, want failed_precondition (err = %v)", connect.CodeOf(err), err)
	}
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		t.Fatalf("error = %T, want a *connect.Error", err)
	}
	if connectErr.Message() != "smtp connection test failed" {
		t.Fatalf("message = %q, want the server's reply kept out of it", connectErr.Message())
	}
	var reason string
	for _, detail := range connectErr.Details() {
		if value, err := connectproto.UnmarshalErrorDetail(detail); err == nil {
			if info, ok := value.(*errdetails.ErrorInfo); ok {
				reason = info.GetReason()
			}
		}
	}
	if reason != rpcerrors.ReasonSMTPTestAuthentication {
		t.Fatalf("reason = %q, want %s", reason, rpcerrors.ReasonSMTPTestAuthentication)
	}
	assertOperatorHandlerExpectations(t, mock)
}
