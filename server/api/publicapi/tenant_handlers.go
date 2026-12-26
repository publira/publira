package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/platformconfig"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signupsettings"
	"github.com/publira/publira/server/internal/tenanttz"
)

func (s *apiServer) GetTenant(
	ctx context.Context,
	req *publirav1.GetTenantRequest,
) (*publirav1.GetTenantResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	queries := s.queriesFor(ctx)

	// Unlike the copy below, the locales are not optional: they decide which
	// languages every string on the site is read in, so a stored value this
	// build cannot render is reported instead of silently becoming another.
	defaultLocale, err := locale.Resolve(tenant.DefaultLocale)
	if err != nil {
		return nil, s.internalError(ctx, "tenant default locale is not a supported locale", err, "tenant_id", tenant.ID.String())
	}
	supportedLocales, err := locale.ResolveSupported(tenant.SupportedLocales)
	if err != nil {
		return nil, s.internalError(ctx, "tenant supported locales name an unsupported locale", err, "tenant_id", tenant.ID.String())
	}

	// Failed rather than answered with the defaults below, which web-storefront
	// would cache as this tenant's choices: a sign-up form without a birth date
	// on a tenant that requires one, for instance.
	config, err := queries.GetTenantConfigByTenantID(ctx, tenant.ID)
	// A tenant with no config row has chosen nothing about commenting. That is
	// the column's own default too.
	commentMode := publirattypesv1.CommentMode_COMMENT_MODE_DISABLED
	// The same for the age rule, whose column defaults to asking for no proof.
	// What this field decides is whether the sign-up form asks for a birth date
	// at all; every body a rated series holds is gated by GetEpisodeDetail,
	// which reads the rule itself and refuses the read rather than answering
	// around it.
	ageVerification := publirattypesv1.AgeVerification_AGE_VERIFICATION_NONE
	appStoreURL := ""
	googlePlayURL := ""
	// The column's default: the app sells through the external checkout.
	appPurchaseRoute := publirattypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_EXTERNAL_CHECKOUT
	// The column's default too: a tenant shows its creators no pages until it
	// turns them on.
	creatorPagesEnabled := false
	invoice := &publirav1.TenantInvoiceDetails{}

	if err == nil {
		creatorPagesEnabled = config.CreatorPagesEnabled
		invoice.LegalName = config.InvoiceLegalName.String
		invoice.RegistrationNumber = config.InvoiceRegistrationNumber.String
		appStoreURL = config.AppStoreUrl.String
		googlePlayURL = config.GooglePlayUrl.String
		appPurchaseRoute, err = protomapper.AppPurchaseRouteFromStored(config.AppPurchaseRoute)
		if err != nil {
			return nil, s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenant.ID.String())
		}
		commentMode, err = protomapper.CommentModeFromStored(config.CommentMode)
		if err != nil {
			return nil, s.internalError(ctx, "tenant comment mode is not a supported mode", err, "tenant_id", tenant.ID.String())
		}
		ageVerification, err = protomapper.AgeVerificationFromStored(config.AgeVerification)
		if err != nil {
			return nil, s.internalError(ctx, "tenant age verification is not a supported rule", err, "tenant_id", tenant.ID.String())
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the tenant config", err, "tenant_id", tenant.ID.String())
	}
	// A tenant that has written no copy in any locale answers none. A failed
	// read is not answered that way: web-storefront would cache a site without
	// its description and copyright line.
	siteCopy, err := queries.GetTenantConfigTranslationFor(ctx, dbmodels.GetTenantConfigTranslationForParams{
		TenantID: tenant.ID,
		Locale:   readerLocale,
	})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to read the tenant site copy", err, "tenant_id", tenant.ID.String())
	}

	// Failed rather than answered without a rate, which web-storefront would
	// cache as prices that do not include tax.
	taxRate, err := queries.GetCurrentTenantTaxRate(ctx, tenant.ID)
	switch {
	case err == nil:
		if taxRate.RateBps.Valid {
			invoice.TaxRateBps = new(taxRate.RateBps.Int32)
		}
	case !errors.Is(err, sql.ErrNoRows):
		return nil, s.internalDBError(ctx, "failed to read the tenant tax rate", err, "tenant_id", tenant.ID.String())
	}

	paymentProviders, err := s.tenantPaymentProviders(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}
	currency, err := s.tenantCurrency(ctx, queries, tenant.ID)
	if err != nil {
		return nil, err
	}
	// Failed rather than answered as false, which web-storefront would cache
	// as a tenant whose readers have no code to enter.
	acceptsPromotionCodes, err := queries.TenantHasLivePromotionCode(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read whether the tenant holds a promotion code", err, "tenant_id", tenant.ID.String())
	}
	var acceptsAppStorePayments, acceptsGooglePlayPayments bool
	if appPurchaseRoute == publirattypesv1.AppPurchaseRoute_APP_PURCHASE_ROUTE_STORE {
		acceptsAppStorePayments, acceptsGooglePlayPayments, err = s.tenantAcceptsStorePayments(ctx, tenant.ID)
		if err != nil {
			return nil, err
		}
	}

	// A failed read is not answered as a tenant without a theme: web-storefront
	// would cache the default palette as this tenant's brand.
	var theme *publirattypesv1.TenantTheme
	themeRow, err := queries.GetTenantThemeByTenantID(ctx, tenant.ID)
	switch {
	case err == nil:
		images, err := s.imageOrigin(ctx, tenant)
		if err != nil {
			return nil, err
		}
		iconVariants, logoVariants, signInVariants, err := tenantBrandingImageVariants(ctx, queries, images, themeRow)
		if err != nil {
			return nil, s.internalError(ctx, "failed to read the tenant branding image variants", err, "tenant_id", tenant.ID.String())
		}
		theme = protomapper.TenantThemeFromGetRow(themeRow, iconVariants, logoVariants, signInVariants)
	case !errors.Is(err, sql.ErrNoRows):
		return nil, s.internalError(ctx, "failed to read the tenant theme", err, "tenant_id", tenant.ID.String())
	}

	// Failed rather than answered without a dark palette, which web-storefront
	// would cache as a tenant that saved none.
	var darkTheme *publirattypesv1.TenantThemePalette
	darkThemeRow, err := queries.GetTenantDarkThemeByTenantID(ctx, tenant.ID)
	switch {
	case err == nil:
		darkTheme = protomapper.TenantThemePaletteFromDarkRow(darkThemeRow)
	case !errors.Is(err, sql.ErrNoRows):
		return nil, s.internalError(ctx, "failed to read the tenant dark theme", err, "tenant_id", tenant.ID.String())
	}

	// Failed rather than answered without marks, which web-storefront would
	// cache as a tenant that uploaded none.
	brandMarks, err := s.tenantBrandMarks(ctx, queries, tenant)
	if err != nil {
		return nil, err
	}

	// Failed rather than answered without providers, which web-storefront would
	// cache as a tenant whose readers cannot sign in with them.
	signIn, err := signin.NewSettings(queries, s.encryptor).Get(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalError(ctx, "failed to read the tenant sign-in settings", err, "tenant_id", tenant.ID.String())
	}
	var appleSignIn *publirav1.TenantAppleSignIn
	if signIn.Apple.Ready {
		appleSignIn = &publirav1.TenantAppleSignIn{ServicesId: signIn.Apple.ServicesID}
	}
	var googleSignIn *publirav1.TenantGoogleSignIn
	if signIn.Google.Ready {
		googleSignIn = &publirav1.TenantGoogleSignIn{
			WebClientId: signIn.Google.WebClientID,
			IosClientId: signIn.Google.IOSClientID,
		}
	}
	var microsoftSignIn *publirav1.TenantMicrosoftSignIn
	if signIn.Microsoft.Ready {
		microsoftSignIn = &publirav1.TenantMicrosoftSignIn{ClientId: signIn.Microsoft.ClientID}
	}

	// Failed rather than answered as open, which web-storefront would cache as
	// a sign-up form the API then refuses.
	signUp, err := signupsettings.Get(ctx, queries, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant sign-up settings", err, "tenant_id", tenant.ID.String())
	}
	// The message is kept while sign-up is open, so reopening and closing again
	// does not lose it, but it is the console's to show then, not a visitor's.
	signUpClosedMessage := ""
	if !signUp.Open {
		signUpClosedMessage = signUp.ClosedMessage
	}

	// Failed rather than answered without a key, which web-storefront would
	// cache as an installation whose readers cannot turn notifications on. The
	// key is served from memory once read, and a reread that fails keeps the
	// last one, so only a process that has never read it fails here, and the
	// database it cannot reach fails the other reads of GetTenant too.
	webPushPublicKey, err := s.webPushKeys.PublicKey(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the web push public key", err)
	}

	return &publirav1.GetTenantResponse{
		TenantPublicId:            tenant.PublicID,
		TenantName:                tenant.Name,
		TenantDomain:              tenant.Domain,
		CopyrightText:             siteCopy.CopyrightText,
		SiteDescription:           siteCopy.SiteDescription,
		SiteTagline:               siteCopy.SiteTagline,
		Theme:                     theme,
		DarkTheme:                 darkTheme,
		Timezone:                  tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, queries)),
		DefaultLocale:             defaultLocale,
		SupportedLocales:          supportedLocales,
		AcceptsPayments:           len(paymentProviders) > 0,
		PaymentProviders:          paymentProviders,
		AcceptsPromotionCodes:     acceptsPromotionCodes,
		Currency:                  currency,
		AgeVerification:           ageVerification,
		CommentMode:               commentMode,
		WebPushVapidPublicKey:     webPushPublicKey,
		AppStoreUrl:               appStoreURL,
		GooglePlayUrl:             googlePlayURL,
		AppPurchaseRoute:          appPurchaseRoute,
		AcceptsAppStorePayments:   acceptsAppStorePayments,
		AcceptsGooglePlayPayments: acceptsGooglePlayPayments,
		AppleSignIn:               appleSignIn,
		GoogleSignIn:              googleSignIn,
		MicrosoftSignIn:           microsoftSignIn,
		SignUpOpen:                signUp.Open,
		SignUpClosedMessage:       signUpClosedMessage,
		BrandMarks:                brandMarks,
		CreatorPagesEnabled:       creatorPagesEnabled,
		Invoice:                   invoice,
	}, nil
}

