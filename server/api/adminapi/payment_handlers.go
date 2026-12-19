package adminapi

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/storeproduct"
	"github.com/publira/publira/server/internal/storepurchase"
)

// tenantPaymentRevalidateTags lists the cached public tenant response that
// controls whether the reader-facing Checkout CTA is rendered.
func tenantPaymentRevalidateTags(tenantID string) []string {
	return []string{fmt.Sprintf("tenant:%s:site", strings.TrimSpace(tenantID))}
}

func (s *adminServer) paymentStore(ctx context.Context) *paymentsettings.Store {
	return paymentsettings.New(s.queriesFor(ctx), s.encryptor, s.paymentProviders, nil, s.logger)
}

func tenantPaymentSettingsToProto(cfg paymentsettings.PublicConfig) *publiraadminv1.TenantPaymentSettings {
	return &publiraadminv1.TenantPaymentSettings{
		Provider:       cfg.Provider,
		Enabled:        cfg.Enabled,
		Fields:         credentialFieldStatesToProto(cfg.Fields),
		Ready:          cfg.Ready,
		Currency:       cfg.Currency,
		CurrencyLocked: cfg.CurrencyLocked,
	}
}

func paymentProviderToProto(provider paymentprovider.Provider) *publiraadminv1.PaymentProvider {
	declaration := provider.Declaration()
	fields := make([]*publiraadminv1.PaymentCredentialField, 0, len(declaration.Fields))
	for _, field := range declaration.Fields {
		fields = append(fields, &publiraadminv1.PaymentCredentialField{
			Name:     field.Name,
			Secret:   field.Secret,
			Public:   field.Public,
			Required: field.Required,
		})
	}
	_, subscriptions := provider.(paymentprovider.Subscriptions)
	return &publiraadminv1.PaymentProvider{
		Id:            declaration.ID,
		DisplayName:   declaration.DisplayName,
		Fields:        fields,
		WebhookPath:   paymentprovider.WebhookPath(declaration.ID),
		Currencies:    declaration.Currencies,
		Subscriptions: subscriptions,
	}
}

func credentialFieldStatesToProto(states []paymentsettings.FieldState) []*publiraadminv1.PaymentCredentialFieldState {
	fields := make([]*publiraadminv1.PaymentCredentialFieldState, 0, len(states))
	for _, field := range states {
		fields = append(fields, &publiraadminv1.PaymentCredentialFieldState{
			Name:        field.Name,
			Configured:  field.Configured,
			Hint:        field.Hint,
			PublicValue: field.PublicValue,
		})
	}
	return fields
}

func tenantPaymentProvidersToProto(providers paymentsettings.Providers) []*publiraadminv1.TenantPaymentProviderSettings {
	settings := make([]*publiraadminv1.TenantPaymentProviderSettings, 0, len(providers.List))
	for _, config := range providers.List {
		settings = append(settings, &publiraadminv1.TenantPaymentProviderSettings{
			Provider: config.Provider,
			Enabled:  config.Enabled,
			Ready:    config.Ready,
			Fields:   credentialFieldStatesToProto(config.Fields),
			Retired:  config.Retired,
		})
	}
	return settings
}

func mapPaymentSettingsUpdateError(err error) error {
	switch {
	case errors.Is(err, paymentsettings.ErrInvalidProvider):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "provider")
	case errors.Is(err, paymentsettings.ErrUnknownField),
		errors.Is(err, paymentsettings.ErrDuplicateField),
		errors.Is(err, secretupdate.ErrInvalidMode):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "fields")
	case errors.Is(err, paymentsettings.ErrSecretRequired), errors.Is(err, paymentsettings.ErrFieldsRequired):
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, "fields", rpcerrors.FieldReasonCredentialRequired)
	case errors.Is(err, paymentsettings.ErrUnsupportedCurrency):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "currency")
	case errors.Is(err, paymentsettings.ErrCurrencyLocked):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonTenantCurrencyLocked)
	case errors.Is(err, paymentsettings.ErrProviderNotHeld):
		return rpcerrors.NewFieldViolationError(connect.CodeNotFound, err, "provider")
	case errors.Is(err, paymentsettings.ErrSecretManagerUnavailable):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("payment secret encryption is not configured"), rpcerrors.ReasonSecretEncryptionUnavailable)
	default:
		return nil
	}
}

