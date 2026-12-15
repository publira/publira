package adminapi

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http/httptest"
	"regexp"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

type adminSMTPTesterStub struct {
	settings  emailsettings.SMTPSettings
	recipient string
	err       error
}

func (s *adminSMTPTesterStub) SendTestEmail(_ context.Context, settings emailsettings.SMTPSettings, recipient string) error {
	s.settings = settings
	s.recipient = recipient
	return s.err
}

func newAdminTestEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	mgr, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{2}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return mgr
}

func tenantSMTPColumns() []string {
	return []string{"tenant_id", "smtp_override_enabled", "host", "port", "username", "password_encrypted", "encryption", "from_name", "from_address", "reply_to", "created_at", "updated_at"}
}

func TestGetTenantEmailSettingsRejectsEditorRole(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.GetTenantEmailSettingsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
	_, err := client.GetTenantEmailSettings(testutil.WithBearer(context.Background(), sessionToken), req)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("GetTenantEmailSettings code = %v, want permission_denied", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantEmailSettingsDisabledPreservesStoredValues(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	encrypted := "enc:tenant:stored"
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSMTPConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(tenantSMTPColumns()).
			AddRow(tenantID, false, "smtp.saved.example", 465, "saved-user", encrypted, "tls", "Saved Sender", "saved@example.com", "reply@example.com", now, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpsertTenantSMTPConfig)).
		WithArgs(
			tenantID,
			false,
			sql.NullString{String: "smtp.saved.example", Valid: true},
			sql.NullInt32{Int32: 465, Valid: true},
			sql.NullString{String: "saved-user", Valid: true},
			sql.NullString{String: encrypted, Valid: true},
			sql.NullString{String: "tls", Valid: true},
			sql.NullString{String: "Saved Sender", Valid: true},
			sql.NullString{String: "saved@example.com", Valid: true},
			sql.NullString{String: "reply@example.com", Valid: true},
		).
		WillReturnRows(sqlmock.NewRows(tenantSMTPColumns()).
			AddRow(tenantID, false, "smtp.saved.example", 465, "saved-user", encrypted, "tls", "Saved Sender", "saved@example.com", "reply@example.com", now, now))
	expectAdminAuditLogInsert(mock)

	client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.UpdateTenantEmailSettingsRequest{
		Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		SmtpOverrideEnabled: false,
		PasswordUpdateMode:  publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
	}
	resp, err := client.UpdateTenantEmailSettings(testutil.WithBearer(context.Background(), sessionToken), req)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings: %v", err)
	}
	if resp.Settings.Host != "smtp.saved.example" {
		t.Fatalf("settings.host = %q, want smtp.saved.example", resp.Settings.Host)
	}
	if !resp.Settings.HasPassword {
		t.Fatal("settings.has_password = false, want true")
	}
	assertExpectations(t, mock)
}

// A tenant that overrides nothing has no SMTP settings of its own to test: its
// mail leaves over the platform relay, and the admin database role must not be
// able to read those credentials. The request is refused before any query runs.
func TestSendTenantSmtpTestEmailRefusesWhenOverrideDisabled(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	tester := &adminSMTPTesterStub{}
	handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, slog.Default(), newAdminTestEncryptor(t), tester)
	if err != nil {
		t.Fatalf("new admin handler: %v", err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)

	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	req := &publiraadminv1.SendTenantSmtpTestEmailRequest{
		Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		RecipientType:       publiraadminv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
		SmtpOverrideEnabled: false,
	}
	if _, err := client.SendTenantSmtpTestEmail(testutil.WithBearer(context.Background(), sessionToken), req); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SendTenantSmtpTestEmail code = %v, want failed_precondition", connect.CodeOf(err))
	}
	if tester.recipient != "" {
		t.Fatalf("tester.recipient = %q, want no test message sent", tester.recipient)
	}
	assertExpectations(t, mock)
}