// GetTenantLegalPages answers the terms and privacy pages the tenant names,
// each in the translation the reader's locale resolves to. A page that is not
// published is left out, so the storefront never links to a page it cannot
// serve.
func (s *apiServer) GetTenantLegalPages(
	ctx context.Context,
	req *publirav1.GetTenantLegalPagesRequest,
) (*publirav1.GetTenantLegalPagesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}

	row, err := s.queriesFor(ctx).GetTenantLegalPages(ctx, dbmodels.GetTenantLegalPagesParams{
		TenantID: tenant.ID,
		Locale:   readerLocale,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return &publirav1.GetTenantLegalPagesResponse{}, nil
		}
		return nil, s.internalDBError(ctx, "failed to read the tenant legal pages", err, "tenant_id", tenant.ID.String())
	}

	terms, privacy := tenantLegalPagesFromRow(row)
	return &publirav1.GetTenantLegalPagesResponse{TermsPage: terms, PrivacyPage: privacy}, nil
}

// tenantLegalPagesFromRow is each published page of a GetTenantLegalPages row,
// and nil for a role whose page is absent or unpublished.
func tenantLegalPagesFromRow(row dbmodels.GetTenantLegalPagesRow) (terms, privacy *publirav1.TenantLegalPage) {
	if row.TermsPublished {
		terms = &publirav1.TenantLegalPage{
			Slug:      row.TermsSlug.String,
			Title:     row.TermsTitle.String,
			VersionId: row.TermsPublishedVersionID.UUID.String(),
			Locale:    row.TermsLocale.String,
		}
	}
	if row.PrivacyPublished {
		privacy = &publirav1.TenantLegalPage{
			Slug:      row.PrivacySlug.String,
			Title:     row.PrivacyTitle.String,
			VersionId: row.PrivacyPublishedVersionID.UUID.String(),
			Locale:    row.PrivacyLocale.String,
		}
	}
	return terms, privacy
}