func (s *adminServer) ListPaymentProviders(
	ctx context.Context,
	req *publiraadminv1.ListPaymentProvidersRequest,
) (*publiraadminv1.ListPaymentProvidersResponse, error) {
	if _, err := s.tenantByContext(ctx, req.Tenant); err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	registered := s.paymentProviders.Providers()
	providers := make([]*publiraadminv1.PaymentProvider, 0, len(registered))
	for _, provider := range registered {
		providers = append(providers, paymentProviderToProto(provider))
	}
	return &publiraadminv1.ListPaymentProvidersResponse{
		Providers: providers,
	}, nil
}

func (s *adminServer) GetTenantPaymentSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantPaymentSettingsRequest,
) (*publiraadminv1.GetTenantPaymentSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	cfg, err := s.paymentStore(ctx).GetPublic(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get tenant payment settings", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantPaymentSettingsResponse{
		Settings: tenantPaymentSettingsToProto(cfg),
	}, nil
}

func (s *adminServer) UpdateTenantPaymentSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantPaymentSettingsRequest,
) (*publiraadminv1.UpdateTenantPaymentSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	fields := make([]paymentsettings.FieldUpdate, 0, len(req.Fields))
	for _, field := range req.Fields {
		fields = append(fields, paymentsettings.FieldUpdate{
			Name:  field.Name,
			Mode:  secretupdate.Mode(field.Mode),
			Value: field.Value,
		})
	}
	var cfg paymentsettings.PublicConfig
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		// The audit row is written on the transaction so it commits with the
		// save; the process's recorder writes on a connection of its own.
		txQueries := s.queriesFor(txCtx)
		store := paymentsettings.New(txQueries, s.encryptor, s.paymentProviders, txQueries, s.logger)
		saved, err := store.Upsert(txCtx, tenant.ID, paymentsettings.UpdateInput{
			Provider: req.Provider,
			Enabled:  req.Enabled,
			Currency: req.Currency,
			Fields:   fields,
		}, paymentsettings.AuditMeta{
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			ClientIP:    clientip.FromContext(txCtx),
			TargetID:    tenant.PublicID,
		})
		if err != nil {
			if mapped := mapPaymentSettingsUpdateError(err); mapped != nil {
				return nil, mapped
			}
			return nil, s.internalDBError(ctx, "failed to upsert tenant payment settings", err, "tenant_id", tenant.ID.String())
		}
		cfg = saved
		return tenantPaymentRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.UpdateTenantPaymentSettingsResponse{
		Settings: tenantPaymentSettingsToProto(cfg),
	}, nil
}

func (s *adminServer) ListTenantPaymentProviders(
	ctx context.Context,
	req *publiraadminv1.ListTenantPaymentProvidersRequest,
) (*publiraadminv1.ListTenantPaymentProvidersResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	providers, err := s.paymentStore(ctx).Providers(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenant payment providers", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.ListTenantPaymentProvidersResponse{
		Providers:      tenantPaymentProvidersToProto(providers),
		Currency:       providers.Currency,
		CurrencyLocked: providers.CurrencyLocked,
	}, nil
}

