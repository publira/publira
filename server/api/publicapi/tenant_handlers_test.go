package publicapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/google/uuid"
	"github.com/lib/pq"

	"github.com/publira/publira/server/internal/ageverification"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/secretcrypto"
)

func tenantThemeSelectColumns() []string {
	return []string{
		"tenant_id",
		"background_color",
		"foreground_color",
		"surface_color",
		"surface_foreground_color",
		"card_color",
		"card_foreground_color",
		"popover_color",
		"popover_foreground_color",
		"primary_color",
		"primary_foreground_color",
		"secondary_color",
		"secondary_foreground_color",
		"accent_color",
		"accent_foreground_color",
		"muted_color",
		"muted_foreground_color",
		"border_color",
		"input_color",
		"ring_color",
		"success_color",
		"success_foreground_color",
		"warning_color",
		"warning_foreground_color",
		"destructive_color",
		"destructive_foreground_color",
		"info_color",
		"info_foreground_color",
		"serif_font_family",
		"sans_font_family",
		"icon_image_id",
		"icon_image_updated_at",
		"logo_image_id",
		"logo_image_updated_at",
		"sign_in_image_id",
		"sign_in_image_updated_at",
		"updated_at",
	}
}

func tenantThemeSelectRow(tenantID uuid.UUID, primaryColor string, now time.Time) []driver.Value {
	return tenantThemeSelectRowWithBrandingImages(tenantID, primaryColor, now, uuid.NullUUID{}, uuid.NullUUID{}, uuid.NullUUID{})
}

func tenantThemeSelectRowWithBrandingImages(
	tenantID uuid.UUID,
	primaryColor string,
	now time.Time,
	iconImageID uuid.NullUUID,
	logoImageID uuid.NullUUID,
	signInImageID uuid.NullUUID,
) []driver.Value {
	iconUpdatedAt := sql.NullTime{}
	if iconImageID.Valid {
		iconUpdatedAt = sql.NullTime{Time: now, Valid: true}
	}
	logoUpdatedAt := sql.NullTime{}
	if logoImageID.Valid {
		logoUpdatedAt = sql.NullTime{Time: now, Valid: true}
	}
	signInUpdatedAt := sql.NullTime{}
	if signInImageID.Valid {
		signInUpdatedAt = sql.NullTime{Time: now, Valid: true}
	}
	return []driver.Value{
		tenantID,
		"#f5f5f2",
		"#1f1d1a",
		"#fafaf8",
		"#1f1d1a",
		"#ffffff",
		"#1f1d1a",
		"#ffffff",
		"#1f1d1a",
		primaryColor,
		"#ffffff",
		"#c63d17",
		"#ffffff",
		"#e3e9f5",
		"#22407a",
		"#e8e8e3",
		"#5f5e59",
		"#d6d6d0",
		"#cfcfc8",
		"#2b4c8c",
		"#2a6b3f",
		"#ffffff",
		"#8a5a0b",
		"#ffffff",
		"#8f1d1d",
		"#ffffff",
		"#2f5d8a",
		"#ffffff",
		"",
		"",
		iconImageID,
		iconUpdatedAt,
		logoImageID,
		logoUpdatedAt,
		signInImageID,
		signInUpdatedAt,
		now,
	}
}

// expectNoBrandMarks answers the brand marks of a tenant that has uploaded
// none.
func expectNoBrandMarks(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublicTenantBrandMarks)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"kind", "image_id", "image_updated_at", "terms_url", "terms_accepted_at"}))
}

// expectSignInProvidersUnavailable answers the sign-in settings of a tenant
// that has saved none.
func expectSignInProvidersUnavailable(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantAppleSignInConfig)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantGoogleSignInConfig)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantMicrosoftSignInConfig)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
}

// expectNoSiteCopy answers the site copy GetTenant reads for a tenant that has
// written none in any locale.
func expectNoSiteCopy(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigTranslationFor)).
		WithArgs(tenantID, sqlmock.AnyArg()).
		WillReturnError(sql.ErrNoRows)
}

// expectSiteCopy answers the site copy GetTenant reads for locale with the
// translation the database picked, which is in pickedLocale.
func expectSiteCopy(mock sqlmock.Sqlmock, tenantID uuid.UUID, locale, pickedLocale, copyright, description, tagline string) {
	now := time.Now()
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigTranslationFor)).
		WithArgs(tenantID, locale).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "tenant_id", "locale", "site_tagline", "site_description", "copyright_text", "created_at", "updated_at",
		}).AddRow(uuid.Must(uuid.NewV7()), tenantID, pickedLocale, tagline, description, copyright, now, now))
}

// expectPaymentsUnavailable answers the payment settings of a tenant that has
// saved none, and so sells in JPY.
func expectPaymentsUnavailable(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows(publicPaymentProviderColumns()))
	expectTenantCurrency(mock, tenantID, "")
}

// expectNoPromotionCodes answers that the tenant holds no live promotion code.
func expectNoPromotionCodes(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.TenantHasLivePromotionCode)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"has_live_code"}).AddRow(false))
}