// tenantPaymentProviders answers the providers a reader can pay the tenant
// through. A provider counts only once its credentials open: one the tenant
// holds disabled, that this build does not register, or whose credentials are
// missing or do not decrypt is left out. A read that fails is not answered
// that way, since web-storefront would cache it as a tenant nobody can pay. The
// public response only exposes which checkouts can be offered; plaintext
// credentials remain inside paymentsettings while it verifies that they can be
// decrypted.
func (s *apiServer) tenantPaymentProviders(ctx context.Context, tenantID uuid.UUID) ([]*publirav1.TenantPaymentProvider, error) {
	store := s.paymentStore(ctx)
	held, err := store.Held(ctx, tenantID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant payment providers", err, "tenant_id", tenantID.String())
	}
	plans, _, sellsPlans := store.PlanProvider(held, false)
	var providers []*publirav1.TenantPaymentProvider
	for _, config := range held {
		if !config.Sells() {
			continue
		}
		registered, ok := s.paymentProviders.Lookup(config.Provider)
		if !ok {
			continue
		}
		if _, _, err := store.LoadProvider(ctx, tenantID, config.Provider); err != nil {
			if paymentsettings.IsUnavailable(err) {
				continue
			}
			return nil, s.internalDBError(ctx, "failed to read the tenant payment provider credentials", err, "tenant_id", tenantID.String(), "provider", config.Provider)
		}
		providers = append(providers, &publirav1.TenantPaymentProvider{
			Id:            config.Provider,
			DisplayName:   registered.Declaration().DisplayName,
			Subscriptions: sellsPlans && plans.Provider == config.Provider,
		})
	}
	return providers, nil
}