func (s *adminServer) UpsertTenantPaymentProvider(
	ctx context.Context,
	req *publiraadminv1.UpsertTenantPaymentProviderRequest,
) (*publiraadminv1.UpsertTenantPaymentProviderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	fields := make([]paymentsettings.FieldUpdate, 0, len(req.Fields))
	for _, field := range req.Fields {
		fields = append(fields, paymentsettings.FieldUpdate{
			Name:  field.Name,
			Mode:  secretupdate.Mode(field.Mode),
			Value: field.Value,
		})
	}
	var providers paymentsettings.Providers
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		txQueries := s.queriesFor(txCtx)
		store := paymentsettings.New(txQueries, s.encryptor, s.paymentProviders, txQueries, s.logger)
		saved, err := store.UpsertProvider(txCtx, tenant.ID, paymentsettings.ProviderInput{
			Provider: req.Provider,
			Enabled:  req.Enabled,
			Currency: req.Currency,
			Fields:   fields,
		}, paymentsettings.AuditMeta{
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			ClientIP:    clientip.FromContext(txCtx),
			TargetID:    tenant.PublicID,
		})
		if err != nil {
			if mapped := mapPaymentSettingsUpdateError(err); mapped != nil {
				return nil, mapped
			}
			return nil, s.internalDBError(ctx, "failed to upsert a tenant payment provider", err, "tenant_id", tenant.ID.String())
		}
		providers = saved
		return tenantPaymentRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.UpsertTenantPaymentProviderResponse{
		Providers:      tenantPaymentProvidersToProto(providers),
		Currency:       providers.Currency,
		CurrencyLocked: providers.CurrencyLocked,
	}, nil
}

func (s *adminServer) RemoveTenantPaymentProvider(
	ctx context.Context,
	req *publiraadminv1.RemoveTenantPaymentProviderRequest,
) (*publiraadminv1.RemoveTenantPaymentProviderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	var (
		providers paymentsettings.Providers
		retired   bool
	)
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		txQueries := s.queriesFor(txCtx)
		store := paymentsettings.New(txQueries, s.encryptor, s.paymentProviders, txQueries, s.logger)
		remaining, kept, err := store.RemoveProvider(txCtx, tenant.ID, req.Provider, paymentsettings.AuditMeta{
			ActorUserID: sessionCtx.User.ID,
			ActorRole:   sessionCtx.Role,
			ClientIP:    clientip.FromContext(txCtx),
			TargetID:    tenant.PublicID,
		})
		if err != nil {
			if mapped := mapPaymentSettingsUpdateError(err); mapped != nil {
				return nil, mapped
			}
			return nil, s.internalDBError(ctx, "failed to remove a tenant payment provider", err, "tenant_id", tenant.ID.String())
		}
		providers, retired = remaining, kept
		return tenantPaymentRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.RemoveTenantPaymentProviderResponse{
		Providers:      tenantPaymentProvidersToProto(providers),
		Currency:       providers.Currency,
		CurrencyLocked: providers.CurrencyLocked,
		Retired:        retired,
	}, nil
}

func tenantStorePaymentSettingsToProto(cfg paymentsettings.StoreConfig) (*publiraadminv1.TenantStorePaymentSettings, error) {
	route, err := protomapper.AppPurchaseRouteFromStored(cfg.Route)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.TenantStorePaymentSettings{
		AppPurchaseRoute: route,
		AppStore: &publiraadminv1.TenantAppStorePaymentSettings{
			Enabled:              cfg.AppStore.Enabled,
			IssuerId:             cfg.AppStore.IssuerID,
			KeyId:                cfg.AppStore.KeyID,
			PrivateKeyConfigured: cfg.AppStore.PrivateKeyConfigured,
			PrivateKeyHint:       cfg.AppStore.PrivateKeyHint,
			BundleIdentifier:     cfg.AppStore.BundleIdentifier,
			Ready:                cfg.AppStore.Ready,
		},
		GooglePlay: &publiraadminv1.TenantGooglePlayPaymentSettings{
			Enabled:                     cfg.GooglePlay.Enabled,
			ServiceAccountEmail:         cfg.GooglePlay.ServiceAccountEmail,
			ServiceAccountKeyConfigured: cfg.GooglePlay.ServiceAccountKeyConfigured,
			ServiceAccountKeyHint:       cfg.GooglePlay.ServiceAccountKeyHint,
			PackageName:                 cfg.GooglePlay.PackageName,
			Ready:                       cfg.GooglePlay.Ready,
		},
	}, nil
}

