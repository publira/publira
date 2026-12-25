package adminapi

import (
	"context"
	"database/sql"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"
	"github.com/lib/pq"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func TestGetTenantTimezoneReturnsConfiguredValue(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookupWithTimezone(mock, tenantID, "TENANT001", now, "America/Los_Angeles")
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantTimezoneRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenantTimezone: %v", err)
	}
	if resp.Timezone != "America/Los_Angeles" {
		t.Fatalf("timezone = %q, want America/Los_Angeles", resp.Timezone)
	}
	assertExpectations(t, mock)
}

func TestGetTenantTimezoneFallsBackToDefault(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookupWithTimezone(mock, tenantID, "TENANT001", now, "")
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantTimezoneRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenantTimezone: %v", err)
	}
	if resp.Timezone != "UTC" {
		t.Fatalf("timezone = %q, want UTC", resp.Timezone)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantTimezonePersistsIANAName(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdateTenantTimezone)).
		WithArgs("Europe/Berlin", tenantID).
		WillReturnRows(sqlmock.NewRows(tenantColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example", "Tenant", now, "active", nil, "Europe/Berlin", "ja", testSupportedLocalesRow, nil, nil))
	expectAdminAuditLogInsert(mock)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.UpdateTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantTimezoneRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Timezone: "  Europe/Berlin  ",
	})
	if err != nil {
		t.Fatalf("UpdateTenantTimezone: %v", err)
	}
	if resp.Timezone != "Europe/Berlin" {
		t.Fatalf("timezone = %q, want Europe/Berlin", resp.Timezone)
	}
	assertExpectations(t, mock)
}

// The cache drop a single-statement save owes is recorded in the save's own
// transaction, so the two commit together and nothing can lose the drop
// between them.
func TestUpdateTenantTimezoneRecordsItsInvalidationBeforeCommitting(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	ts, mock := newTestAdminServer(t, revalidations.attach)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdateTenantTimezone)).
		WithArgs("Europe/Berlin", tenantID).
		WillReturnRows(sqlmock.NewRows(tenantColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example", "Tenant", now, "active", nil, "Europe/Berlin", "ja", testSupportedLocalesRow, nil, nil))
	expectAdminAuditLogInsert(mock)
	expectRevalidationRecord(mock, tenantID)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	if _, err := client.UpdateTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantTimezoneRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Timezone: "Europe/Berlin",
	}); err != nil {
		t.Fatalf("UpdateTenantTimezone: %v", err)
	}
	want := tenantTimezoneRevalidateTags(tenantID.String())
	slices.Sort(want)
	revalidations.waitForTags(t, want)
	assertExpectations(t, mock)
}

// A save whose cache drop cannot be recorded is rolled back rather than
// committed with nothing owing the drop.
func TestUpdateTenantTimezoneRollsBackWhenItsInvalidationCannotBeRecorded(t *testing.T) {
	revalidations := newRevalidateRecorder(t)
	ts, mock := newTestAdminServer(t, revalidations.attach)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdateTenantTimezone)).
		WithArgs("Europe/Berlin", tenantID).
		WillReturnRows(sqlmock.NewRows(tenantColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example", "Tenant", now, "active", nil, "Europe/Berlin", "ja", testSupportedLocalesRow, nil, nil))
	expectAdminAuditLogInsert(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.InsertOutboxEvent)).
		WillReturnError(sql.ErrConnDone)
	mock.ExpectRollback()

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantTimezoneRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Timezone: "Europe/Berlin",
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("UpdateTenantTimezone code = %v, want internal", connect.CodeOf(err))
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantTimezoneRejectsInvalidValues(t *testing.T) {
	tests := []struct {
		name     string
		timezone string
	}{
		{name: "empty", timezone: ""},
		{name: "blank", timezone: "   "},
		{name: "unknown zone", timezone: "Mars/Olympus_Mons"},
		{name: "utc offset", timezone: "+09:00"},
		{name: "process local zone", timezone: "Local"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			_, err := client.UpdateTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantTimezoneRequest{
				Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				Timezone: tt.timezone,
			})
			if err == nil {
				t.Fatal("UpdateTenantTimezone: expected error")
			}
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
			assertBadRequestField(t, err, "timezone")
			// No UPDATE is expected: the stored value must survive a rejected request.
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateTenantTimezoneRequiresTenantAdmin(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantTimezone(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantTimezoneRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Timezone: "Europe/Berlin",
	})
	if err == nil {
		t.Fatal("UpdateTenantTimezone: expected error")
	}
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodePermissionDenied)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantTimezoneRequiresSession(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	tenantID := uuid.Must(uuid.NewV7())

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantTimezone(context.Background(), &publiraadminv1.UpdateTenantTimezoneRequest{
		Tenant:   &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		Timezone: "Europe/Berlin",
	})
	if err == nil {
		t.Fatal("UpdateTenantTimezone: expected error")
	}
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeUnauthenticated)
	}
	assertExpectations(t, mock)
}