// expectTenantCurrency answers the currency the tenant has saved, or that it
// has saved none when currency is empty, which leaves the tenant on the
// platform's JPY.
func expectTenantCurrency(mock sqlmock.Sqlmock, tenantID uuid.UUID, currency string) {
	query := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantCurrency)).WithArgs(tenantID)
	if currency == "" {
		query.WillReturnError(sql.ErrNoRows)
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformDefaultCurrency)).
			WillReturnRows(sqlmock.NewRows([]string{"default_currency"}).AddRow("JPY"))
		return
	}
	query.WillReturnRows(sqlmock.NewRows([]string{"currency"}).AddRow(currency))
}

// getTenantRead names one read GetTenant makes once it has the tenant, or the
// few reads that together answer one setting.
type getTenantRead int

// In the order GetTenant makes them.
const (
	readTenantConfig getTenantRead = iota
	readSiteCopy
	readTaxRate
	readPayments
	readPromotionCodes
	readStores
	readTheme
	readDarkTheme
	readBrandMarks
	readSignInProviders
	readSignUpSettings
	readWebPushKey
)

// getTenantAnswer sets up what a read answers.
type getTenantAnswer func(mock sqlmock.Sqlmock, tenantID uuid.UUID)

// getTenantAnswers holds the answers of the reads a test is about.
type getTenantAnswers map[getTenantRead]getTenantAnswer

// expectGetTenantReads expects every read GetTenant makes once it has the
// tenant. A read that answers does not name is answered for a tenant that has
// saved nothing.
func expectGetTenantReads(mock sqlmock.Sqlmock, tenantID uuid.UUID, answers getTenantAnswers) {
	expectGetTenantReadsThrough(mock, tenantID, readWebPushKey, answers)
}

// expectGetTenantReadsThrough is expectGetTenantReads for a GetTenant that
// fails on what last answers, and so makes none of the reads after it.
func expectGetTenantReadsThrough(mock sqlmock.Sqlmock, tenantID uuid.UUID, last getTenantRead, answers getTenantAnswers) {
	nothingSaved := [...]getTenantAnswer{
		readTenantConfig:   answerError(dbmodels.GetTenantConfigByTenantID, sql.ErrNoRows),
		readSiteCopy:       expectNoSiteCopy,
		readTaxRate:        answerError(dbmodels.GetCurrentTenantTaxRate, sql.ErrNoRows),
		readPayments:       expectPaymentsUnavailable,
		readPromotionCodes: expectNoPromotionCodes,
		// Read only for a tenant that sells through the stores.
		readStores:          func(sqlmock.Sqlmock, uuid.UUID) {},
		readTheme:           answerError(dbmodels.GetTenantThemeByTenantID, sql.ErrNoRows),
		readDarkTheme:       answerError(dbmodels.GetTenantDarkThemeByTenantID, sql.ErrNoRows),
		readBrandMarks:      expectNoBrandMarks,
		readSignInProviders: expectSignInProvidersUnavailable,
		readSignUpSettings:  answerError(dbmodels.GetTenantSignUpSettings, sql.ErrNoRows),
		readWebPushKey: func(mock sqlmock.Sqlmock, _ uuid.UUID) {
			expectPublishedWebPushPublicKey(mock, "")
		},
	}
	for read, answer := range nothingSaved[:last+1] {
		if replaced, ok := answers[getTenantRead(read)]; ok {
			answer = replaced
		}
		answer(mock, tenantID)
	}
}

// answerError answers query, whose one argument is the tenant, with err.
func answerError(query string, err error) getTenantAnswer {
	return func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
		mock.ExpectQuery(regexp.QuoteMeta(query)).
			WithArgs(tenantID).
			WillReturnError(err)
	}
}

// answerTenantConfig answers the config row of a tenant that has saved the
// columns given.
func answerTenantConfig(now time.Time, saved savedColumns) getTenantAnswer {
	return func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
		expectTenantConfig(mock, tenantID, now, saved)
	}
}

// answerTheme answers the theme with row.
func answerTheme(row []driver.Value) getTenantAnswer {
	return func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantThemeByTenantID)).
			WithArgs(tenantID).
			WillReturnRows(sqlmock.NewRows(tenantThemeSelectColumns()).AddRow(row...))
	}
}