// storeSubscriptionsOutstandingRPCError reports a
// [*paymentsettings.StoreSubscriptionsOutstandingError] with the store's
// reason and how many subscriptions it bills, and answers nil for any other
// error.
func storeSubscriptionsOutstandingRPCError(err error) error {
	var outstanding *paymentsettings.StoreSubscriptionsOutstandingError
	if !errors.As(err, &outstanding) {
		return nil
	}
	reason := rpcerrors.ReasonAppStoreSubscriptionsOutstanding
	if outstanding.Store == storepurchase.StoreGooglePlay {
		reason = rpcerrors.ReasonGooglePlaySubscriptionsOutstanding
	}
	return rpcerrors.NewErrorInfoErrorWithMetadata(connect.CodeFailedPrecondition, err, reason,
		map[string]string{rpcerrors.MetadataSubscriptionCount: strconv.FormatInt(outstanding.Subscriptions, 10)})
}

func mapStorePaymentSettingsUpdateError(err error) error {
	if refusal := storeSubscriptionsOutstandingRPCError(err); refusal != nil {
		return refusal
	}
	switch {
	case errors.Is(err, paymentsettings.ErrInvalidAppPurchaseRoute):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "app_purchase_route")
	case errors.Is(err, paymentsettings.ErrStoreRouteRequiresReadyStore):
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case errors.Is(err, paymentsettings.ErrInvalidIssuerID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "app_store.issuer_id")
	case errors.Is(err, paymentsettings.ErrInvalidKeyID):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "app_store.key_id")
	case errors.Is(err, paymentsettings.ErrInvalidAppStorePrivateKey):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "app_store.private_key")
	case errors.Is(err, paymentsettings.ErrInvalidServiceAccountKey):
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "google_play.service_account_key")
	case errors.Is(err, paymentsettings.ErrAppStoreCredentialsRequired),
		errors.Is(err, paymentsettings.ErrGooglePlayCredentialsRequired):
		return connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	default:
		return mapPaymentSettingsUpdateError(err)
	}
}

func (s *adminServer) GetTenantStorePaymentSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantStorePaymentSettingsRequest,
) (*publiraadminv1.GetTenantStorePaymentSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	cfg, err := paymentsettings.NewAppStores(s.queriesFor(ctx), s.encryptor).Get(ctx, tenant.ID)
	if err != nil {
		if errors.Is(err, paymentsettings.ErrUnresolvedAppPurchaseRoute) {
			return nil, s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenant.ID.String())
		}
		return nil, s.internalDBError(ctx, "failed to get tenant store payment settings", err, "tenant_id", tenant.ID.String())
	}
	settings, err := tenantStorePaymentSettingsToProto(cfg)
	if err != nil {
		return nil, s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetTenantStorePaymentSettingsResponse{Settings: settings}, nil
}

