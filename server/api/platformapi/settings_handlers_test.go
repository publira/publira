package platformapi

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/tenanttz"
)

func newPlatformSettingsActorContext() context.Context {
	return context.WithValue(context.Background(), platformActorContextKey{}, platformActor{
		UserID: uuid.Must(uuid.NewV7()),
		Role:   "platform_operator",
		Email:  "platform@example.com",
	})
}

func TestGetPlatformSettingsReturnsStoredTimezone(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	expectPlatformConfigLookup(mock, "America/Los_Angeles", "en", now)
	expectDefaultCurrencyLock(mock, false)

	resp, err := server.GetPlatformSettings(context.Background(), &publiraplatformv1.GetPlatformSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	if resp.Settings.DefaultCurrencyLocked {
		t.Fatal("default_currency_locked = true with no purchase, want false")
	}
	if resp.Settings.DefaultTimezone != "America/Los_Angeles" {
		t.Fatalf("default_timezone = %q, want America/Los_Angeles", resp.Settings.DefaultTimezone)
	}
	if resp.Settings.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.Settings.DefaultLocale)
	}
	// The console saves one field at a time and sends this back, so it is the
	// read's answer as much as the two values are.
	if resp.Settings.Revision != 1 {
		t.Fatalf("revision = %d, want 1", resp.Settings.Revision)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A screen offers the default currency only while a save of it can succeed,
// so the read answers what a save would be refused for.
func TestGetPlatformSettingsReportsALockedDefaultCurrency(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	expectPlatformConfigLookup(mock, "UTC", "en", time.Now())
	expectDefaultCurrencyLock(mock, true)

	resp, err := server.GetPlatformSettings(context.Background(), &publiraplatformv1.GetPlatformSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	if !resp.Settings.DefaultCurrencyLocked {
		t.Fatal("default_currency_locked = false with a purchase in it, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A platform starts with no settings row, and the setup screen reads the
// settings before anything is saved. That is answered as nothing saved, which
// the screen tells apart from a read that failed, and is not logged: a fresh
// install would otherwise log an error on every render of the screen.
func TestGetPlatformSettingsAnswersNotFoundWithoutLoggingWhenRowIsMissing(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	var logs bytes.Buffer
	server.logger = slog.New(slog.NewTextHandler(&logs, nil))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).WillReturnError(sql.ErrNoRows)

	_, err := server.GetPlatformSettings(context.Background(), &publiraplatformv1.GetPlatformSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetPlatformSettings code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if logs.Len() != 0 {
		t.Fatalf("GetPlatformSettings logged %q, want nothing", logs.String())
	}
	assertOperatorHandlerExpectations(t, mock)
}

// Any other failure to read the row is an outage, not a platform that saved
// nothing, and the setup screen must not take it for one.
func TestGetPlatformSettingsFailsWhenRowCannotBeRead(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).WillReturnError(errors.New("connection reset"))

	_, err := server.GetPlatformSettings(context.Background(), &publiraplatformv1.GetPlatformSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetPlatformSettings code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A code no catalog in this build covers cannot be rendered, and the operator
// has to be told rather than shown the console in another language.
func TestGetPlatformSettingsFailsOnAnUnsupportedStoredLocale(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
		WillReturnRows(platformConfigRow("UTC", "fr", 1, now))

	_, err := server.GetPlatformSettings(context.Background(), &publiraplatformv1.GetPlatformSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetPlatformSettings code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// expectPlatformSettingsWrite expects the whole save: the settings row locked
// for update, the write over it, the read of whether the default currency is
// locked, its audit entry, and the commit that ends the transaction.
func expectPlatformSettingsWrite(
	mock sqlmock.Sqlmock,
	storedRevision int64,
	timezone, defaultLocale string,
	now time.Time,
) {
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("Europe/Berlin", "ja", storedRevision, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs(timezone, defaultLocale, testPlatformCurrency, "official", nil, nil).
		WillReturnRows(platformConfigRow(timezone, defaultLocale, storedRevision+1, now))
	expectDefaultCurrencyLock(mock, false)
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectCommit()
}

func TestUpdatePlatformSettingsPersistsTimezone(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	expectPlatformSettingsWrite(mock, 3, "America/Los_Angeles", "ja", now)

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		// Surrounding whitespace is normalized away before the value is stored.
		DefaultTimezone:  "  America/Los_Angeles  ",
		DefaultLocale:    "ja",
		ExpectedRevision: 3,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if resp.Settings.DefaultTimezone != "America/Los_Angeles" {
		t.Fatalf("default_timezone = %q, want America/Los_Angeles", resp.Settings.DefaultTimezone)
	}
	if resp.Settings.DefaultLocale != "ja" {
		t.Fatalf("default_locale = %q, want ja", resp.Settings.DefaultLocale)
	}
	// The saved row is one version further along, and the response says so, so
	// the screen can save again without reading first.
	if resp.Settings.Revision != 4 {
		t.Fatalf("revision = %d, want 4", resp.Settings.Revision)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsPersistsTheDefaultCurrency(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("UTC", "en", 2, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.PlatformCurrencyHasSalesAcrossTenants)).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(false))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantIDsInDefaultCurrencyAcrossTenants)).
		WillReturnRows(sqlmock.NewRows([]string{"id"}))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs("UTC", "en", "EUR", "official", nil, nil).
		WillReturnRows(sqlmock.NewRows(platformConfigColumns()).AddRow(true, "UTC", "en", now, now, int64(3), "EUR", "official", nil, nil))
	expectDefaultCurrencyLock(mock, false)
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectCommit()

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone: "UTC",
		DefaultLocale:   "en",
		// The code is stored in capitals whatever case it arrives in.
		DefaultCurrency:  " eur ",
		ExpectedRevision: 2,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if resp.Settings.DefaultCurrency != "EUR" {
		t.Fatalf("default_currency = %q, want EUR", resp.Settings.DefaultCurrency)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A tenant that sells in the default currency without payment settings of its
// own has its prices and its sales in it, so the default holds once one of
// them has sold.
func TestUpdatePlatformSettingsRefusesToChangeADefaultCurrencyATenantHasSoldIn(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("UTC", "en", 2, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.PlatformCurrencyHasSalesAcrossTenants)).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(true))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "UTC",
		DefaultLocale:    "en",
		DefaultCurrency:  "EUR",
		ExpectedRevision: 2,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsRefusesADefaultCurrencyThatIsNoCode(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "UTC",
		DefaultLocale:    "en",
		DefaultCurrency:  "EURO",
		ExpectedRevision: 2,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsPersistsLocale(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	expectPlatformSettingsWrite(mock, 1, "America/Los_Angeles", "en", now)

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "  en  ",
		ExpectedRevision: 1,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if resp.Settings.DefaultTimezone != "America/Los_Angeles" {
		t.Fatalf("default_timezone = %q, want America/Los_Angeles", resp.Settings.DefaultTimezone)
	}
	if resp.Settings.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.Settings.DefaultLocale)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsDatabaseErrorIsHidden(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnError(errors.New(`pq: relation "platform_config" does not exist`))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "ja",
		ExpectedRevision: 1,
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("UpdatePlatformSettings code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsRejectsInvalidTimezone(t *testing.T) {
	tests := []struct {
		name     string
		timezone string
	}{
		{name: "unknown zone", timezone: "Mars/Olympus_Mons"},
		{name: "empty", timezone: ""},
		{name: "blank", timezone: "   "},
		{name: "process local zone", timezone: "Local"},
		{name: "utc offset", timezone: "+09:00"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
				DefaultTimezone:  tt.timezone,
				DefaultLocale:    "ja",
				ExpectedRevision: 1,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			if !errors.Is(err, tenanttz.ErrInvalid) {
				t.Fatalf("UpdatePlatformSettings error = %v, want tenanttz.ErrInvalid", err)
			}
			// No upsert and no audit entry: the stored value must survive a rejected update.
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

func TestUpdatePlatformSettingsRejectsInvalidLocale(t *testing.T) {
	tests := []struct {
		name   string
		locale string
	}{
		{name: "unknown code", locale: "fr"},
		{name: "wrong case", locale: "EN"},
		{name: "bcp47 region", locale: "en-US"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
				DefaultTimezone:  "America/Los_Angeles",
				DefaultLocale:    tt.locale,
				ExpectedRevision: 1,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			if !errors.Is(err, locale.ErrInvalid) {
				t.Fatalf("UpdatePlatformSettings error = %v, want locale.ErrInvalid", err)
			}
			// No upsert and no audit entry: the stored timezone must survive a rejected locale.
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// The locale is required, so an omitted field arrives as the empty string and
// is rejected the same way a blank one is: the settings row has no column
// default left to fall back on.
func TestUpdatePlatformSettingsRejectsMissingLocale(t *testing.T) {
	tests := []struct {
		name   string
		locale string
	}{
		{name: "empty", locale: ""},
		{name: "blank", locale: "   "},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
				DefaultTimezone:  "America/Los_Angeles",
				DefaultLocale:    tt.locale,
				ExpectedRevision: 1,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			if !errors.Is(err, locale.ErrInvalid) {
				t.Fatalf("UpdatePlatformSettings error = %v, want locale.ErrInvalid", err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// The answer to whether the default currency is locked is read inside the
// save's transaction. A save that cannot read it commits nothing, so a client
// is never told a save failed that was in fact committed, and its retry with
// the same revision goes through.
func TestUpdatePlatformSettingsCommitsNothingWhenTheLockCannotBeRead(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("Europe/Berlin", "ja", 1, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs("America/Los_Angeles", "ja", testPlatformCurrency, "official", nil, nil).
		WillReturnRows(platformConfigRow("America/Los_Angeles", "ja", 2, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.PlatformCurrencyHasSalesAcrossTenants)).
		WillReturnError(errors.New("connection reset by peer"))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "ja",
		ExpectedRevision: 1,
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("UpdatePlatformSettings code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsWritesTimezoneAndLocaleAtomically(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("Europe/Berlin", "ja", 1, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs("America/Los_Angeles", "en", testPlatformCurrency, "official", nil, nil).
		WillReturnError(errors.New(`pq: could not serialize access`))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "en",
		ExpectedRevision: 1,
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("UpdatePlatformSettings code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	// A single statement inside the transaction means a failed write cannot
	// leave the timezone updated and the locale unchanged.
	assertOperatorHandlerExpectations(t, mock)
}

// The save states the revision it read. A stored row that has moved past it
// means another session wrote one of the two fields in between, and sending the
// other one back over it is exactly the reversion the revision exists to stop.
func TestUpdatePlatformSettingsRejectsAStaleRevision(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("Europe/Berlin", "en", 7, now))
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "ja",
		ExpectedRevision: 6,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	// No update and no audit entry: the conflict is refused before anything is
	// written.
	assertOperatorHandlerExpectations(t, mock)
}

// Revision zero states that no settings row is expected yet, which is the only
// way one gets created here.
func TestUpdatePlatformSettingsCreatesTheRowForRevisionZero(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertPlatformSettings)).
		WithArgs("America/Los_Angeles", "en", platformconfig.DefaultCurrency, "official", nil, nil).
		WillReturnRows(platformConfigRow("America/Los_Angeles", "en", 1, now))
	expectDefaultCurrencyLock(mock, false)
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectCommit()

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "en",
		ExpectedRevision: 0,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if resp.Settings.Revision != 1 {
		t.Fatalf("revision = %d, want 1", resp.Settings.Revision)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A save based on a row that has since been deleted has nothing to compare
// against, and creating one from those values would resurrect settings the
// caller never confirmed.
func TestUpdatePlatformSettingsRejectsAMissingRowForANamedRevision(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "en",
		ExpectedRevision: 4,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// An absent row leaves nothing to lock, so two callers can reach the insert
// together. The primary key settles it, and the loser is told the row it meant
// to create now exists rather than handed an internal error.
func TestUpdatePlatformSettingsReportsALostInsertRaceAsAConflict(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertPlatformSettings)).
		WithArgs("America/Los_Angeles", "en", platformconfig.DefaultCurrency, "official", nil, nil).
		WillReturnError(&pgconn.PgError{Code: "23505", ConstraintName: "platform_config_pkey"})
	mock.ExpectRollback()

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "en",
		ExpectedRevision: 0,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdatePlatformSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsRejectsANegativeRevision(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "America/Los_Angeles",
		DefaultLocale:    "en",
		ExpectedRevision: -1,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	// Rejected before the transaction is opened at all.
	assertOperatorHandlerExpectations(t, mock)
}

// Saving the stored values again writes nothing and files nothing, and answers
// with the revision the row already has.
func TestUpdatePlatformSettingsLeavesAnUnchangedRowAlone(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRow("Europe/Berlin", "ja", 5, time.Now()))
	// A save that keeps the currency is not refused for it, and still answers
	// whether one that changes it would be.
	expectDefaultCurrencyLock(mock, true)
	mock.ExpectRollback()

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  " Europe/Berlin ",
		DefaultLocale:    "ja",
		ExpectedRevision: 5,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if resp.Settings.Revision != 5 {
		t.Fatalf("revision = %d, want the stored 5", resp.Settings.Revision)
	}
	if !resp.Settings.DefaultCurrencyLocked {
		t.Fatal("default_currency_locked = false with a purchase in it, want true")
	}
	assertOperatorHandlerExpectations(t, mock)
}
