// This is a generated file - do not edit.
//
// Generated from publira/v1/subscription.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports

import 'dart:async' as $async;
import 'dart:core' as $core;

import 'package:protobuf/protobuf.dart' as $pb;

import '../types/v1/types.pb.dart' as $1;
import 'catalog.pb.dart' as $0;

export 'package:protobuf/protobuf.dart' show GeneratedMessageGenericExtensions;

/// A subscription plan the tenant has published: a recurring price on its
/// Stripe account, and what a reader who pays it may read. The tenant's app may
/// sell it through the App Store or Google Play instead, as the product named
/// below.
class SubscriptionPlan extends $pb.GeneratedMessage {
  factory SubscriptionPlan({
    $core.String? id,
    $core.String? publicId,
    $core.String? name,
    $core.String? description,
    $core.int? priceAmount,
    $core.String? currency,
    $1.SubscriptionInterval? interval,
    $core.int? intervalCount,
    $1.SubscriptionPlanScope? scope,
    $core.Iterable<$core.String>? labelIds,
    $core.Iterable<$core.String>? seriesIds,
    $core.Iterable<$0.PublishedLabel>? labels,
    $core.Iterable<$1.Series>? series,
    $core.String? appStoreProductId,
    $core.String? googlePlayProductId,
  }) {
    final result = SubscriptionPlan._();
    if (id != null) result.id = id;
    if (publicId != null) result.publicId = publicId;
    if (name != null) result.name = name;
    if (description != null) result.description = description;
    if (priceAmount != null) result.priceAmount = priceAmount;
    if (currency != null) result.currency = currency;
    if (interval != null) result.interval = interval;
    if (intervalCount != null) result.intervalCount = intervalCount;
    if (scope != null) result.scope = scope;
    if (labelIds != null) result.labelIds.addAll(labelIds);
    if (seriesIds != null) result.seriesIds.addAll(seriesIds);
    if (labels != null) result.labels.addAll(labels);
    if (series != null) result.series.addAll(series);
    if (appStoreProductId != null) result.appStoreProductId = appStoreProductId;
    if (googlePlayProductId != null)
      result.googlePlayProductId = googlePlayProductId;
    return result;
  }

  SubscriptionPlan._();

