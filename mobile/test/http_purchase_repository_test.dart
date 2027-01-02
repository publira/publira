import 'dart:io';
import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/subscription.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/purchase/http_purchase_repository.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';

import 'support/connect_fixture_server.dart';
import 'support/rate_limit.dart';

void main() {
  const seriesId = ConnectFixtureServer.seedSeriesId;
  const freeEpisodeId = ConnectFixtureServer.seedEpisodeId;
  const paidEpisodeId = ConnectFixtureServer.paidEpisodeId;

  late ConnectFixtureServer server;
  late String accessToken;

  /// The repository as a reader holding [accessToken] — empty for a guest —
  /// on a device that buys through [store].
  HttpPurchaseRepository repository({
    InAppPurchaseStore? store,
    DateTime Function() now = DateTime.now,
  }) {
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => accessToken,
    );
    return HttpPurchaseRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
      store: store,
      now: now,
    );
  }

  Matcher failsWith(PurchaseFailureKind kind) => throwsA(
    isA<PurchaseFailure>().having((failure) => failure.kind, 'kind', kind),
  );

  setUp(() async {
    accessToken = '';
    server = ConnectFixtureServer(
      details: ConnectFixtureServer.populatedDetails(),
      episodes: ConnectFixtureServer.populatedEpisodes(),
    );
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  group('the tenant settings', () {
    test('asked for together come from one read', () async {
      server
        ..acceptsPayments = true
        ..acceptsPromotionCodes = true;
      final purchases = repository();

      await (
        purchases.acceptsPayments(),
        purchases.appPurchaseRoute(),
        purchases.currency(),
        purchases.invoice(),
        purchases.paymentProviders(),
        purchases.acceptsPromotionCodes(),
      ).wait;

      expect(server.requestsTo('GetTenant'), hasLength(1));
    });

    test('are read again half a minute later', () async {
      var now = DateTime.utc(2026, 1, 1);
      final purchases = repository(now: () => now);
      expect(await purchases.currency(), 'JPY');

      server.currency = 'USD';
      now = now.add(const Duration(seconds: 29));
      expect(await purchases.currency(), 'JPY');

      now = now.add(const Duration(seconds: 1));
      expect(await purchases.currency(), 'USD');
      expect(server.requestsTo('GetTenant'), hasLength(2));
    });

    test('are read again once the clock was set back', () async {
      var now = DateTime.utc(2026, 1, 2);
      final purchases = repository(now: () => now);
      expect(await purchases.currency(), 'JPY');

      server.currency = 'USD';
      now = DateTime.utc(2026, 1, 1);
      expect(await purchases.currency(), 'USD');
    });

    test('are asked for again after a read that failed', () async {
      final purchases = repository();
      server.tenantStatus = HttpStatus.serviceUnavailable;
      await expectLater(purchases.currency(), throwsA(isA<PurchaseFailure>()));

      server.tenantStatus = HttpStatus.ok;
      expect(await purchases.currency(), 'JPY');
    });

    test('are read again after the API refused a sale', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.acceptsPayments = true;
      final purchases = repository();
      expect(await purchases.acceptsPayments(), isTrue);

      server
        ..acceptsPayments = false
        ..checkoutStatus = HttpStatus.badRequest;
      await expectLater(
        purchases.startEpisodeCheckout(paidEpisodeId, locale: 'en'),
        throwsA(isA<PurchaseFailure>()),
      );

      expect(await purchases.acceptsPayments(), isFalse);
    });
  });

  test('the tenant names the currency it sells in', () async {
    expect(await repository().currency(), 'JPY');

    server.currency = 'USD';
    expect(await repository().currency(), 'USD');
  });

  test('the tenant states its tax rate and who its invoices name', () async {
    server.invoice = pb.TenantInvoiceDetails(
      taxRateBps: 1000,
      legalName: ' Seed Publishing LLC ',
      registrationNumber: 'T1234567890123',
    );

    final invoice = await repository().invoice();

    expect(invoice.taxIncluded, isTrue);
    expect(invoice.taxRateBps, 1000);
    expect(invoice.legalName, 'Seed Publishing LLC');
    expect(invoice.registrationNumber, 'T1234567890123');
  });

  test('a name entered with no rate says no price includes tax', () async {
    server.invoice = pb.TenantInvoiceDetails(legalName: 'Seed Publishing LLC');

    final invoice = await repository().invoice();

    expect(invoice.taxIncluded, isFalse);
    expect(invoice.legalName, 'Seed Publishing LLC');
  });

  test('a server that names no invoice states no rate', () async {
    final invoice = await repository().invoice();

    expect(invoice.taxIncluded, isFalse);
    expect(invoice.legalName, isEmpty);
    expect(invoice.registrationNumber, isEmpty);
  });

  test('an answer that names no currency is a failure', () async {
    server.currency = '';
    await expectLater(
      repository().currency(),
      throwsA(
        isA<PurchaseFailure>().having(
          (failure) => failure.kind,
          'kind',
          PurchaseFailureKind.unexpected,
        ),
      ),
    );
  });

  test('a tenant takes payments only when it says so', () async {
    expect(await repository().acceptsPayments(), isFalse);

    server.acceptsPayments = true;
    expect(await repository().acceptsPayments(), isTrue);
  });

  test('a tenant that has chosen nothing sells through the checkout', () async {
    expect(
      await repository().appPurchaseRoute(),
      AppPurchaseRoute.externalCheckout,
    );

    server.appPurchaseRoute = pb.AppPurchaseRoute.APP_PURCHASE_ROUTE_STORE;
    expect(await repository().appPurchaseRoute(), AppPurchaseRoute.store);
  });

  test('on the store route payments follow the store of the device', () async {
    server
      ..appPurchaseRoute = pb.AppPurchaseRoute.APP_PURCHASE_ROUTE_STORE
      // The web checkout is ready, which the store route does not use.
      ..acceptsPayments = true
      ..acceptsAppStorePayments = true;

    expect(
      await repository(store: InAppPurchaseStore.appStore).acceptsPayments(),
      isTrue,
    );
    expect(
      await repository(store: InAppPurchaseStore.googlePlay).acceptsPayments(),
      isFalse,
    );
    expect(await repository().acceptsPayments(), isFalse);
  });

  test('a store purchase opens an intent for the device\'s store', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final intent = await repository().startStorePurchase(
      ConnectFixtureServer.internalIdOf(paidEpisodeId),
      InAppPurchaseStore.googlePlay,
    );
    expect(intent.intentId, ConnectFixtureServer.storeIntentId);
    expect(intent.productId, ConnectFixtureServer.storeProductId);
    final call = server.requestsTo('StartStorePurchase').single;
    final request = call.decode(pb.StartStorePurchaseRequest());
    expect(request.episodeId, ConnectFixtureServer.internalIdOf(paidEpisodeId));
    expect(
      request.store,
      pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a tip through the store names the episode and the amount', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final intent = await repository().startStoreTip(
      ConnectFixtureServer.internalIdOf(paidEpisodeId),
      amount: 300,
      store: InAppPurchaseStore.appStore,
    );
    expect(intent.intentId, ConnectFixtureServer.storeTipIntentId);
    expect(intent.productId, 'tip_300');
    final call = server.requestsTo('StartStoreTip').single;
    final request = call.decode(pb.StartStoreTipRequest());
    expect(request.episodeId, ConnectFixtureServer.internalIdOf(paidEpisodeId));
    expect(request.amount, 300);
    expect(
      request.store,
      pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE,
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a tip on the web checkout is built to return to the app', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final url = await repository().startTipCheckout(
      ConnectFixtureServer.internalIdOf(paidEpisodeId),
      amount: 1000,
      locale: 'ja',
    );
    expect(url, ConnectFixtureServer.tipCheckoutUrlFor(paidEpisodeId, 1000));
    final request = server
        .requestsTo('StartTipCheckout')
        .single
        .decode(pb.StartTipCheckoutRequest());
    expect(request.amount, 1000);
    expect(request.locale, 'ja');
    expect(request.client, pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE);
    expect(request.surface, appClientSurface);
  });

  group('a tip refused', () {
    Future<void> expectTipsFailWith(PurchaseFailureKind kind) async {
      await expectLater(
        repository().startStoreTip(
          ConnectFixtureServer.internalIdOf(paidEpisodeId),
          amount: 300,
          store: InAppPurchaseStore.googlePlay,
        ),
        failsWith(kind),
      );
      await expectLater(
        repository().startTipCheckout(
          ConnectFixtureServer.internalIdOf(paidEpisodeId),
          amount: 300,
          locale: 'en',
        ),
        failsWith(kind),
      );
    }

    setUp(() {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.tipStatus = HttpStatus.badRequest;
    });

    // The release before refuses an amount the tenant does not take as a
    // failed_precondition, which is also how a tenant that takes no tips is
    // refused.
    for (final (refusal, code, field) in [
      ('as a precondition', 'failed_precondition', null),
      ('as an invalid amount', 'invalid_argument', 'amount'),
    ]) {
      test('$refusal is an amount not offered', () async {
        server
          ..tipErrorCode = code
          ..tipRefusedField = field;

        await expectTipsFailWith(PurchaseFailureKind.notSold);
      });
    }

    test(
      'as invalid for a field other than the amount is unexpected',
      () async {
        server
          ..tipErrorCode = 'invalid_argument'
          ..tipRefusedField = 'episode_id';

        await expectTipsFailWith(PurchaseFailureKind.unexpected);
      },
    );
  });

  test('a guest is not sent to the API for a tip', () async {
    await expectLater(
      repository().startTipCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        amount: 300,
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    expect(server.requestsTo('StartTipCheckout'), isEmpty);
  });

  test('a store purchase of a pack names the pack and no episode', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final intent = await repository().startCoinPackStorePurchase(
      '0190a0a0-0000-7000-8000-000000000001',
      InAppPurchaseStore.appStore,
    );
    expect(intent.intentId, ConnectFixtureServer.storeIntentId);
    final request = server
        .requestsTo('StartStorePurchase')
        .single
        .decode(pb.StartStorePurchaseRequest());
    expect(request.coinPackId, '0190a0a0-0000-7000-8000-000000000001');
    expect(request.hasEpisodeId(), isFalse);
    expect(
      request.store,
      pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE,
    );
  });

  test('a store that is not ready does not sell the episode', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.storeStartStatus = HttpStatus.badRequest;

    await expectLater(
      repository().startStorePurchase(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        InAppPurchaseStore.appStore,
      ),
      failsWith(PurchaseFailureKind.notSold),
    );
  });

  group('a store intent that names nothing to buy', () {
    final episodeId = ConnectFixtureServer.internalIdOf(paidEpisodeId);

    // Every call that hands the store an intent to sell.
    final starts =
        <
          (String, Future<StorePurchaseIntent> Function(HttpPurchaseRepository))
        >[
          (
            'a store purchase',
            (purchases) => purchases.startStorePurchase(
              episodeId,
              InAppPurchaseStore.appStore,
            ),
          ),
          (
            'a store tip',
            (purchases) => purchases.startStoreTip(
              episodeId,
              amount: 300,
              store: InAppPurchaseStore.appStore,
            ),
          ),
          (
            'a store subscription',
            (purchases) => purchases.startStoreSubscription(
              'plan-all',
              InAppPurchaseStore.googlePlay,
            ),
          ),
        ];

    for (final (missing, intent) in [
      (
        'no intent id',
        (intentId: '', productId: ConnectFixtureServer.storeProductId),
      ),
      (
        'a blank intent id',
        (intentId: ' ', productId: ConnectFixtureServer.storeProductId),
      ),
      (
        'no product id',
        (intentId: ConnectFixtureServer.storeIntentId, productId: ''),
      ),
    ]) {
      for (final (call, start) in starts) {
        test('is not opened for $call answered with $missing', () async {
          accessToken = ConnectFixtureServer.memberAccessToken;
          server.storeIntentOverride = intent;

          await expectLater(
            start(repository()),
            failsWith(PurchaseFailureKind.unexpected),
          );
        });
      }
    }
  });

  test('a transaction is handed to the server with its product', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    await repository().confirmStorePurchase(
      store: InAppPurchaseStore.appStore,
      transaction: 'signed-transaction',
      productId: 'episode_500',
    );
    final call = server.requestsTo('ConfirmStorePurchase').single;
    final request = call.decode(pb.ConfirmStorePurchaseRequest());
    expect(
      request.store,
      pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE,
    );
    expect(request.transaction, 'signed-transaction');
    expect(request.productId, 'episode_500');
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a transaction the store has not settled is confirmed later', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.storeConfirmStatus = HttpStatus.badRequest;

    await expectLater(
      repository().confirmStorePurchase(
        store: InAppPurchaseStore.appStore,
        transaction: 'signed-transaction',
        productId: 'episode_500',
      ),
      failsWith(PurchaseFailureKind.notSettled),
    );
  });

  test('a transaction bought on another reader\'s intent is theirs', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server
      ..storeConfirmStatus = HttpStatus.forbidden
      ..storeConfirmErrorCode = 'permission_denied';

    await expectLater(
      repository().confirmStorePurchase(
        store: InAppPurchaseStore.appStore,
        transaction: 'signed-transaction',
        productId: 'episode_500',
      ),
      failsWith(PurchaseFailureKind.otherAccount),
    );
  });

  test('a transaction the server will never record is refused', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server
      ..storeConfirmStatus = HttpStatus.badRequest
      ..storeConfirmErrorCode = 'invalid_argument';

    await expectLater(
      repository().confirmStorePurchase(
        store: InAppPurchaseStore.appStore,
        transaction: 'signed-transaction',
        productId: 'episode_500',
      ),
      failsWith(PurchaseFailureKind.transactionRefused),
    );
  });

  for (final (code, kind) in [
    ('resource_exhausted', PurchaseFailureKind.rateLimited),
    ('internal', PurchaseFailureKind.serverFault),
    ('unknown', PurchaseFailureKind.serverFault),
  ]) {
    test('a confirmation refused with $code carries the wait the server '
        'named', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server
        ..storeConfirmStatus = code == 'resource_exhausted'
            ? HttpStatus.tooManyRequests
            : HttpStatus.internalServerError
        ..storeConfirmErrorCode = code
        ..storeConfirmRetryAfter = '30';
      final refusedWith = throwsA(
        isA<PurchaseFailure>()
            .having((failure) => failure.kind, 'kind', kind)
            .having(
              (failure) => failure.retryAfter,
              'retryAfter',
              const Duration(seconds: 30),
            ),
      );

      await expectLater(
        repository().confirmStorePurchase(
          store: InAppPurchaseStore.appStore,
          transaction: 'signed-transaction',
          productId: 'episode_500',
        ),
        refusedWith,
      );
      await expectLater(
        repository().confirmStoreSubscription(
          store: InAppPurchaseStore.appStore,
          transaction: 'signed-transaction',
          productId: 'plan_unlimited',
        ),
        refusedWith,
      );
    });
  }

  test('a subscription is opened for the plan through the store', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final intent = await repository().startStoreSubscription(
      'plan-all',
      InAppPurchaseStore.googlePlay,
    );

    expect(intent.intentId, ConnectFixtureServer.storeIntentId);
    expect(intent.productId, ConnectFixtureServer.storeSubscriptionProductId);
    final call = server.requestsTo('StartStoreSubscription').single;
    final request = call.decode(pb.StartStoreSubscriptionRequest());
    expect(request.planId, 'plan-all');
    expect(
      request.store,
      pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a subscription transaction is handed to the server with its '
      'product', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    await repository().confirmStoreSubscription(
      store: InAppPurchaseStore.googlePlay,
      transaction: 'purchase-token',
      productId: 'plan_unlimited',
    );

    final request = server
        .requestsTo('ConfirmStoreSubscription')
        .single
        .decode(pb.ConfirmStoreSubscriptionRequest());
    expect(request.transaction, 'purchase-token');
    expect(request.productId, 'plan_unlimited');
  });

  test('a subscription recorded for another reader stays theirs', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server
      ..storeConfirmStatus = HttpStatus.forbidden
      ..storeConfirmErrorCode = 'permission_denied';

    await expectLater(
      repository().confirmStoreSubscription(
        store: InAppPurchaseStore.appStore,
        transaction: 'signed-transaction',
        productId: '',
      ),
      failsWith(PurchaseFailureKind.otherAccount),
    );
  });

  for (final (code, reason, kind) in [
    ('invalid_argument', null, PurchaseFailureKind.transactionRefused),
    (
      'failed_precondition',
      storeSubscriptionIntentConsumedReason,
      PurchaseFailureKind.transactionRefused,
    ),
    // A store the tenant has not made ready, which staff can fix.
    ('failed_precondition', null, PurchaseFailureKind.notSold),
  ]) {
    test('a subscription transaction refused with $code '
        '${reason ?? 'and no reason'} is $kind', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server
        ..storeConfirmStatus = HttpStatus.badRequest
        ..storeConfirmErrorCode = code
        ..storeConfirmErrorReason = reason;

      await expectLater(
        repository().confirmStoreSubscription(
          store: InAppPurchaseStore.appStore,
          transaction: 'signed-transaction',
          productId: '',
        ),
        failsWith(kind),
      );
    });
  }

  test('a guest is not sent to the API for a store purchase', () async {
    await expectLater(
      repository().startStorePurchase(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        InAppPurchaseStore.appStore,
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    await expectLater(
      repository().confirmStorePurchase(
        store: InAppPurchaseStore.appStore,
        transaction: 'signed-transaction',
        productId: 'episode_500',
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    expect(server.requestsTo('StartStorePurchase'), isEmpty);
    expect(server.requestsTo('ConfirmStorePurchase'), isEmpty);
  });

  test('the access of each episode is the reader\'s own', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.entitledEpisodes = ConnectFixtureServer.populatedEntitledEpisodes();

    expect(
      (await repository().seriesEpisodeAccess(
        ConnectFixtureServer.internalIdOf(seriesId),
      )).access,
      {
        freeEpisodeId: EpisodeAccess.free,
        paidEpisodeId: EpisodeAccess.entitled,
      },
    );
    final call = server.requestsTo('GetSeriesEpisodeAccess').single;
    expect(
      call.decode(pb.GetSeriesEpisodeAccessRequest()).seriesId,
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('the access stays with the reader who asked for it', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final read = repository().seriesEpisodeAccess(
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    // Another reader signs in while the tenant lookup is still in flight.
    accessToken = 'next-token';
    await read;

    expect(
      server
          .requestsTo('GetSeriesEpisodeAccess')
          .single
          .headers['authorization'],
      'Bearer ${ConnectFixtureServer.memberAccessToken}',
    );
  });

  test(
    'a guest\'s access stays a guest\'s when they sign in meanwhile',
    () async {
      final read = repository().seriesEpisodeAccess(
        ConnectFixtureServer.internalIdOf(seriesId),
      );
      accessToken = ConnectFixtureServer.memberAccessToken;
      await read;

      expect(
        server
            .requestsTo('GetSeriesEpisodeAccess')
            .single
            .headers['authorization'],
        isNull,
      );
    },
  );

  test('says which grant opens each episode the reader may read', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.entitledEpisodes = {
      paidEpisodeId:
          ConnectFixtureServer.populatedEntitledEpisodes()[paidEpisodeId]!
            ..entitlementSource = pb
                .EpisodeEntitlementSource
                .EPISODE_ENTITLEMENT_SOURCE_SUBSCRIPTION,
    };

    final holdings = await repository().seriesEpisodeAccess(
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(holdings.access[paidEpisodeId], EpisodeAccess.entitled);
    // A free episode is open to everyone, so no grant is named for it.
    expect(holdings.entitlementSources, {
      paidEpisodeId: EpisodeEntitlementSource.subscription,
    });
  });

  test('the plans name what each one opens', () async {
    server.subscriptionPlans = [
      pb.SubscriptionPlan(
        id: 'plan-all',
        name: 'Unlimited',
        scope: pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_ALL,
        appStoreProductId: 'plan_ios',
        googlePlayProductId: 'plan_play',
      ),
      pb.SubscriptionPlan(
        id: 'plan-label',
        scope: pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_LABEL,
        labels: [
          pb.PublishedLabel(publicId: 'SeedLABLAAA1', name: 'Seed Label'),
        ],
      ),
      pb.SubscriptionPlan(
        id: 'plan-series',
        scope: pb.SubscriptionPlanScope.SUBSCRIPTION_PLAN_SCOPE_SERIES,
        series: [pb.Series(publicId: seriesId, title: 'Seed Series')],
      ),
      // A scope this build has no name for opens nothing it could say.
      pb.SubscriptionPlan(id: 'plan-unknown'),
    ];

    final plans = await repository().subscriptionPlans();

    expect(
      [for (final plan in plans) plan.scope],
      [
        SubscriptionPlanScope.all,
        SubscriptionPlanScope.label,
        SubscriptionPlanScope.series,
      ],
    );
    expect(plans[1].labelIds, {'SeedLABLAAA1'});
    expect(plans[1].labelNames, ['Seed Label']);
    expect(plans[2].seriesIds, {seriesId});
    expect(plans[2].seriesTitles, ['Seed Series']);
    expect(plans[0].id, 'plan-all');
    expect(plans[0].name, 'Unlimited');
    expect(plans[0].productIdIn(InAppPurchaseStore.appStore), 'plan_ios');
    expect(plans[0].productIdIn(InAppPurchaseStore.googlePlay), 'plan_play');
    final call = server.requestsTo('ListSubscriptionPlans').single;
    expect(
      call.decode(pb.ListSubscriptionPlansRequest()).surface,
      appClientSurface,
    );
  });

  test('a plan opens the works its scope names', () {
    const all = SubscriptionPlan(scope: SubscriptionPlanScope.all);
    const label = SubscriptionPlan(
      scope: SubscriptionPlanScope.label,
      labelIds: {'LABEL1'},
    );
    const series = SubscriptionPlan(
      scope: SubscriptionPlanScope.series,
      seriesIds: {'SERIES1'},
    );

    expect(all.opens(seriesId: 'SERIES2'), isTrue);
    expect(label.opens(seriesId: 'SERIES2', labelId: 'LABEL1'), isTrue);
    expect(label.opens(seriesId: 'SERIES2', labelId: 'LABEL2'), isFalse);
    // A series under no label is opened by no plan of labels.
    expect(label.opens(seriesId: 'SERIES2'), isFalse);
    expect(series.opens(seriesId: 'SERIES1'), isTrue);
    expect(series.opens(seriesId: 'SERIES2', labelId: 'LABEL1'), isFalse);
  });

  test('says which episodes the reader owns and what the rest costs', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.ownedEpisodes = {paidEpisodeId};
    server.seriesRemainders = {
      seriesId: pb.SeriesRemainderOffer(
        episodeCount: 3,
        listPrice: 900,
        discountPercent: 10,
        price: 810,
      ),
    };

    final holdings = await repository().seriesEpisodeAccess(
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(holdings.ownedEpisodeIds, {
      ConnectFixtureServer.internalIdOf(paidEpisodeId),
    });
    final remainder = holdings.remainder!;
    expect(remainder.episodeCount, 3);
    expect(remainder.listPrice, 900);
    expect(remainder.discountPercent, 10);
    expect(remainder.price, 810);
  });

  test('a series with nothing left to sell quotes nothing', () async {
    final holdings = await repository().seriesEpisodeAccess(
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(holdings.ownedEpisodeIds, isEmpty);
    expect(holdings.remainder, isNull);
  });

  test('the payment providers are read in the tenant\'s order', () async {
    server.paymentProviders = [
      pb.TenantPaymentProvider(id: 'payjp', displayName: 'PAY.JP'),
      pb.TenantPaymentProvider(id: ' stripe ', subscriptions: true),
      pb.TenantPaymentProvider(displayName: 'Nameless'),
    ];

    final providers = await repository().paymentProviders();

    expect(providers.map((provider) => provider.id), ['payjp', 'stripe']);
    expect(providers.map((provider) => provider.displayName), [
      'PAY.JP',
      'stripe',
    ]);
  });

  test('a server that lists no payment provider answers none', () async {
    expect(await repository().paymentProviders(), isEmpty);
  });

  test('every checkout through the web names the provider chosen', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.paymentProviders = [
      pb.TenantPaymentProvider(id: 'payjp', displayName: 'PAY.JP'),
      pb.TenantPaymentProvider(id: 'stripe', displayName: 'Stripe'),
    ];
    final episodeId = ConnectFixtureServer.internalIdOf(paidEpisodeId);
    final seriesInternalId = ConnectFixtureServer.internalIdOf(seriesId);

    expect(
      await repository().startEpisodeCheckout(
        episodeId,
        locale: 'en',
        provider: 'payjp',
      ),
      ConnectFixtureServer.checkoutUrlFor(paidEpisodeId, provider: 'payjp'),
    );
    await repository().startVolumeCheckout('volume-1', provider: 'payjp');
    await repository().startSeriesRemainderCheckout(
      seriesInternalId,
      locale: 'en',
      provider: 'payjp',
    );
    await repository().startTipCheckout(
      episodeId,
      amount: 300,
      locale: 'en',
      provider: 'payjp',
    );

    expect(
      [
        server.requestsOf(pb.StartEpisodeCheckoutRequest.new).single.provider,
        server.requestsOf(pb.StartVolumeCheckoutRequest.new).single.provider,
        server
            .requestsOf(pb.StartSeriesRemainderCheckoutRequest.new)
            .single
            .provider,
        server.requestsOf(pb.StartTipCheckoutRequest.new).single.provider,
      ],
      ['payjp', 'payjp', 'payjp', 'payjp'],
    );
  });

  test('a volume checkout asks to come back to the app', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    expect(
      await repository().startVolumeCheckout('volume-1'),
      ConnectFixtureServer.checkoutUrlFor('volume-1'),
    );
    final call = server.requestsTo('StartVolumeCheckout').single;
    final request = call.decode(pb.StartVolumeCheckoutRequest());
    expect(request.client, pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE);
    expect(request.surface, appClientSurface);
    expect(request.volumeId, 'volume-1');
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test(
    'a checkout of the rest of a series names it in the reader\'s locale',
    () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      final internalId = ConnectFixtureServer.internalIdOf(seriesId);

      expect(
        await repository().startSeriesRemainderCheckout(
          internalId,
          locale: 'ko',
        ),
        ConnectFixtureServer.checkoutUrlFor(internalId),
      );
      final call = server.requestsTo('StartSeriesRemainderCheckout').single;
      final request = call.decode(pb.StartSeriesRemainderCheckoutRequest());
      expect(
        request.client,
        pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
      );
      expect(request.surface, appClientSurface);
      expect(request.seriesId, internalId);
      expect(request.locale, 'ko');
      expect(call.headers['authorization'], 'Bearer $accessToken');
    },
  );

  test('a guest is not sent to the API for a volume or the rest', () async {
    await expectLater(
      repository().startVolumeCheckout('volume-1'),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    await expectLater(
      repository().startSeriesRemainderCheckout(
        ConnectFixtureServer.internalIdOf(seriesId),
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    expect(server.requestsTo('StartVolumeCheckout'), isEmpty);
    expect(server.requestsTo('StartSeriesRemainderCheckout'), isEmpty);
  });

  test('a refused volume or rest says why', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    final internalId = ConnectFixtureServer.internalIdOf(seriesId);

    for (final (code, kind) in [
      ('already_exists', PurchaseFailureKind.alreadyPurchased),
      ('not_found', PurchaseFailureKind.gone),
      ('failed_precondition', PurchaseFailureKind.notSold),
    ]) {
      server.bundleCheckoutRefusal = code;
      await expectLater(
        repository().startVolumeCheckout('volume-1'),
        failsWith(kind),
      );
      await expectLater(
        repository().startSeriesRemainderCheckout(internalId, locale: 'en'),
        failsWith(kind),
      );
    }
  });

  test('a checkout asks to come back to the app', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    expect(
      await repository().startEpisodeCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        locale: 'en',
      ),
      ConnectFixtureServer.checkoutUrlFor(paidEpisodeId),
    );
    final call = server.requestsTo('StartEpisodeCheckout').single;
    final request = call.decode(pb.StartEpisodeCheckoutRequest());
    expect(request.client, pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE);
    expect(request.surface, appClientSurface);
    expect(request.episodeId, ConnectFixtureServer.internalIdOf(paidEpisodeId));
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a checkout names the episode in the reader\'s locale', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    await repository().startEpisodeCheckout(
      ConnectFixtureServer.internalIdOf(paidEpisodeId),
      locale: 'ko',
    );

    expect(
      server.requestsOf(pb.StartEpisodeCheckoutRequest.new).single.locale,
      'ko',
    );
  });

  test('a checkout names the sale it is for', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    final episodeId = ConnectFixtureServer.internalIdOf(paidEpisodeId);

    await repository().startEpisodeCheckout(episodeId, locale: 'en');
    await repository().startEpisodeCheckout(
      episodeId,
      locale: 'en',
      kind: PurchaseKind.rental,
    );

    expect(
      server
          .requestsOf(pb.StartEpisodeCheckoutRequest.new)
          .map((request) => request.kind),
      [
        pb.PurchaseKind.PURCHASE_KIND_PURCHASE,
        pb.PurchaseKind.PURCHASE_KIND_RENTAL,
      ],
    );
  });

  group('a page that is not https', () {
    final episodeId = ConnectFixtureServer.internalIdOf(paidEpisodeId);

    // Every call whose answer the system browser is handed.
    final starts = <(String, Future<Uri> Function(HttpPurchaseRepository))>[
      (
        'an episode checkout',
        (purchases) => purchases.startEpisodeCheckout(episodeId, locale: 'en'),
      ),
      (
        'a volume checkout',
        (purchases) => purchases.startVolumeCheckout('volume-1'),
      ),
      (
        'a checkout of the rest of a series',
        (purchases) => purchases.startSeriesRemainderCheckout(
          ConnectFixtureServer.internalIdOf(seriesId),
          locale: 'en',
        ),
      ),
      (
        'a tip checkout',
        (purchases) =>
            purchases.startTipCheckout(episodeId, amount: 300, locale: 'en'),
      ),
      ('the billing portal', (purchases) => purchases.startBillingPortal()),
    ];

    for (final (page, url) in [
      ('an http page', 'http://checkout.stripe.test/c/pay/$paidEpisodeId'),
      ('a javascript: URL', 'javascript:alert(document.cookie)'),
      ('no page at all', ''),
    ]) {
      for (final (call, start) in starts) {
        test(
          'answered for $call is not handed to the browser: $page',
          () async {
            accessToken = ConnectFixtureServer.memberAccessToken;
            server
              ..checkoutUrlOverride = url
              ..billingPortalUrl = url;

            await expectLater(
              start(repository()),
              failsWith(PurchaseFailureKind.unexpected),
            );
          },
        );
      }
    }
  });

  group('a promotion code', () {
    final episodeId = ConnectFixtureServer.internalIdOf(paidEpisodeId);

    setUp(() {
      accessToken = ConnectFixtureServer.memberAccessToken;
    });

    test('is offered as the tenant says it is', () async {
      expect(await repository().acceptsPromotionCodes(), isFalse);

      server.acceptsPromotionCodes = true;

      expect(await repository().acceptsPromotionCodes(), isTrue);
    });

    test('is quoted against every sale in one call', () async {
      server.promotionCodePreview = pb.PreviewPromotionCodeResponse(
        currency: 'JPY',
        quotes: [
          pb.PromotionCodeQuote(
            listPrice: 500,
            discountAmount: 100,
            price: 400,
          ),
          pb.PromotionCodeQuote(
            listPrice: 100,
            price: 100,
            refusal: pb.PromotionCodeQuote_Refusal.REFUSAL_NOT_APPLICABLE,
          ),
          pb.PromotionCodeQuote(
            listPrice: 350,
            price: 350,
            refusal: pb.PromotionCodeQuote_Refusal.REFUSAL_NO_STORE_PRODUCT,
          ),
          pb.PromotionCodeQuote(
            refusal: pb.PromotionCodeQuote_Refusal.REFUSAL_HELD,
          ),
        ],
      );

      final quotes = await repository().previewPromotionCode('SPRING10', [
        PromotionCodeSale.episode(episodeId),
        PromotionCodeSale.episode(episodeId, kind: PurchaseKind.rental),
        const PromotionCodeSale.volume('volume-1'),
        const PromotionCodeSale.volume('volume-2'),
      ]);

      expect(quotes.map((quote) => quote.refusal), [
        null,
        PromotionCodeSaleRefusal.notApplicable,
        PromotionCodeSaleRefusal.noStoreProduct,
        PromotionCodeSaleRefusal.notOffered,
      ]);
      expect(quotes.first.listPrice, 500);
      expect(quotes.first.price, 400);
      final call = server.requestsTo('PreviewPromotionCode').single;
      final request = call.decode(pb.PreviewPromotionCodeRequest());
      expect(request.code, 'SPRING10');
      expect(
        request.client,
        pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
      );
      expect(request.surface, appClientSurface);
      expect(request.store, isFalse);
      expect(request.sales.map((sale) => sale.episodeId), [
        episodeId,
        episodeId,
        '',
        '',
      ]);
      expect(request.sales[1].kind, pb.PurchaseKind.PURCHASE_KIND_RENTAL);
      expect(request.sales.map((sale) => sale.volumeId), [
        '',
        '',
        'volume-1',
        'volume-2',
      ]);
      expect(call.headers['authorization'], 'Bearer $accessToken');
    });

    test('is quoted against the store on the store route', () async {
      await repository().previewPromotionCode('SPRING10', [
        PromotionCodeSale.episode(episodeId),
      ], store: true);

      final requests = server.requestsOf(pb.PreviewPromotionCodeRequest.new);
      expect(requests.single.store, isTrue);
    });

    test('is not looked up for a guest', () async {
      accessToken = '';

      await expectLater(
        repository().previewPromotionCode('SPRING10', [
          PromotionCodeSale.episode(episodeId),
        ]),
        failsWith(PurchaseFailureKind.sessionExpired),
      );
      expect(server.requestsTo('PreviewPromotionCode'), isEmpty);
    });

    test('names why it is refused', () async {
      for (final (reason, kind) in [
        ('PROMOTION_CODE_INVALID', PurchaseFailureKind.promotionCodeInvalid),
        ('PROMOTION_CODE_EXPIRED', PurchaseFailureKind.promotionCodeExpired),
        (
          'PROMOTION_CODE_EXHAUSTED',
          PurchaseFailureKind.promotionCodeExhausted,
        ),
        (
          'PROMOTION_CODE_ALREADY_REDEEMED',
          PurchaseFailureKind.promotionCodeAlreadyRedeemed,
        ),
      ]) {
        server
          ..promotionCodeRefusal = 'failed_precondition'
          ..promotionCodeRefusalReason = reason;

        await expectLater(
          repository().previewPromotionCode('SPRING10', [
            PromotionCodeSale.episode(episodeId),
          ]),
          failsWith(kind),
        );
      }
    });

    test('says a reader past their allowance is to wait', () async {
      server.promotionCodeRefusal = 'resource_exhausted';

      await expectLater(
        repository().previewPromotionCode('SPRING10', [
          PromotionCodeSale.episode(episodeId),
        ]),
        failsWith(PurchaseFailureKind.rateLimited),
      );
    });

    test('is carried into each way of buying', () async {
      await repository().startEpisodeCheckout(
        episodeId,
        locale: 'en',
        promotionCode: 'SPRING10',
      );
      await repository().startVolumeCheckout(
        'volume-1',
        promotionCode: 'SPRING10',
      );
      await repository().startStorePurchase(
        episodeId,
        InAppPurchaseStore.appStore,
        promotionCode: 'SPRING10',
      );

      expect(
        server.requestsOf(pb.StartEpisodeCheckoutRequest.new).single,
        isA<pb.StartEpisodeCheckoutRequest>().having(
          (request) => request.promotionCode,
          'promotionCode',
          'SPRING10',
        ),
      );
      expect(
        server.requestsOf(pb.StartVolumeCheckoutRequest.new).single,
        isA<pb.StartVolumeCheckoutRequest>().having(
          (request) => request.promotionCode,
          'promotionCode',
          'SPRING10',
        ),
      );
      expect(
        server.requestsOf(pb.StartStorePurchaseRequest.new).single,
        isA<pb.StartStorePurchaseRequest>().having(
          (request) => request.promotionCode,
          'promotionCode',
          'SPRING10',
        ),
      );
    });

    test('that does not apply refuses the checkout as such', () async {
      server
        ..bundleCheckoutRefusal = 'failed_precondition'
        ..purchaseRefusalReason = 'PROMOTION_CODE_NOT_APPLICABLE';

      await expectLater(
        repository().startVolumeCheckout('volume-1', promotionCode: 'SPRING10'),
        failsWith(PurchaseFailureKind.promotionCodeNotApplicable),
      );
    });

    test(
      'whose price has no store product cannot be used in the app',
      () async {
        server
          ..storeStartStatus = HttpStatus.badRequest
          ..purchaseRefusalReason = 'PROMOTION_CODE_NO_STORE_PRODUCT';

        await expectLater(
          repository().startStorePurchase(
            episodeId,
            InAppPurchaseStore.appStore,
            promotionCode: 'SPRING10',
          ),
          failsWith(PurchaseFailureKind.promotionCodeNotInApp),
        );
      },
    );

    test('taking the whole price off records the purchase at once', () async {
      server.storeRecordedPurchase = pb.MyPurchase(id: 'purchase-1');

      final intent = await repository().startStorePurchase(
        episodeId,
        InAppPurchaseStore.appStore,
        promotionCode: 'FREE',
      );

      expect(intent.recorded, isTrue);
    });
  });

  test('a guest is not sent to the API for a checkout', () async {
    await expectLater(
      repository().startEpisodeCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
    expect(server.requestsTo('StartEpisodeCheckout'), isEmpty);
  });

  test('an episode the reader already holds is not paid for again', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.entitledEpisodes = ConnectFixtureServer.populatedEntitledEpisodes();

    await expectLater(
      repository().startEpisodeCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.alreadyPurchased),
    );
  });

  test('a session the API refuses asks for a sign-in', () async {
    accessToken = 'a-token-the-api-no-longer-accepts';

    await expectLater(
      repository().startEpisodeCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.sessionExpired),
    );
  });

  test('an API that cannot be reached is a network failure', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.checkoutStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().startEpisodeCheckout(
        ConnectFixtureServer.internalIdOf(paidEpisodeId),
        locale: 'en',
      ),
      failsWith(PurchaseFailureKind.network),
    );
  });

  test('a checkout return finds the series of its episode', () async {
    expect(await repository().seriesOfEpisode(paidEpisodeId), seriesId);
    expect(await repository().seriesOfEpisode('SeedEPSDNONE'), isNull);
  });

  test('an episode answered without its series is a failure', () async {
    server.episodeResponse =
        ConnectFixtureServer.populatedEpisodes()[paidEpisodeId]!
          ..series.clearPublicId();

    await expectLater(
      repository().seriesOfEpisode(paidEpisodeId),
      failsWith(PurchaseFailureKind.unexpected),
    );
  });

  test('both catalog reads a purchase is offered from name the app', () async {
    await repository().seriesEpisodeAccess(
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    await repository().seriesOfEpisode(paidEpisodeId);

    expect(
      server.requestsOf(pb.GetSeriesEpisodeAccessRequest.new).single.surface,
      appClientSurface,
    );
    expect(
      server.requestsOf(pb.GetEpisodeDetailRequest.new).single.surface,
      appClientSurface,
    );
  });

  test('a series the storefront alone shows offers nothing to buy', () async {
    server.seriesAvailability = {
      seriesId: pb.SurfaceAvailability.SURFACE_AVAILABILITY_WEB,
    };

    await expectLater(
      repository().seriesEpisodeAccess(seriesId),
      failsWith(PurchaseFailureKind.gone),
    );
    expect(await repository().seriesOfEpisode(paidEpisodeId), isNull);
  });

  group('the reader\'s plan', () {
    test('reads the plan, where it stands, and who bills it', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.mySubscription = pb.Subscription(
        plan: pb.SubscriptionPlan(
          name: ' Unlimited ',
          appStoreProductId: 'plan_ios',
          googlePlayProductId: 'plan_play',
        ),
        status: pb.SubscriptionStatus.SUBSCRIPTION_STATUS_PAST_DUE,
        currentPeriodEnd: '2026-12-01T12:00:00Z',
        cancelAtPeriodEnd: true,
        store: pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
      );

      final subscription = (await repository().mySubscription())!;

      expect(subscription.planName, 'Unlimited');
      expect(subscription.status, SubscriptionStatus.pastDue);
      expect(
        subscription.currentPeriodEnd,
        DateTime.utc(2026, 12, 1, 12).toLocal(),
      );
      expect(subscription.cancelAtPeriodEnd, isTrue);
      expect(subscription.store, InAppPurchaseStore.googlePlay);
      // Google Play's page of subscriptions is opened on this product.
      expect(subscription.productId, 'plan_play');
    });

    test('a plan the web checkout bills names no store', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.mySubscription = pb.Subscription(
        plan: pb.SubscriptionPlan(name: 'Unlimited'),
        status: pb.SubscriptionStatus.SUBSCRIPTION_STATUS_ACTIVE,
      );

      final subscription = (await repository().mySubscription())!;

      expect(subscription.status, SubscriptionStatus.active);
      expect(subscription.currentPeriodEnd, isNull);
      expect(subscription.store, isNull);
    });

    test('a status this build has no name for reads as over', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.mySubscription = pb.Subscription(
        plan: pb.SubscriptionPlan(name: 'Unlimited'),
      );

      final subscription = (await repository().mySubscription())!;

      expect(subscription.status, SubscriptionStatus.unknown);
      expect(subscription.status.held, isFalse);
    });

    test('a reader who has never subscribed holds no plan', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;

      expect(await repository().mySubscription(), isNull);
    });

    test('a guest is not sent to the API for a plan', () async {
      expect(await repository().mySubscription(), isNull);
      expect(server.requestsTo('GetMySubscription'), isEmpty);
    });

    test('a session the API refuses asks for a sign-in', () async {
      accessToken = 'expired';

      await expectLater(
        repository().mySubscription(),
        failsWith(PurchaseFailureKind.sessionExpired),
      );
    });

    test('billing opens the page the API answers', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;

      expect(
        await repository().startBillingPortal(),
        Uri.parse(server.billingPortalUrl),
      );
    });

    test('billing with nothing to manage says so', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.billingPortalRefusal = 'failed_precondition';

      await expectLater(
        repository().startBillingPortal(),
        failsWith(PurchaseFailureKind.notSold),
      );
    });

    test('a guest is not sent to the API for billing', () async {
      await expectLater(
        repository().startBillingPortal(),
        failsWith(PurchaseFailureKind.sessionExpired),
      );
      expect(server.requestsTo('CreateBillingPortalSession'), isEmpty);
    });
  });

  group('the purchase library', () {
    pb.MyPurchase purchase(
      String id, {
      required bool active,
      String expiresAt = '',
    }) => pb.MyPurchase(
      id: id,
      episode: pb.Episode(
        publicId: paidEpisodeId,
        title: 'Seed Episode 001-10',
        orderIndex: 10,
      ),
      series: pb.Series(publicId: seriesId, title: 'Seed Series 001'),
      priceAtPurchase: 500,
      currency: 'USD',
      purchasedAt: '2026-01-10T12:00:00Z',
      expiresAt: expiresAt.isNotEmpty ? expiresAt : null,
      // The wire format omits a false.
      isActive: active ? true : null,
    );

    test('reads the reader\'s own purchases', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-active', active: true),
        purchase(
          'purchase-expired',
          active: false,
          expiresAt: '2026-01-13T12:00:00Z',
        ),
      ];

      final page = await repository().listMyPurchases(locale: 'en');

      expect(page.nextToken, isEmpty);
      final [active, expired] = page.purchases;
      expect(active.id, 'purchase-active');
      expect(active.price, 500);
      expect(active.currency, 'USD');
      expect(active.isActive, isTrue);
      expect(active.expiresAt, isNull);
      expect(active.seriesId, seriesId);
      expect(active.seriesTitle, 'Seed Series 001');
      expect(active.episodeId, paidEpisodeId);
      expect(active.episodeTitle, 'Seed Episode 001-10');
      expect(active.orderIndex, 10);
      expect(active.price, 500);
      expect(active.purchasedAt?.toUtc(), DateTime.utc(2026, 1, 10, 12));
      expect(expired.isActive, isFalse);
      expect(expired.expiresAt?.toUtc(), DateTime.utc(2026, 1, 13, 12));
      final call = server.requestsTo('ListMyPurchases').single;
      expect(call.headers['authorization'], 'Bearer $accessToken');
      final request = call.decode(pb.ListMyPurchasesRequest());
      expect(request.surface, appClientSurface);
      expect(request.limit, myPurchasePageLimit);
    });

    test('reads what was refunded and when the purchase closed', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-refunded', active: false)
          ..refundedAmount = 500
          ..refundedAt = '2026-01-11T12:00:00Z'
          ..revokedAt = '2026-01-11T12:00:00Z',
        purchase('purchase-canceled', active: false)
          ..revokedAt = '2026-01-12T12:00:00Z',
        purchase('purchase-requested', active: false)
          ..refundRequestedAmount = 500
          ..revokedAt = '2026-01-12T12:00:00Z',
        purchase('purchase-active', active: true),
      ];

      final [refunded, canceled, requested, active] =
          (await repository().listMyPurchases(locale: 'en')).purchases;

      expect(refunded.refundedAmount, 500);
      expect(refunded.refundedAt?.toUtc(), DateTime.utc(2026, 1, 11, 12));
      expect(refunded.status, MyPurchaseStatus.refunded);
      expect(canceled.refundedAmount, 0);
      expect(canceled.refundedAt, isNull);
      expect(canceled.revokedAt?.toUtc(), DateTime.utc(2026, 1, 12, 12));
      expect(canceled.status, MyPurchaseStatus.canceled);
      expect(canceled.refundRequestedAmount, 0);
      expect(canceled.refundPending, isFalse);
      // A refund staff asked for is still a revocation to the export, and
      // only the amount waiting tells it apart from a dispute.
      expect(requested.refundRequestedAmount, 500);
      expect(requested.status, MyPurchaseStatus.canceled);
      expect(requested.refundPending, isTrue);
      expect(refunded.refundPending, isFalse);
      expect(active.revokedAt, isNull);
      expect(active.status, MyPurchaseStatus.active);
    });

    test('names the store that charged the reader', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-app-store', active: true)
          ..inAppPurchaseStore =
              pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_APP_STORE,
        purchase('purchase-google-play', active: true)
          ..inAppPurchaseStore =
              pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
        // A server of v0.9.0 or earlier sends only the store's name.
        // ignore: deprecated_member_use
        purchase('purchase-named', active: true)..store = 'google_play',
        purchase('purchase-site', active: true),
      ];

      final purchases = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(purchases.map((purchase) => purchase.store), [
        'app_store',
        'google_play',
        'google_play',
        '',
      ]);
    });

    test('names a volume and the rest of a series as such', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        pb.MyPurchase(
          id: 'purchase-volume',
          series: pb.Series(publicId: seriesId, title: 'Seed Series 001'),
          volume: pb.Volume(
            id: 'volume-1',
            publicId: 'VOLUME000001',
            title: 'Volume 1',
          ),
          priceAtPurchase: 350,
          currency: 'JPY',
          isActive: true,
        ),
        pb.MyPurchase(
          id: 'purchase-rest',
          series: pb.Series(publicId: seriesId, title: 'Seed Series 001'),
          seriesBundle: pb.SeriesBundle(id: 'bundle-1', episodeCount: 4),
          priceAtPurchase: 810,
          currency: 'JPY',
          isActive: true,
        ),
      ];

      final [volume, rest] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(volume.item, PurchasedItem.volume);
      expect(volume.volumeTitle, 'Volume 1');
      expect(volume.seriesId, seriesId);
      expect(volume.episodeId, isEmpty);
      expect(rest.item, PurchasedItem.remainingEpisodes);
      expect(rest.remainingEpisodeCount, 4);
      expect(rest.remainingEpisodes, isEmpty);
      expect(rest.seriesId, seriesId);
    });

    test('names the episodes of the rest of a series in the order the API '
        'answers them', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        pb.MyPurchase(
          id: 'purchase-rest',
          series: pb.Series(publicId: seriesId, title: 'Seed Series 001'),
          seriesBundle: pb.SeriesBundle(
            id: 'bundle-1',
            episodeCount: 3,
            episodes: [
              pb.Episode(
                publicId: 'EPISODE00002',
                title: 'Lantern',
                orderIndex: 2,
                locale: 'en',
              ),
              pb.Episode(
                publicId: 'EPISODE00004',
                title: 'Tide',
                orderIndex: 4,
                locale: 'ja',
              ),
            ],
          ),
          priceAtPurchase: 810,
          currency: 'JPY',
          isActive: true,
        ),
      ];

      final [rest] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(rest.remainingEpisodeCount, 3);
      expect(
        rest.remainingEpisodes.map(
          (episode) => (
            episode.id,
            episode.orderIndex,
            episode.title,
            episode.textLocale,
          ),
        ),
        [
          ('EPISODE00002', 2, 'Lantern', const Locale('en')),
          ('EPISODE00004', 4, 'Tide', const Locale('ja')),
        ],
      );
    });

    test('names a pack by its coins and the tenant\'s word for them', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        pb.MyPurchase(
          id: 'purchase-pack',
          coinPack: pb.PurchasedCoinPack(
            id: 'pack-1',
            publicId: 'PACK00000001',
            coins: 1000,
            bonusCoins: 100,
          ),
          coinName: 'Points',
          priceAtPurchase: 1000,
          currency: 'JPY',
          purchasedAt: '2026-01-10T12:00:00Z',
          isActive: true,
          kind: pb.PurchaseKind.PURCHASE_KIND_PURCHASE,
        ),
      ];

      final [pack] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(pack.item, PurchasedItem.coinPack);
      expect(pack.coins, 1000);
      expect(pack.bonusCoins, 100);
      expect(pack.grantedCoins, 1100);
      expect(pack.coinName, 'Points');
      expect(pack.seriesId, isEmpty);
      expect(pack.seriesTitle, isEmpty);
      expect(pack.episodeId, isEmpty);
      expect(pack.price, 1000);
      expect(pack.status, MyPurchaseStatus.active);
    });

    test('reads the coins an episode was paid with', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-coins', active: true)
          ..priceAtPurchase = 0
          ..coinsSpent = 50
          ..coinName = 'Points',
        purchase('purchase-paid', active: true),
      ];

      final [coins, paid] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(coins.item, PurchasedItem.episode);
      expect(coins.coinsSpent, 50);
      expect(coins.coinName, 'Points');
      expect(coins.paidWithCoins, isTrue);
      expect(coins.price, 0);
      expect(paid.coinsSpent, 0);
      expect(paid.paidWithCoins, isFalse);
    });

    test('tells a rental from the permanent copy', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase(
          'purchase-rental',
          active: true,
          expiresAt: '2099-01-01T00:00:00Z',
        )..kind = pb.PurchaseKind.PURCHASE_KIND_RENTAL,
        purchase('purchase-copy', active: true)
          ..kind = pb.PurchaseKind.PURCHASE_KIND_PURCHASE,
      ];

      final [rental, copy] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(rental.kind, PurchaseKind.rental);
      expect(copy.kind, PurchaseKind.purchase);
    });

    test('names a tip as a tip, with the episode it was given on', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-tip', active: false)
          ..kind = pb.PurchaseKind.PURCHASE_KIND_TIP,
      ];

      final [tip] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(tip.item, PurchasedItem.tip);
      expect(tip.episodeId, paidEpisodeId);
      expect(tip.episodeTitle, 'Seed Episode 001-10');
      expect(tip.orderIndex, 10);
      // A tip opens nothing, so it is never active, and stands as given.
      expect(tip.isActive, isFalse);
      expect(tip.status, MyPurchaseStatus.active);
    });

    test('leaves out a row that names nothing to open', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('episode-no-series', active: true)..series.clearPublicId(),
        purchase('episode-blank-series', active: true)..series.publicId = ' ',
        purchase('episode-no-episode', active: true)..episode.clearPublicId(),
        purchase('tip-no-episode', active: false)
          ..kind = pb.PurchaseKind.PURCHASE_KIND_TIP
          ..episode.clearPublicId(),
        pb.MyPurchase(
          id: 'volume-no-series',
          volume: pb.Volume(id: 'volume-1', title: 'Volume 1'),
          isActive: true,
        ),
        pb.MyPurchase(
          id: 'rest-no-series',
          seriesBundle: pb.SeriesBundle(id: 'bundle-1', episodeCount: 4),
          isActive: true,
        ),
        purchase('purchase-active', active: true),
      ];

      final page = await repository().listMyPurchases(locale: 'en');

      expect(page.purchases.map((item) => item.id), ['purchase-active']);
    });

    test('asks for the page size it is given', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;

      await repository().listMyPurchases(
        limit: myPurchasePageLimitMax,
        locale: 'en',
      );

      expect(
        server.requestsOf(pb.ListMyPurchasesRequest.new).single.limit,
        myPurchasePageLimitMax,
      );
    });

    test('names the locale each title was served in', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server.myPurchases = [
        purchase('purchase-active', active: true)
          ..series.locale = 'ja'
          ..episode.locale = 'en',
      ];

      final [row] = (await repository().listMyPurchases(
        locale: 'en',
      )).purchases;

      expect(row.seriesLocale, 'ja');
      expect(row.episodeLocale, 'en');
    });

    test('asks in the reader\'s locale', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;

      await repository().listMyPurchases(locale: 'ko');

      expect(
        server.requestsOf(pb.ListMyPurchasesRequest.new).single.locale,
        'ko',
      );
    });

    test('walks the pages the API names', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;
      server
        ..myPurchases = [
          purchase('purchase-1', active: true),
          purchase('purchase-2', active: true),
          purchase('purchase-3', active: true),
        ]
        ..purchasesPageSize = 2;

      final first = await repository().listMyPurchases(locale: 'en');
      final second = await repository().listMyPurchases(
        token: first.nextToken,
        locale: 'en',
      );

      expect(first.purchases.map((item) => item.id), [
        'purchase-1',
        'purchase-2',
      ]);
      expect(second.purchases.map((item) => item.id), ['purchase-3']);
      expect(second.nextToken, isEmpty);
    });

    test('a reader who bought nothing is answered an empty page', () async {
      accessToken = ConnectFixtureServer.memberAccessToken;

      expect(
        (await repository().listMyPurchases(locale: 'en')).purchases,
        isEmpty,
      );
    });

    test('a guest is not sent to the API for it', () async {
      expect(
        (await repository().listMyPurchases(locale: 'en')).purchases,
        isEmpty,
      );
      expect(server.requestsTo('ListMyPurchases'), isEmpty);
    });

    test('a session the API refuses asks for a sign-in', () async {
      accessToken = 'a-token-the-api-no-longer-accepts';

      await expectLater(
        repository().listMyPurchases(locale: 'en'),
        failsWith(PurchaseFailureKind.sessionExpired),
      );
    });
  });

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpPurchaseRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
    final refused = failsRateLimited<PurchaseFailure>(
      PurchaseFailureKind.rateLimited,
      (failure) => failure.kind,
    );

    await expectLater(
      limited.startEpisodeCheckout(paidEpisodeId, locale: 'en'),
      refused,
    );
    await expectLater(limited.listMyPurchases(locale: 'en'), refused);
    await expectLater(limited.seriesOfEpisode(paidEpisodeId), refused);
  });
}