func TestGetTenantIncludesTheme(t *testing.T) {
	_, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("GenerateVAPIDKeys: %v", err)
	}
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, getTenantAnswers{
		readTenantConfig: answerTenantConfig(now, nil),
		readSiteCopy: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			expectSiteCopy(mock, tenantID, "ja", "ja", "© Publira", "Site description", "Tagline")
		},
		readTheme: answerTheme(tenantThemeSelectRow(tenantID, "#112233", now)),
		readWebPushKey: func(mock sqlmock.Sqlmock, _ uuid.UUID) {
			expectPublishedWebPushPublicKey(mock, publicKey)
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.TenantPublicId != "TENANT001" {
		t.Fatalf("tenant_public_id = %q, want TENANT001", resp.TenantPublicId)
	}
	if resp.CopyrightText != "© Publira" {
		t.Fatalf("copyright_text = %q, want © Publira", resp.CopyrightText)
	}
	if resp.Theme == nil {
		t.Fatal("theme is nil, want populated theme")
	}
	if resp.Theme.PrimaryColor != "#112233" {
		t.Fatalf("theme.primary_color = %q, want #112233", resp.Theme.PrimaryColor)
	}
	if resp.Theme.BackgroundColor != "#f5f5f2" {
		t.Fatalf("theme.background_color = %q, want #f5f5f2", resp.Theme.BackgroundColor)
	}
	if len(resp.Theme.SignInImageVariants) != 0 || resp.Theme.SignInImageUpdatedAt != "" {
		t.Fatalf("theme sign-in image = %d variants updated at %q, want none", len(resp.Theme.SignInImageVariants), resp.Theme.SignInImageUpdatedAt)
	}
	if resp.DarkTheme != nil {
		t.Fatalf("dark_theme = %+v, want nil for a tenant without one", resp.DarkTheme)
	}
	if resp.Timezone != "UTC" {
		t.Fatalf("timezone = %q, want UTC", resp.Timezone)
	}
	if resp.DefaultLocale != "ja" {
		t.Fatalf("default_locale = %q, want ja", resp.DefaultLocale)
	}
	if resp.WebPushVapidPublicKey != publicKey {
		t.Fatalf("web_push_vapid_public_key = %q, want %q", resp.WebPushVapidPublicKey, publicKey)
	}
	assertPublicExpectations(t, mock)
}

// The copy is read in the reader's locale, and what the database picks for it
// is answered as it is: a tenant that wrote its copy only in ja answers that
// copy to a reader in en.
func TestGetTenantReadsTheSiteCopyInTheReadersLocale(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, getTenantAnswers{
		readSiteCopy: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			expectSiteCopy(mock, tenantID, "en", "ja", "© Hoshi Shobo", "Comics from Hoshi Shobo", "Read tonight")
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		Locale: "en",
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.CopyrightText != "© Hoshi Shobo" || resp.SiteDescription != "Comics from Hoshi Shobo" || resp.SiteTagline != "Read tonight" {
		t.Fatalf("site copy = %q / %q / %q, want the copy the database picked", resp.CopyrightText, resp.SiteDescription, resp.SiteTagline)
	}
	assertPublicExpectations(t, mock)
}

func TestGetTenantRefusesAnUnsupportedLocale(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantLookup(mock, tenantID, "TENANT001", time.Now())

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
		Locale: "xx",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("GetTenant code = %v, want invalid_argument", connect.CodeOf(err))
	}
	assertPublicExpectations(t, mock)
}

// A failed read of the copy is not answered as a tenant that wrote none, which
// web-storefront would cache.
func TestGetTenantFailsWhenTheSiteCopyCannotBeRead(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	expectTenantLookup(mock, tenantID, "TENANT001", time.Now())
	expectGetTenantReadsThrough(mock, tenantID, readSiteCopy, getTenantAnswers{
		readSiteCopy: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantConfigTranslationFor)).
				WithArgs(tenantID, "ja").
				WillReturnError(sql.ErrConnDone)
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant code = %v, want internal", connect.CodeOf(err))
	}
	assertPublicExpectations(t, mock)
}