func TestGetTenantDefaultLocaleReturnsConfiguredValue(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookupWithDefaultLocale(mock, tenantID, "TENANT001", now, "en")
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantDefaultLocaleRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenantDefaultLocale: %v", err)
	}
	if resp.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.DefaultLocale)
	}
	if !slices.Equal(resp.SupportedLocales, locale.Supported) {
		t.Fatalf("supported_locales = %q, want %q", resp.SupportedLocales, locale.Supported)
	}
	assertExpectations(t, mock)
}

// tenants.default_locale is NOT NULL with a non-blank CHECK and every write
// path validates it, so a row this cannot resolve is a data fault. It is
// reported instead of being answered with the platform's language or any other
// stand-in — the console would offer to save that back over the stored value.
func TestGetTenantDefaultLocaleFailsOnAnUnusableStoredValue(t *testing.T) {
	tests := []struct {
		name   string
		stored string
	}{
		{name: "blank", stored: ""},
		{name: "unsupported code", stored: "fr"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookupWithDefaultLocale(mock, tenantID, "TENANT001", now, tt.stored)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			_, err := client.GetTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantDefaultLocaleRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("GetTenantDefaultLocale code = %v, want internal (err=%v)", connect.CodeOf(err), err)
			}
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateTenantDefaultLocalePersistsSupportedCode(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	mock.ExpectBegin()
	// The default and the set go in the one UPDATE, the set deduplicated and
	// in registry order.
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpdateTenantDefaultLocale)).
		WithArgs("en", pq.Array([]string{"en", "ko"}), tenantID).
		WillReturnRows(sqlmock.NewRows(tenantColumns()).
			AddRow(tenantID, "TENANT001", "tenant.example", "Tenant", now, "active", nil, "UTC", "en", "{en,ko}", nil, nil))
	expectAdminAuditLogInsert(mock)
	// The save changed the row, so every search document of the tenant is
	// written again.
	expectCatalogIndexSync(mock, tenantID, "tenant", tenantID)
	mock.ExpectCommit()

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.UpdateTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantDefaultLocaleRequest{
		Tenant:           &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		DefaultLocale:    "  en  ",
		SupportedLocales: []string{"ko", "en", " ko "},
	})
	if err != nil {
		t.Fatalf("UpdateTenantDefaultLocale: %v", err)
	}
	if resp.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.DefaultLocale)
	}
	if want := []string{"en", "ko"}; !slices.Equal(resp.SupportedLocales, want) {
		t.Fatalf("supported_locales = %q, want %q", resp.SupportedLocales, want)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantDefaultLocaleRejectsUnusableSupportedLocales(t *testing.T) {
	tests := []struct {
		name             string
		supportedLocales []string
	}{
		{name: "empty", supportedLocales: nil},
		{name: "default left out", supportedLocales: []string{"en", "ko"}},
		{name: "unknown code", supportedLocales: []string{"ja", "fr"}},
		{name: "blank element", supportedLocales: []string{"ja", ""}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			_, err := client.UpdateTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantDefaultLocaleRequest{
				Tenant:           &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				DefaultLocale:    "ja",
				SupportedLocales: tt.supportedLocales,
			})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeInvalidArgument, err)
			}
			// No UPDATE is expected: the stored values must survive a rejected request.
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateTenantDefaultLocaleRejectsInvalidValues(t *testing.T) {
	tests := []struct {
		name   string
		locale string
	}{
		{name: "empty", locale: ""},
		{name: "blank", locale: "   "},
		{name: "unknown code", locale: "fr"},
		{name: "wrong case", locale: "EN"},
		{name: "bcp47 region", locale: "en-US"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			_, err := client.UpdateTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantDefaultLocaleRequest{
				Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
				DefaultLocale: tt.locale,
			})
			if err == nil {
				t.Fatal("UpdateTenantDefaultLocale: expected error")
			}
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
			// No UPDATE is expected: the stored value must survive a rejected request.
			assertExpectations(t, mock)
		})
	}
}

