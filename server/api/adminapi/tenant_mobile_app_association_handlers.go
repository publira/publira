package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/storepurchase"
)

// The identifier patterns are the app manifest's (mobile/config/app.schema.v1.json),
// so a value copied from the manifest the app was built with is accepted.
var (
	androidApplicationIDPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$`)
	iosBundleIdentifierPattern  = regexp.MustCompile(`^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`)
	sha256FingerprintPattern    = regexp.MustCompile(`^[0-9A-F]{2}(:[0-9A-F]{2}){31}$`)
	appleTeamIDPattern          = regexp.MustCompile(`^[A-Z0-9]{10}$`)
)

// tenantMobileAppAssociationRevalidateTags names the storefront reads that
// carry the association: the one behind its assetlinks.json and
// apple-app-site-association, and the tenant read, whose store purchase flags
// count a store as ready only while an app is named for it to sell in.
func tenantMobileAppAssociationRevalidateTags(tenantID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	return []string{
		fmt.Sprintf("tenant:%s:mobile-app-association", normalizedTenantID),
		fmt.Sprintf("tenant:%s:site", normalizedTenantID),
	}
}

// maxAndroidCertFingerprints bounds how many signing certificates one request
// may store.
const maxAndroidCertFingerprints = 10

// normalizedAndroidAssociation is an Android identity ready to store: a NULL
// application ID and an empty, non-nil list where the tenant has no app, since
// pq sends a nil slice as NULL and the column is NOT NULL.
type normalizedAndroidAssociation struct {
	applicationID sql.NullString
	fingerprints  []string
}

func normalizeAndroidAssociation(android *publiraadminv1.TenantAndroidAppAssociation) (normalizedAndroidAssociation, error) {
	if android == nil {
		return normalizedAndroidAssociation{fingerprints: []string{}}, nil
	}
	applicationID := strings.TrimSpace(android.GetApplicationId())
	if !androidApplicationIDPattern.MatchString(applicationID) {
		return normalizedAndroidAssociation{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
			errors.New("application ID must be two or more dot-separated segments of letters, digits, and underscores, each starting with a letter"),
			"association.android.application_id")
	}

	raw := android.GetSha256CertFingerprints()
	if len(raw) == 0 || len(raw) > maxAndroidCertFingerprints {
		return normalizedAndroidAssociation{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
			fmt.Errorf("from 1 to %d certificate fingerprints are required", maxAndroidCertFingerprints),
			"association.android.sha256_cert_fingerprints")
	}
	fingerprints := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for i, value := range raw {
		field := fmt.Sprintf("association.android.sha256_cert_fingerprints[%d]", i)
		fingerprint := strings.ToUpper(strings.TrimSpace(value))
		if !sha256FingerprintPattern.MatchString(fingerprint) {
			return normalizedAndroidAssociation{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
				errors.New("certificate fingerprint must be 32 colon-separated hex bytes"), field)
		}
		if _, ok := seen[fingerprint]; ok {
			return normalizedAndroidAssociation{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
				errors.New("certificate fingerprint is listed twice"), field)
		}
		seen[fingerprint] = struct{}{}
		fingerprints = append(fingerprints, fingerprint)
	}
	return normalizedAndroidAssociation{
		applicationID: sql.NullString{String: applicationID, Valid: true},
		fingerprints:  fingerprints,
	}, nil
}

func normalizeIosAssociation(ios *publiraadminv1.TenantIosAppAssociation) (teamID, bundleIdentifier sql.NullString, err error) {
	if ios == nil {
		return sql.NullString{}, sql.NullString{}, nil
	}
	team := strings.ToUpper(strings.TrimSpace(ios.GetTeamId()))
	if !appleTeamIDPattern.MatchString(team) {
		return sql.NullString{}, sql.NullString{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
			errors.New("team ID must be ten letters and digits"), "association.ios.team_id")
	}
	bundle := strings.TrimSpace(ios.GetBundleIdentifier())
	if !iosBundleIdentifierPattern.MatchString(bundle) {
		return sql.NullString{}, sql.NullString{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
			errors.New("bundle identifier must be two or more dot-separated segments of letters, digits, and hyphens"),
			"association.ios.bundle_identifier")
	}
	return sql.NullString{String: team, Valid: true}, sql.NullString{String: bundle, Valid: true}, nil
}

func tenantMobileAppAssociationFromConfig(config dbmodels.TenantConfig) *publiraadminv1.TenantMobileAppAssociation {
	association := &publiraadminv1.TenantMobileAppAssociation{}
	if config.AndroidApplicationID.Valid {
		association.Android = &publiraadminv1.TenantAndroidAppAssociation{
			ApplicationId:          config.AndroidApplicationID.String,
			Sha256CertFingerprints: config.AndroidSha256CertFingerprints,
		}
	}
	if config.IosTeamID.Valid {
		association.Ios = &publiraadminv1.TenantIosAppAssociation{
			TeamId:           config.IosTeamID.String,
			BundleIdentifier: config.IosBundleIdentifier.String,
		}
	}
	return association
}

func (s *adminServer) GetTenantMobileAppAssociation(
	ctx context.Context,
	req *publiraadminv1.GetTenantMobileAppAssociationRequest,
) (*publiraadminv1.GetTenantMobileAppAssociationResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	config, err := s.queriesFor(ctx).GetTenantConfigByTenantID(ctx, tenant.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// A tenant with no config row has no app on either platform.
			return &publiraadminv1.GetTenantMobileAppAssociationResponse{
				Association: &publiraadminv1.TenantMobileAppAssociation{},
			}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get tenant mobile app association", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantMobileAppAssociationResponse{
		Association: tenantMobileAppAssociationFromConfig(config),
	}, nil
}

func (s *adminServer) UpdateTenantMobileAppAssociation(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantMobileAppAssociationRequest,
) (*publiraadminv1.UpdateTenantMobileAppAssociationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	requested := req.GetAssociation()
	android, err := normalizeAndroidAssociation(requested.GetAndroid())
	if err != nil {
		return nil, err
	}
	teamID, bundleIdentifier, err := normalizeIosAssociation(requested.GetIos())
	if err != nil {
		return nil, err
	}

	// The app a store sells in is the one named here, so a tenant selling
	// through the store may not take away the last app a store can sell in,
	// and a store that bills subscriptions keeps its app.
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin tenant mobile app association transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	qtx := dbmodels.New(tx)
	txCtx := rpcmiddleware.WithTenantQueries(ctx, qtx)

	current, err := s.lockTenantConfig(txCtx, tenant.ID)
	if err != nil {
		return nil, err
	}
	if current.AndroidApplicationID == android.applicationID &&
		slices.Equal(current.AndroidSha256CertFingerprints, android.fingerprints) &&
		current.IosTeamID == teamID &&
		current.IosBundleIdentifier == bundleIdentifier {
		return &publiraadminv1.UpdateTenantMobileAppAssociationResponse{
			Association: tenantMobileAppAssociationFromConfig(current),
		}, nil
	}
	// A store's subscriptions are followed only for the app it sold them in,
	// so while it bills any, that app stays. Naming an app where none is
	// named is what puts following back, so only a named app is held.
	stores := paymentsettings.NewAppStores(qtx, s.encryptor)
	for _, held := range []struct {
		store     string
		current   sql.NullString
		requested sql.NullString
	}{
		{storepurchase.StoreAppStore, current.IosBundleIdentifier, bundleIdentifier},
		{storepurchase.StoreGooglePlay, current.AndroidApplicationID, android.applicationID},
	} {
		if !held.current.Valid || held.current == held.requested {
			continue
		}
		if err := stores.RequireNoBilledSubscriptions(ctx, tenant.ID, held.store); err != nil {
			if refusal := storeSubscriptionsOutstandingRPCError(err); refusal != nil {
				return nil, refusal
			}
			return nil, s.internalDBError(ctx, "failed to count the subscriptions a store bills", err, "tenant_id", tenant.ID.String(), "store", held.store)
		}
	}
	updated, err := qtx.UpsertTenantMobileAppAssociation(ctx, dbmodels.UpsertTenantMobileAppAssociationParams{
		TenantID:                      tenant.ID,
		AndroidApplicationID:          android.applicationID,
		AndroidSha256CertFingerprints: android.fingerprints,
		IosTeamID:                     teamID,
		IosBundleIdentifier:           bundleIdentifier,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update tenant mobile app association", err, "tenant_id", tenant.ID.String())
	}
	if err := stores.RequireReadyStoreForRoute(ctx, tenant.ID); err != nil {
		if errors.Is(err, paymentsettings.ErrStoreRouteRequiresReadyStore) {
			return nil, connect.NewError(connect.CodeFailedPrecondition,
				"the app sells through the store, so a store has to keep an app it can sell in")
		}
		if errors.Is(err, paymentsettings.ErrUnresolvedAppPurchaseRoute) {
			return nil, s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenant.ID.String())
		}
		return nil, s.internalDBError(ctx, "failed to check the store route against the app association", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_mobile_app_association_updated", "tenant_mobile_app_association"); err != nil {
		return nil, err
	}
	owed, err := s.reval.Record(ctx, qtx, tenant.ID, tenantMobileAppAssociationRevalidateTags(tenant.ID.String()))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the tenant mobile app association", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant mobile app association", err, "tenant_id", tenant.ID.String())
	}
	s.reval.Send(ctx, owed)
	return &publiraadminv1.UpdateTenantMobileAppAssociationResponse{
		Association: tenantMobileAppAssociationFromConfig(updated),
	}, nil
}
