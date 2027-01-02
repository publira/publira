package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

func TestCheckSetupStatusNotCompleted(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).WillReturnError(sql.ErrNoRows)

	resp, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	if resp.SetupCompleted {
		t.Fatalf("setup_completed = true, want false")
	}
	// No settings row yet, so there is no saved language to report and the
	// setup screen negotiates one from Accept-Language instead.
	if resp.DefaultLocale != "" {
		t.Fatalf("default_locale = %q, want empty", resp.DefaultLocale)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCheckSetupStatusCompleted(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
	expectPlatformConfigLookup(mock, tenanttz.Default, "en", time.Now())

	resp, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	if !resp.SetupCompleted {
		t.Fatalf("setup_completed = false, want true")
	}
	// The login screen renders in the language the platform saved, not in the
	// one the visitor's browser happens to ask for.
	if resp.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.DefaultLocale)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// Only the absent row means "nobody has saved a language". A row that exists
// and holds a code this build cannot render is the same data fault
// GetPlatformSettings reports, and reporting it as an unset preference would
// send the setup screen to Accept-Language for a platform that did choose.
func TestCheckSetupStatusFailsOnAnUnusableSavedLocale(t *testing.T) {
	tests := []struct {
		name   string
		stored string
	}{
		{name: "blank", stored: "   "},
		{name: "unsupported code", stored: "fr"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
				WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
			expectPlatformConfigLookup(mock, tenanttz.Default, tt.stored, time.Now())

			_, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("CheckSetupStatus code = %v, want internal (err=%v)", connect.CodeOf(err), err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// The read that cannot reach the settings row at all is not the same as one
// that read an unusable value: a platform mid-bootstrap has to keep answering
// setup_completed, which is what routes the visitor to the setup screen.
func TestCheckSetupStatusReportsNoLocaleForAnAbsentSettingsRow(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).WillReturnError(sql.ErrNoRows)

	resp, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	if !resp.SetupCompleted {
		t.Fatal("setup_completed = false, want true")
	}
	if resp.DefaultLocale != "" {
		t.Fatalf("default_locale = %q, want empty", resp.DefaultLocale)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCheckSetupStatusDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnError(errors.New(`pq: relation "platform_users" does not exist`))

	_, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("CheckSetupStatus code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCheckSetupStatusPreservesContextCanceled(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnError(context.Canceled)

	_, err := server.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("CheckSetupStatus error = %v, want context.Canceled", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCreateInitialUserSuccess(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	userID := uuid.Must(uuid.NewV7())

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.LockPlatformInitialSetup)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
	expectPublicIDAttempt(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUser)).
		WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), "admin@example.com", sqlmock.AnyArg(), "Admin User").
		WillReturnRows(sqlmock.NewRows(operatorTestUserColumns()).
			AddRow(userID, "ADMINUSER01", "admin@example.com", "hash", "Admin User", "active", now, int32(1)))
	expectPublicIDAttemptReleased(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CreatePlatformUserRole)).
		WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg(), "platform_super_admin").
		WillReturnRows(sqlmock.NewRows([]string{"id", "role", "created_at", "platform_user_id"}).
			AddRow(uuid.Must(uuid.NewV7()), "platform_super_admin", now, userID))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.PlatformCurrencyHasSalesAcrossTenants)).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(false))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantIDsInDefaultCurrencyAcrossTenants)).
		WillReturnRows(sqlmock.NewRows([]string{"id"}))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertPlatformSettings)).
		WithArgs("UTC", "en", "JPY", "official", nil, nil).
		WillReturnRows(platformConfigRow("UTC", "en", 1, now))
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.InsertPlatformAuditLog)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// The currency is stored in capitals whatever case it is given in.
	_, err := server.CreateInitialUser(context.Background(), &publiraplatformv1.CreateInitialUserRequest{
		Name:            "Admin User",
		Email:           "admin@example.com",
		Password:        "secure-password-123",
		DefaultLocale:   "en",
		DefaultCurrency: "jpy",
	})
	if err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCreateInitialUserAlreadySetup(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))

	_, err := server.CreateInitialUser(context.Background(), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Admin User",
		Email:         "admin@example.com",
		Password:      "secure-password-123",
		DefaultLocale: "ja",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateInitialUser code = %v, want already_exists", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A setup that passed the fast path while another was still running finds the
// winner's operator once it holds the lock, and writes nothing.
func TestCreateInitialUserLosesToAConcurrentSetup(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
	mock.ExpectBegin()
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.LockPlatformInitialSetup)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
	mock.ExpectRollback()

	_, err := server.CreateInitialUser(context.Background(), &publiraplatformv1.CreateInitialUserRequest{
		Name:          "Admin User",
		Email:         "admin@example.com",
		Password:      "secure-password-123",
		DefaultLocale: "ja",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateInitialUser code = %v, want already_exists", connect.CodeOf(err))
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCreateInitialUserInvalidInput(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	cases := []struct {
		name string
		req  func() *publiraplatformv1.CreateInitialUserRequest
	}{
		{"empty_name", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "ja"}
		}},
		{"empty_email", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "", Password: "a-valid-password", DefaultLocale: "ja"}
		}},
		{"empty_password", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "", DefaultLocale: "ja"}
		}},
		{"invalid_email", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "not-an-email", Password: "a-valid-password", DefaultLocale: "ja"}
		}},
		{"empty_locale", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password"}
		}},
		{"blank_locale", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "   "}
		}},
		{"unsupported_locale", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "fr"}
		}},
		{"currency_that_is_no_code", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "en", DefaultCurrency: "EURO"}
		}},
		{"code_that_names_no_currency", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "en", DefaultCurrency: "ABC"}
		}},
		{"timezone_that_names_no_zone", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "en", DefaultTimezone: "Mars/Olympus_Mons"}
		}},
		{"timezone_of_the_server_process", func() *publiraplatformv1.CreateInitialUserRequest {
			return &publiraplatformv1.CreateInitialUserRequest{Name: "Name", Email: "a@b.com", Password: "a-valid-password", DefaultLocale: "en", DefaultTimezone: "Local"}
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := server.CreateInitialUser(context.Background(), tc.req())
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("CreateInitialUser code = %v, want invalid_argument", connect.CodeOf(err))
			}
		})
	}
	assertOperatorHandlerExpectations(t, mock)
}

// The first operator's password is held to the rule every other password is,
// before anything is read: the setup form is reachable before anyone has
// signed in.
func TestCreateInitialUserRefusesAPasswordItCannotTake(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	for _, tc := range []struct {
		password string
		reason   string
	}{
		{password: "short", reason: rpcerrors.FieldReasonPasswordTooShort},
		{password: strings.Repeat("a", auth.MaxPasswordBytes+1), reason: rpcerrors.FieldReasonPasswordTooLong},
		{password: "password", reason: rpcerrors.FieldReasonPasswordTooCommon},
		{password: "Operator@Example.com", reason: rpcerrors.FieldReasonPasswordTooCommon},
	} {
		_, err := server.CreateInitialUser(context.Background(), &publiraplatformv1.CreateInitialUserRequest{
			Name:          "Name",
			Email:         "operator@example.com",
			Password:      tc.password,
			DefaultLocale: "en",
		})
		testutil.AssertFieldViolation(t, err, connect.CodeInvalidArgument, "password", tc.reason)
	}
	assertOperatorHandlerExpectations(t, mock)
}