func TestUpdateTenantDefaultLocaleRequiresTenantAdmin(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantDefaultLocale(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantDefaultLocaleRequest{
		Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		DefaultLocale: "en",
	})
	if err == nil {
		t.Fatal("UpdateTenantDefaultLocale: expected error")
	}
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodePermissionDenied)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantDefaultLocaleRequiresSession(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	tenantID := uuid.Must(uuid.NewV7())

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantDefaultLocale(context.Background(), &publiraadminv1.UpdateTenantDefaultLocaleRequest{
		Tenant:        &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		DefaultLocale: "en",
	})
	if err == nil {
		t.Fatal("UpdateTenantDefaultLocale: expected error")
	}
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeUnauthenticated)
	}
	assertExpectations(t, mock)
}

func tenantConfigColumns() []string {
	return []string{"tenant_id", "created_at", "updated_at", "comment_mode", "comment_auto_hide_report_threshold", "episode_rating_mode", "age_verification", "purchase_availability", "app_store_url", "google_play_url", "terms_page_id", "privacy_page_id", "android_application_id", "android_sha256_cert_fingerprints", "ios_team_id", "ios_bundle_identifier", "app_purchase_route", "reader_icon_policy", "creator_pages_enabled", "creator_pages_show_sales", "episode_review_required", "invoice_legal_name", "invoice_registration_number", "withholding_rate_bps", "tips_enabled", "tip_amounts"}
}

func tenantConfigRow(tenantID uuid.UUID, now time.Time, mode string, threshold int32) *sqlmock.Rows {
	return tenantConfigRowWithAgeVerification(tenantID, now, mode, threshold, ageverification.None)
}

func tenantConfigRowWithAgeVerification(tenantID uuid.UUID, now time.Time, mode string, threshold int32, rule string) *sqlmock.Rows {
	return sqlmock.NewRows(tenantConfigColumns()).
		AddRow(tenantID, now, now, mode, threshold, "single", rule, "all", nil, nil, nil, nil, nil, "{}", nil, nil, "external_checkout", "upload", false, false, false, nil, nil, nil, false, "{}")
}

// expectTenantConfigLockedAs expects a settings save to lock the tenant's
// config row before comparing against it, and answers rows.
func expectTenantConfigLockedAs(mock sqlmock.Sqlmock, tenantID uuid.UUID, rows *sqlmock.Rows) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.LockTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(rows)
}

func expectTenantConfigWithCommentSettings(
	mock sqlmock.Sqlmock,
	tenantID uuid.UUID,
	now time.Time,
	mode string,
	threshold int32,
) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(tenantConfigRow(tenantID, now, mode, threshold))
}