// The theme carries the icon, the logo, and the sign-in image as variants, so a
// tenant with all three set exercises the one-statement variant read and the
// split by image id that a tenant without any never reaches.
func TestGetTenantIncludesBrandingImageVariants(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	iconImageID := uuid.Must(uuid.NewV7())
	logoImageID := uuid.Must(uuid.NewV7())
	signInImageID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Second)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, getTenantAnswers{
		readTheme: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			answerTheme(tenantThemeSelectRowWithBrandingImages(
				tenantID,
				"#112233",
				now,
				uuid.NullUUID{UUID: iconImageID, Valid: true},
				uuid.NullUUID{UUID: logoImageID, Valid: true},
				uuid.NullUUID{UUID: signInImageID, Valid: true},
			))(mock, tenantID)
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantImageVariantsByImageIDs)).
				WithArgs(tenantID, pq.Array([]uuid.UUID{iconImageID, logoImageID, signInImageID})).
				WillReturnRows(sqlmock.NewRows([]string{
					"tenant_image_id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height",
				}).
					AddRow(iconImageID, "icon", "original", "image/png", int64(2048), int32(512), int32(512)).
					AddRow(logoImageID, "logo", "original", "image/png", int64(4096), int32(1024), int32(256)).
					AddRow(signInImageID, "sign_in", "original", "image/jpeg", int64(8192), int32(1920), int32(2560)))
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}

	theme := resp.Theme
	if theme == nil {
		t.Fatal("theme is nil, want populated theme")
	}
	wantUpdatedAt := now.Format(time.RFC3339)
	if theme.IconImageUpdatedAt != wantUpdatedAt {
		t.Fatalf("icon_image_updated_at = %q, want %q", theme.IconImageUpdatedAt, wantUpdatedAt)
	}
	if theme.LogoImageUpdatedAt != wantUpdatedAt {
		t.Fatalf("logo_image_updated_at = %q, want %q", theme.LogoImageUpdatedAt, wantUpdatedAt)
	}
	if len(theme.IconImageVariants) != 1 {
		t.Fatalf("icon_image_variants = %d, want 1", len(theme.IconImageVariants))
	}
	if len(theme.LogoImageVariants) != 1 {
		t.Fatalf("logo_image_variants = %d, want 1", len(theme.LogoImageVariants))
	}
	icon := theme.IconImageVariants[0]
	wantIconURL := "/images/tenants/" + iconImageID.String() + "/icon"
	if icon.Url != wantIconURL {
		t.Fatalf("icon url = %q, want %q", icon.Url, wantIconURL)
	}
	if icon.VariantType != "icon" || icon.Width != 512 || icon.Height != 512 {
		t.Fatalf("icon variant = %+v, want icon 512x512", icon)
	}
	logo := theme.LogoImageVariants[0]
	wantLogoURL := "/images/tenants/" + logoImageID.String() + "/logo"
	if logo.Url != wantLogoURL {
		t.Fatalf("logo url = %q, want %q", logo.Url, wantLogoURL)
	}
	if logo.VariantType != "logo" || logo.Width != 1024 || logo.Height != 256 {
		t.Fatalf("logo variant = %+v, want logo 1024x256", logo)
	}
	if theme.SignInImageUpdatedAt != wantUpdatedAt {
		t.Fatalf("sign_in_image_updated_at = %q, want %q", theme.SignInImageUpdatedAt, wantUpdatedAt)
	}
	if len(theme.SignInImageVariants) != 1 {
		t.Fatalf("sign_in_image_variants = %d, want 1", len(theme.SignInImageVariants))
	}
	signIn := theme.SignInImageVariants[0]
	wantSignInURL := "/images/tenants/" + signInImageID.String() + "/sign_in"
	if signIn.Url != wantSignInURL {
		t.Fatalf("sign-in image url = %q, want %q", signIn.Url, wantSignInURL)
	}
	if signIn.VariantType != "sign_in" || signIn.ContentType != "image/jpeg" || signIn.Width != 1920 || signIn.Height != 2560 {
		t.Fatalf("sign-in image variant = %+v, want a sign_in image/jpeg 1920x2560", signIn)
	}
	assertPublicExpectations(t, mock)
}

func TestGetTenantAnswersNoThemeWithoutAThemeRow(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, nil)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.Theme != nil {
		t.Fatalf("theme = %+v, want nil", resp.Theme)
	}
	if len(resp.BrandMarks) != 0 {
		t.Fatalf("brand_marks = %v, want none", resp.BrandMarks)
	}
	assertPublicExpectations(t, mock)
}

func TestGetTenantAnswersTheBrandMarksWithoutWhoAcceptedThem(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	badgeImageID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Second)
	acceptedAt := now.Add(-time.Hour)
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, getTenantAnswers{
		readBrandMarks: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListPublicTenantBrandMarks)).
				WithArgs(tenantID).
				WillReturnRows(sqlmock.NewRows([]string{"kind", "image_id", "image_updated_at", "terms_url", "terms_accepted_at"}).
					AddRow("app_store_badge", badgeImageID, now, "https://example.com/badge-guidelines", acceptedAt))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantImageVariantsByImageIDs)).
				WithArgs(tenantID, pq.Array([]uuid.UUID{badgeImageID})).
				WillReturnRows(sqlmock.NewRows([]string{
					"tenant_image_id", "variant_type", "label", "content_type", "file_size_bytes", "width", "height",
				}).AddRow(badgeImageID, "app_store_badge", "original", "image/png", int64(2048), int32(360), int32(120)))
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if len(resp.BrandMarks) != 1 {
		t.Fatalf("brand_marks = %v, want the App Store badge alone", resp.BrandMarks)
	}
	mark := resp.BrandMarks[0]
	if mark.Kind != publiratypesv1.TenantBrandMarkKind_TENANT_BRAND_MARK_KIND_APP_STORE_BADGE {
		t.Fatalf("kind = %s, want APP_STORE_BADGE", mark.Kind)
	}
	if mark.TermsUrl != "https://example.com/badge-guidelines" || mark.TermsAcceptedAt != acceptedAt.Format(time.RFC3339) {
		t.Fatalf("terms = %q at %q, want the guideline URL at %s", mark.TermsUrl, mark.TermsAcceptedAt, acceptedAt.Format(time.RFC3339))
	}
	if mark.ImageUpdatedAt != now.Format(time.RFC3339) {
		t.Fatalf("image_updated_at = %q, want %q", mark.ImageUpdatedAt, now.Format(time.RFC3339))
	}
	wantURL := "/images/tenants/" + badgeImageID.String() + "/app_store_badge"
	if len(mark.ImageVariants) != 1 || mark.ImageVariants[0].Url != wantURL {
		t.Fatalf("image_variants = %v, want one at %s", mark.ImageVariants, wantURL)
	}
	assertPublicExpectations(t, mock)
}