  factory SubscriptionPlan.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SubscriptionPlan()..mergeFromBuffer(data, registry);
  factory SubscriptionPlan.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SubscriptionPlan()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SubscriptionPlan',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SubscriptionPlan.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'id')
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aOS(3, _omitFieldNames ? '' : 'name')
    ..aOS(4, _omitFieldNames ? '' : 'description')
    ..aI(5, _omitFieldNames ? '' : 'priceAmount')
    ..aOS(6, _omitFieldNames ? '' : 'currency')
    ..aE<$1.SubscriptionInterval>(7, _omitFieldNames ? '' : 'interval',
        enumValues: $1.SubscriptionInterval.values)
    ..aI(8, _omitFieldNames ? '' : 'intervalCount')
    ..aE<$1.SubscriptionPlanScope>(9, _omitFieldNames ? '' : 'scope',
        enumValues: $1.SubscriptionPlanScope.values)
    ..pPS(10, _omitFieldNames ? '' : 'labelIds')
    ..pPS(11, _omitFieldNames ? '' : 'seriesIds')
    ..pPM<$0.PublishedLabel>(12, _omitFieldNames ? '' : 'labels',
        subBuilder: $0.PublishedLabel.$_createMessage)
    ..pPM<$1.Series>(13, _omitFieldNames ? '' : 'series',
        subBuilder: $1.Series.$_createMessage)
    ..aOS(14, _omitFieldNames ? '' : 'appStoreProductId')
    ..aOS(15, _omitFieldNames ? '' : 'googlePlayProductId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SubscriptionPlan clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SubscriptionPlan copyWith(void Function(SubscriptionPlan) updates) =>
      super.copyWith((message) => updates(message as SubscriptionPlan))
          as SubscriptionPlan;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use SubscriptionPlan() / SubscriptionPlan.new instead')
  static SubscriptionPlan create() => SubscriptionPlan._();
  static $pb.GeneratedMessage $_createMessage() => SubscriptionPlan._();
  @$core.override
  SubscriptionPlan createEmptyInstance() => SubscriptionPlan._();
  @$core.pragma('dart2js:noInline')
  static SubscriptionPlan getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<SubscriptionPlan>(
          SubscriptionPlan.$_createMessage);
  static SubscriptionPlan? _defaultInstance;

  /// The plan's primary key, which StartSubscriptionCheckout addresses it by.
  @$pb.TagNumber(1)
  $core.String get id => $_getSZ(0);
  @$pb.TagNumber(1)
  set id($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasId() => $_has(0);
  @$pb.TagNumber(1)
  void clearId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get name => $_getSZ(2);
  @$pb.TagNumber(3)
  set name($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasName() => $_has(2);
  @$pb.TagNumber(3)
  void clearName() => $_clearField(3);

  /// Plain text. Empty when the tenant wrote none.
  @$pb.TagNumber(4)
  $core.String get description => $_getSZ(3);
  @$pb.TagNumber(4)
  set description($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasDescription() => $_has(3);
  @$pb.TagNumber(4)
  void clearDescription() => $_clearField(4);

  /// What one period costs, in the minor unit of currency.
  @$pb.TagNumber(5)
  $core.int get priceAmount => $_getIZ(4);
  @$pb.TagNumber(5)
  set priceAmount($core.int value) => $_setSignedInt32(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPriceAmount() => $_has(4);
  @$pb.TagNumber(5)
  void clearPriceAmount() => $_clearField(5);

  /// The ISO 4217 code, in capitals, of the currency the plan bills in.
  @$pb.TagNumber(6)
  $core.String get currency => $_getSZ(5);
  @$pb.TagNumber(6)
  set currency($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasCurrency() => $_has(5);
  @$pb.TagNumber(6)
  void clearCurrency() => $_clearField(6);

  /// The plan bills price_amount every interval_count intervals: a monthly plan
  /// is SUBSCRIPTION_INTERVAL_MONTH and 1.
  @$pb.TagNumber(7)
  $1.SubscriptionInterval get interval => $_getN(6);
  @$pb.TagNumber(7)
  set interval($1.SubscriptionInterval value) => $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasInterval() => $_has(6);
  @$pb.TagNumber(7)
  void clearInterval() => $_clearField(7);

  @$pb.TagNumber(8)
  $core.int get intervalCount => $_getIZ(7);
  @$pb.TagNumber(8)
  set intervalCount($core.int value) => $_setSignedInt32(7, value);
  @$pb.TagNumber(8)
  $core.bool hasIntervalCount() => $_has(7);
  @$pb.TagNumber(8)
  void clearIntervalCount() => $_clearField(8);

  @$pb.TagNumber(9)
  $1.SubscriptionPlanScope get scope => $_getN(8);
  @$pb.TagNumber(9)
  set scope($1.SubscriptionPlanScope value) => $_setField(9, value);
  @$pb.TagNumber(9)
  $core.bool hasScope() => $_has(8);
  @$pb.TagNumber(9)
  void clearScope() => $_clearField(9);

  /// The labels a SUBSCRIPTION_PLAN_SCOPE_LABEL plan opens the series of, and
  /// the series a SUBSCRIPTION_PLAN_SCOPE_SERIES plan opens, by their primary
  /// keys. Both are empty on a SUBSCRIPTION_PLAN_SCOPE_ALL plan. They name what
  /// the tenant chose, published or not, so a client shows only the ones its
  /// catalog reads answer.
  @$pb.TagNumber(10)
  $pb.PbList<$core.String> get labelIds => $_getList(9);

  @$pb.TagNumber(11)
  $pb.PbList<$core.String> get seriesIds => $_getList(10);

  /// The labels of label_ids and the series of series_ids that the calling
  /// surface may show, in the order the plan names them: a label with no
  /// series published there, and a series that is not, are left out. The
  /// series are titled in the reader's locale. ListSubscriptionPlans fills
  /// them; GetMySubscription, which reports a plan the reader already holds,
  /// leaves them empty.
  @$pb.TagNumber(12)
  $pb.PbList<$0.PublishedLabel> get labels => $_getList(11);

  @$pb.TagNumber(13)
  $pb.PbList<$1.Series> get series => $_getList(12);

  /// The auto-renewable subscription the plan is sold as in the tenant's iOS
  /// app and in its Android app. Empty where the app does not sell the plan,
  /// which StartStoreSubscription refuses for that store. The price and the
  /// period the store bills are the store's, which the app reads from it
  /// rather than from price_amount and interval.
  @$pb.TagNumber(14)
  $core.String get appStoreProductId => $_getSZ(13);
  @$pb.TagNumber(14)
  set appStoreProductId($core.String value) => $_setString(13, value);
  @$pb.TagNumber(14)
  $core.bool hasAppStoreProductId() => $_has(13);
  @$pb.TagNumber(14)
  void clearAppStoreProductId() => $_clearField(14);

  @$pb.TagNumber(15)
  $core.String get googlePlayProductId => $_getSZ(14);
  @$pb.TagNumber(15)
  set googlePlayProductId($core.String value) => $_setString(14, value);
  @$pb.TagNumber(15)
  $core.bool hasGooglePlayProductId() => $_has(14);
  @$pb.TagNumber(15)
  void clearGooglePlayProductId() => $_clearField(15);
}

/// A reader's subscription to one plan, as Stripe or the store that bills it
/// last reported it.
class Subscription extends $pb.GeneratedMessage {
  factory Subscription({
    $core.String? id,
    SubscriptionPlan? plan,
    $1.SubscriptionStatus? status,
    $core.String? currentPeriodEnd,
    $core.bool? cancelAtPeriodEnd,
    $core.String? createdAt,
    $0.InAppPurchaseStore? store,
  }) {
    final result = Subscription._();
    if (id != null) result.id = id;
    if (plan != null) result.plan = plan;
    if (status != null) result.status = status;
    if (currentPeriodEnd != null) result.currentPeriodEnd = currentPeriodEnd;
    if (cancelAtPeriodEnd != null) result.cancelAtPeriodEnd = cancelAtPeriodEnd;
    if (createdAt != null) result.createdAt = createdAt;
    if (store != null) result.store = store;
    return result;
  }

  Subscription._();

  factory Subscription.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      Subscription()..mergeFromBuffer(data, registry);
  factory Subscription.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      Subscription()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'Subscription',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: Subscription.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'id')
    ..aOM<SubscriptionPlan>(2, _omitFieldNames ? '' : 'plan',
        subBuilder: SubscriptionPlan.$_createMessage)
    ..aE<$1.SubscriptionStatus>(3, _omitFieldNames ? '' : 'status',
        enumValues: $1.SubscriptionStatus.values)
    ..aOS(4, _omitFieldNames ? '' : 'currentPeriodEnd')
    ..aOB(5, _omitFieldNames ? '' : 'cancelAtPeriodEnd')
    ..aOS(6, _omitFieldNames ? '' : 'createdAt')
    ..aE<$0.InAppPurchaseStore>(7, _omitFieldNames ? '' : 'store',
        enumValues: $0.InAppPurchaseStore.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  Subscription clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  Subscription copyWith(void Function(Subscription) updates) =>
      super.copyWith((message) => updates(message as Subscription))
          as Subscription;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use Subscription() / Subscription.new instead')
  static Subscription create() => Subscription._();
  static $pb.GeneratedMessage $_createMessage() => Subscription._();
  @$core.override
  Subscription createEmptyInstance() => Subscription._();
  @$core.pragma('dart2js:noInline')
  static Subscription getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<Subscription>(
          Subscription.$_createMessage);
  static Subscription? _defaultInstance;

  /// The subscription's primary key, a UUID.
  @$pb.TagNumber(1)
  $core.String get id => $_getSZ(0);
  @$pb.TagNumber(1)
  set id($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasId() => $_has(0);
  @$pb.TagNumber(1)
  void clearId() => $_clearField(1);

  /// The plan it bills, published or not: a subscription goes on after the
  /// tenant unpublishes its plan.
  @$pb.TagNumber(2)
  SubscriptionPlan get plan => $_getN(1);
  @$pb.TagNumber(2)
  set plan(SubscriptionPlan value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasPlan() => $_has(1);
  @$pb.TagNumber(2)
  void clearPlan() => $_clearField(2);
  @$pb.TagNumber(2)
  SubscriptionPlan ensurePlan() => $_ensure(1);

  @$pb.TagNumber(3)
  $1.SubscriptionStatus get status => $_getN(2);
  @$pb.TagNumber(3)
  set status($1.SubscriptionStatus value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasStatus() => $_has(2);
  @$pb.TagNumber(3)
  void clearStatus() => $_clearField(3);

  /// RFC 3339; the end of the period paid for, or of the grace period a past
  /// due subscription is given to pay. Empty when Stripe reported none.
  @$pb.TagNumber(4)
  $core.String get currentPeriodEnd => $_getSZ(3);
  @$pb.TagNumber(4)
  set currentPeriodEnd($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasCurrentPeriodEnd() => $_has(3);
  @$pb.TagNumber(4)
  void clearCurrentPeriodEnd() => $_clearField(4);

  /// Whether the reader has canceled it, which ends it at current_period_end
  /// rather than renewing it.
  @$pb.TagNumber(5)
  $core.bool get cancelAtPeriodEnd => $_getBF(4);
  @$pb.TagNumber(5)
  set cancelAtPeriodEnd($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(5)
  $core.bool hasCancelAtPeriodEnd() => $_has(4);
  @$pb.TagNumber(5)
  void clearCancelAtPeriodEnd() => $_clearField(5);

  /// RFC 3339; when the subscription was first recorded.
  @$pb.TagNumber(6)
  $core.String get createdAt => $_getSZ(5);
  @$pb.TagNumber(6)
  set createdAt($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasCreatedAt() => $_has(5);
  @$pb.TagNumber(6)
  void clearCreatedAt() => $_clearField(6);

  /// The store the reader subscribed through in the app, which is where they
  /// change or cancel it. IN_APP_PURCHASE_STORE_UNSPECIFIED for a subscription
  /// Stripe bills, which CreateBillingPortalSession manages.
  @$pb.TagNumber(7)
  $0.InAppPurchaseStore get store => $_getN(6);
  @$pb.TagNumber(7)
  set store($0.InAppPurchaseStore value) => $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasStore() => $_has(6);
  @$pb.TagNumber(7)
  void clearStore() => $_clearField(7);
}

class ListSubscriptionPlansRequest extends $pb.GeneratedMessage {
  factory ListSubscriptionPlansRequest({
    $1.TenantContext? tenant,
    $1.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListSubscriptionPlansRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListSubscriptionPlansRequest._();

  factory ListSubscriptionPlansRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSubscriptionPlansRequest()..mergeFromBuffer(data, registry);
  factory ListSubscriptionPlansRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSubscriptionPlansRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSubscriptionPlansRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSubscriptionPlansRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..aE<$1.ClientSurface>(2, _omitFieldNames ? '' : 'surface',
        enumValues: $1.ClientSurface.values)
    ..aOS(3, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSubscriptionPlansRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSubscriptionPlansRequest copyWith(
          void Function(ListSubscriptionPlansRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListSubscriptionPlansRequest))
          as ListSubscriptionPlansRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSubscriptionPlansRequest() / ListSubscriptionPlansRequest.new instead')
  static ListSubscriptionPlansRequest create() =>
      ListSubscriptionPlansRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSubscriptionPlansRequest._();
  @$core.override
  ListSubscriptionPlansRequest createEmptyInstance() =>
      ListSubscriptionPlansRequest._();
  @$core.pragma('dart2js:noInline')
  static ListSubscriptionPlansRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSubscriptionPlansRequest>(
          ListSubscriptionPlansRequest.$_createMessage);
  static ListSubscriptionPlansRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(2)
  $1.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(2)
  set surface($1.ClientSurface value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(2)
  void clearSurface() => $_clearField(2);

  /// The reader's locale, which every series title in the answer is written
  /// in, else the tenant's default locale's, else the oldest one. Empty means
  /// the tenant's default locale.
  @$pb.TagNumber(3)
  $core.String get locale => $_getSZ(2);
  @$pb.TagNumber(3)
  set locale($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLocale() => $_has(2);
  @$pb.TagNumber(3)
  void clearLocale() => $_clearField(3);
}

/// Every published plan of the tenant, in the order the tenant created them. A
/// tenant holds at most 20 plans, so the list is never paged.
class ListSubscriptionPlansResponse extends $pb.GeneratedMessage {
  factory ListSubscriptionPlansResponse({
    $core.Iterable<SubscriptionPlan>? plans,
  }) {
    final result = ListSubscriptionPlansResponse._();
    if (plans != null) result.plans.addAll(plans);
    return result;
  }

  ListSubscriptionPlansResponse._();

  factory ListSubscriptionPlansResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSubscriptionPlansResponse()..mergeFromBuffer(data, registry);
  factory ListSubscriptionPlansResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSubscriptionPlansResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSubscriptionPlansResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSubscriptionPlansResponse.$_createMessage)
    ..pPM<SubscriptionPlan>(1, _omitFieldNames ? '' : 'plans',
        subBuilder: SubscriptionPlan.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSubscriptionPlansResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSubscriptionPlansResponse copyWith(
          void Function(ListSubscriptionPlansResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListSubscriptionPlansResponse))
          as ListSubscriptionPlansResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSubscriptionPlansResponse() / ListSubscriptionPlansResponse.new instead')
  static ListSubscriptionPlansResponse create() =>
      ListSubscriptionPlansResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSubscriptionPlansResponse._();
  @$core.override
  ListSubscriptionPlansResponse createEmptyInstance() =>
      ListSubscriptionPlansResponse._();
  @$core.pragma('dart2js:noInline')
  static ListSubscriptionPlansResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSubscriptionPlansResponse>(
          ListSubscriptionPlansResponse.$_createMessage);
  static ListSubscriptionPlansResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<SubscriptionPlan> get plans => $_getList(0);
}

/// Starts a Stripe Checkout of a published plan, in subscription mode, and
/// answers the URL of Stripe's checkout page. The subscription is recorded by
/// Stripe's webhook alone, and its state follows the webhook from then on.
///
/// A reader has at most one checkout they could pay. Asking again for the plan
/// of the reader's checkout that is still open answers that checkout's URL;
/// asking for another plan closes it before the new one is started, so a page
/// still showing it can no longer be paid.
///
/// A plan that is not published is not_found, and a tenant that takes no
/// payments, or takes them through a provider that sells no subscriptions, is
/// failed_precondition. A reader who already holds a subscription that is
/// trialing, active, past due, unpaid, or paused, whether Stripe or a store
/// bills it, is already_exists, and so is one who has paid a checkout whose
/// subscription Stripe has not reported as ended: one reader holds one
/// subscription, and changing it is what CreateBillingPortalSession is for.
/// Each call spends the reader's allowance for subscription checkouts, and a
/// reader past it is resource_exhausted before anything is asked of Stripe.
///
/// The reader returns to `/my` on the tenant's site with `subscription=success`
/// in the query, or to `/plans` with `subscription=cancelled`.
class StartSubscriptionCheckoutRequest extends $pb.GeneratedMessage {
  factory StartSubscriptionCheckoutRequest({
    $1.TenantContext? tenant,
    $core.String? planId,
    $core.String? provider,
  }) {
    final result = StartSubscriptionCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (planId != null) result.planId = planId;
    if (provider != null) result.provider = provider;
    return result;
  }

  StartSubscriptionCheckoutRequest._();

  factory StartSubscriptionCheckoutRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSubscriptionCheckoutRequest()..mergeFromBuffer(data, registry);
  factory StartSubscriptionCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSubscriptionCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartSubscriptionCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartSubscriptionCheckoutRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'planId')
    ..aOS(3, _omitFieldNames ? '' : 'provider')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSubscriptionCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSubscriptionCheckoutRequest copyWith(
          void Function(StartSubscriptionCheckoutRequest) updates) =>
      super.copyWith(
              (message) => updates(message as StartSubscriptionCheckoutRequest))
          as StartSubscriptionCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartSubscriptionCheckoutRequest() / StartSubscriptionCheckoutRequest.new instead')
  static StartSubscriptionCheckoutRequest create() =>
      StartSubscriptionCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartSubscriptionCheckoutRequest._();
  @$core.override
  StartSubscriptionCheckoutRequest createEmptyInstance() =>
      StartSubscriptionCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static StartSubscriptionCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartSubscriptionCheckoutRequest>(
          StartSubscriptionCheckoutRequest.$_createMessage);
  static StartSubscriptionCheckoutRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);

  @$pb.TagNumber(2)
  $core.String get planId => $_getSZ(1);
  @$pb.TagNumber(2)
  set planId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPlanId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPlanId() => $_clearField(2);

  /// The payment provider to subscribe through, which has to be the one the
  /// tenant's plans are sold through (TenantPaymentProvider.subscriptions);
  /// any other is invalid_argument. Empty is that one.
  @$pb.TagNumber(3)
  $core.String get provider => $_getSZ(2);
  @$pb.TagNumber(3)
  set provider($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasProvider() => $_has(2);
  @$pb.TagNumber(3)
  void clearProvider() => $_clearField(3);
}

class StartSubscriptionCheckoutResponse extends $pb.GeneratedMessage {
  factory StartSubscriptionCheckoutResponse({
    $core.String? checkoutUrl,
  }) {
    final result = StartSubscriptionCheckoutResponse._();
    if (checkoutUrl != null) result.checkoutUrl = checkoutUrl;
    return result;
  }

  StartSubscriptionCheckoutResponse._();

  factory StartSubscriptionCheckoutResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSubscriptionCheckoutResponse()..mergeFromBuffer(data, registry);
  factory StartSubscriptionCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSubscriptionCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartSubscriptionCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartSubscriptionCheckoutResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'checkoutUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSubscriptionCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSubscriptionCheckoutResponse copyWith(
          void Function(StartSubscriptionCheckoutResponse) updates) =>
      super.copyWith((message) =>
              updates(message as StartSubscriptionCheckoutResponse))
          as StartSubscriptionCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartSubscriptionCheckoutResponse() / StartSubscriptionCheckoutResponse.new instead')
  static StartSubscriptionCheckoutResponse create() =>
      StartSubscriptionCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartSubscriptionCheckoutResponse._();
  @$core.override
  StartSubscriptionCheckoutResponse createEmptyInstance() =>
      StartSubscriptionCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static StartSubscriptionCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartSubscriptionCheckoutResponse>(
          StartSubscriptionCheckoutResponse.$_createMessage);
  static StartSubscriptionCheckoutResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get checkoutUrl => $_getSZ(0);
  @$pb.TagNumber(1)
  set checkoutUrl($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasCheckoutUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearCheckoutUrl() => $_clearField(1);
}

class GetMySubscriptionRequest extends $pb.GeneratedMessage {
  factory GetMySubscriptionRequest({
    $1.TenantContext? tenant,
  }) {
    final result = GetMySubscriptionRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetMySubscriptionRequest._();

  factory GetMySubscriptionRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySubscriptionRequest()..mergeFromBuffer(data, registry);
  factory GetMySubscriptionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySubscriptionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySubscriptionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySubscriptionRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySubscriptionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySubscriptionRequest copyWith(
          void Function(GetMySubscriptionRequest) updates) =>
      super.copyWith((message) => updates(message as GetMySubscriptionRequest))
          as GetMySubscriptionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySubscriptionRequest() / GetMySubscriptionRequest.new instead')
  static GetMySubscriptionRequest create() => GetMySubscriptionRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetMySubscriptionRequest._();
  @$core.override
  GetMySubscriptionRequest createEmptyInstance() =>
      GetMySubscriptionRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMySubscriptionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySubscriptionRequest>(
          GetMySubscriptionRequest.$_createMessage);
  static GetMySubscriptionRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);
}

/// The signed-in reader's subscription: the latest one that is not over, or
/// failing that the latest one that is. Unset for a reader who has never
/// subscribed.
class GetMySubscriptionResponse extends $pb.GeneratedMessage {
  factory GetMySubscriptionResponse({
    Subscription? subscription,
  }) {
    final result = GetMySubscriptionResponse._();
    if (subscription != null) result.subscription = subscription;
    return result;
  }

  GetMySubscriptionResponse._();

  factory GetMySubscriptionResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySubscriptionResponse()..mergeFromBuffer(data, registry);
  factory GetMySubscriptionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySubscriptionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySubscriptionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySubscriptionResponse.$_createMessage)
    ..aOM<Subscription>(1, _omitFieldNames ? '' : 'subscription',
        subBuilder: Subscription.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySubscriptionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySubscriptionResponse copyWith(
          void Function(GetMySubscriptionResponse) updates) =>
      super.copyWith((message) => updates(message as GetMySubscriptionResponse))
          as GetMySubscriptionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySubscriptionResponse() / GetMySubscriptionResponse.new instead')
  static GetMySubscriptionResponse create() => GetMySubscriptionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMySubscriptionResponse._();
  @$core.override
  GetMySubscriptionResponse createEmptyInstance() =>
      GetMySubscriptionResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMySubscriptionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySubscriptionResponse>(
          GetMySubscriptionResponse.$_createMessage);
  static GetMySubscriptionResponse? _defaultInstance;

  @$pb.TagNumber(1)
  Subscription get subscription => $_getN(0);
  @$pb.TagNumber(1)
  set subscription(Subscription value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSubscription() => $_has(0);
  @$pb.TagNumber(1)
  void clearSubscription() => $_clearField(1);
  @$pb.TagNumber(1)
  Subscription ensureSubscription() => $_ensure(0);
}

/// Opens a session of Stripe's customer portal for the signed-in reader, where
/// they change their payment method, see their invoices, and cancel. It answers
/// the URL of the portal, which returns the reader to `/my` on the tenant's
/// site. What the reader changes there reaches the server through Stripe's
/// webhook.
///
/// A reader who has never subscribed through Stripe is failed_precondition, and
/// so is a tenant that takes no payments through Stripe: a subscription a store
/// bills is changed and canceled in that store.
class CreateBillingPortalSessionRequest extends $pb.GeneratedMessage {
  factory CreateBillingPortalSessionRequest({
    $1.TenantContext? tenant,
  }) {
    final result = CreateBillingPortalSessionRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  CreateBillingPortalSessionRequest._();

  factory CreateBillingPortalSessionRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CreateBillingPortalSessionRequest()..mergeFromBuffer(data, registry);
  factory CreateBillingPortalSessionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CreateBillingPortalSessionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'CreateBillingPortalSessionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: CreateBillingPortalSessionRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CreateBillingPortalSessionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CreateBillingPortalSessionRequest copyWith(
          void Function(CreateBillingPortalSessionRequest) updates) =>
      super.copyWith((message) =>
              updates(message as CreateBillingPortalSessionRequest))
          as CreateBillingPortalSessionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use CreateBillingPortalSessionRequest() / CreateBillingPortalSessionRequest.new instead')
  static CreateBillingPortalSessionRequest create() =>
      CreateBillingPortalSessionRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      CreateBillingPortalSessionRequest._();
  @$core.override
  CreateBillingPortalSessionRequest createEmptyInstance() =>
      CreateBillingPortalSessionRequest._();
  @$core.pragma('dart2js:noInline')
  static CreateBillingPortalSessionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<CreateBillingPortalSessionRequest>(
          CreateBillingPortalSessionRequest.$_createMessage);
  static CreateBillingPortalSessionRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);
}

class CreateBillingPortalSessionResponse extends $pb.GeneratedMessage {
  factory CreateBillingPortalSessionResponse({
    $core.String? url,
  }) {
    final result = CreateBillingPortalSessionResponse._();
    if (url != null) result.url = url;
    return result;
  }

  CreateBillingPortalSessionResponse._();

  factory CreateBillingPortalSessionResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CreateBillingPortalSessionResponse()..mergeFromBuffer(data, registry);
  factory CreateBillingPortalSessionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CreateBillingPortalSessionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'CreateBillingPortalSessionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: CreateBillingPortalSessionResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'url')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CreateBillingPortalSessionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CreateBillingPortalSessionResponse copyWith(
          void Function(CreateBillingPortalSessionResponse) updates) =>
      super.copyWith((message) =>
              updates(message as CreateBillingPortalSessionResponse))
          as CreateBillingPortalSessionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use CreateBillingPortalSessionResponse() / CreateBillingPortalSessionResponse.new instead')
  static CreateBillingPortalSessionResponse create() =>
      CreateBillingPortalSessionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      CreateBillingPortalSessionResponse._();
  @$core.override
  CreateBillingPortalSessionResponse createEmptyInstance() =>
      CreateBillingPortalSessionResponse._();
  @$core.pragma('dart2js:noInline')
  static CreateBillingPortalSessionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<CreateBillingPortalSessionResponse>(
          CreateBillingPortalSessionResponse.$_createMessage);
  static CreateBillingPortalSessionResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get url => $_getSZ(0);
  @$pb.TagNumber(1)
  set url($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearUrl() => $_clearField(1);
}

/// Opens a subscription through the App Store's or Google Play's in-app
/// purchase, for a tenant whose app sells through the store. The app subscribes
/// to `product_id` with `intent_id` as the transaction's account token
/// (`appAccountToken` on iOS, `obfuscatedAccountId` on Android), which is how
/// ConfirmStoreSubscription learns whose subscription the transaction is.
///
/// A plan that is not published is not_found. A tenant whose app does not sell
/// through the store, a `store` that is not ready, and a plan that names no
/// product in that store are failed_precondition. A reader who already holds a
/// subscription that is trialing, active, past due, unpaid, or paused, whether
/// Stripe or a store bills it, is already_exists. Asking again for the same
/// plan answers the same intent. Each call spends the reader's allowance for
/// subscription checkouts, the one StartSubscriptionCheckout spends, and a
/// reader past it is resource_exhausted.
class StartStoreSubscriptionRequest extends $pb.GeneratedMessage {
  factory StartStoreSubscriptionRequest({
    $1.TenantContext? tenant,
    $0.InAppPurchaseStore? store,
    $core.String? planId,
  }) {
    final result = StartStoreSubscriptionRequest._();
    if (tenant != null) result.tenant = tenant;
    if (store != null) result.store = store;
    if (planId != null) result.planId = planId;
    return result;
  }

  StartStoreSubscriptionRequest._();

  factory StartStoreSubscriptionRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreSubscriptionRequest()..mergeFromBuffer(data, registry);
  factory StartStoreSubscriptionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreSubscriptionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStoreSubscriptionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStoreSubscriptionRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..aE<$0.InAppPurchaseStore>(2, _omitFieldNames ? '' : 'store',
        enumValues: $0.InAppPurchaseStore.values)
    ..aOS(3, _omitFieldNames ? '' : 'planId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreSubscriptionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreSubscriptionRequest copyWith(
          void Function(StartStoreSubscriptionRequest) updates) =>
      super.copyWith(
              (message) => updates(message as StartStoreSubscriptionRequest))
          as StartStoreSubscriptionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStoreSubscriptionRequest() / StartStoreSubscriptionRequest.new instead')
  static StartStoreSubscriptionRequest create() =>
      StartStoreSubscriptionRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartStoreSubscriptionRequest._();
  @$core.override
  StartStoreSubscriptionRequest createEmptyInstance() =>
      StartStoreSubscriptionRequest._();
  @$core.pragma('dart2js:noInline')
  static StartStoreSubscriptionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStoreSubscriptionRequest>(
          StartStoreSubscriptionRequest.$_createMessage);
  static StartStoreSubscriptionRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);

  /// The store the app is about to subscribe through. Required.
  @$pb.TagNumber(2)
  $0.InAppPurchaseStore get store => $_getN(1);
  @$pb.TagNumber(2)
  set store($0.InAppPurchaseStore value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasStore() => $_has(1);
  @$pb.TagNumber(2)
  void clearStore() => $_clearField(2);

  /// The plan to subscribe to (SubscriptionPlan.id).
  @$pb.TagNumber(3)
  $core.String get planId => $_getSZ(2);
  @$pb.TagNumber(3)
  set planId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPlanId() => $_has(2);
  @$pb.TagNumber(3)
  void clearPlanId() => $_clearField(3);
}

class StartStoreSubscriptionResponse extends $pb.GeneratedMessage {
  factory StartStoreSubscriptionResponse({
    $core.String? intentId,
    $core.String? productId,
  }) {
    final result = StartStoreSubscriptionResponse._();
    if (intentId != null) result.intentId = intentId;
    if (productId != null) result.productId = productId;
    return result;
  }

  StartStoreSubscriptionResponse._();

  factory StartStoreSubscriptionResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreSubscriptionResponse()..mergeFromBuffer(data, registry);
  factory StartStoreSubscriptionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreSubscriptionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStoreSubscriptionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStoreSubscriptionResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'intentId')
    ..aOS(2, _omitFieldNames ? '' : 'productId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreSubscriptionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreSubscriptionResponse copyWith(
          void Function(StartStoreSubscriptionResponse) updates) =>
      super.copyWith(
              (message) => updates(message as StartStoreSubscriptionResponse))
          as StartStoreSubscriptionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStoreSubscriptionResponse() / StartStoreSubscriptionResponse.new instead')
  static StartStoreSubscriptionResponse create() =>
      StartStoreSubscriptionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartStoreSubscriptionResponse._();
  @$core.override
  StartStoreSubscriptionResponse createEmptyInstance() =>
      StartStoreSubscriptionResponse._();
  @$core.pragma('dart2js:noInline')
  static StartStoreSubscriptionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStoreSubscriptionResponse>(
          StartStoreSubscriptionResponse.$_createMessage);
  static StartStoreSubscriptionResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get intentId => $_getSZ(0);
  @$pb.TagNumber(1)
  set intentId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIntentId() => $_has(0);
  @$pb.TagNumber(1)
  void clearIntentId() => $_clearField(1);

  /// The plan's product in `store`: SubscriptionPlan.app_store_product_id or
  /// google_play_product_id.
  @$pb.TagNumber(2)
  $core.String get productId => $_getSZ(1);
  @$pb.TagNumber(2)
  set productId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProductId() => $_has(1);
  @$pb.TagNumber(2)
  void clearProductId() => $_clearField(2);
}

/// Hands a subscription the store charged to the server, which verifies it with
/// the store and records it as the reader's subscription to the plan its
/// product is sold as. It opens that plan's episodes as a Stripe subscription
/// does, for as long as the store reports it active, in its grace period, or
/// canceled before the end of the period paid for.
///
/// A subscription recorded already answers that subscription, as the store
/// reports it now: confirming it again, as an app restoring its purchases
/// does, records whatever the store has changed since. One recorded for
/// another reader is permission_denied, and so is a transaction whose account
/// token names another reader's intent: a restore moves nothing between
/// accounts. Otherwise the account token has to name an open intent the caller
/// opened, for the product the store bills, in the tenant's own app, and the
/// product has to be one a plan of the tenant is sold as: anything else is
/// invalid_argument and creates nothing, and an intent another subscription
/// has already consumed is failed_precondition with the ErrorInfo reason
/// STORE_SUBSCRIPTION_INTENT_CONSUMED. All of these are refused the same way
/// every time the transaction is sent.
///
/// The store has charged by the time the app asks, so a subscription is
/// recorded even for a reader who already holds another one. A store the
/// server cannot reach is unavailable, and a tenant whose key for the store is
/// missing or refused by the store is failed_precondition with no reason; the
/// app confirms either again later. Each
/// call spends the reader's allowance for store confirmations, the one
/// PurchaseService.ConfirmStorePurchase spends, and a reader past it is
/// resource_exhausted before the store is asked.
class ConfirmStoreSubscriptionRequest extends $pb.GeneratedMessage {
  factory ConfirmStoreSubscriptionRequest({
    $1.TenantContext? tenant,
    $0.InAppPurchaseStore? store,
    $core.String? transaction,
    $core.String? productId,
  }) {
    final result = ConfirmStoreSubscriptionRequest._();
    if (tenant != null) result.tenant = tenant;
    if (store != null) result.store = store;
    if (transaction != null) result.transaction = transaction;
    if (productId != null) result.productId = productId;
    return result;
  }

  ConfirmStoreSubscriptionRequest._();

  factory ConfirmStoreSubscriptionRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStoreSubscriptionRequest()..mergeFromBuffer(data, registry);
  factory ConfirmStoreSubscriptionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStoreSubscriptionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ConfirmStoreSubscriptionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ConfirmStoreSubscriptionRequest.$_createMessage)
    ..aOM<$1.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $1.TenantContext.$_createMessage)
    ..aE<$0.InAppPurchaseStore>(2, _omitFieldNames ? '' : 'store',
        enumValues: $0.InAppPurchaseStore.values)
    ..aOS(3, _omitFieldNames ? '' : 'transaction')
    ..aOS(4, _omitFieldNames ? '' : 'productId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStoreSubscriptionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStoreSubscriptionRequest copyWith(
          void Function(ConfirmStoreSubscriptionRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ConfirmStoreSubscriptionRequest))
          as ConfirmStoreSubscriptionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ConfirmStoreSubscriptionRequest() / ConfirmStoreSubscriptionRequest.new instead')
  static ConfirmStoreSubscriptionRequest create() =>
      ConfirmStoreSubscriptionRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ConfirmStoreSubscriptionRequest._();
  @$core.override
  ConfirmStoreSubscriptionRequest createEmptyInstance() =>
      ConfirmStoreSubscriptionRequest._();
  @$core.pragma('dart2js:noInline')
  static ConfirmStoreSubscriptionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ConfirmStoreSubscriptionRequest>(
          ConfirmStoreSubscriptionRequest.$_createMessage);
  static ConfirmStoreSubscriptionRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $1.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($1.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $1.TenantContext ensureTenant() => $_ensure(0);

  @$pb.TagNumber(2)
  $0.InAppPurchaseStore get store => $_getN(1);
  @$pb.TagNumber(2)
  set store($0.InAppPurchaseStore value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasStore() => $_has(1);
  @$pb.TagNumber(2)
  void clearStore() => $_clearField(2);

  /// IN_APP_PURCHASE_STORE_APP_STORE: the JWS signed transaction StoreKit 2
  /// reports for any transaction of the subscription.
  /// IN_APP_PURCHASE_STORE_GOOGLE_PLAY: the purchase token.
  @$pb.TagNumber(3)
  $core.String get transaction => $_getSZ(2);
  @$pb.TagNumber(3)
  set transaction($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasTransaction() => $_has(2);
  @$pb.TagNumber(3)
  void clearTransaction() => $_clearField(3);

  /// IN_APP_PURCHASE_STORE_GOOGLE_PLAY: the subscription the token was bought
  /// as. Unused for the App Store, whose signed transaction names its product.
  @$pb.TagNumber(4)
  $core.String get productId => $_getSZ(3);
  @$pb.TagNumber(4)
  set productId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasProductId() => $_has(3);
  @$pb.TagNumber(4)
  void clearProductId() => $_clearField(4);
}

class ConfirmStoreSubscriptionResponse extends $pb.GeneratedMessage {
  factory ConfirmStoreSubscriptionResponse({
    Subscription? subscription,
  }) {
    final result = ConfirmStoreSubscriptionResponse._();
    if (subscription != null) result.subscription = subscription;
    return result;
  }

  ConfirmStoreSubscriptionResponse._();

  factory ConfirmStoreSubscriptionResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStoreSubscriptionResponse()..mergeFromBuffer(data, registry);
  factory ConfirmStoreSubscriptionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStoreSubscriptionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ConfirmStoreSubscriptionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ConfirmStoreSubscriptionResponse.$_createMessage)
    ..aOM<Subscription>(1, _omitFieldNames ? '' : 'subscription',
        subBuilder: Subscription.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStoreSubscriptionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStoreSubscriptionResponse copyWith(
          void Function(ConfirmStoreSubscriptionResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ConfirmStoreSubscriptionResponse))
          as ConfirmStoreSubscriptionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ConfirmStoreSubscriptionResponse() / ConfirmStoreSubscriptionResponse.new instead')
  static ConfirmStoreSubscriptionResponse create() =>
      ConfirmStoreSubscriptionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ConfirmStoreSubscriptionResponse._();
  @$core.override
  ConfirmStoreSubscriptionResponse createEmptyInstance() =>
      ConfirmStoreSubscriptionResponse._();
  @$core.pragma('dart2js:noInline')
  static ConfirmStoreSubscriptionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ConfirmStoreSubscriptionResponse>(
          ConfirmStoreSubscriptionResponse.$_createMessage);
  static ConfirmStoreSubscriptionResponse? _defaultInstance;

  @$pb.TagNumber(1)
  Subscription get subscription => $_getN(0);
  @$pb.TagNumber(1)
  set subscription(Subscription value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSubscription() => $_has(0);
  @$pb.TagNumber(1)
  void clearSubscription() => $_clearField(1);
  @$pb.TagNumber(1)
  Subscription ensureSubscription() => $_ensure(0);
}

class SubscriptionServiceApi {
  final $pb.RpcClient _client;

  SubscriptionServiceApi(this._client);

  /// Authentication: none.
  $async.Future<ListSubscriptionPlansResponse> listSubscriptionPlans(
          $pb.ClientContext? ctx, ListSubscriptionPlansRequest request) =>
      _client.invoke<ListSubscriptionPlansResponse>(ctx, 'SubscriptionService',
          'ListSubscriptionPlans', request, ListSubscriptionPlansResponse());

  /// Authentication: required.
  $async.Future<StartSubscriptionCheckoutResponse> startSubscriptionCheckout(
          $pb.ClientContext? ctx, StartSubscriptionCheckoutRequest request) =>
      _client.invoke<StartSubscriptionCheckoutResponse>(
          ctx,
          'SubscriptionService',
          'StartSubscriptionCheckout',
          request,
          StartSubscriptionCheckoutResponse());

  /// Authentication: required.
  $async.Future<GetMySubscriptionResponse> getMySubscription(
          $pb.ClientContext? ctx, GetMySubscriptionRequest request) =>
      _client.invoke<GetMySubscriptionResponse>(ctx, 'SubscriptionService',
          'GetMySubscription', request, GetMySubscriptionResponse());

  /// Each call that reaches the payment provider spends the reader's allowance
  /// for subscription checkouts, the one StartSubscriptionCheckout spends, and a
  /// reader past it is resource_exhausted before the provider is asked.
  /// Authentication: required.
  $async.Future<CreateBillingPortalSessionResponse> createBillingPortalSession(
          $pb.ClientContext? ctx, CreateBillingPortalSessionRequest request) =>
      _client.invoke<CreateBillingPortalSessionResponse>(
          ctx,
          'SubscriptionService',
          'CreateBillingPortalSession',
          request,
          CreateBillingPortalSessionResponse());

  /// Authentication: required.
  $async.Future<StartStoreSubscriptionResponse> startStoreSubscription(
          $pb.ClientContext? ctx, StartStoreSubscriptionRequest request) =>
      _client.invoke<StartStoreSubscriptionResponse>(ctx, 'SubscriptionService',
          'StartStoreSubscription', request, StartStoreSubscriptionResponse());

  /// Authentication: required.
  $async.Future<ConfirmStoreSubscriptionResponse> confirmStoreSubscription(
          $pb.ClientContext? ctx, ConfirmStoreSubscriptionRequest request) =>
      _client.invoke<ConfirmStoreSubscriptionResponse>(
          ctx,
          'SubscriptionService',
          'ConfirmStoreSubscription',
          request,
          ConfirmStoreSubscriptionResponse());
}

const $core.bool _omitFieldNames =
    $core.bool.fromEnvironment('protobuf.omit_field_names');
const $core.bool _omitMessageNames =
    $core.bool.fromEnvironment('protobuf.omit_message_names');