func TestGetTenantCommentSettingsReturnsTheStoredValues(t *testing.T) {
	tests := []struct {
		name          string
		mode          string
		threshold     int32
		want          publirattypesv1.CommentMode
		wantThreshold uint32
	}{
		{name: "disabled", mode: "disabled", threshold: 3, want: publirattypesv1.CommentMode_COMMENT_MODE_DISABLED, wantThreshold: 3},
		{name: "immediate", mode: "immediate", threshold: 5, want: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE, wantThreshold: 5},
		{name: "approval required", mode: "approval_required", threshold: 1, want: publirattypesv1.CommentMode_COMMENT_MODE_APPROVAL_REQUIRED, wantThreshold: 1},
		{name: "automatic removal turned off", mode: "immediate", threshold: 0, want: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE, wantThreshold: 0},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			expectTenantConfigWithCommentSettings(mock, tenantID, now, tt.mode, tt.threshold)

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			resp, err := client.GetTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantCommentSettingsRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenantCommentSettings: %v", err)
			}
			if resp.CommentMode != tt.want {
				t.Fatalf("comment_mode = %v, want %v", resp.CommentMode, tt.want)
			}
			if resp.AutoHideReportThreshold != tt.wantThreshold {
				t.Fatalf("auto_hide_report_threshold = %d, want %d", resp.AutoHideReportThreshold, tt.wantThreshold)
			}
			assertExpectations(t, mock)
		})
	}
}

// A tenant with no config row has chosen nothing about commenting, which is the
// answer the columns' own defaults give too.
func TestGetTenantCommentSettingsReportsTheColumnDefaultsWithoutAConfigRow(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantCommentSettingsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenantCommentSettings: %v", err)
	}
	if resp.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("comment_mode = %v, want COMMENT_MODE_DISABLED", resp.CommentMode)
	}
	if resp.AutoHideReportThreshold != defaultCommentAutoHideReportThreshold {
		t.Fatalf("auto_hide_report_threshold = %d, want %d", resp.AutoHideReportThreshold, defaultCommentAutoHideReportThreshold)
	}
	assertExpectations(t, mock)
}

// A stored mode this build cannot act on is reported rather than answered with a
// stand-in: the console would otherwise show a policy the posting path refuses.
func TestGetTenantCommentSettingsFailsOnAnUnsupportedStoredMode(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	expectTenantConfigWithCommentSettings(mock, tenantID, now, "members_only", 3)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.GetTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantCommentSettingsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("GetTenantCommentSettings: expected error")
	}
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	assertExpectations(t, mock)
}

func TestTenantCommentSettingsRevalidateTags(t *testing.T) {
	tags := tenantCommentSettingsRevalidateTags(" tenant-id ")
	if len(tags) != 2 || tags[0] != "tenant:tenant-id:site" || tags[1] != "tenant:tenant-id:series:detail" {
		t.Fatalf("tenantCommentSettingsRevalidateTags() = %v, want [tenant:tenant-id:site tenant:tenant-id:series:detail]", tags)
	}
}

func TestUpdateTenantCommentSettingsPersistsTheChosenValues(t *testing.T) {
	tests := []struct {
		name      string
		mode      publirattypesv1.CommentMode
		threshold uint32
		want      string
	}{
		{name: "disabled", mode: publirattypesv1.CommentMode_COMMENT_MODE_DISABLED, threshold: 3, want: "disabled"},
		{name: "immediate", mode: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE, threshold: 7, want: "immediate"},
		{name: "approval required", mode: publirattypesv1.CommentMode_COMMENT_MODE_APPROVAL_REQUIRED, threshold: 1, want: "approval_required"},
		{name: "automatic removal turned off", mode: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE, threshold: 0, want: "immediate"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectBegin()
			// Stored values none of the cases asks for, so every case is a change.
			expectTenantConfigLockedAs(mock, tenantID, tenantConfigRow(tenantID, now, "immediate", 10))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpsertTenantCommentSettings)).
				WithArgs(tenantID, tt.want, int32(tt.threshold)).
				WillReturnRows(tenantConfigRow(tenantID, now, tt.want, int32(tt.threshold)))
			expectAdminAuditLogInsert(mock)
			mock.ExpectCommit()

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			resp, err := client.UpdateTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantCommentSettingsRequest{
				AutoHideReportThreshold: tt.threshold,
				CommentMode:             tt.mode,
				Tenant:                  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("UpdateTenantCommentSettings: %v", err)
			}
			if resp.CommentMode != tt.mode {
				t.Fatalf("comment_mode = %v, want %v", resp.CommentMode, tt.mode)
			}
			if resp.AutoHideReportThreshold != tt.threshold {
				t.Fatalf("auto_hide_report_threshold = %d, want %d", resp.AutoHideReportThreshold, tt.threshold)
			}
			assertExpectations(t, mock)
		})
	}
}