// tenantAcceptsStorePayments answers which stores the tenant's app can charge
// through, for a tenant on the store route, on the terms requireStoreSelling
// sets: a store counts while it is ready and only once its key decrypts, since
// ConfirmStorePurchase cannot verify a charge without it. A read that fails
// fails the call, like tenantPaymentProviders.
func (s *apiServer) tenantAcceptsStorePayments(ctx context.Context, tenantID uuid.UUID) (appStore, googlePlay bool, err error) {
	stores := s.appStores(ctx)
	config, err := stores.Get(ctx, tenantID)
	if err != nil {
		return false, false, s.internalDBError(ctx, "failed to read the tenant store settings", err, "tenant_id", tenantID.String())
	}
	if config.AppStore.Ready {
		_, err := stores.LoadAppStoreCredentials(ctx, tenantID)
		if appStore, err = s.storeAcceptsPayments(ctx, tenantID, storeAppStore, err); err != nil {
			return false, false, err
		}
	}
	if config.GooglePlay.Ready {
		_, err := stores.LoadGooglePlayCredentials(ctx, tenantID)
		if googlePlay, err = s.storeAcceptsPayments(ctx, tenantID, storeGooglePlay, err); err != nil {
			return false, false, err
		}
	}
	return appStore, googlePlay, nil
}

// storeAcceptsPayments reads the outcome of loading a ready store's
// credentials. A store without its key or its app, or whose key does not
// decrypt, takes no payment, and the key not decrypting is a fault an operator
// has to see; any other failure is a read that failed.
func (s *apiServer) storeAcceptsPayments(ctx context.Context, tenantID uuid.UUID, store string, err error) (bool, error) {
	switch {
	case err == nil:
		return true, nil
	case errors.Is(err, paymentsettings.ErrStoreNotConfigured):
		return false, nil
	case paymentsettings.IsUnavailable(err):
		s.logger.WarnContext(ctx, "store payments are off because the store's key does not decrypt", "tenant_id", tenantID.String(), "store", store, "error", err)
		return false, nil
	default:
		return false, s.internalDBError(ctx, "failed to load the tenant store credentials", err, "tenant_id", tenantID.String(), "store", store)
	}
}

// tenantBrandingImageVariants reads the variants of the theme's icon, logo,
// and sign-in image.
func tenantBrandingImageVariants(
	ctx context.Context,
	queries Querier,
	images protomapper.ImageOrigin,
	row dbmodels.GetTenantThemeByTenantIDRow,
) (iconVariants, logoVariants, signInVariants []*publirattypesv1.TenantImageVariant, err error) {
	imageIDs := make([]uuid.UUID, 0, 3)
	for _, imageID := range []uuid.NullUUID{row.IconImageID, row.LogoImageID, row.SignInImageID} {
		if imageID.Valid {
			imageIDs = append(imageIDs, imageID.UUID)
		}
	}
	if len(imageIDs) == 0 {
		return nil, nil, nil, nil
	}

	variantRows, err := queries.ListTenantImageVariantsByImageIDs(ctx, dbmodels.ListTenantImageVariantsByImageIDsParams{TenantID: row.TenantID, ImageIds: imageIDs})
	if err != nil {
		return nil, nil, nil, err
	}
	byImageID := protomapper.TenantImageVariantsByImageID(images, variantRows)

	return byImageID[row.IconImageID.UUID], byImageID[row.LogoImageID.UUID], byImageID[row.SignInImageID.UUID], nil
}

// tenantBrandMarks reads the marks the tenant uploaded, without who accepted
// their terms, which the storefront has no use for.
func (s *apiServer) tenantBrandMarks(ctx context.Context, queries Querier, tenant dbmodels.Tenant) ([]*publirattypesv1.TenantBrandMark, error) {
	rows, err := queries.ListPublicTenantBrandMarks(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant brand marks", err, "tenant_id", tenant.ID.String())
	}
	if len(rows) == 0 {
		return nil, nil
	}
	images, err := s.imageOrigin(ctx, tenant)
	if err != nil {
		return nil, err
	}
	imageIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		imageIDs = append(imageIDs, row.ImageID.UUID)
	}
	variantRows, err := queries.ListTenantImageVariantsByImageIDs(ctx, dbmodels.ListTenantImageVariantsByImageIDsParams{TenantID: tenant.ID, ImageIds: imageIDs})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant brand mark variants", err, "tenant_id", tenant.ID.String())
	}
	variantsByImageID := protomapper.TenantImageVariantsByImageID(images, variantRows)

	marks := make([]*publirattypesv1.TenantBrandMark, 0, len(rows))
	for _, row := range rows {
		mark, err := protomapper.TenantBrandMark(protomapper.TenantBrandMarkRow{
			Kind:            row.Kind,
			ImageID:         row.ImageID.UUID,
			ImageUpdatedAt:  row.ImageUpdatedAt,
			TermsURL:        row.TermsUrl,
			TermsAcceptedAt: row.TermsAcceptedAt,
		}, variantsByImageID)
		if err != nil {
			return nil, s.internalError(ctx, "stored brand mark kind is not a supported kind", err, "tenant_id", tenant.ID.String())
		}
		marks = append(marks, mark)
	}
	return marks, nil
}