// The tenant's saved password goes only to the server it was saved for: a test
// that names another host, port, username, or encryption and states no
// password of its own is refused on the password, and nothing is sent.
func TestSendTenantSmtpTestEmailKeepsTheSavedPasswordToItsServer(t *testing.T) {
	cases := []struct {
		name       string
		host       string
		port       int32
		username   string
		encryption string
		wantSent   bool
	}{
		{name: "the saved server", host: "smtp.saved.example", port: 465, username: "saved-user", encryption: "tls", wantSent: true},
		{name: "another host", host: "smtp.elsewhere.example", port: 465, username: "saved-user", encryption: "tls"},
		{name: "another port", host: "smtp.saved.example", port: 2525, username: "saved-user", encryption: "tls"},
		{name: "another username", host: "smtp.saved.example", port: 465, username: "someone-else", encryption: "tls"},
		{name: "another encryption", host: "smtp.saved.example", port: 465, username: "saved-user", encryption: "starttls"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatalf("sqlmock.New: %v", err)
			}
			t.Cleanup(func() { _ = db.Close() })
			encryptor := newAdminTestEncryptor(t)
			tenantID := uuid.Must(uuid.NewV7())
			encrypted, err := encryptor.EncryptString(secretcrypto.ForTenant(tenantID, secretcrypto.PurposeTenantSMTPPassword), "saved-password")
			if err != nil {
				t.Fatalf("EncryptString: %v", err)
			}
			tester := &adminSMTPTesterStub{}
			handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, slog.Default(), encryptor, tester)
			if err != nil {
				t.Fatalf("new admin handler: %v", err)
			}
			ts := httptest.NewServer(handler)
			t.Cleanup(ts.Close)

			now := time.Now()
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSMTPConfigByTenantID)).
				WithArgs(tenantID).
				WillReturnRows(sqlmock.NewRows(tenantSMTPColumns()).
					AddRow(tenantID, true, "smtp.saved.example", 465, "saved-user", encrypted, "tls", "Saved Sender", "saved@example.com", nil, now, now))
			if tc.wantSent {
				expectAdminAuditLogInsert(mock)
			}

			client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			req := &publiraadminv1.SendTenantSmtpTestEmailRequest{
				Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				RecipientType:       publiraadminv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
				SmtpOverrideEnabled: true,
				Host:                tc.host,
				Port:                tc.port,
				Username:            tc.username,
				PasswordUpdateMode:  publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
				Encryption:          tc.encryption,
				FromAddress:         "saved@example.com",
			}
			_, err = client.SendTenantSmtpTestEmail(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantSent {
				if err != nil {
					t.Fatalf("SendTenantSmtpTestEmail: %v", err)
				}
				if tester.settings.Password != "saved-password" {
					t.Fatalf("test message password = %q, want the saved one", tester.settings.Password)
				}
			} else {
				connectErr, ok := errors.AsType[*connect.Error](err)
				if !ok || connectErr.Code() != connect.CodeInvalidArgument || violatedField(t, connectErr) != emailsettings.FieldPassword {
					t.Fatalf("SendTenantSmtpTestEmail = %v, want invalid_argument on password", err)
				}
				if tester.recipient != "" {
					t.Fatalf("tester.recipient = %q, want no test message sent", tester.recipient)
				}
			}
			assertExpectations(t, mock)
		})
	}
}

// The connection test goes out under the sender name real mail would carry: the
// one in the form, or the tenant's name when the form leaves it empty.
func TestSendTenantSmtpTestEmailNamesTheSender(t *testing.T) {
	cases := []struct {
		name     string
		fromName string
		want     string
	}{
		{name: "empty sender name", fromName: "", want: "Tenant"},
		{name: "filled-in sender name", fromName: "Weekly Comics", want: "Weekly Comics"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatalf("sqlmock.New: %v", err)
			}
			t.Cleanup(func() { _ = db.Close() })
			tester := &adminSMTPTesterStub{}
			handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, slog.Default(), newAdminTestEncryptor(t), tester)
			if err != nil {
				t.Fatalf("new admin handler: %v", err)
			}
			ts := httptest.NewServer(handler)
			t.Cleanup(ts.Close)

			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSMTPConfigByTenantID)).
				WithArgs(tenantID).
				WillReturnError(sql.ErrNoRows)
			expectAdminAuditLogInsert(mock)

			client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			req := &publiraadminv1.SendTenantSmtpTestEmailRequest{
				Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				RecipientType:       publiraadminv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
				SmtpOverrideEnabled: true,
				Host:                "smtp.tenant.example",
				Port:                587,
				Username:            "tenant-mailer",
				Password:            "smtp-password",
				PasswordUpdateMode:  publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
				Encryption:          "starttls",
				FromName:            tc.fromName,
				FromAddress:         "tenant-mail@example.com",
			}
			if _, err := client.SendTenantSmtpTestEmail(testutil.WithBearer(context.Background(), sessionToken), req); err != nil {
				t.Fatalf("SendTenantSmtpTestEmail: %v", err)
			}
			if tester.settings.FromName != tc.want {
				t.Fatalf("test message sender name = %q, want %q", tester.settings.FromName, tc.want)
			}
			assertExpectations(t, mock)
		})
	}
}