// A threshold above the ceiling is rejected rather than clamped: a tenant that
// mistyped one is told, instead of having a number they never chose saved as
// their policy.
func TestUpdateTenantCommentSettingsRejectsAThresholdAboveTheCeiling(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantCommentSettingsRequest{
		AutoHideReportThreshold: maxCommentAutoHideReportThreshold + 1,
		CommentMode:             publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE,
		Tenant:                  &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("UpdateTenantCommentSettings: expected error")
	}
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	// No write is expected: the stored value must survive a rejected request.
	assertExpectations(t, mock)
}

// An unset field names no mode. Turning commenting off is
// COMMENT_MODE_DISABLED, so reading the zero value as "off" would let a request
// that chose nothing overwrite a tenant's live setting.
func TestUpdateTenantCommentSettingsRejectsUnspecified(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantCommentSettingsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("UpdateTenantCommentSettings: expected error")
	}
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	// No write is expected: the stored value must survive a rejected request.
	assertExpectations(t, mock)
}

func TestUpdateTenantCommentSettingsRequiresTenantAdmin(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantCommentSettings(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantCommentSettingsRequest{
		Tenant:      &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		CommentMode: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE,
	})
	if err == nil {
		t.Fatal("UpdateTenantCommentSettings: expected error")
	}
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodePermissionDenied)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantCommentSettingsRequiresSession(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	tenantID := uuid.Must(uuid.NewV7())

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantCommentSettings(context.Background(), &publiraadminv1.UpdateTenantCommentSettingsRequest{
		Tenant:      &publirattypesv1.TenantContext{TenantId: tenantID.String()},
		CommentMode: publirattypesv1.CommentMode_COMMENT_MODE_IMMEDIATE,
	})
	if err == nil {
		t.Fatal("UpdateTenantCommentSettings: expected error")
	}
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeUnauthenticated)
	}
	assertExpectations(t, mock)
}

func TestGetTenantAgeVerificationReturnsTheStoredRule(t *testing.T) {
	tests := []struct {
		name   string
		stored string
		want   publirattypesv1.AgeVerification
	}{
		{name: "none", stored: ageverification.None, want: publirattypesv1.AgeVerification_AGE_VERIFICATION_NONE},
		{name: "r18", stored: ageverification.R18, want: publirattypesv1.AgeVerification_AGE_VERIFICATION_R18},
		{name: "r15 and r18", stored: ageverification.R15AndR18, want: publirattypesv1.AgeVerification_AGE_VERIFICATION_R15_AND_R18},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
				WithArgs(tenantID).
				WillReturnRows(tenantConfigRowWithAgeVerification(tenantID, now, "disabled", 3, tt.stored))

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			resp, err := client.GetTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantAgeVerificationRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenantAgeVerification: %v", err)
			}
			if resp.AgeVerification != tt.want {
				t.Fatalf("age_verification = %v, want %v", resp.AgeVerification, tt.want)
			}
			assertExpectations(t, mock)
		})
	}
}

