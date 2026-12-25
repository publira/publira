import 'dart:async';

import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/subscription.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';

/// [PurchaseRepository] backed by `publira.v1.PurchaseService` and the reads
/// of `TenantService`, `CatalogService`, and `SubscriptionService` a purchase
/// is offered from.
class HttpPurchaseRepository implements PurchaseRepository {
  HttpPurchaseRepository({
    required this._client,
    required this._tenants,
    this.store,
    this._now = DateTime.now,
  });

  final ConnectClient _client;
  final TenantResolver _tenants;
  final DateTime Function() _now;

  /// The store this device buys through, or `null` where there is none.
  final InAppPurchaseStore? store;

  @override
  Future<bool> acceptsPayments() async {
    final tenant = await _tenant();
    return switch (_route(tenant)) {
      AppPurchaseRoute.externalCheckout => tenant.acceptsPayments,
      AppPurchaseRoute.store => switch (store) {
        InAppPurchaseStore.appStore => tenant.acceptsAppStorePayments,
        InAppPurchaseStore.googlePlay => tenant.acceptsGooglePlayPayments,
        null => false,
      },
    };
  }

  @override
  Future<AppPurchaseRoute> appPurchaseRoute() async => _route(await _tenant());

  @override
  Future<String> currency() async {
    final currency = (await _tenant()).currency;
    if (!_currencyPattern.hasMatch(currency)) {
      throw const PurchaseFailure(
        PurchaseFailureKind.unexpected,
        message: 'currency must be an ISO 4217 code',
      );
    }
    return currency;
  }

  @override
  Future<TenantInvoice> invoice() async {
    final tenant = await _tenant();
    if (!tenant.hasInvoice()) {
      return TenantInvoice.none;
    }
    final invoice = tenant.invoice;
    return TenantInvoice(
      taxRateBps: invoice.hasTaxRateBps() ? invoice.taxRateBps : null,
      legalName: invoice.legalName.trim(),
      registrationNumber: invoice.registrationNumber.trim(),
    );
  }

  @override
  Future<List<PaymentProvider>> paymentProviders() async {
    final tenant = await _tenant();
    return List.unmodifiable([
      for (final provider in tenant.paymentProviders)
        // One without an id is one no checkout could name.
        if (provider.id.trim() case final id when id.isNotEmpty)
          PaymentProvider(
            id: id,
            displayName: provider.displayName.trim().isEmpty
                ? id
                : provider.displayName.trim(),
          ),
    ]);
  }

  @override
  Future<bool> acceptsPromotionCodes() async =>
      (await _tenant()).acceptsPromotionCodes;

  @override
  Future<List<PromotionCodeQuote>> previewPromotionCode(
    String code,
    List<PromotionCodeSale> sales, {
    bool store = false,
  }) async {
    // Read once and sent explicitly, so the lookup is spent from the allowance
    // of the reader who tapped and no one else's.
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).previewPromotionCode(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.PreviewPromotionCodeRequest(
          client: pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
          code: code,
          sales: [for (final sale in sales) _promotionCodeSale(sale)],
          store: store,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      return [
        for (final quote in body.quotes)
          PromotionCodeQuote(
            listPrice: quote.listPrice,
            price: quote.price,
            storeProductId: quote.storeProductId.trim(),
            refusal: switch (quote.refusal) {
              pb.PromotionCodeQuote_Refusal.REFUSAL_UNSPECIFIED => null,
              pb.PromotionCodeQuote_Refusal.REFUSAL_NO_STORE_PRODUCT =>
                PromotionCodeSaleRefusal.noStoreProduct,
              pb.PromotionCodeQuote_Refusal.REFUSAL_NOT_APPLICABLE =>
                PromotionCodeSaleRefusal.notApplicable,
              _ => PromotionCodeSaleRefusal.notOffered,
            },
          ),
      ];
    } on ConnectException catch (error) {
      if (error.code == 'resource_exhausted') {
        throw PurchaseFailure(
          PurchaseFailureKind.promotionCodeRateLimited,
          message: error.message,
        );
      }
      throw _toFailure(error);
    }
  }

  static pb.PromotionCodeSale _promotionCodeSale(PromotionCodeSale sale) {
    if (sale.volumeInternalId case final volumeId?) {
      return pb.PromotionCodeSale(volumeId: volumeId);
    }
    return pb.PromotionCodeSale(
      episodeId: sale.episodeInternalId,
      kind: _purchaseKind(sale.kind),
    );
  }