// web-storefront caches whatever GetTenant answers, so a failed branding read
// answered as a tenant without a theme would be served as that tenant's brand.
func TestGetTenantFailsWhenTheBrandingCannotBeRead(t *testing.T) {
	iconImageID := uuid.Must(uuid.NewV7())
	readFailure := errors.New("connection reset by peer")
	tests := []struct {
		name    string
		wantLog string
		// failing is the read that fails, the last one GetTenant makes.
		failing getTenantRead
		answers func(now time.Time) getTenantAnswers
	}{
		{
			name:    "theme",
			wantLog: "failed to read the tenant theme",
			failing: readTheme,
			answers: func(time.Time) getTenantAnswers {
				return getTenantAnswers{readTheme: answerError(dbmodels.GetTenantThemeByTenantID, readFailure)}
			},
		},
		{
			name:    "dark theme",
			wantLog: "failed to read the tenant dark theme",
			failing: readDarkTheme,
			answers: func(time.Time) getTenantAnswers {
				return getTenantAnswers{readDarkTheme: answerError(dbmodels.GetTenantDarkThemeByTenantID, readFailure)}
			},
		},
		{
			name:    "branding image variants",
			wantLog: "failed to read the tenant branding image variants",
			failing: readTheme,
			answers: func(now time.Time) getTenantAnswers {
				return getTenantAnswers{readTheme: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
					answerTheme(tenantThemeSelectRowWithBrandingImages(
						tenantID,
						"#112233",
						now,
						uuid.NullUUID{UUID: iconImageID, Valid: true},
						uuid.NullUUID{},
						uuid.NullUUID{},
					))(mock, tenantID)
					mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantImageVariantsByImageIDs)).
						WithArgs(tenantID, pq.Array([]uuid.UUID{iconImageID})).
						WillReturnError(readFailure)
				}}
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newPublicPaymentServer(t, nil)
			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Second)
			expectTenantLookup(env.mock, tenantID, "TENANT001", now)
			expectGetTenantReadsThrough(env.mock, tenantID, tt.failing, tt.answers(now))

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
			_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("GetTenant error = %v, want CodeInternal", err)
			}
			logs := env.logs.String()
			if !strings.Contains(logs, tt.wantLog) || !strings.Contains(logs, readFailure.Error()) {
				t.Fatalf("logs = %q, want %q with the read error", logs, tt.wantLog)
			}
			assertPublicExpectations(t, env.mock)
		})
	}
}

func TestGetTenantReturnsConfiguredTimezone(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookupWithTimezone(mock, tenantID, "TENANT001", now, "America/Los_Angeles")
	expectGetTenantReads(mock, tenantID, nil)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.Timezone != "America/Los_Angeles" {
		t.Fatalf("timezone = %q, want America/Los_Angeles", resp.Timezone)
	}
	assertPublicExpectations(t, mock)
}

func TestGetTenantFallsBackToDefaultTimezone(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookupWithTimezone(mock, tenantID, "TENANT001", now, "")
	expectGetTenantReads(mock, tenantID, nil)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.Timezone != "UTC" {
		t.Fatalf("timezone = %q, want UTC", resp.Timezone)
	}
	assertPublicExpectations(t, mock)
}

func TestGetTenantReturnsConfiguredDefaultLocale(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookupWithDefaultLocale(mock, tenantID, "TENANT001", now, "en")
	expectGetTenantReads(mock, tenantID, nil)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.DefaultLocale != "en" {
		t.Fatalf("default_locale = %q, want en", resp.DefaultLocale)
	}
	if !slices.Equal(resp.SupportedLocales, locale.Supported) {
		t.Fatalf("supported_locales = %q, want %q", resp.SupportedLocales, locale.Supported)
	}
	assertPublicExpectations(t, mock)
}