// A tenant with no config row has chosen nothing, which is the answer the
// column's own default gives too.
func TestGetTenantAgeVerificationReportsNoneWithoutAConfigRow(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantAgeVerificationRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenantAgeVerification: %v", err)
	}
	if resp.AgeVerification != publirattypesv1.AgeVerification_AGE_VERIFICATION_NONE {
		t.Fatalf("age_verification = %v, want AGE_VERIFICATION_NONE", resp.AgeVerification)
	}
	assertExpectations(t, mock)
}

// A stored rule this build cannot act on is reported rather than answered with
// a stand-in: either stand-in is a policy the tenant did not choose, applied to
// its whole catalogue.
func TestGetTenantAgeVerificationFailsOnAnUnsupportedStoredRule(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(tenantConfigRowWithAgeVerification(tenantID, now, "disabled", 3, "everything"))

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.GetTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.GetTenantAgeVerificationRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("GetTenantAgeVerification: expected error")
	}
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	assertExpectations(t, mock)
}

func TestUpdateTenantAgeVerificationPersistsTheChosenRule(t *testing.T) {
	tests := []struct {
		name string
		rule publirattypesv1.AgeVerification
		want string
	}{
		{name: "none", rule: publirattypesv1.AgeVerification_AGE_VERIFICATION_NONE, want: ageverification.None},
		{name: "r18", rule: publirattypesv1.AgeVerification_AGE_VERIFICATION_R18, want: ageverification.R18},
		{name: "r15 and r18", rule: publirattypesv1.AgeVerification_AGE_VERIFICATION_R15_AND_R18, want: ageverification.R15AndR18},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ts, mock := newTestAdminServer(t)
			now := time.Now()
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
			expectTenantScope(mock, tenantID, now)
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)
			previous := ageverification.R18
			if tt.want == ageverification.R18 {
				previous = ageverification.None
			}
			mock.ExpectBegin()
			expectTenantConfigLockedAs(mock, tenantID, tenantConfigRowWithAgeVerification(tenantID, now, "disabled", 3, previous))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UpsertTenantAgeVerification)).
				WithArgs(tenantID, tt.want).
				WillReturnRows(tenantConfigRowWithAgeVerification(tenantID, now, "disabled", 3, tt.want))
			expectAdminAuditLogInsert(mock)
			mock.ExpectCommit()

			client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
			resp, err := client.UpdateTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantAgeVerificationRequest{
				AgeVerification: tt.rule,
				Tenant:          &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("UpdateTenantAgeVerification: %v", err)
			}
			if resp.AgeVerification != tt.rule {
				t.Fatalf("age_verification = %v, want %v", resp.AgeVerification, tt.rule)
			}
			assertExpectations(t, mock)
		})
	}
}

// An unspecified rule is a caller that chose nothing. Turning verification off
// is AGE_VERIFICATION_NONE, so an empty field writes nothing at all.
func TestUpdateTenantAgeVerificationRejectsUnspecified(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAdmin)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantAgeVerificationRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("UpdateTenantAgeVerification: expected error")
	}
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
	assertExpectations(t, mock)
}

// Who a tenant lets read its rated work is a tenant admin's decision, the way
// every other tenant setting is.
func TestUpdateTenantAgeVerificationRequiresTenantAdmin(t *testing.T) {
	ts, mock := newTestAdminServer(t)
	now := time.Now()
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantEditor)
	expectTenantScope(mock, tenantID, now)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

	client := publiraadminv1connect.NewTenantSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdateTenantAgeVerification(testutil.WithBearer(context.Background(), sessionToken), &publiraadminv1.UpdateTenantAgeVerificationRequest{
		AgeVerification: publirattypesv1.AgeVerification_AGE_VERIFICATION_R18,
		Tenant:          &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err == nil {
		t.Fatal("UpdateTenantAgeVerification: expected error")
	}
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodePermissionDenied)
	}
	assertExpectations(t, mock)
}