  static pb.PurchaseKind _purchaseKind(PurchaseKind kind) => switch (kind) {
    PurchaseKind.purchase => pb.PurchaseKind.PURCHASE_KIND_PURCHASE,
    PurchaseKind.rental => pb.PurchaseKind.PURCHASE_KIND_RENTAL,
  };

  /// An ISO 4217 code as the API spells it.
  static final _currencyPattern = RegExp(r'^[A-Z]{3}$');

  /// How long one `GetTenant` answers for: long enough for a screen that asks
  /// for some settings as it opens and for the rest once its episode is read,
  /// short enough that a setting the tenant changed is followed soon after.
  static const _tenantReadKept = Duration(seconds: 30);

  ({Future<pb.GetTenantResponse> answer, DateTime startedAt})? _tenantRead;

  /// The tenant's settings, from one call for every setting a screen reads, so
  /// they all come from the same version of them. A read that failed is not
  /// kept, so the next caller asks again.
  Future<pb.GetTenantResponse> _tenant() {
    final now = _now();
    if (_tenantRead case (:final answer, :final startedAt)?) {
      final age = now.difference(startedAt);
      // Negative once the device's clock was set back, which would otherwise
      // keep the answer for as long as it was set back by.
      if (!age.isNegative && age < _tenantReadKept) {
        return answer;
      }
    }
    final answer = _readTenant();
    _tenantRead = (answer: answer, startedAt: now);
    unawaited(
      answer.then<void>(
        (_) {},
        onError: (_) {
          if (identical(_tenantRead?.answer, answer)) {
            _tenantRead = null;
          }
        },
      ),
    );
    return answer;
  }