// UpdateTenantStorePaymentSettings writes both stores and the route in one
// transaction, because whether the route may be the store depends on what the
// same request does to the stores.
func (s *adminServer) UpdateTenantStorePaymentSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantStorePaymentSettingsRequest,
) (*publiraadminv1.UpdateTenantStorePaymentSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	route, err := protomapper.AppPurchaseRouteToStored(req.GetAppPurchaseRoute())
	if err != nil {
		return nil, mapStorePaymentSettingsUpdateError(err)
	}
	appStore := req.GetAppStore()
	googlePlay := req.GetGooglePlay()
	input := paymentsettings.StoreUpdateInput{
		Route: route,
		AppStore: paymentsettings.AppStoreUpdate{
			Enabled:              appStore.GetEnabled(),
			IssuerID:             appStore.GetIssuerId(),
			KeyID:                appStore.GetKeyId(),
			PrivateKey:           appStore.GetPrivateKey(),
			PrivateKeyUpdateMode: secretupdate.Mode(appStore.GetPrivateKeyUpdateMode()),
		},
		GooglePlay: paymentsettings.GooglePlayUpdate{
			Enabled:                     googlePlay.GetEnabled(),
			ServiceAccountKey:           googlePlay.GetServiceAccountKey(),
			ServiceAccountKeyUpdateMode: secretupdate.Mode(googlePlay.GetServiceAccountKeyUpdateMode()),
		},
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin store payment settings transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	cfg, err := paymentsettings.NewAppStores(txq, s.encryptor).Update(ctx, tenant.ID, input)
	if err != nil {
		if mapped := mapStorePaymentSettingsUpdateError(err); mapped != nil {
			return nil, mapped
		}
		return nil, s.internalDBError(ctx, "failed to update tenant store payment settings", err, "tenant_id", tenant.ID.String())
	}
	if err := paymentsettings.WriteUpdate(ctx, txq, s.logger, tenant.ID, paymentsettings.AuditMeta{
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		ClientIP:    clientip.FromContext(ctx),
		TargetID:    tenant.PublicID,
	}, ""); err != nil {
		return nil, s.internalDBError(ctx, "failed to write the audit entry of the tenant store payment settings", err, "tenant_id", tenant.ID.String())
	}
	owed, err := s.reval.Record(ctx, txq, tenant.ID, tenantPaymentRevalidateTags(tenant.ID.String()))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to record the cache invalidation for the tenant store payment settings", err, "tenant_id", tenant.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit tenant store payment settings", err, "tenant_id", tenant.ID.String())
	}
	s.reval.Send(ctx, owed)

	settings, err := tenantStorePaymentSettingsToProto(cfg)
	if err != nil {
		return nil, s.internalError(ctx, "tenant app purchase route is not a supported value", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.UpdateTenantStorePaymentSettingsResponse{Settings: settings}, nil
}

func (s *adminServer) ListTenantStoreProducts(
	ctx context.Context,
	req *publiraadminv1.ListTenantStoreProductsRequest,
) (*publiraadminv1.ListTenantStoreProductsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	rows, err := s.queriesFor(ctx).ListTenantStoreProductPrices(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list tenant store product prices", err, "tenant_id", tenant.ID.String())
	}
	currency, err := s.paymentStore(ctx).Currency(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenant.ID.String())
	}
	// Every pack the tenant has not retired is a product too, on sale or not,
	// so its product can be created before it goes on sale.
	packs, err := s.queriesFor(ctx).ListCoinPacksForTenant(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the tenant's coin packs", err, "tenant_id", tenant.ID.String())
	}
	// The amounts the tenant takes tips in, each a product of its own, while
	// tips are on.
	tipAmounts, err := s.queriesFor(ctx).GetTenantTipAmounts(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant's tip amounts", err, "tenant_id", tenant.ID.String())
	}
	products := make([]*publiraadminv1.TenantStoreProduct, 0, len(rows)+len(tipAmounts)+len(packs))
	for _, row := range rows {
		products = append(products, &publiraadminv1.TenantStoreProduct{
			ProductId:    storeproduct.ProductID(row.Price),
			Price:        row.Price,
			EpisodeCount: row.EpisodeCount,
			Currency:     currency,
		})
	}
	for _, amount := range tipAmounts {
		products = append(products, &publiraadminv1.TenantStoreProduct{
			ProductId: storeproduct.TipProductID(amount),
			Price:     amount,
			Currency:  currency,
			Tip:       true,
		})
	}
	for _, pack := range packs {
		products = append(products, &publiraadminv1.TenantStoreProduct{
			ProductId: storeproduct.CoinPackProductID(pack.ID),
			Price:     pack.Price,
			Currency:  currency,
			CoinPack:  coinPackToProto(pack, currency),
		})
	}
	// Every plan is listed, the ones the app does not sell yet included, so
	// the console can show which still name no store product.
	planRows, err := s.queriesFor(ctx).ListSubscriptionPlansForTenant(ctx, tenant.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list subscription plans", err, "tenant_id", tenant.ID.String())
	}
	plans := make([]dbmodels.GetSubscriptionPlanByIDForTenantRow, 0, len(planRows))
	for _, row := range planRows {
		plans = append(plans, dbmodels.GetSubscriptionPlanByIDForTenantRow(row))
	}
	subscriptionPlans, err := s.subscriptionPlanMessages(ctx, tenant.ID, plans)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.ListTenantStoreProductsResponse{Products: products, SubscriptionPlans: subscriptionPlans}, nil
}
