package platformapi

import (
	"context"
	"database/sql"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformconfig"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/tenanttz"
)

// platformConfigRowWithHelpLink answers a settings row read that stores the
// given Help link mode and base; a nil base is the NULL every mode but custom
// stores.
func platformConfigRowWithHelpLink(mode string, base any, revision int64, now time.Time) *sqlmock.Rows {
	return sqlmock.NewRows(platformConfigColumns()).
		AddRow(true, "Europe/Berlin", "ja", now, now, revision, testPlatformCurrency, mode, base)
}

func TestGetPlatformSettingsAnswersTheHelpLinkPolicy(t *testing.T) {
	for _, tc := range []struct {
		name string
		mode string
		base any
		want *publirasplatformv1.HelpLinkPolicy
	}{
		{
			// What a platform set up before the choice existed stores.
			name: "official",
			mode: "official",
			want: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL},
		},
		{
			name: "custom",
			mode: "custom",
			base: "https://docs.example.com/fork",
			want: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM, CustomBaseUrl: "https://docs.example.com/fork"},
		},
		{
			name: "disabled",
			mode: "disabled",
			want: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
				WillReturnRows(platformConfigRowWithHelpLink(tc.mode, tc.base, 1, time.Now()))
			expectDefaultCurrencyLock(mock, false)

			resp, err := server.GetPlatformSettings(context.Background(), &publirasplatformv1.GetPlatformSettingsRequest{})
			if err != nil {
				t.Fatalf("GetPlatformSettings: %v", err)
			}
			got := resp.GetSettings().GetHelpLinkPolicy()
			if got.GetMode() != tc.want.GetMode() || got.GetCustomBaseUrl() != tc.want.GetCustomBaseUrl() {
				t.Fatalf("help_link_policy = %v, want %v", got, tc.want)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// A stored mode this build does not know leaves the console nothing it could
// link to on the operator's behalf, so the read fails rather than guessing.
func TestGetPlatformSettingsFailsOnAnUnusableHelpLinkMode(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
		WillReturnRows(platformConfigRowWithHelpLink("external", nil, 1, time.Now()))
	expectDefaultCurrencyLock(mock, false)

	_, err := server.GetPlatformSettings(context.Background(), &publirasplatformv1.GetPlatformSettingsRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetPlatformSettings code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestUpdatePlatformSettingsSavesTheHelpLinkPolicy(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRowWithHelpLink("official", nil, 2, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs("Europe/Berlin", "ja", testPlatformCurrency, "custom", "/help").
		WillReturnRows(platformConfigRowWithHelpLink("custom", "/help", 3, now))
	expectDefaultCurrencyLock(mock, false)
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectCommit()

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publirasplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "Europe/Berlin",
		DefaultLocale:    "ja",
		ExpectedRevision: 2,
		HelpLinkPolicy: &publirasplatformv1.HelpLinkPolicy{
			Mode:          publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM,
			CustomBaseUrl: " /help ",
		},
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	got := resp.GetSettings().GetHelpLinkPolicy()
	if got.GetMode() != publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM || got.GetCustomBaseUrl() != "/help" {
		t.Fatalf("help_link_policy = %v, want custom /help", got)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// The previous release's console sends no policy, and a screen that shows
// none sends it unspecified: either keeps the stored one, base included,
// while the rest of the save goes through.
func TestUpdatePlatformSettingsKeepsTheStoredHelpLinkPolicy(t *testing.T) {
	for _, tc := range []struct {
		name   string
		policy *publirasplatformv1.HelpLinkPolicy
	}{
		{name: "absent"},
		{name: "unspecified", policy: &publirasplatformv1.HelpLinkPolicy{CustomBaseUrl: "https://ignored.example"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)
			now := time.Now()
			mock.ExpectBegin()
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
				WillReturnRows(platformConfigRowWithHelpLink("custom", "https://docs.example.com", 2, now))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
				WithArgs("UTC", "ja", testPlatformCurrency, "custom", "https://docs.example.com").
				WillReturnRows(platformConfigRowWithHelpLink("custom", "https://docs.example.com", 3, now))
			expectDefaultCurrencyLock(mock, false)
			expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
			mock.ExpectCommit()

			_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publirasplatformv1.UpdatePlatformSettingsRequest{
				DefaultTimezone:  "UTC",
				DefaultLocale:    "ja",
				ExpectedRevision: 2,
				HelpLinkPolicy:   tc.policy,
			})
			if err != nil {
				t.Fatalf("UpdatePlatformSettings: %v", err)
			}
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// Leaving the custom mode clears the base, so the row never holds one nobody
// can see.
func TestUpdatePlatformSettingsClearsTheBaseOutsideTheCustomMode(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	now := time.Now()
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockPlatformConfig)).
		WillReturnRows(platformConfigRowWithHelpLink("custom", "/help", 2, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdatePlatformSettings)).
		WithArgs("Europe/Berlin", "ja", testPlatformCurrency, "disabled", nil).
		WillReturnRows(platformConfigRowWithHelpLink("disabled", nil, 3, now))
	expectDefaultCurrencyLock(mock, false)
	expectOperatorAuditLogInsert(mock, "platform_settings_updated", "platform_config", "platform")
	mock.ExpectCommit()

	resp, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publirasplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "Europe/Berlin",
		DefaultLocale:    "ja",
		ExpectedRevision: 2,
		HelpLinkPolicy:   &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED},
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings: %v", err)
	}
	if got := resp.GetSettings().GetHelpLinkPolicy(); got.GetMode() != publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED || got.GetCustomBaseUrl() != "" {
		t.Fatalf("help_link_policy = %v, want disabled without a base", got)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A refused policy names the field the console shows its error beside, and is
// refused before the save reads or writes anything, so every stored setting
// survives it.
func TestUpdatePlatformSettingsRejectsAnUnusableHelpLinkPolicy(t *testing.T) {
	for _, tc := range []struct {
		name   string
		policy *publirasplatformv1.HelpLinkPolicy
		field  string
	}{
		{
			name:   "custom without a base",
			policy: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM},
			field:  platformconfig.FieldHelpLinkBaseURL,
		},
		{
			name:   "protocol-relative base",
			policy: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM, CustomBaseUrl: "//evil.example"},
			field:  platformconfig.FieldHelpLinkBaseURL,
		},
		{
			name:   "base beside the official mode",
			policy: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL, CustomBaseUrl: "/help"},
			field:  platformconfig.FieldHelpLinkBaseURL,
		},
		{
			name:   "unknown mode",
			policy: &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode(99)},
			field:  platformconfig.FieldHelpLinkMode,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, mock := newOperatorHandlerTestServer(t)

			_, err := server.UpdatePlatformSettings(newPlatformSettingsActorContext(), &publirasplatformv1.UpdatePlatformSettingsRequest{
				DefaultTimezone:  "UTC",
				DefaultLocale:    "ja",
				ExpectedRevision: 1,
				HelpLinkPolicy:   tc.policy,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
			}
			assertFieldViolation(t, err, tc.field)
			assertOperatorHandlerExpectations(t, mock)
		})
	}
}

// The signed-out screens have no session to read the settings with, so the
// policy travels with the setup status they already read.
func TestCheckSetupStatusAnswersTheSavedHelpLinkPolicy(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
		WillReturnRows(platformConfigRowWithHelpLink("custom", "/help", 1, time.Now()))

	resp, err := server.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	got := resp.GetHelpLinkPolicy()
	if got.GetMode() != publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM || got.GetCustomBaseUrl() != "/help" {
		t.Fatalf("help_link_policy = %v, want custom /help", got)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// Before setup nothing is saved, and the console has to tell that from a
// platform that chose the official documentation: only the second is a choice
// to link anywhere.
func TestCheckSetupStatusAnswersNoHelpLinkPolicyBeforeSetup(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(0)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).WillReturnError(sql.ErrNoRows)

	resp, err := server.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus: %v", err)
	}
	if resp.HelpLinkPolicy != nil {
		t.Fatalf("help_link_policy = %v, want absent", resp.HelpLinkPolicy)
	}
	assertOperatorHandlerExpectations(t, mock)
}

func TestCheckSetupStatusFailsOnAnUnusableHelpLinkMode(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.CountPlatformUsers)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int32(1)))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
		WillReturnRows(platformConfigRowWithHelpLink("external", nil, 1, time.Now()))

	_, err := server.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("CheckSetupStatus code = %v, want internal (err=%v)", connect.CodeOf(err), err)
	}
	assertOperatorHandlerExpectations(t, mock)
}

// A setup whose policy is refused creates nothing, not even the operator, and
// is refused before the password is hashed.
func TestCreateInitialUserRejectsAnUnusableHelpLinkPolicy(t *testing.T) {
	server, mock := newOperatorHandlerTestServer(t)

	_, err := server.CreateInitialUser(context.Background(), &publirasplatformv1.CreateInitialUserRequest{
		Name:            "Admin User",
		Email:           "admin@example.com",
		Password:        "secure-password-123",
		DefaultLocale:   "en",
		DefaultTimezone: tenanttz.Default,
		HelpLinkPolicy: &publirasplatformv1.HelpLinkPolicy{
			Mode:          publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM,
			CustomBaseUrl: "https://user:secret@docs.example.com",
		},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateInitialUser code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertFieldViolation(t, err, platformconfig.FieldHelpLinkBaseURL)
	assertOperatorHandlerExpectations(t, mock)
}