// The branding reads below tolerate a missing row; the locale does not. It is
// resolved before any of them, so an unusable stored value fails the request
// rather than reaching the storefront as another language.
func TestGetTenantFailsOnAnUnusableStoredLocale(t *testing.T) {
	tests := []struct {
		name   string
		stored string
	}{
		{name: "blank", stored: ""},
		{name: "unsupported code", stored: "fr"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now()
			expectTenantLookupWithDefaultLocale(mock, tenantID, "TENANT001", now, tt.stored)

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("GetTenant code = %v, want internal (err=%v)", connect.CodeOf(err), err)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestGetTenantReportsWhetherPaymentsCanBeAccepted(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Second)
	expectTenantLookup(env.mock, tenantID, "TENANT001", now)
	expectGetTenantReads(env.mock, tenantID, getTenantAnswers{
		readPayments: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			expectHeldPaymentProvider(t, mock, tenantID, encryptor, testCheckoutSecretKey, testCheckoutWebhookSecret, now)
			expectTenantCurrency(mock, tenantID, "JPY")
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if !resp.AcceptsPayments {
		t.Fatal("accepts_payments = false, want true")
	}
	if resp.Currency != "JPY" {
		t.Fatalf("currency = %q, want JPY", resp.Currency)
	}
	assertPublicExpectations(t, env.mock)
}

func TestGetTenantDoesNotAcceptPaymentsWithUndecryptableSettings(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Second)
	expectTenantLookup(env.mock, tenantID, "TENANT001", now)
	expectGetTenantReads(env.mock, tenantID, getTenantAnswers{
		readPayments: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
				WithArgs(tenantID).
				WillReturnRows(stripeProviderRow(t, tenantID, "enc:invalid", "enc:invalid", "********", "********", now))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
				WithArgs(tenantID, stripe.ID).
				WillReturnRows(stripeProviderRow(t, tenantID, "enc:invalid", "enc:invalid", "********", "********", now))
			expectTenantCurrency(mock, tenantID, "JPY")
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.AcceptsPayments {
		t.Fatal("accepts_payments = true, want false")
	}
	assertPublicExpectations(t, env.mock)
}

// The public site reads the mode to decide whether an episode page offers a
// comment section at all, so every stored value has to arrive as the enum the
// site branches on rather than as the column's text.
func TestGetTenantReportsTheTenantCommentMode(t *testing.T) {
	cases := []struct {
		name string
		mode string
		want publiratypesv1.CommentMode
	}{
		{name: "disabled", mode: "disabled", want: publiratypesv1.CommentMode_COMMENT_MODE_DISABLED},
		{name: "immediate", mode: "immediate", want: publiratypesv1.CommentMode_COMMENT_MODE_IMMEDIATE},
		{name: "approval required", mode: "approval_required", want: publiratypesv1.CommentMode_COMMENT_MODE_APPROVAL_REQUIRED},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now()
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectGetTenantReads(mock, tenantID, getTenantAnswers{
				readTenantConfig: answerTenantConfig(now, savedColumns{"comment_mode": tc.mode}),
			})

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenant: %v", err)
			}
			if resp.CommentMode != tc.want {
				t.Fatalf("comment_mode = %v, want %v", resp.CommentMode, tc.want)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

// A tenant that has saved nothing at all is answered with what the config
// columns default to: commenting off, no age verification, the external
// checkout, no Author pages, no store links, and no invoice details.
func TestGetTenantReportsTheConfigDefaultsWithoutAConfigRow(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReads(mock, tenantID, nil)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.CommentMode != publiratypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("comment_mode = %v, want COMMENT_MODE_DISABLED", resp.CommentMode)
	}
	if resp.AgeVerification != publiratypesv1.AgeVerification_AGE_VERIFICATION_NONE {
		t.Fatalf("age_verification = %v, want AGE_VERIFICATION_NONE", resp.AgeVerification)
	}
	if resp.AppPurchaseRoute != publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT {
		t.Fatalf("app_purchase_route = %v, want APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT", resp.AppPurchaseRoute)
	}
	if resp.CreatorPagesEnabled {
		t.Fatal("creator_pages_enabled = true, want false")
	}
	if resp.AppStoreUrl != "" || resp.GooglePlayUrl != "" {
		t.Fatalf("store urls = %q, %q, want none", resp.AppStoreUrl, resp.GooglePlayUrl)
	}
	if resp.Invoice == nil || resp.Invoice.TaxRateBps != nil || resp.Invoice.LegalName != "" || resp.Invoice.RegistrationNumber != "" {
		t.Fatalf("invoice = %+v, want no rate and no details", resp.Invoice)
	}
	assertPublicExpectations(t, mock)
}

// A failed read of the config row is not answered with the defaults above,
// which web-storefront would cache as this tenant's choices.
func TestGetTenantFailsWhenTheConfigCannotBeRead(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	readFailure := errors.New("connection reset")
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantLookup(env.mock, tenantID, "TENANT001", time.Now())
	expectGetTenantReadsThrough(env.mock, tenantID, readTenantConfig, getTenantAnswers{
		readTenantConfig: answerError(dbmodels.GetTenantConfigByTenantID, readFailure),
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant error = %v, want CodeInternal", err)
	}
	logs := env.logs.String()
	if !strings.Contains(logs, "failed to read the tenant config") || !strings.Contains(logs, readFailure.Error()) {
		t.Fatalf("logs = %q, want the config read failure", logs)
	}
	assertPublicExpectations(t, env.mock)
}

// A stored mode this build cannot act on fails the read instead of being
// answered with a stand-in: PostEpisodeComment refuses the same value, so a
// guess would put a comment box on screen that no submission can pass.
func TestGetTenantFailsOnAnUnsupportedCommentMode(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReadsThrough(mock, tenantID, readTenantConfig, getTenantAnswers{
		readTenantConfig: answerTenantConfig(now, savedColumns{"comment_mode": "members_only"}),
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant error = %v, want CodeInternal", err)
	}
	assertPublicExpectations(t, mock)
}

// The public site reads the rule to decide whether its sign-up form asks for a
// birth date at all, so the setting is answered here as well as in the console.
func TestGetTenantReportsTheTenantAgeVerification(t *testing.T) {
	cases := []struct {
		name   string
		stored string
		want   publiratypesv1.AgeVerification
	}{
		{name: "none", stored: ageverification.None, want: publiratypesv1.AgeVerification_AGE_VERIFICATION_NONE},
		{name: "r18", stored: ageverification.R18, want: publiratypesv1.AgeVerification_AGE_VERIFICATION_R18},
		{name: "r15 and r18", stored: ageverification.R15AndR18, want: publiratypesv1.AgeVerification_AGE_VERIFICATION_R15_AND_R18},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now()
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			expectGetTenantReads(mock, tenantID, getTenantAnswers{
				readTenantConfig: answerTenantConfig(now, savedColumns{"age_verification": tc.stored}),
			})

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenant: %v", err)
			}
			if resp.AgeVerification != tc.want {
				t.Fatalf("age_verification = %v, want %v", resp.AgeVerification, tc.want)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

// A stored rule this build cannot act on fails the read rather than answering
// with a rule the tenant never chose.
func TestGetTenantFailsOnAnUnsupportedAgeVerification(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReadsThrough(mock, tenantID, readTenantConfig, getTenantAnswers{
		readTenantConfig: answerTenantConfig(now, savedColumns{"age_verification": "everything"}),
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant error = %v, want CodeInternal", err)
	}
	assertPublicExpectations(t, mock)
}

// The app reads the route before it offers a purchase, so the tenant read
// answers it, and a tenant that has saved nothing sells through the external
// checkout.
func TestGetTenantReportsTheAppPurchaseRoute(t *testing.T) {
	cases := []struct {
		name   string
		stored string
		want   publiratypesv1.AppPurchaseRoute
	}{
		{name: "no config row", want: publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT},
		{name: "external checkout", stored: "external_checkout", want: publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT},
		{name: "store", stored: "store", want: publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_STORE},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now()
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			answers := getTenantAnswers{}
			if tc.stored != "" {
				answers[readTenantConfig] = answerTenantConfig(now, savedColumns{"app_purchase_route": tc.stored})
			}
			if tc.want == publiratypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_STORE {
				answers[readStores] = func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
					expectStoresNotReady(mock, tenantID, now)
				}
			}
			expectGetTenantReads(mock, tenantID, answers)

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenant: %v", err)
			}
			// Neither store is ready, so the app sells through neither.
			if resp.AcceptsAppStorePayments || resp.AcceptsGooglePlayPayments {
				t.Fatalf("store payments = %v / %v, want false / false", resp.AcceptsAppStorePayments, resp.AcceptsGooglePlayPayments)
			}
			if resp.AppPurchaseRoute != tc.want {
				t.Fatalf("app_purchase_route = %v, want %v", resp.AppPurchaseRoute, tc.want)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

func TestGetTenantFailsOnAnUnsupportedAppPurchaseRoute(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now()
	expectTenantLookup(mock, tenantID, "TENANT001", now)
	expectGetTenantReadsThrough(mock, tenantID, readTenantConfig, getTenantAnswers{
		readTenantConfig: answerTenantConfig(now, savedColumns{"app_purchase_route": "coins"}),
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant error = %v, want CodeInternal", err)
	}
	assertPublicExpectations(t, mock)
}

// expectStoresNotReady answers the store settings of a tenant on the store
// route that has saved neither store.
func expectStoresNotReady(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
	expectTenantConfig(mock, tenantID, now, savedColumns{"app_purchase_route": "store"})
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantAppStoreConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantGooglePlayConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)
}

// expectReadyStores answers one read of the store settings of a tenant on the
// store route whose app is in both stores, each enabled and holding the stored
// key given.
func expectReadyStores(mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time, appStoreKey, googlePlayKey string) {
	expectTenantConfig(mock, tenantID, now, savedColumns{
		"android_application_id": testStoreAppID,
		"app_purchase_route":     "store",
		"ios_bundle_identifier":  testStoreAppID,
	})
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantAppStoreConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{
			"tenant_id", "enabled", "issuer_id", "key_id", "private_key_encrypted", "private_key_hint", "created_at", "updated_at",
		}).AddRow(tenantID, true, uuid.NewString(), "ABCDEFGHIJ", appStoreKey, "********", now, now))
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantGooglePlayConfigByTenantID)).
		WithArgs(tenantID).
		WillReturnRows(sqlmock.NewRows([]string{
			"tenant_id", "enabled", "service_account_email", "service_account_key_encrypted", "service_account_key_hint", "created_at", "updated_at",
		}).AddRow(tenantID, true, "publisher@example.iam.gserviceaccount.com", googlePlayKey, "********", now, now))
}

// testStoreAppID is the bundle identifier and the application ID of the app
// expectReadyStores names.
const testStoreAppID = "com.example.reader"

// A store whose key does not decrypt could not verify a charge, so the app is
// told not to sell through it, while the other store still sells.
func TestGetTenantLeavesOutAStoreWhoseKeyDoesNotDecrypt(t *testing.T) {
	encryptor := newPublicTestEncryptor(t)
	env := newPublicPaymentServer(t, encryptor)
	tenantID := uuid.Must(uuid.NewV7())
	googlePlayKey, err := encryptor.EncryptString(secretcrypto.ForTenant(tenantID, secretcrypto.PurposeGooglePlayServiceAccountKey), `{"type":"service_account"}`)
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	expectTenantLookup(env.mock, tenantID, "TENANT001", now)
	expectGetTenantReads(env.mock, tenantID, getTenantAnswers{
		readTenantConfig: answerTenantConfig(now, savedColumns{"app_purchase_route": "store"}),
		readStores: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
			// Once for the settings, then once for each ready store's key.
			for range 3 {
				expectReadyStores(mock, tenantID, now, "enc:v1:not-a-key", googlePlayKey)
			}
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	resp, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if resp.AcceptsAppStorePayments || !resp.AcceptsGooglePlayPayments {
		t.Fatalf("store payments = %v / %v, want false / true", resp.AcceptsAppStorePayments, resp.AcceptsGooglePlayPayments)
	}
	if logs := env.logs.String(); !strings.Contains(logs, "does not decrypt") {
		t.Fatalf("logs = %q, want the App Store key that does not decrypt", logs)
	}
	assertPublicExpectations(t, env.mock)
}

// web-storefront caches whatever GetTenant answers, so a payment read that
// failed, answered as a tenant that takes no payment, would leave the site
// with no way to buy until the entry expires. Credentials that are missing or
// do not decrypt are left out instead, as the tests above show.
func TestGetTenantFailsWhenThePaymentSettingsCannotBeRead(t *testing.T) {
	readFailure := errors.New("connection reset by peer")
	tests := []struct {
		name    string
		wantLog string
		// failing is the read that fails, the last one GetTenant makes, and
		// answer is what it answers.
		failing getTenantRead
		answer  func(t *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time)
	}{
		{
			name:    "payment provider list",
			wantLog: "failed to read the tenant payment providers",
			failing: readPayments,
			answer: func(_ *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, _ time.Time) {
				answerError(dbmodels.ListTenantPaymentProviders, readFailure)(mock, tenantID)
			},
		},
		{
			name:    "payment provider credentials",
			wantLog: "failed to read the tenant payment provider credentials",
			failing: readPayments,
			answer: func(t *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantPaymentProviders)).
					WithArgs(tenantID).
					WillReturnRows(stripeProviderRow(t, tenantID, "enc:v1:secret", "enc:v1:webhook", "********", "********", now))
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantPaymentProvider)).
					WithArgs(tenantID, stripe.ID).
					WillReturnError(readFailure)
			},
		},
		{
			name:    "store settings",
			wantLog: "failed to read the tenant store settings",
			failing: readStores,
			answer: func(_ *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, _ time.Time) {
				answerError(dbmodels.GetTenantConfigByTenantID, readFailure)(mock, tenantID)
			},
		},
		{
			name:    "store credentials",
			wantLog: "failed to load the tenant store credentials",
			failing: readStores,
			answer: func(_ *testing.T, mock sqlmock.Sqlmock, tenantID uuid.UUID, now time.Time) {
				expectReadyStores(mock, tenantID, now, "enc:v1:app-store", "enc:v1:google-play")
				answerError(dbmodels.GetTenantConfigByTenantID, readFailure)(mock, tenantID)
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newPublicPaymentServer(t, nil)
			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Second)
			expectTenantLookup(env.mock, tenantID, "TENANT001", now)
			expectGetTenantReadsThrough(env.mock, tenantID, tt.failing, getTenantAnswers{
				readTenantConfig: answerTenantConfig(now, savedColumns{"app_purchase_route": "store"}),
				tt.failing: func(mock sqlmock.Sqlmock, tenantID uuid.UUID) {
					tt.answer(t, mock, tenantID, now)
				},
			})

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
			_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("GetTenant error = %v, want CodeInternal", err)
			}
			logs := env.logs.String()
			if !strings.Contains(logs, tt.wantLog) || !strings.Contains(logs, readFailure.Error()) {
				t.Fatalf("logs = %q, want %q with the read error", logs, tt.wantLog)
			}
			assertPublicExpectations(t, env.mock)
		})
	}
}

// A failed read of the Web Push key is not answered as an installation
// without Web Push, which web-storefront would cache as a site whose readers
// cannot turn notifications on.
func TestGetTenantFailsWhenTheWebPushKeyCannotBeRead(t *testing.T) {
	env := newPublicPaymentServer(t, nil)
	readFailure := errors.New("connection reset by peer")
	tenantID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Second)
	expectTenantLookup(env.mock, tenantID, "TENANT001", now)
	expectGetTenantReads(env.mock, tenantID, getTenantAnswers{
		readWebPushKey: func(mock sqlmock.Sqlmock, _ uuid.UUID) {
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPublishedWebPushPublicKey)).
				WillReturnError(readFailure)
		},
	})

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(env.ts.Client(), env.ts.URL)))
	_, err := client.GetTenant(context.Background(), &publirav1.GetTenantRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("GetTenant error = %v, want CodeInternal", err)
	}
	logs := env.logs.String()
	if !strings.Contains(logs, "failed to read the web push public key") || !strings.Contains(logs, readFailure.Error()) {
		t.Fatalf("logs = %q, want the web push key read failure", logs)
	}
	assertPublicExpectations(t, env.mock)
}