  Future<pb.GetTenantResponse> _readTenant() async {
    try {
      final tenantId = await _tenants.resolve();
      return await pb.TenantServiceApi(_client).getTenant(
        ConnectCallContext(tenantId: tenantId),
        pb.GetTenantRequest(tenant: pb.TenantContext(tenantId: tenantId)),
      );
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  /// A server that names no route predates the store route, and sells through
  /// the external checkout like every tenant that has chosen nothing.
  AppPurchaseRoute _route(pb.GetTenantResponse tenant) =>
      tenant.appPurchaseRoute == pb.AppPurchaseRoute.APP_PURCHASE_ROUTE_STORE
      ? AppPurchaseRoute.store
      : AppPurchaseRoute.externalCheckout;

  @override
  Future<SeriesPurchaseState> seriesEpisodeAccess(
    String seriesInternalId,
  ) async {
    // A signed-in reader is answered for what they hold, and a guest for what
    // a reader holding nothing would be offered. The token is read once and
    // sent explicitly, so the answer is about the reader who opened the series.
    final accessToken = _client.accessToken;
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.CatalogServiceApi(_client).getSeriesEpisodeAccess(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.GetSeriesEpisodeAccessRequest(
          seriesId: seriesInternalId,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      final remainder = body.remainder;
      return SeriesPurchaseState(
        access: Map.unmodifiable({
          for (final item in body.episodes)
            // The wire format omits an empty string, so a row that names no
            // episode is one without the key.
            if (item.episodePublicId.isNotEmpty)
              item.episodePublicId: EpisodeAccess.fromWire(item.access),
        }),
        entitlementSources: Map.unmodifiable({
          for (final item in body.episodes)
            if (item.episodePublicId.isNotEmpty)
              if (EpisodeEntitlementSource.fromWire(item.entitlementSource)
                  case final source
                  when source != EpisodeEntitlementSource.unspecified)
                item.episodePublicId: source,
        }),
        ownedEpisodeIds: Set.unmodifiable({
          for (final item in body.episodes)
            if (item.owned && item.episodeId.isNotEmpty) item.episodeId,
        }),
        // The wire format omits the unset message, which is how a series with
        // nothing left to sell arrives.
        remainder: body.hasRemainder() && remainder.episodeCount > 0
            ? SeriesRemainderOffer(
                episodeCount: remainder.episodeCount,
                listPrice: remainder.listPrice,
                discountPercent: remainder.discountPercent,
                price: remainder.price,
              )
            : null,
      );
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  @override
  Future<List<SubscriptionPlan>> subscriptionPlans() async {
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.SubscriptionServiceApi(_client)
          .listSubscriptionPlans(
            ConnectCallContext(tenantId: tenantId),
            pb.ListSubscriptionPlansRequest(
              surface: appClientSurface,
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return List.unmodifiable([
        for (final plan in body.plans)
          // A scope this build has no name for opens nothing it could say.
          if (_planScopes[plan.scope] case final scope?)
            SubscriptionPlan(
              id: plan.id.trim(),
              name: plan.name.trim(),
              description: plan.description.trim(),
              scope: scope,
              labelIds: Set.unmodifiable({
                for (final label in plan.labels)
                  if (label.publicId.isNotEmpty) label.publicId,
              }),
              seriesIds: Set.unmodifiable({
                for (final series in plan.series)
                  if (series.publicId.isNotEmpty) series.publicId,
              }),
              labelNames: List.unmodifiable([
                for (final label in plan.labels)
                  if (label.name.trim() case final name when name.isNotEmpty)
                    name,
              ]),
              seriesTitles: List.unmodifiable([
                for (final series in plan.series)
                  if (series.title.trim() case final title
                      when title.isNotEmpty)
                    title,
              ]),
              appStoreProductId: plan.appStoreProductId.trim(),
              googlePlayProductId: plan.googlePlayProductId.trim(),
            ),
      ]);
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  @override
  Future<MySubscription?> mySubscription() async {
    // Read once and sent explicitly, so the plan is never answered for a
    // reader other than the one the screen was opened for.
    final accessToken = _client.accessToken;
    if (accessToken.isEmpty) {
      return null;
    }
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.SubscriptionServiceApi(_client).getMySubscription(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.GetMySubscriptionRequest(
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      // The wire format omits the unset message, which is how a reader who
      // has never subscribed arrives.
      if (!body.hasSubscription()) {
        return null;
      }
      final subscription = body.subscription;
      final plan = subscription.plan;
      final store = switch (subscription.store) {
        pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE =>
          InAppPurchaseStore.appStore,
        pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY =>
          InAppPurchaseStore.googlePlay,
        _ => null,
      };
      return MySubscription(
        planName: plan.name.trim(),
        status:
            _subscriptionStatuses[subscription.status] ??
            SubscriptionStatus.unknown,
        currentPeriodEnd: _readInstant(subscription.currentPeriodEnd),
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
        store: store,
        productId: switch (store) {
          InAppPurchaseStore.appStore => plan.appStoreProductId.trim(),
          InAppPurchaseStore.googlePlay => plan.googlePlayProductId.trim(),
          null => '',
        },
      );
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  static const _subscriptionStatuses = {
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_INCOMPLETE:
        SubscriptionStatus.incomplete,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_INCOMPLETE_EXPIRED:
        SubscriptionStatus.incompleteExpired,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_TRIALING:
        SubscriptionStatus.trialing,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_ACTIVE: SubscriptionStatus.active,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_PAST_DUE:
        SubscriptionStatus.pastDue,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_CANCELED:
        SubscriptionStatus.canceled,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_UNPAID: SubscriptionStatus.unpaid,
    pb.SubscriptionStatus.SUBSCRIPTION_STATUS_PAUSED: SubscriptionStatus.paused,
  };

  @override
  Future<Uri> startBillingPortal() async {
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.SubscriptionServiceApi(_client)
          .createBillingPortalSession(
            ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
            pb.CreateBillingPortalSessionRequest(
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return _checkoutUrl(body.url);
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  static const _planScopes = {
    pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_ALL:
        SubscriptionPlanScope.all,
    pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_LABEL:
        SubscriptionPlanScope.label,
    pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_SERIES:
        SubscriptionPlanScope.series,
  };

  @override
  Future<String?> seriesOfEpisode(String episodePublicId) async {
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.CatalogServiceApi(_client).getEpisodeDetail(
        ConnectCallContext(tenantId: tenantId),
        pb.GetEpisodeDetailRequest(
          publicId: episodePublicId,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      final id = body.series.publicId;
      if (id.isEmpty) {
        throw const PurchaseFailure(
          PurchaseFailureKind.unexpected,
          message: 'series.publicId is missing',
        );
      }
      return id;
    } on ConnectException catch (error) {
      if (error.isNotFound) {
        return null;
      }
      throw _toFailure(error);
    }
  }

  @override
  Future<Uri> startEpisodeCheckout(
    String episodeInternalId, {
    required String locale,
    PurchaseKind kind = PurchaseKind.purchase,
    String promotionCode = '',
    String provider = '',
  }) async {
    // The token is read here and sent explicitly, so a checkout is never
    // started for a reader other than the one who tapped.
    final accessToken = _client.accessToken;
    if (accessToken.isEmpty) {
      throw const PurchaseFailure(
        PurchaseFailureKind.sessionExpired,
        message: 'the app holds no session',
      );
    }
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).startEpisodeCheckout(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.StartEpisodeCheckoutRequest(
          client: pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
          episodeId: episodeInternalId,
          kind: _purchaseKind(kind),
          locale: locale,
          promotionCode: promotionCode,
          provider: provider,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      return _checkoutUrl(body.checkoutUrl);
    } on ConnectException catch (error) {
      throw _toStartFailure(error);
    }
  }

  @override
  Future<Uri> startVolumeCheckout(
    String volumeInternalId, {
    String promotionCode = '',
    String provider = '',
  }) async {
    // Read once and sent explicitly, so the checkout is started for the reader
    // who tapped and no one else.
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).startVolumeCheckout(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.StartVolumeCheckoutRequest(
          client: pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
          promotionCode: promotionCode,
          provider: provider,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
          volumeId: volumeInternalId,
        ),
      );
      return _checkoutUrl(body.checkoutUrl);
    } on ConnectException catch (error) {
      throw _toStartFailure(error);
    }
  }

  @override
  Future<Uri> startSeriesRemainderCheckout(
    String seriesInternalId, {
    required String locale,
    String provider = '',
  }) async {
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client)
          .startSeriesRemainderCheckout(
            ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
            pb.StartSeriesRemainderCheckoutRequest(
              client: pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
              locale: locale,
              provider: provider,
              seriesId: seriesInternalId,
              surface: appClientSurface,
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return _checkoutUrl(body.checkoutUrl);
    } on ConnectException catch (error) {
      throw _toStartFailure(error);
    }
  }

  @override
  Future<Uri> startTipCheckout(
    String episodeInternalId, {
    required int amount,
    required String locale,
    String provider = '',
  }) async {
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).startTipCheckout(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.StartTipCheckoutRequest(
          amount: amount,
          client: pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
          episodeId: episodeInternalId,
          locale: locale,
          provider: provider,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      return _checkoutUrl(body.checkoutUrl);
    } on ConnectException catch (error) {
      throw _toTipFailure(error);
    }
  }

  /// The page a checkout or the billing portal answered, which the system
  /// browser is handed, so nothing but an https URL is.
  static Uri _checkoutUrl(String raw) {
    final url = Uri.tryParse(raw.trim());
    if (url == null || url.scheme != 'https') {
      throw const PurchaseFailure(
        PurchaseFailureKind.unexpected,
        message: 'checkoutUrl is not an https URL',
      );
    }
    return url;
  }

  @override
  Future<StorePurchaseIntent> startStorePurchase(
    String episodeInternalId,
    InAppPurchaseStore store, {
    String promotionCode = '',
  }) => _startStorePurchase(
    store,
    (request) => request
      ..episodeId = episodeInternalId
      ..promotionCode = promotionCode,
  );

  @override
  Future<StorePurchaseIntent> startCoinPackStorePurchase(
    String coinPackId,
    InAppPurchaseStore store,
  ) => _startStorePurchase(store, (request) => request.coinPackId = coinPackId);

  @override
  Future<StorePurchaseIntent> startStoreTip(
    String episodeInternalId, {
    required int amount,
    required InAppPurchaseStore store,
  }) async {
    // Read once and sent explicitly, so the intent is opened for the reader
    // who tapped and no one else.
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).startStoreTip(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.StartStoreTipRequest(
          amount: amount,
          episodeId: episodeInternalId,
          store: _store(store),
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      return _intent(body.intentId, body.productId);
    } on ConnectException catch (error) {
      throw _toTipFailure(error);
    }
  }

  /// What the start of a sale refuses with. The offer behind it may be out of
  /// date, and the screen reads it again, so the settings it was made from are
  /// not kept.
  PurchaseFailure _toStartFailure(ConnectException error) {
    _tenantRead = null;
    return _toFailure(error);
  }

  /// What a tip start refuses with. An amount the tenant does not take is an
  /// `invalid_argument` on `amount`, and the release before answered it as a
  /// `failed_precondition`, which [_toFailure] reads as a sale the tenant is
  /// not making; both are the amount not being offered.
  PurchaseFailure _toTipFailure(ConnectException error) {
    final failure = _toStartFailure(error);
    return error.code == 'invalid_argument' &&
            error.fieldViolations.contains('amount')
        ? PurchaseFailure(PurchaseFailureKind.notSold, message: error.message)
        : failure;
  }

  /// Opens an intent for what [name] writes into the request: an episode or a
  /// pack.
  Future<StorePurchaseIntent> _startStorePurchase(
    InAppPurchaseStore store,
    void Function(pb.StartStorePurchaseRequest request) name,
  ) async {
    // Read once and sent explicitly, so the intent is opened for the reader
    // who tapped and no one else.
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final request = pb.StartStorePurchaseRequest(
        store: _store(store),
        tenant: pb.TenantContext(tenantId: tenantId),
      );
      name(request);
      final body = await pb.PurchaseServiceApi(_client).startStorePurchase(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        request,
      );
      if (body.hasPurchase()) {
        return const StorePurchaseIntent.recorded();
      }
      return _intent(body.intentId, body.productId);
    } on ConnectException catch (error) {
      throw _toStartFailure(error);
    }
  }

  /// The intent a store start answered, which names both what the
  /// transaction carries and the product the store is asked to sell.
  static StorePurchaseIntent _intent(String rawIntentId, String rawProductId) {
    final intentId = rawIntentId.trim();
    final productId = rawProductId.trim();
    if (intentId.isEmpty || productId.isEmpty) {
      throw const PurchaseFailure(
        PurchaseFailureKind.unexpected,
        message: 'intentId and productId are required',
      );
    }
    return StorePurchaseIntent(intentId: intentId, productId: productId);
  }

  @override
  Future<void> confirmStorePurchase({
    required InAppPurchaseStore store,
    required String transaction,
    required String productId,
  }) async {
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      await pb.PurchaseServiceApi(_client).confirmStorePurchase(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.ConfirmStorePurchaseRequest(
          productId: productId,
          store: _store(store),
          tenant: pb.TenantContext(tenantId: tenantId),
          transaction: transaction,
        ),
      );
    } on ConnectException catch (error) {
      // Here the store has not settled the charge, rather than the tenant
      // not selling the episode, and the intent is another reader's, rather
      // than an episode that is not public, as `ConfirmStoreSubscription`
      // answers it.
      throw switch (error.code) {
        'failed_precondition' => PurchaseFailure(
          PurchaseFailureKind.notSettled,
          message: error.message,
        ),
        'permission_denied' => PurchaseFailure(
          PurchaseFailureKind.otherAccount,
          message: error.message,
        ),
        'invalid_argument' => PurchaseFailure(
          PurchaseFailureKind.transactionRefused,
          message: error.message,
        ),
        _ => _toConfirmationFailure(error),
      };
    }
  }

  @override
  Future<StorePurchaseIntent> startStoreSubscription(
    String planId,
    InAppPurchaseStore store,
  ) async {
    // Read once and sent explicitly, so the intent is opened for the reader
    // who tapped and no one else.
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.SubscriptionServiceApi(_client)
          .startStoreSubscription(
            ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
            pb.StartStoreSubscriptionRequest(
              planId: planId,
              store: _store(store),
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return _intent(body.intentId, body.productId);
    } on ConnectException catch (error) {
      throw _toStartFailure(error);
    }
  }

  @override
  Future<void> confirmStoreSubscription({
    required InAppPurchaseStore store,
    required String transaction,
    required String productId,
  }) async {
    final accessToken = _requireAccessToken();
    try {
      final tenantId = await _tenants.resolve();
      await pb.SubscriptionServiceApi(_client).confirmStoreSubscription(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.ConfirmStoreSubscriptionRequest(
          productId: productId,
          store: _store(store),
          tenant: pb.TenantContext(tenantId: tenantId),
          transaction: transaction,
        ),
      );
    } on ConnectException catch (error) {
      // Here the subscription is another reader's, rather than a plan that
      // is not published, and an intent another subscription has consumed is
      // refused for good, as a transaction the server will never record is.
      // Any other failed_precondition is a store the tenant has not made
      // ready, which staff can fix, so it stays a plan the tenant is not
      // selling right now and is confirmed again later.
      throw switch (error.code) {
        'permission_denied' => PurchaseFailure(
          PurchaseFailureKind.otherAccount,
          message: error.message,
        ),
        'invalid_argument' => PurchaseFailure(
          PurchaseFailureKind.transactionRefused,
          message: error.message,
        ),
        'failed_precondition'
            when error.reasons.contains(
              storeSubscriptionIntentConsumedReason,
            ) =>
          PurchaseFailure(
            PurchaseFailureKind.transactionRefused,
            message: error.message,
          ),
        _ => _toConfirmationFailure(error),
      };
    }
  }

  static pb.InAppPurchaseStore _store(InAppPurchaseStore store) =>
      switch (store) {
        InAppPurchaseStore.appStore =>
          pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE,
        InAppPurchaseStore.googlePlay =>
          pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
      };

  String _requireAccessToken() {
    final accessToken = _client.accessToken;
    if (accessToken.isEmpty) {
      throw const PurchaseFailure(
        PurchaseFailureKind.sessionExpired,
        message: 'the app holds no session',
      );
    }
    return accessToken;
  }

  @override
  Future<MyPurchasePage> listMyPurchases({
    required String locale,
    String token = '',
    int limit = myPurchasePageLimit,
  }) async {
    // Read once and sent explicitly, so a page is never answered for a reader
    // other than the one the list was opened for.
    final accessToken = _client.accessToken;
    if (accessToken.isEmpty) {
      return MyPurchasePage.empty;
    }
    try {
      final tenantId = await _tenants.resolve();
      final body = await pb.PurchaseServiceApi(_client).listMyPurchases(
        ConnectCallContext(tenantId: tenantId, accessToken: accessToken),
        pb.ListMyPurchasesRequest(
          limit: limit,
          locale: locale,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
          token: token.isEmpty ? null : token,
        ),
      );
      return MyPurchasePage(
        purchases: List.unmodifiable(
          body.purchases
              .map(_purchase)
              // A row naming nothing to open is a row no screen could
              // render.
              .nonNulls,
        ),
        nextToken: body.nextToken.trim(),
      );
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  /// A purchase names exactly one of an episode, a volume, the rest of a
  /// series, and a pack of coins. One naming none reads as an episode, which
  /// is what every purchase was before the others existed. A tip names its
  /// episode too, and is told apart by its kind.
  MyPurchase? _purchase(pb.MyPurchase purchase) {
    final episode = purchase.episode;
    final series = purchase.series;
    final episodeId = episode.publicId.trim();
    final seriesId = series.publicId.trim();
    final item = purchase.hasCoinPack()
        ? PurchasedItem.coinPack
        : purchase.hasVolume()
        ? PurchasedItem.volume
        : purchase.hasSeriesBundle()
        ? PurchasedItem.remainingEpisodes
        : purchase.kind == pb.PurchaseKind.PURCHASE_KIND_TIP
        ? PurchasedItem.tip
        : PurchasedItem.episode;
    final ofEpisode =
        item == PurchasedItem.episode || item == PurchasedItem.tip;
    // A pack is of no series; everything else opens one.
    if ((item != PurchasedItem.coinPack && seriesId.isEmpty) ||
        (ofEpisode && episodeId.isEmpty)) {
      return null;
    }
    return MyPurchase(
      id: purchase.id.trim(),
      seriesId: seriesId,
      seriesTitle: series.title.trim(),
      seriesLocale: series.locale.trim(),
      item: item,
      episodeId: ofEpisode ? episodeId : '',
      episodeTitle: ofEpisode ? episode.title.trim() : '',
      episodeLocale: ofEpisode ? episode.locale.trim() : '',
      orderIndex: ofEpisode ? episode.orderIndex : 0,
      volumeTitle: purchase.volume.title.trim(),
      remainingEpisodeCount: purchase.seriesBundle.episodeCount,
      coins: purchase.coinPack.coins,
      bonusCoins: purchase.coinPack.bonusCoins,
      coinsSpent: purchase.coinsSpent,
      coinName: purchase.coinName.trim(),
      price: purchase.priceAtPurchase,
      currency: purchase.currency.trim(),
      isActive: purchase.isActive,
      // The wire format omits both on a purchase that recorded no tax, which
      // is what tells it from one that recorded a tax of 0.
      tax: purchase.hasTaxAmount() && purchase.hasTaxRateBps()
          ? PurchaseTax(
              amount: purchase.taxAmount,
              rateBps: purchase.taxRateBps,
            )
          : null,
      store: switch (purchase.inAppPurchaseStore) {
        pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE => 'app_store',
        pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY =>
          'google_play',
        // A server of v0.9.0 or earlier sends only the store's name.
        // ignore: deprecated_member_use
        _ => purchase.store.trim(),
      },
      // Unspecified, which the server never answers, reads as the permanent
      // copy.
      kind: purchase.kind == pb.PurchaseKind.PURCHASE_KIND_RENTAL
          ? PurchaseKind.rental
          : PurchaseKind.purchase,
      listPrice: purchase.listPrice,
      promotionCode: purchase.promotionCode.trim(),
      refundedAmount: purchase.refundedAmount,
      refundRequestedAmount: purchase.refundRequestedAmount,
      purchasedAt: _readInstant(purchase.purchasedAt),
      expiresAt: _readInstant(purchase.expiresAt),
      refundedAt: _readInstant(purchase.refundedAt),
      revokedAt: _readInstant(purchase.revokedAt),
    );
  }

  DateTime? _readInstant(String value) =>
      DateTime.tryParse(value.trim())?.toLocal();

  PurchaseFailure _toFailure(ConnectException error) {
    if (error.isUnavailable) {
      return PurchaseFailure(
        PurchaseFailureKind.network,
        message: error.message,
      );
    }
    if (error.code == 'resource_exhausted') {
      return PurchaseFailure(
        PurchaseFailureKind.rateLimited,
        message: error.message,
        retryAfter: error.retryAfter,
      );
    }
    return switch (error.code) {
      'unauthenticated' => PurchaseFailure(
        PurchaseFailureKind.sessionExpired,
        message: error.message,
      ),
      'already_exists' => PurchaseFailure(
        PurchaseFailureKind.alreadyPurchased,
        message: error.message,
      ),
      'not_found' || 'permission_denied' => PurchaseFailure(
        PurchaseFailureKind.gone,
        message: error.message,
      ),
      'failed_precondition' => PurchaseFailure(
        _preconditionKind(error.reasons),
        message: error.message,
      ),
      _ => PurchaseFailure(
        PurchaseFailureKind.unexpected,
        message: error.message,
      ),
    };
  }

  /// What a confirmation refuses with besides its own codes. It is sent after
  /// the store has charged the reader, so a refusal another attempt gets past
  /// — an allowance used up, a fault of the server's own — is told apart from
  /// [PurchaseFailureKind.unexpected], and the wait the server named comes
  /// with it.
  PurchaseFailure _toConfirmationFailure(ConnectException error) {
    final kind = switch (error.code) {
      'internal' || 'unknown' => PurchaseFailureKind.serverFault,
      _ => _toFailure(error).kind,
    };
    return PurchaseFailure(
      kind,
      message: error.message,
      retryAfter: error.retryAfter,
    );
  }

  /// A refused promotion code names itself in its ErrorInfo reason, and any
  /// other `failed_precondition` is a sale the tenant is not making.
  static PurchaseFailureKind _preconditionKind(List<String> reasons) {
    for (final reason in reasons) {
      switch (reason) {
        case promotionCodeInvalidReason:
          return PurchaseFailureKind.promotionCodeInvalid;
        case promotionCodeExpiredReason:
          return PurchaseFailureKind.promotionCodeExpired;
        case promotionCodeExhaustedReason:
          return PurchaseFailureKind.promotionCodeExhausted;
        case promotionCodeAlreadyRedeemedReason:
          return PurchaseFailureKind.promotionCodeAlreadyRedeemed;
        case promotionCodeNotApplicableReason:
          return PurchaseFailureKind.promotionCodeNotApplicable;
        case promotionCodeNoStoreProductReason:
          return PurchaseFailureKind.promotionCodeNotInApp;
      }
    }
    return PurchaseFailureKind.notSold;
  }
}