// The connection test of a relay that takes no credentials goes out with
// none, and a password is refused without the username it would be sent with.
func TestSendTenantSmtpTestEmailThroughARelayWithoutCredentials(t *testing.T) {
	cases := []struct {
		name     string
		password string
		mode     publiraadminv1.SecretUpdateMode
		wantSent bool
	}{
		{name: "no password", mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR, wantSent: true},
		{name: "a password", password: "relay-password", mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatalf("sqlmock.New: %v", err)
			}
			t.Cleanup(func() { _ = db.Close() })
			tester := &adminSMTPTesterStub{}
			handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, slog.Default(), newAdminTestEncryptor(t), tester)
			if err != nil {
				t.Fatalf("new admin handler: %v", err)
			}
			ts := httptest.NewServer(handler)
			t.Cleanup(ts.Close)

			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSMTPConfigByTenantID)).
				WithArgs(tenantID).
				WillReturnError(sql.ErrNoRows)
			if tc.wantSent {
				expectAdminAuditLogInsert(mock)
			}

			client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			req := &publiraadminv1.SendTenantSmtpTestEmailRequest{
				Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				RecipientType:       publiraadminv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
				SmtpOverrideEnabled: true,
				Host:                "relay.tenant.example",
				Port:                25,
				Password:            tc.password,
				PasswordUpdateMode:  tc.mode,
				Encryption:          "none",
				FromAddress:         "tenant-mail@example.com",
			}
			_, err = client.SendTenantSmtpTestEmail(testutil.WithBearer(context.Background(), sessionToken), req)
			if tc.wantSent {
				if err != nil {
					t.Fatalf("SendTenantSmtpTestEmail: %v", err)
				}
				if tester.settings.Username != "" || tester.settings.Password != "" {
					t.Fatalf("test message credentials = %q / %q, want none", tester.settings.Username, tester.settings.Password)
				}
			} else {
				connectErr, ok := errors.AsType[*connect.Error](err)
				if !ok || connectErr.Code() != connect.CodeInvalidArgument || violatedField(t, connectErr) != emailsettings.FieldUsername {
					t.Fatalf("SendTenantSmtpTestEmail = %v, want invalid_argument on username", err)
				}
				if tester.recipient != "" {
					t.Fatalf("tester.recipient = %q, want no test message sent", tester.recipient)
				}
			}
			assertExpectations(t, mock)
		})
	}
}

type blockingSMTPTester struct {
	entered chan struct{}
	release chan struct{}
	calls   atomic.Int32
}

func (s *blockingSMTPTester) SendTestEmail(context.Context, emailsettings.SMTPSettings, string) error {
	s.calls.Add(1)
	s.entered <- struct{}{}
	<-s.release
	return nil
}

// A tenant has one test send under way at a time: a second one waits for the
// first to finish rather than opening a second connection beside it.
func TestSendTenantSmtpTestEmailRunsOneAtATimePerTenant(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	// The requests below overlap, so their queries interleave.
	mock.MatchExpectationsInOrder(false)
	tester := &blockingSMTPTester{entered: make(chan struct{}, 2), release: make(chan struct{})}
	handler, err := newTestHandler(db, dbmodels.New(db), &testStorageProvider{}, slog.Default(), newAdminTestEncryptor(t), tester)
	if err != nil {
		t.Fatalf("new admin handler: %v", err)
	}
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)

	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectRequest := func(sends bool) {
		expectTenantScope(mock, tenantID, now)
		expectTenantLookup(mock, tenantID, "TENANT001", now)
		expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSMTPConfigByTenantID)).
			WithArgs(tenantID).
			WillReturnError(sql.ErrNoRows)
		if sends {
			expectAdminAuditLogInsert(mock)
		}
	}
	client := publiraadminv1connect.NewAdminEmailSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	send := func() error {
		_, err := client.SendTenantSmtpTestEmail(testutil.WithBearer(t.Context(), sessionToken), &publiraadminv1.SendTenantSmtpTestEmailRequest{
			Tenant:              &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			RecipientType:       publiraadminv1.TestEmailRecipientType_TEST_EMAIL_RECIPIENT_TYPE_SELF,
			SmtpOverrideEnabled: true,
			Host:                "smtp.tenant.example",
			Port:                587,
			PasswordUpdateMode:  publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR,
			Encryption:          "starttls",
			FromAddress:         "tenant-mail@example.com",
		})
		return err
	}

	expectRequest(true)
	first := make(chan error, 1)
	go func() { first <- send() }()
	<-tester.entered

	expectRequest(false)
	if err := send(); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a second test send while the first is under way = %v, want resource_exhausted", err)
	}
	if got := tester.calls.Load(); got != 1 {
		t.Fatalf("test sends started = %d, want only the first", got)
	}

	close(tester.release)
	if err := <-first; err != nil {
		t.Fatalf("the first test send = %v, want it sent", err)
	}
	expectRequest(true)
	if err := send(); err != nil {
		t.Fatalf("a test send after the first finished = %v, want it sent", err)
	}
	assertExpectations(t, mock)
}
