// This is a generated file - do not edit.
//
// Generated from publira/v1/tenant.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports

import 'dart:async' as $async;
import 'dart:core' as $core;

import 'package:protobuf/protobuf.dart' as $pb;

import '../types/v1/types.pb.dart' as $0;

export 'package:protobuf/protobuf.dart' show GeneratedMessageGenericExtensions;

class GetTenantRequest extends $pb.GeneratedMessage {
  factory GetTenantRequest({
    $0.TenantContext? tenant,
    $core.String? locale,
  }) {
    final result = GetTenantRequest._();
    if (tenant != null) result.tenant = tenant;
    if (locale != null) result.locale = locale;
    return result;
  }

  GetTenantRequest._();

  factory GetTenantRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantRequest()..mergeFromBuffer(data, registry);
  factory GetTenantRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantRequest copyWith(void Function(GetTenantRequest) updates) =>
      super.copyWith((message) => updates(message as GetTenantRequest))
          as GetTenantRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use GetTenantRequest() / GetTenantRequest.new instead')
  static GetTenantRequest create() => GetTenantRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetTenantRequest._();
  @$core.override
  GetTenantRequest createEmptyInstance() => GetTenantRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<GetTenantRequest>(
          GetTenantRequest.$_createMessage);
  static GetTenantRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);

  /// The reader's locale. GetTenantResponse.copyright_text, site_description,
  /// and site_tagline are read from the tenant's copy in this locale, else in
  /// its default locale, else its oldest. Empty means the tenant's default
  /// locale.
  @$pb.TagNumber(2)
  $core.String get locale => $_getSZ(1);
  @$pb.TagNumber(2)
  set locale($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLocale() => $_has(1);
  @$pb.TagNumber(2)
  void clearLocale() => $_clearField(2);
}

class GetTenantLegalPagesRequest extends $pb.GeneratedMessage {
  factory GetTenantLegalPagesRequest({
    $0.TenantContext? tenant,
    $core.String? locale,
  }) {
    final result = GetTenantLegalPagesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (locale != null) result.locale = locale;
    return result;
  }

  GetTenantLegalPagesRequest._();

  factory GetTenantLegalPagesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantLegalPagesRequest()..mergeFromBuffer(data, registry);
  factory GetTenantLegalPagesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantLegalPagesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantLegalPagesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantLegalPagesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantLegalPagesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantLegalPagesRequest copyWith(
          void Function(GetTenantLegalPagesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantLegalPagesRequest))
          as GetTenantLegalPagesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantLegalPagesRequest() / GetTenantLegalPagesRequest.new instead')
  static GetTenantLegalPagesRequest create() => GetTenantLegalPagesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantLegalPagesRequest._();
  @$core.override
  GetTenantLegalPagesRequest createEmptyInstance() =>
      GetTenantLegalPagesRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantLegalPagesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantLegalPagesRequest>(
          GetTenantLegalPagesRequest.$_createMessage);
  static GetTenantLegalPagesRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);

  /// The reader's locale. Each page is read in its published translation in
  /// this locale, else the tenant's default locale, else its oldest published
  /// one, and TenantLegalPage.locale names the one read. Empty means the
  /// tenant's default locale.
  @$pb.TagNumber(2)
  $core.String get locale => $_getSZ(1);
  @$pb.TagNumber(2)
  set locale($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLocale() => $_has(1);
  @$pb.TagNumber(2)
  void clearLocale() => $_clearField(2);
}

/// A published page the tenant names for a role, in one of its translations.
/// The slug is in storage form ("/privacy"), which is also the path the
/// storefront serves it at.
class TenantLegalPage extends $pb.GeneratedMessage {
  factory TenantLegalPage({
    $core.String? slug,
    $core.String? title,
    $core.String? versionId,
    $core.String? locale,
  }) {
    final result = TenantLegalPage._();
    if (slug != null) result.slug = slug;
    if (title != null) result.title = title;
    if (versionId != null) result.versionId = versionId;
    if (locale != null) result.locale = locale;
    return result;
  }

  TenantLegalPage._();

  factory TenantLegalPage.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantLegalPage()..mergeFromBuffer(data, registry);
  factory TenantLegalPage.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantLegalPage()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantLegalPage',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantLegalPage.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'slug')
    ..aOS(2, _omitFieldNames ? '' : 'title')
    ..aOS(3, _omitFieldNames ? '' : 'versionId')
    ..aOS(4, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantLegalPage clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantLegalPage copyWith(void Function(TenantLegalPage) updates) =>
      super.copyWith((message) => updates(message as TenantLegalPage))
          as TenantLegalPage;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use TenantLegalPage() / TenantLegalPage.new instead')
  static TenantLegalPage create() => TenantLegalPage._();
  static $pb.GeneratedMessage $_createMessage() => TenantLegalPage._();
  @$core.override
  TenantLegalPage createEmptyInstance() => TenantLegalPage._();
  @$core.pragma('dart2js:noInline')
  static TenantLegalPage getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<TenantLegalPage>(
          TenantLegalPage.$_createMessage);
  static TenantLegalPage? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get slug => $_getSZ(0);
  @$pb.TagNumber(1)
  set slug($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasSlug() => $_has(0);
  @$pb.TagNumber(1)
  void clearSlug() => $_clearField(1);

  /// The title of the translation read.
  @$pb.TagNumber(2)
  $core.String get title => $_getSZ(1);
  @$pb.TagNumber(2)
  set title($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasTitle() => $_has(1);
  @$pb.TagNumber(2)
  void clearTitle() => $_clearField(2);

  /// The published version of the translation read, which a sign-up sends back
  /// in CreateUserRequest.agreed_page_version_ids, and an existing reader in
  /// AuthService.AgreeToLegalPages.
  @$pb.TagNumber(3)
  $core.String get versionId => $_getSZ(2);
  @$pb.TagNumber(3)
  set versionId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasVersionId() => $_has(2);
  @$pb.TagNumber(3)
  void clearVersionId() => $_clearField(3);

  /// The locale of the translation read, which differs from the one asked for
  /// when the page has no published translation in it.
  @$pb.TagNumber(4)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(4)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(4)
  void clearLocale() => $_clearField(4);
}

/// The pages the tenant names as its terms of service and its privacy policy.
/// A role is absent where the tenant has named no page for it, and where the
/// page it named is not published, so a link built from one always resolves.
class GetTenantLegalPagesResponse extends $pb.GeneratedMessage {
  factory GetTenantLegalPagesResponse({
    TenantLegalPage? termsPage,
    TenantLegalPage? privacyPage,
  }) {
    final result = GetTenantLegalPagesResponse._();
    if (termsPage != null) result.termsPage = termsPage;
    if (privacyPage != null) result.privacyPage = privacyPage;
    return result;
  }

  GetTenantLegalPagesResponse._();

  factory GetTenantLegalPagesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantLegalPagesResponse()..mergeFromBuffer(data, registry);
  factory GetTenantLegalPagesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantLegalPagesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantLegalPagesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantLegalPagesResponse.$_createMessage)
    ..aOM<TenantLegalPage>(1, _omitFieldNames ? '' : 'termsPage',
        subBuilder: TenantLegalPage.$_createMessage)
    ..aOM<TenantLegalPage>(2, _omitFieldNames ? '' : 'privacyPage',
        subBuilder: TenantLegalPage.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantLegalPagesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantLegalPagesResponse copyWith(
          void Function(GetTenantLegalPagesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantLegalPagesResponse))
          as GetTenantLegalPagesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantLegalPagesResponse() / GetTenantLegalPagesResponse.new instead')
  static GetTenantLegalPagesResponse create() =>
      GetTenantLegalPagesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantLegalPagesResponse._();
  @$core.override
  GetTenantLegalPagesResponse createEmptyInstance() =>
      GetTenantLegalPagesResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantLegalPagesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantLegalPagesResponse>(
          GetTenantLegalPagesResponse.$_createMessage);
  static GetTenantLegalPagesResponse? _defaultInstance;

  @$pb.TagNumber(1)
  TenantLegalPage get termsPage => $_getN(0);
  @$pb.TagNumber(1)
  set termsPage(TenantLegalPage value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTermsPage() => $_has(0);
  @$pb.TagNumber(1)
  void clearTermsPage() => $_clearField(1);
  @$pb.TagNumber(1)
  TenantLegalPage ensureTermsPage() => $_ensure(0);

  @$pb.TagNumber(2)
  TenantLegalPage get privacyPage => $_getN(1);
  @$pb.TagNumber(2)
  set privacyPage(TenantLegalPage value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasPrivacyPage() => $_has(1);
  @$pb.TagNumber(2)
  void clearPrivacyPage() => $_clearField(2);
  @$pb.TagNumber(2)
  TenantLegalPage ensurePrivacyPage() => $_ensure(1);
}

class GetTenantResponse extends $pb.GeneratedMessage {
  factory GetTenantResponse({
    $core.String? tenantPublicId,
    $core.String? tenantName,
    $core.String? tenantDomain,
    $core.String? copyrightText,
    $core.String? siteDescription,
    $core.String? siteTagline,
    $0.TenantTheme? theme,
    $core.String? timezone,
    $core.String? defaultLocale,
    $core.bool? acceptsPayments,
    $0.CommentMode? commentMode,
    $0.AgeVerification? ageVerification,
    $core.String? webPushVapidPublicKey,
    $core.String? appStoreUrl,
    $core.String? googlePlayUrl,
    $0.AppPurchaseRoute? appPurchaseRoute,
    $core.bool? acceptsAppStorePayments,
    $core.bool? acceptsGooglePlayPayments,
    TenantAppleSignIn? appleSignIn,
    TenantGoogleSignIn? googleSignIn,
    $core.String? currency,
    $core.Iterable<$core.String>? supportedLocales,
    $core.bool? signUpOpen,
    $core.String? signUpClosedMessage,
    $core.Iterable<$0.TenantBrandMark>? brandMarks,
    $0.TenantThemePalette? darkTheme,
    $core.bool? creatorPagesEnabled,
    TenantInvoiceDetails? invoice,
    $core.bool? acceptsPromotionCodes,
    $core.Iterable<TenantPaymentProvider>? paymentProviders,
    TenantMicrosoftSignIn? microsoftSignIn,
  }) {
    final result = GetTenantResponse._();
    if (tenantPublicId != null) result.tenantPublicId = tenantPublicId;
    if (tenantName != null) result.tenantName = tenantName;
    if (tenantDomain != null) result.tenantDomain = tenantDomain;
    if (copyrightText != null) result.copyrightText = copyrightText;
    if (siteDescription != null) result.siteDescription = siteDescription;
    if (siteTagline != null) result.siteTagline = siteTagline;
    if (theme != null) result.theme = theme;
    if (timezone != null) result.timezone = timezone;
    if (defaultLocale != null) result.defaultLocale = defaultLocale;
    if (acceptsPayments != null) result.acceptsPayments = acceptsPayments;
    if (commentMode != null) result.commentMode = commentMode;
    if (ageVerification != null) result.ageVerification = ageVerification;
    if (webPushVapidPublicKey != null)
      result.webPushVapidPublicKey = webPushVapidPublicKey;
    if (appStoreUrl != null) result.appStoreUrl = appStoreUrl;
    if (googlePlayUrl != null) result.googlePlayUrl = googlePlayUrl;
    if (appPurchaseRoute != null) result.appPurchaseRoute = appPurchaseRoute;
    if (acceptsAppStorePayments != null)
      result.acceptsAppStorePayments = acceptsAppStorePayments;
    if (acceptsGooglePlayPayments != null)
      result.acceptsGooglePlayPayments = acceptsGooglePlayPayments;
    if (appleSignIn != null) result.appleSignIn = appleSignIn;
    if (googleSignIn != null) result.googleSignIn = googleSignIn;
    if (currency != null) result.currency = currency;
    if (supportedLocales != null)
      result.supportedLocales.addAll(supportedLocales);
    if (signUpOpen != null) result.signUpOpen = signUpOpen;
    if (signUpClosedMessage != null)
      result.signUpClosedMessage = signUpClosedMessage;
    if (brandMarks != null) result.brandMarks.addAll(brandMarks);
    if (darkTheme != null) result.darkTheme = darkTheme;
    if (creatorPagesEnabled != null)
      result.creatorPagesEnabled = creatorPagesEnabled;
    if (invoice != null) result.invoice = invoice;
    if (acceptsPromotionCodes != null)
      result.acceptsPromotionCodes = acceptsPromotionCodes;
    if (paymentProviders != null)
      result.paymentProviders.addAll(paymentProviders);
    if (microsoftSignIn != null) result.microsoftSignIn = microsoftSignIn;
    return result;
  }

  GetTenantResponse._();

  factory GetTenantResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantResponse()..mergeFromBuffer(data, registry);
  factory GetTenantResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'tenantPublicId')
    ..aOS(2, _omitFieldNames ? '' : 'tenantName')
    ..aOS(3, _omitFieldNames ? '' : 'tenantDomain')
    ..aOS(4, _omitFieldNames ? '' : 'copyrightText')
    ..aOS(5, _omitFieldNames ? '' : 'siteDescription')
    ..aOS(6, _omitFieldNames ? '' : 'siteTagline')
    ..aOM<$0.TenantTheme>(7, _omitFieldNames ? '' : 'theme',
        subBuilder: $0.TenantTheme.$_createMessage)
    ..aOS(8, _omitFieldNames ? '' : 'timezone')
    ..aOS(9, _omitFieldNames ? '' : 'defaultLocale')
    ..aOB(10, _omitFieldNames ? '' : 'acceptsPayments')
    ..aE<$0.CommentMode>(11, _omitFieldNames ? '' : 'commentMode',
        enumValues: $0.CommentMode.values)
    ..aE<$0.AgeVerification>(12, _omitFieldNames ? '' : 'ageVerification',
        enumValues: $0.AgeVerification.values)
    ..aOS(13, _omitFieldNames ? '' : 'webPushVapidPublicKey')
    ..aOS(14, _omitFieldNames ? '' : 'appStoreUrl')
    ..aOS(15, _omitFieldNames ? '' : 'googlePlayUrl')
    ..aE<$0.AppPurchaseRoute>(18, _omitFieldNames ? '' : 'appPurchaseRoute',
        enumValues: $0.AppPurchaseRoute.values)
    ..aOB(19, _omitFieldNames ? '' : 'acceptsAppStorePayments')
    ..aOB(20, _omitFieldNames ? '' : 'acceptsGooglePlayPayments')
    ..aOM<TenantAppleSignIn>(21, _omitFieldNames ? '' : 'appleSignIn',
        subBuilder: TenantAppleSignIn.$_createMessage)
    ..aOM<TenantGoogleSignIn>(22, _omitFieldNames ? '' : 'googleSignIn',
        subBuilder: TenantGoogleSignIn.$_createMessage)
    ..aOS(23, _omitFieldNames ? '' : 'currency')
    ..pPS(24, _omitFieldNames ? '' : 'supportedLocales')
    ..aOB(25, _omitFieldNames ? '' : 'signUpOpen')
    ..aOS(26, _omitFieldNames ? '' : 'signUpClosedMessage')
    ..pPM<$0.TenantBrandMark>(27, _omitFieldNames ? '' : 'brandMarks',
        subBuilder: $0.TenantBrandMark.$_createMessage)
    ..aOM<$0.TenantThemePalette>(28, _omitFieldNames ? '' : 'darkTheme',
        subBuilder: $0.TenantThemePalette.$_createMessage)
    ..aOB(29, _omitFieldNames ? '' : 'creatorPagesEnabled')
    ..aOM<TenantInvoiceDetails>(30, _omitFieldNames ? '' : 'invoice',
        subBuilder: TenantInvoiceDetails.$_createMessage)
    ..aOB(31, _omitFieldNames ? '' : 'acceptsPromotionCodes')
    ..pPM<TenantPaymentProvider>(32, _omitFieldNames ? '' : 'paymentProviders',
        subBuilder: TenantPaymentProvider.$_createMessage)
    ..aOM<TenantMicrosoftSignIn>(33, _omitFieldNames ? '' : 'microsoftSignIn',
        subBuilder: TenantMicrosoftSignIn.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantResponse copyWith(void Function(GetTenantResponse) updates) =>
      super.copyWith((message) => updates(message as GetTenantResponse))
          as GetTenantResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use GetTenantResponse() / GetTenantResponse.new instead')
  static GetTenantResponse create() => GetTenantResponse._();
  static $pb.GeneratedMessage $_createMessage() => GetTenantResponse._();
  @$core.override
  GetTenantResponse createEmptyInstance() => GetTenantResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<GetTenantResponse>(
          GetTenantResponse.$_createMessage);
  static GetTenantResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get tenantPublicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set tenantPublicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasTenantPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenantPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get tenantName => $_getSZ(1);
  @$pb.TagNumber(2)
  set tenantName($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasTenantName() => $_has(1);
  @$pb.TagNumber(2)
  void clearTenantName() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get tenantDomain => $_getSZ(2);
  @$pb.TagNumber(3)
  set tenantDomain($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasTenantDomain() => $_has(2);
  @$pb.TagNumber(3)
  void clearTenantDomain() => $_clearField(3);

  /// The site copy of the locale GetTenantRequest.locale resolves to, taken
  /// together from one locale's copy: a field that copy leaves empty is empty
  /// here rather than filled in from another locale.
  @$pb.TagNumber(4)
  $core.String get copyrightText => $_getSZ(3);
  @$pb.TagNumber(4)
  set copyrightText($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasCopyrightText() => $_has(3);
  @$pb.TagNumber(4)
  void clearCopyrightText() => $_clearField(4);

  @$pb.TagNumber(5)
  $core.String get siteDescription => $_getSZ(4);
  @$pb.TagNumber(5)
  set siteDescription($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasSiteDescription() => $_has(4);
  @$pb.TagNumber(5)
  void clearSiteDescription() => $_clearField(5);

  @$pb.TagNumber(6)
  $core.String get siteTagline => $_getSZ(5);
  @$pb.TagNumber(6)
  set siteTagline($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasSiteTagline() => $_has(5);
  @$pb.TagNumber(6)
  void clearSiteTagline() => $_clearField(6);

  /// Public branding colors (defaults applied when unset).
  @$pb.TagNumber(7)
  $0.TenantTheme get theme => $_getN(6);
  @$pb.TagNumber(7)
  set theme($0.TenantTheme value) => $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasTheme() => $_has(6);
  @$pb.TagNumber(7)
  void clearTheme() => $_clearField(7);
  @$pb.TagNumber(7)
  $0.TenantTheme ensureTheme() => $_ensure(6);

  /// IANA time zone name used to render tenant wall-clock date/time (e.g. Asia/Tokyo).
  /// Never empty; the default is applied when unset.
  @$pb.TagNumber(8)
  $core.String get timezone => $_getSZ(7);
  @$pb.TagNumber(8)
  set timezone($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasTimezone() => $_has(7);
  @$pb.TagNumber(8)
  void clearTimezone() => $_clearField(8);

  /// UI locale code used when the visitor has not chosen one (ja, en). The
  /// tenant's own saved value, never a stand-in: a stored code naming no
  /// supported locale fails this RPC rather than answering another language.
  @$pb.TagNumber(9)
  $core.String get defaultLocale => $_getSZ(8);
  @$pb.TagNumber(9)
  set defaultLocale($core.String value) => $_setString(8, value);
  @$pb.TagNumber(9)
  $core.bool hasDefaultLocale() => $_has(8);
  @$pb.TagNumber(9)
  void clearDefaultLocale() => $_clearField(9);

  /// Whether the tenant can currently accept episode payments. This never
  /// exposes payment-provider credentials or their configuration details.
  @$pb.TagNumber(10)
  $core.bool get acceptsPayments => $_getBF(9);
  @$pb.TagNumber(10)
  set acceptsPayments($core.bool value) => $_setBool(9, value);
  @$pb.TagNumber(10)
  $core.bool hasAcceptsPayments() => $_has(9);
  @$pb.TagNumber(10)
  void clearAcceptsPayments() => $_clearField(10);

  /// How reader comments on this tenant's episodes are published, for every
  /// series that states nothing of its own. A series carrying its own mode
  /// overrides this one, and CatalogService.GetSeriesDetail carries the two
  /// already resolved, so a page about one series reads the mode there rather
  /// than here.
  @$pb.TagNumber(11)
  $0.CommentMode get commentMode => $_getN(10);
  @$pb.TagNumber(11)
  set commentMode($0.CommentMode value) => $_setField(11, value);
  @$pb.TagNumber(11)
  $core.bool hasCommentMode() => $_has(10);
  @$pb.TagNumber(11)
  void clearCommentMode() => $_clearField(11);

  /// Which of this tenant's age ratings a reader has to prove an age for. The
  /// public site reads it to decide whether the sign-up form asks for a birth
  /// date at all, so it is answered here rather than only where a body is
  /// opened.
  @$pb.TagNumber(12)
  $0.AgeVerification get ageVerification => $_getN(11);
  @$pb.TagNumber(12)
  set ageVerification($0.AgeVerification value) => $_setField(12, value);
  @$pb.TagNumber(12)
  $core.bool hasAgeVerification() => $_has(11);
  @$pb.TagNumber(12)
  void clearAgeVerification() => $_clearField(12);

  /// VAPID public key for Web Push. Empty means Web Push is not configured.
  @$pb.TagNumber(13)
  $core.String get webPushVapidPublicKey => $_getSZ(12);
  @$pb.TagNumber(13)
  set webPushVapidPublicKey($core.String value) => $_setString(12, value);
  @$pb.TagNumber(13)
  $core.bool hasWebPushVapidPublicKey() => $_has(12);
  @$pb.TagNumber(13)
  void clearWebPushVapidPublicKey() => $_clearField(13);

  /// The store listings of the tenant's app, where the storefront sends a
  /// reader to buy an episode sold in the app alone. Empty where the tenant has
  /// no listing in that store.
  @$pb.TagNumber(14)
  $core.String get appStoreUrl => $_getSZ(13);
  @$pb.TagNumber(14)
  set appStoreUrl($core.String value) => $_setString(13, value);
  @$pb.TagNumber(14)
  $core.bool hasAppStoreUrl() => $_has(13);
  @$pb.TagNumber(14)
  void clearAppStoreUrl() => $_clearField(14);

  @$pb.TagNumber(15)
  $core.String get googlePlayUrl => $_getSZ(14);
  @$pb.TagNumber(15)
  set googlePlayUrl($core.String value) => $_setString(14, value);
  @$pb.TagNumber(15)
  $core.bool hasGooglePlayUrl() => $_has(14);
  @$pb.TagNumber(15)
  void clearGooglePlayUrl() => $_clearField(15);

  /// Which purchase the tenant's app offers for an episode it may sell. Never
  /// APP_PURCHASE_ROUTE_UNSPECIFIED: a tenant that has chosen nothing sells
  /// through the external checkout.
  @$pb.TagNumber(18)
  $0.AppPurchaseRoute get appPurchaseRoute => $_getN(15);
  @$pb.TagNumber(18)
  set appPurchaseRoute($0.AppPurchaseRoute value) => $_setField(18, value);
  @$pb.TagNumber(18)
  $core.bool hasAppPurchaseRoute() => $_has(15);
  @$pb.TagNumber(18)
  void clearAppPurchaseRoute() => $_clearField(18);

  /// Whether the tenant's app can sell an episode through the App Store's and
  /// Google Play's in-app purchase right now: the route is
  /// APP_PURCHASE_ROUTE_STORE and that store is ready, which is what
  /// PurchaseService.StartStorePurchase requires. The route needs only one
  /// ready store, so the app on the other platform offers no purchase. Like
  /// accepts_payments, this exposes nothing of the credentials.
  @$pb.TagNumber(19)
  $core.bool get acceptsAppStorePayments => $_getBF(16);
  @$pb.TagNumber(19)
  set acceptsAppStorePayments($core.bool value) => $_setBool(16, value);
  @$pb.TagNumber(19)
  $core.bool hasAcceptsAppStorePayments() => $_has(16);
  @$pb.TagNumber(19)
  void clearAcceptsAppStorePayments() => $_clearField(19);

  @$pb.TagNumber(20)
  $core.bool get acceptsGooglePlayPayments => $_getBF(17);
  @$pb.TagNumber(20)
  set acceptsGooglePlayPayments($core.bool value) => $_setBool(17, value);
  @$pb.TagNumber(20)
  $core.bool hasAcceptsGooglePlayPayments() => $_has(17);
  @$pb.TagNumber(20)
  void clearAcceptsGooglePlayPayments() => $_clearField(20);

  /// The providers a reader can sign in with, with the public client IDs each
  /// one signs in through. A provider is absent where the tenant has not
  /// enabled it or it is not ready, and AuthService.LoginWithIdToken refuses it
  /// then.
  @$pb.TagNumber(21)
  TenantAppleSignIn get appleSignIn => $_getN(18);
  @$pb.TagNumber(21)
  set appleSignIn(TenantAppleSignIn value) => $_setField(21, value);
  @$pb.TagNumber(21)
  $core.bool hasAppleSignIn() => $_has(18);
  @$pb.TagNumber(21)
  void clearAppleSignIn() => $_clearField(21);
  @$pb.TagNumber(21)
  TenantAppleSignIn ensureAppleSignIn() => $_ensure(18);

  @$pb.TagNumber(22)
  TenantGoogleSignIn get googleSignIn => $_getN(19);
  @$pb.TagNumber(22)
  set googleSignIn(TenantGoogleSignIn value) => $_setField(22, value);
  @$pb.TagNumber(22)
  $core.bool hasGoogleSignIn() => $_has(19);
  @$pb.TagNumber(22)
  void clearGoogleSignIn() => $_clearField(22);
  @$pb.TagNumber(22)
  TenantGoogleSignIn ensureGoogleSignIn() => $_ensure(19);

  /// The ISO 4217 code, in capitals, of the currency the tenant sells in. Every
  /// price the catalog answers is an integer in its minor unit, so a price of
  /// 500 is 500 yen in JPY and 5.00 dollars in USD. Never empty: a tenant that
  /// has saved no payment settings sells in the platform's default currency.
  @$pb.TagNumber(23)
  $core.String get currency => $_getSZ(20);
  @$pb.TagNumber(23)
  set currency($core.String value) => $_setString(20, value);
  @$pb.TagNumber(23)
  $core.bool hasCurrency() => $_has(20);
  @$pb.TagNumber(23)
  void clearCurrency() => $_clearField(23);

  /// UI locale codes the tenant's site offers its readers, in the order of the
  /// locale registry (locales/index.json). Always holds default_locale, so it is
  /// never empty; like default_locale, a stored code naming no supported locale
  /// fails this RPC rather than being left out.
  @$pb.TagNumber(24)
  $pb.PbList<$core.String> get supportedLocales => $_getList(21);

  /// Whether the tenant accepts new reader accounts. While it does not, the
  /// storefront shows sign_up_closed_message in place of its sign-up form, and
  /// AuthService.CreateUser and a LoginWithIdToken that would create an account
  /// are refused with failed_precondition and the SIGN_UP_CLOSED reason. True
  /// for a tenant that has saved nothing.
  @$pb.TagNumber(25)
  $core.bool get signUpOpen => $_getBF(22);
  @$pb.TagNumber(25)
  set signUpOpen($core.bool value) => $_setBool(22, value);
  @$pb.TagNumber(25)
  $core.bool hasSignUpOpen() => $_has(22);
  @$pb.TagNumber(25)
  void clearSignUpOpen() => $_clearField(25);

  /// The tenant's own words for a visitor while sign_up_open is false, as
  /// plain text. Empty where the storefront shows its default copy, and always
  /// empty while sign_up_open is true.
  @$pb.TagNumber(26)
  $core.String get signUpClosedMessage => $_getSZ(23);
  @$pb.TagNumber(26)
  set signUpClosedMessage($core.String value) => $_setString(23, value);
  @$pb.TagNumber(26)
  $core.bool hasSignUpClosedMessage() => $_has(23);
  @$pb.TagNumber(26)
  void clearSignUpClosedMessage() => $_clearField(26);

  /// The third-party marks the tenant uploaded, at most one per kind and in no
  /// particular order. A kind is absent where the tenant has uploaded none, and
  /// the storefront shows its text alone then. Who accepted a mark's terms is
  /// the console's to know and never answered here.
  @$pb.TagNumber(27)
  $pb.PbList<$0.TenantBrandMark> get brandMarks => $_getList(24);

  /// The colors the storefront and the app read in while the reader reads in
  /// dark. Absent where the tenant has saved no dark palette, and a client then
  /// derives one of its own or stays on theme's.
  @$pb.TagNumber(28)
  $0.TenantThemePalette get darkTheme => $_getN(25);
  @$pb.TagNumber(28)
  set darkTheme($0.TenantThemePalette value) => $_setField(28, value);
  @$pb.TagNumber(28)
  $core.bool hasDarkTheme() => $_has(25);
  @$pb.TagNumber(28)
  void clearDarkTheme() => $_clearField(28);
  @$pb.TagNumber(28)
  $0.TenantThemePalette ensureDarkTheme() => $_ensure(25);

  /// Whether the tenant shows a reader linked to a creator that creator's
  /// pages. While it is false every CreatorService RPC is refused, so a client
  /// offers no Author page and calls none of them.
  @$pb.TagNumber(29)
  $core.bool get creatorPagesEnabled => $_getBF(26);
  @$pb.TagNumber(29)
  set creatorPagesEnabled($core.bool value) => $_setBool(26, value);
  @$pb.TagNumber(29)
  $core.bool hasCreatorPagesEnabled() => $_has(26);
  @$pb.TagNumber(29)
  void clearCreatorPagesEnabled() => $_clearField(29);

  /// What the tenant states about the tax its prices include, for a client to
  /// say a price includes tax and to name who charged it on a purchase.
  @$pb.TagNumber(30)
  TenantInvoiceDetails get invoice => $_getN(27);
  @$pb.TagNumber(30)
  set invoice(TenantInvoiceDetails value) => $_setField(30, value);
  @$pb.TagNumber(30)
  $core.bool hasInvoice() => $_has(27);
  @$pb.TagNumber(30)
  void clearInvoice() => $_clearField(30);
  @$pb.TagNumber(30)
  TenantInvoiceDetails ensureInvoice() => $_ensure(27);

  /// Whether the tenant holds a promotion code a reader could enter now or
  /// later: one neither deleted, paused, nor past its end. A client offers the
  /// code input before a checkout or a store purchase only while it is true.
  /// A code whose window has not opened, or whose limits are spent, still
  /// counts, so the input is offered no later than the code starts working;
  /// PurchaseService refuses such a code when it is entered.
  @$pb.TagNumber(31)
  $core.bool get acceptsPromotionCodes => $_getBF(28);
  @$pb.TagNumber(31)
  set acceptsPromotionCodes($core.bool value) => $_setBool(28, value);
  @$pb.TagNumber(31)
  $core.bool hasAcceptsPromotionCodes() => $_has(28);
  @$pb.TagNumber(31)
  void clearAcceptsPromotionCodes() => $_clearField(31);

  /// The web payment providers a reader can pay the tenant through now, in the
  /// order the tenant added them: each one ready, whose credentials the server
  /// can open. Empty exactly when accepts_payments is false. A checkout names
  /// one of them in its `provider` field, which it may leave empty while there
  /// is only one that can sell what it is for.
  @$pb.TagNumber(32)
  $pb.PbList<TenantPaymentProvider> get paymentProviders => $_getList(29);

  /// Sign in with Microsoft, absent on the terms apple_sign_in and
  /// google_sign_in are.
  @$pb.TagNumber(33)
  TenantMicrosoftSignIn get microsoftSignIn => $_getN(30);
  @$pb.TagNumber(33)
  set microsoftSignIn(TenantMicrosoftSignIn value) => $_setField(33, value);
  @$pb.TagNumber(33)
  $core.bool hasMicrosoftSignIn() => $_has(30);
  @$pb.TagNumber(33)
  void clearMicrosoftSignIn() => $_clearField(33);
  @$pb.TagNumber(33)
  TenantMicrosoftSignIn ensureMicrosoftSignIn() => $_ensure(30);
}

/// A web payment provider a reader can pay a tenant through.
class TenantPaymentProvider extends $pb.GeneratedMessage {
  factory TenantPaymentProvider({
    $core.String? id,
    $core.String? displayName,
    $core.bool? subscriptions,
  }) {
    final result = TenantPaymentProvider._();
    if (id != null) result.id = id;
    if (displayName != null) result.displayName = displayName;
    if (subscriptions != null) result.subscriptions = subscriptions;
    return result;
  }

  TenantPaymentProvider._();

  factory TenantPaymentProvider.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantPaymentProvider()..mergeFromBuffer(data, registry);
  factory TenantPaymentProvider.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantPaymentProvider()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantPaymentProvider',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantPaymentProvider.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'id')
    ..aOS(2, _omitFieldNames ? '' : 'displayName')
    ..aOB(3, _omitFieldNames ? '' : 'subscriptions')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantPaymentProvider clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantPaymentProvider copyWith(
          void Function(TenantPaymentProvider) updates) =>
      super.copyWith((message) => updates(message as TenantPaymentProvider))
          as TenantPaymentProvider;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantPaymentProvider() / TenantPaymentProvider.new instead')
  static TenantPaymentProvider create() => TenantPaymentProvider._();
  static $pb.GeneratedMessage $_createMessage() => TenantPaymentProvider._();
  @$core.override
  TenantPaymentProvider createEmptyInstance() => TenantPaymentProvider._();
  @$core.pragma('dart2js:noInline')
  static TenantPaymentProvider getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantPaymentProvider>(
          TenantPaymentProvider.$_createMessage);
  static TenantPaymentProvider? _defaultInstance;

  /// The id a checkout names it by, such as `stripe`.
  @$pb.TagNumber(1)
  $core.String get id => $_getSZ(0);
  @$pb.TagNumber(1)
  set id($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasId() => $_has(0);
  @$pb.TagNumber(1)
  void clearId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get displayName => $_getSZ(1);
  @$pb.TagNumber(2)
  set displayName($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasDisplayName() => $_has(1);
  @$pb.TagNumber(2)
  void clearDisplayName() => $_clearField(2);

  /// True for the provider the tenant's subscription plans are sold through,
  /// which StartSubscriptionCheckout takes: the first of payment_providers that
  /// takes recurring payments. At most one provider is.
  @$pb.TagNumber(3)
  $core.bool get subscriptions => $_getBF(2);
  @$pb.TagNumber(3)
  set subscriptions($core.bool value) => $_setBool(2, value);
  @$pb.TagNumber(3)
  $core.bool hasSubscriptions() => $_has(2);
  @$pb.TagNumber(3)
  void clearSubscriptions() => $_clearField(3);
}

/// The tax a tenant's prices include and the details its invoices carry.
class TenantInvoiceDetails extends $pb.GeneratedMessage {
  factory TenantInvoiceDetails({
    $core.int? taxRateBps,
    $core.String? legalName,
    $core.String? registrationNumber,
  }) {
    final result = TenantInvoiceDetails._();
    if (taxRateBps != null) result.taxRateBps = taxRateBps;
    if (legalName != null) result.legalName = legalName;
    if (registrationNumber != null)
      result.registrationNumber = registrationNumber;
    return result;
  }

  TenantInvoiceDetails._();

  factory TenantInvoiceDetails.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantInvoiceDetails()..mergeFromBuffer(data, registry);
  factory TenantInvoiceDetails.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantInvoiceDetails()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantInvoiceDetails',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantInvoiceDetails.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'taxRateBps')
    ..aOS(2, _omitFieldNames ? '' : 'legalName')
    ..aOS(3, _omitFieldNames ? '' : 'registrationNumber')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantInvoiceDetails clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantInvoiceDetails copyWith(void Function(TenantInvoiceDetails) updates) =>
      super.copyWith((message) => updates(message as TenantInvoiceDetails))
          as TenantInvoiceDetails;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantInvoiceDetails() / TenantInvoiceDetails.new instead')
  static TenantInvoiceDetails create() => TenantInvoiceDetails._();
  static $pb.GeneratedMessage $_createMessage() => TenantInvoiceDetails._();
  @$core.override
  TenantInvoiceDetails createEmptyInstance() => TenantInvoiceDetails._();
  @$core.pragma('dart2js:noInline')
  static TenantInvoiceDetails getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantInvoiceDetails>(
          TenantInvoiceDetails.$_createMessage);
  static TenantInvoiceDetails? _defaultInstance;

  /// The rate every price the catalog answers includes now, in basis points,
  /// 1000 for 10%. Unset where the tenant states no rate, and prices are then
  /// not said to include tax.
  @$pb.TagNumber(1)
  $core.int get taxRateBps => $_getIZ(0);
  @$pb.TagNumber(1)
  set taxRateBps($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasTaxRateBps() => $_has(0);
  @$pb.TagNumber(1)
  void clearTaxRateBps() => $_clearField(1);

  /// The name the tenant issues invoices under. Empty where it has entered
  /// none.
  @$pb.TagNumber(2)
  $core.String get legalName => $_getSZ(1);
  @$pb.TagNumber(2)
  set legalName($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLegalName() => $_has(1);
  @$pb.TagNumber(2)
  void clearLegalName() => $_clearField(2);

  /// The tenant's registration number under the qualified invoice system.
  /// Empty where it has entered none.
  @$pb.TagNumber(3)
  $core.String get registrationNumber => $_getSZ(2);
  @$pb.TagNumber(3)
  set registrationNumber($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasRegistrationNumber() => $_has(2);
  @$pb.TagNumber(3)
  void clearRegistrationNumber() => $_clearField(3);
}

/// How a client signs a reader in with Apple. The iOS app signs in with its own
/// bundle identifier, which GetTenantMobileAppAssociation names.
class TenantAppleSignIn extends $pb.GeneratedMessage {
  factory TenantAppleSignIn({
    $core.String? servicesId,
  }) {
    final result = TenantAppleSignIn._();
    if (servicesId != null) result.servicesId = servicesId;
    return result;
  }

  TenantAppleSignIn._();

  factory TenantAppleSignIn.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantAppleSignIn()..mergeFromBuffer(data, registry);
  factory TenantAppleSignIn.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantAppleSignIn()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantAppleSignIn',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantAppleSignIn.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'servicesId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantAppleSignIn clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantAppleSignIn copyWith(void Function(TenantAppleSignIn) updates) =>
      super.copyWith((message) => updates(message as TenantAppleSignIn))
          as TenantAppleSignIn;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use TenantAppleSignIn() / TenantAppleSignIn.new instead')
  static TenantAppleSignIn create() => TenantAppleSignIn._();
  static $pb.GeneratedMessage $_createMessage() => TenantAppleSignIn._();
  @$core.override
  TenantAppleSignIn createEmptyInstance() => TenantAppleSignIn._();
  @$core.pragma('dart2js:noInline')
  static TenantAppleSignIn getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<TenantAppleSignIn>(
          TenantAppleSignIn.$_createMessage);
  static TenantAppleSignIn? _defaultInstance;

  /// The Services ID the storefront and the Android app sign in with. Empty
  /// where only the iOS app may.
  @$pb.TagNumber(1)
  $core.String get servicesId => $_getSZ(0);
  @$pb.TagNumber(1)
  set servicesId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasServicesId() => $_has(0);
  @$pb.TagNumber(1)
  void clearServicesId() => $_clearField(1);
}

/// How a client signs a reader in with Google. The Android app signs in with
/// web_client_id as its server client ID.
class TenantGoogleSignIn extends $pb.GeneratedMessage {
  factory TenantGoogleSignIn({
    $core.String? webClientId,
    $core.String? iosClientId,
  }) {
    final result = TenantGoogleSignIn._();
    if (webClientId != null) result.webClientId = webClientId;
    if (iosClientId != null) result.iosClientId = iosClientId;
    return result;
  }

  TenantGoogleSignIn._();

  factory TenantGoogleSignIn.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantGoogleSignIn()..mergeFromBuffer(data, registry);
  factory TenantGoogleSignIn.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantGoogleSignIn()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantGoogleSignIn',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantGoogleSignIn.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'webClientId')
    ..aOS(2, _omitFieldNames ? '' : 'iosClientId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantGoogleSignIn clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantGoogleSignIn copyWith(void Function(TenantGoogleSignIn) updates) =>
      super.copyWith((message) => updates(message as TenantGoogleSignIn))
          as TenantGoogleSignIn;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use TenantGoogleSignIn() / TenantGoogleSignIn.new instead')
  static TenantGoogleSignIn create() => TenantGoogleSignIn._();
  static $pb.GeneratedMessage $_createMessage() => TenantGoogleSignIn._();
  @$core.override
  TenantGoogleSignIn createEmptyInstance() => TenantGoogleSignIn._();
  @$core.pragma('dart2js:noInline')
  static TenantGoogleSignIn getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantGoogleSignIn>(
          TenantGoogleSignIn.$_createMessage);
  static TenantGoogleSignIn? _defaultInstance;

  /// Empty where the tenant has no client of that kind.
  @$pb.TagNumber(1)
  $core.String get webClientId => $_getSZ(0);
  @$pb.TagNumber(1)
  set webClientId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasWebClientId() => $_has(0);
  @$pb.TagNumber(1)
  void clearWebClientId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get iosClientId => $_getSZ(1);
  @$pb.TagNumber(2)
  set iosClientId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasIosClientId() => $_has(1);
  @$pb.TagNumber(2)
  void clearIosClientId() => $_clearField(2);
}

/// How a client signs a reader in with Microsoft.
class TenantMicrosoftSignIn extends $pb.GeneratedMessage {
  factory TenantMicrosoftSignIn({
    $core.String? clientId,
  }) {
    final result = TenantMicrosoftSignIn._();
    if (clientId != null) result.clientId = clientId;
    return result;
  }

  TenantMicrosoftSignIn._();

  factory TenantMicrosoftSignIn.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantMicrosoftSignIn()..mergeFromBuffer(data, registry);
  factory TenantMicrosoftSignIn.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantMicrosoftSignIn()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantMicrosoftSignIn',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantMicrosoftSignIn.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'clientId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantMicrosoftSignIn clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantMicrosoftSignIn copyWith(
          void Function(TenantMicrosoftSignIn) updates) =>
      super.copyWith((message) => updates(message as TenantMicrosoftSignIn))
          as TenantMicrosoftSignIn;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantMicrosoftSignIn() / TenantMicrosoftSignIn.new instead')
  static TenantMicrosoftSignIn create() => TenantMicrosoftSignIn._();
  static $pb.GeneratedMessage $_createMessage() => TenantMicrosoftSignIn._();
  @$core.override
  TenantMicrosoftSignIn createEmptyInstance() => TenantMicrosoftSignIn._();
  @$core.pragma('dart2js:noInline')
  static TenantMicrosoftSignIn getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantMicrosoftSignIn>(
          TenantMicrosoftSignIn.$_createMessage);
  static TenantMicrosoftSignIn? _defaultInstance;

  /// The application (client) ID the storefront and the app sign in with. Never
  /// empty.
  @$pb.TagNumber(1)
  $core.String get clientId => $_getSZ(0);
  @$pb.TagNumber(1)
  set clientId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasClientId() => $_has(0);
  @$pb.TagNumber(1)
  void clearClientId() => $_clearField(1);
}

class GetTenantReaderIconPolicyRequest extends $pb.GeneratedMessage {
  factory GetTenantReaderIconPolicyRequest({
    $0.TenantContext? tenant,
  }) {
    final result = GetTenantReaderIconPolicyRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetTenantReaderIconPolicyRequest._();

  factory GetTenantReaderIconPolicyRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantReaderIconPolicyRequest()..mergeFromBuffer(data, registry);
  factory GetTenantReaderIconPolicyRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantReaderIconPolicyRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantReaderIconPolicyRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantReaderIconPolicyRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantReaderIconPolicyRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantReaderIconPolicyRequest copyWith(
          void Function(GetTenantReaderIconPolicyRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantReaderIconPolicyRequest))
          as GetTenantReaderIconPolicyRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantReaderIconPolicyRequest() / GetTenantReaderIconPolicyRequest.new instead')
  static GetTenantReaderIconPolicyRequest create() =>
      GetTenantReaderIconPolicyRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantReaderIconPolicyRequest._();
  @$core.override
  GetTenantReaderIconPolicyRequest createEmptyInstance() =>
      GetTenantReaderIconPolicyRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantReaderIconPolicyRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantReaderIconPolicyRequest>(
          GetTenantReaderIconPolicyRequest.$_createMessage);
  static GetTenantReaderIconPolicyRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);
}

/// What a reader of the tenant may show as an icon, which decides the icon
/// field a settings screen offers: AuthService.UploadMyIcon under UPLOAD,
/// AuthService.SelectMyIcon with one of presets under PRESET, and none under
/// DISABLED. AuthService.DeleteMyIcon is accepted under every policy.
class GetTenantReaderIconPolicyResponse extends $pb.GeneratedMessage {
  factory GetTenantReaderIconPolicyResponse({
    $0.ReaderIconPolicy? policy,
    $core.Iterable<$0.ReaderIconPreset>? presets,
  }) {
    final result = GetTenantReaderIconPolicyResponse._();
    if (policy != null) result.policy = policy;
    if (presets != null) result.presets.addAll(presets);
    return result;
  }

  GetTenantReaderIconPolicyResponse._();

  factory GetTenantReaderIconPolicyResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantReaderIconPolicyResponse()..mergeFromBuffer(data, registry);
  factory GetTenantReaderIconPolicyResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantReaderIconPolicyResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantReaderIconPolicyResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantReaderIconPolicyResponse.$_createMessage)
    ..aE<$0.ReaderIconPolicy>(1, _omitFieldNames ? '' : 'policy',
        enumValues: $0.ReaderIconPolicy.values)
    ..pPM<$0.ReaderIconPreset>(2, _omitFieldNames ? '' : 'presets',
        subBuilder: $0.ReaderIconPreset.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantReaderIconPolicyResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantReaderIconPolicyResponse copyWith(
          void Function(GetTenantReaderIconPolicyResponse) updates) =>
      super.copyWith((message) =>
              updates(message as GetTenantReaderIconPolicyResponse))
          as GetTenantReaderIconPolicyResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantReaderIconPolicyResponse() / GetTenantReaderIconPolicyResponse.new instead')
  static GetTenantReaderIconPolicyResponse create() =>
      GetTenantReaderIconPolicyResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantReaderIconPolicyResponse._();
  @$core.override
  GetTenantReaderIconPolicyResponse createEmptyInstance() =>
      GetTenantReaderIconPolicyResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantReaderIconPolicyResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantReaderIconPolicyResponse>(
          GetTenantReaderIconPolicyResponse.$_createMessage);
  static GetTenantReaderIconPolicyResponse? _defaultInstance;

  /// Never READER_ICON_POLICY_UNSPECIFIED: a tenant that has chosen nothing
  /// lets readers upload.
  @$pb.TagNumber(1)
  $0.ReaderIconPolicy get policy => $_getN(0);
  @$pb.TagNumber(1)
  set policy($0.ReaderIconPolicy value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasPolicy() => $_has(0);
  @$pb.TagNumber(1)
  void clearPolicy() => $_clearField(1);

  /// The presets a reader may pick, oldest first. Empty unless policy is
  /// READER_ICON_POLICY_PRESET.
  @$pb.TagNumber(2)
  $pb.PbList<$0.ReaderIconPreset> get presets => $_getList(1);
}

class GetTenantMobileAppAssociationRequest extends $pb.GeneratedMessage {
  factory GetTenantMobileAppAssociationRequest({
    $0.TenantContext? tenant,
  }) {
    final result = GetTenantMobileAppAssociationRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetTenantMobileAppAssociationRequest._();

  factory GetTenantMobileAppAssociationRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantMobileAppAssociationRequest()..mergeFromBuffer(data, registry);
  factory GetTenantMobileAppAssociationRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantMobileAppAssociationRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantMobileAppAssociationRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantMobileAppAssociationRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantMobileAppAssociationRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantMobileAppAssociationRequest copyWith(
          void Function(GetTenantMobileAppAssociationRequest) updates) =>
      super.copyWith((message) =>
              updates(message as GetTenantMobileAppAssociationRequest))
          as GetTenantMobileAppAssociationRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantMobileAppAssociationRequest() / GetTenantMobileAppAssociationRequest.new instead')
  static GetTenantMobileAppAssociationRequest create() =>
      GetTenantMobileAppAssociationRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantMobileAppAssociationRequest._();
  @$core.override
  GetTenantMobileAppAssociationRequest createEmptyInstance() =>
      GetTenantMobileAppAssociationRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantMobileAppAssociationRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              GetTenantMobileAppAssociationRequest>(
          GetTenantMobileAppAssociationRequest.$_createMessage);
  static GetTenantMobileAppAssociationRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);
}

/// The Android app the tenant's links open in, as assetlinks.json names it.
class TenantAndroidAppAssociation extends $pb.GeneratedMessage {
  factory TenantAndroidAppAssociation({
    $core.String? applicationId,
    $core.Iterable<$core.String>? sha256CertFingerprints,
  }) {
    final result = TenantAndroidAppAssociation._();
    if (applicationId != null) result.applicationId = applicationId;
    if (sha256CertFingerprints != null)
      result.sha256CertFingerprints.addAll(sha256CertFingerprints);
    return result;
  }

  TenantAndroidAppAssociation._();

  factory TenantAndroidAppAssociation.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantAndroidAppAssociation()..mergeFromBuffer(data, registry);
  factory TenantAndroidAppAssociation.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantAndroidAppAssociation()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantAndroidAppAssociation',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantAndroidAppAssociation.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'applicationId')
    ..pPS(2, _omitFieldNames ? '' : 'sha256CertFingerprints')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantAndroidAppAssociation clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantAndroidAppAssociation copyWith(
          void Function(TenantAndroidAppAssociation) updates) =>
      super.copyWith(
              (message) => updates(message as TenantAndroidAppAssociation))
          as TenantAndroidAppAssociation;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantAndroidAppAssociation() / TenantAndroidAppAssociation.new instead')
  static TenantAndroidAppAssociation create() =>
      TenantAndroidAppAssociation._();
  static $pb.GeneratedMessage $_createMessage() =>
      TenantAndroidAppAssociation._();
  @$core.override
  TenantAndroidAppAssociation createEmptyInstance() =>
      TenantAndroidAppAssociation._();
  @$core.pragma('dart2js:noInline')
  static TenantAndroidAppAssociation getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantAndroidAppAssociation>(
          TenantAndroidAppAssociation.$_createMessage);
  static TenantAndroidAppAssociation? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get applicationId => $_getSZ(0);
  @$pb.TagNumber(1)
  set applicationId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasApplicationId() => $_has(0);
  @$pb.TagNumber(1)
  void clearApplicationId() => $_clearField(1);

  /// Colon-separated hex in capital letters (AA:BB:...), one per signing
  /// certificate. Never empty.
  @$pb.TagNumber(2)
  $pb.PbList<$core.String> get sha256CertFingerprints => $_getList(1);
}

/// The iOS app the tenant's links open in, which apple-app-site-association
/// names as <team_id>.<bundle_identifier>.
class TenantIosAppAssociation extends $pb.GeneratedMessage {
  factory TenantIosAppAssociation({
    $core.String? teamId,
    $core.String? bundleIdentifier,
  }) {
    final result = TenantIosAppAssociation._();
    if (teamId != null) result.teamId = teamId;
    if (bundleIdentifier != null) result.bundleIdentifier = bundleIdentifier;
    return result;
  }

  TenantIosAppAssociation._();

  factory TenantIosAppAssociation.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantIosAppAssociation()..mergeFromBuffer(data, registry);
  factory TenantIosAppAssociation.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantIosAppAssociation()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantIosAppAssociation',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantIosAppAssociation.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'teamId')
    ..aOS(2, _omitFieldNames ? '' : 'bundleIdentifier')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantIosAppAssociation clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantIosAppAssociation copyWith(
          void Function(TenantIosAppAssociation) updates) =>
      super.copyWith((message) => updates(message as TenantIosAppAssociation))
          as TenantIosAppAssociation;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantIosAppAssociation() / TenantIosAppAssociation.new instead')
  static TenantIosAppAssociation create() => TenantIosAppAssociation._();
  static $pb.GeneratedMessage $_createMessage() => TenantIosAppAssociation._();
  @$core.override
  TenantIosAppAssociation createEmptyInstance() => TenantIosAppAssociation._();
  @$core.pragma('dart2js:noInline')
  static TenantIosAppAssociation getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantIosAppAssociation>(
          TenantIosAppAssociation.$_createMessage);
  static TenantIosAppAssociation? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get teamId => $_getSZ(0);
  @$pb.TagNumber(1)
  set teamId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasTeamId() => $_has(0);
  @$pb.TagNumber(1)
  void clearTeamId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get bundleIdentifier => $_getSZ(1);
  @$pb.TagNumber(2)
  set bundleIdentifier($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasBundleIdentifier() => $_has(1);
  @$pb.TagNumber(2)
  void clearBundleIdentifier() => $_clearField(2);
}

/// A platform is absent where the tenant has no app on it, and nothing stands
/// in for it.
class GetTenantMobileAppAssociationResponse extends $pb.GeneratedMessage {
  factory GetTenantMobileAppAssociationResponse({
    TenantAndroidAppAssociation? android,
    TenantIosAppAssociation? ios,
  }) {
    final result = GetTenantMobileAppAssociationResponse._();
    if (android != null) result.android = android;
    if (ios != null) result.ios = ios;
    return result;
  }

  GetTenantMobileAppAssociationResponse._();

  factory GetTenantMobileAppAssociationResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantMobileAppAssociationResponse()..mergeFromBuffer(data, registry);
  factory GetTenantMobileAppAssociationResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantMobileAppAssociationResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantMobileAppAssociationResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance:
          GetTenantMobileAppAssociationResponse.$_createMessage)
    ..aOM<TenantAndroidAppAssociation>(1, _omitFieldNames ? '' : 'android',
        subBuilder: TenantAndroidAppAssociation.$_createMessage)
    ..aOM<TenantIosAppAssociation>(2, _omitFieldNames ? '' : 'ios',
        subBuilder: TenantIosAppAssociation.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantMobileAppAssociationResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantMobileAppAssociationResponse copyWith(
          void Function(GetTenantMobileAppAssociationResponse) updates) =>
      super.copyWith((message) =>
              updates(message as GetTenantMobileAppAssociationResponse))
          as GetTenantMobileAppAssociationResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantMobileAppAssociationResponse() / GetTenantMobileAppAssociationResponse.new instead')
  static GetTenantMobileAppAssociationResponse create() =>
      GetTenantMobileAppAssociationResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantMobileAppAssociationResponse._();
  @$core.override
  GetTenantMobileAppAssociationResponse createEmptyInstance() =>
      GetTenantMobileAppAssociationResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantMobileAppAssociationResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              GetTenantMobileAppAssociationResponse>(
          GetTenantMobileAppAssociationResponse.$_createMessage);
  static GetTenantMobileAppAssociationResponse? _defaultInstance;

  @$pb.TagNumber(1)
  TenantAndroidAppAssociation get android => $_getN(0);
  @$pb.TagNumber(1)
  set android(TenantAndroidAppAssociation value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasAndroid() => $_has(0);
  @$pb.TagNumber(1)
  void clearAndroid() => $_clearField(1);
  @$pb.TagNumber(1)
  TenantAndroidAppAssociation ensureAndroid() => $_ensure(0);

  @$pb.TagNumber(2)
  TenantIosAppAssociation get ios => $_getN(1);
  @$pb.TagNumber(2)
  set ios(TenantIosAppAssociation value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasIos() => $_has(1);
  @$pb.TagNumber(2)
  void clearIos() => $_clearField(2);
  @$pb.TagNumber(2)
  TenantIosAppAssociation ensureIos() => $_ensure(1);
}

class GetTenantAnalyticsSettingsRequest extends $pb.GeneratedMessage {
  factory GetTenantAnalyticsSettingsRequest({
    $0.TenantContext? tenant,
  }) {
    final result = GetTenantAnalyticsSettingsRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetTenantAnalyticsSettingsRequest._();

  factory GetTenantAnalyticsSettingsRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAnalyticsSettingsRequest()..mergeFromBuffer(data, registry);
  factory GetTenantAnalyticsSettingsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAnalyticsSettingsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantAnalyticsSettingsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantAnalyticsSettingsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAnalyticsSettingsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAnalyticsSettingsRequest copyWith(
          void Function(GetTenantAnalyticsSettingsRequest) updates) =>
      super.copyWith((message) =>
              updates(message as GetTenantAnalyticsSettingsRequest))
          as GetTenantAnalyticsSettingsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantAnalyticsSettingsRequest() / GetTenantAnalyticsSettingsRequest.new instead')
  static GetTenantAnalyticsSettingsRequest create() =>
      GetTenantAnalyticsSettingsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantAnalyticsSettingsRequest._();
  @$core.override
  GetTenantAnalyticsSettingsRequest createEmptyInstance() =>
      GetTenantAnalyticsSettingsRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantAnalyticsSettingsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantAnalyticsSettingsRequest>(
          GetTenantAnalyticsSettingsRequest.$_createMessage);
  static GetTenantAnalyticsSettingsRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);
}

/// The Google tag the storefront loads, with only the values its serving mode
/// uses.
class TenantGoogleTag extends $pb.GeneratedMessage {
  factory TenantGoogleTag({
    $core.String? ga4MeasurementId,
    $core.String? gtmContainerId,
    $0.GoogleTagServingMode? servingMode,
    $core.String? serverContainerUrl,
    $core.String? gatewayPath,
    $0.GoogleTagConsentMode? consentMode,
  }) {
    final result = TenantGoogleTag._();
    if (ga4MeasurementId != null) result.ga4MeasurementId = ga4MeasurementId;
    if (gtmContainerId != null) result.gtmContainerId = gtmContainerId;
    if (servingMode != null) result.servingMode = servingMode;
    if (serverContainerUrl != null)
      result.serverContainerUrl = serverContainerUrl;
    if (gatewayPath != null) result.gatewayPath = gatewayPath;
    if (consentMode != null) result.consentMode = consentMode;
    return result;
  }

  TenantGoogleTag._();

  factory TenantGoogleTag.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantGoogleTag()..mergeFromBuffer(data, registry);
  factory TenantGoogleTag.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantGoogleTag()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantGoogleTag',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantGoogleTag.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'ga4MeasurementId')
    ..aOS(2, _omitFieldNames ? '' : 'gtmContainerId')
    ..aE<$0.GoogleTagServingMode>(3, _omitFieldNames ? '' : 'servingMode',
        enumValues: $0.GoogleTagServingMode.values)
    ..aOS(4, _omitFieldNames ? '' : 'serverContainerUrl')
    ..aOS(5, _omitFieldNames ? '' : 'gatewayPath')
    ..aE<$0.GoogleTagConsentMode>(6, _omitFieldNames ? '' : 'consentMode',
        enumValues: $0.GoogleTagConsentMode.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantGoogleTag clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantGoogleTag copyWith(void Function(TenantGoogleTag) updates) =>
      super.copyWith((message) => updates(message as TenantGoogleTag))
          as TenantGoogleTag;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use TenantGoogleTag() / TenantGoogleTag.new instead')
  static TenantGoogleTag create() => TenantGoogleTag._();
  static $pb.GeneratedMessage $_createMessage() => TenantGoogleTag._();
  @$core.override
  TenantGoogleTag createEmptyInstance() => TenantGoogleTag._();
  @$core.pragma('dart2js:noInline')
  static TenantGoogleTag getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<TenantGoogleTag>(
          TenantGoogleTag.$_createMessage);
  static TenantGoogleTag? _defaultInstance;

  /// Either ID or both is set. Empty where the tenant has none.
  @$pb.TagNumber(1)
  $core.String get ga4MeasurementId => $_getSZ(0);
  @$pb.TagNumber(1)
  set ga4MeasurementId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasGa4MeasurementId() => $_has(0);
  @$pb.TagNumber(1)
  void clearGa4MeasurementId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get gtmContainerId => $_getSZ(1);
  @$pb.TagNumber(2)
  set gtmContainerId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasGtmContainerId() => $_has(1);
  @$pb.TagNumber(2)
  void clearGtmContainerId() => $_clearField(2);

  /// Never GOOGLE_TAG_SERVING_MODE_UNSPECIFIED.
  @$pb.TagNumber(3)
  $0.GoogleTagServingMode get servingMode => $_getN(2);
  @$pb.TagNumber(3)
  set servingMode($0.GoogleTagServingMode value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasServingMode() => $_has(2);
  @$pb.TagNumber(3)
  void clearServingMode() => $_clearField(3);

  /// The origin of the tenant's server container: set in
  /// GOOGLE_TAG_SERVING_MODE_SERVER_CONTAINER, and in
  /// GOOGLE_TAG_SERVING_MODE_GATEWAY where the gateway forwards to it rather
  /// than to Google. Empty otherwise.
  @$pb.TagNumber(4)
  $core.String get serverContainerUrl => $_getSZ(3);
  @$pb.TagNumber(4)
  set serverContainerUrl($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasServerContainerUrl() => $_has(3);
  @$pb.TagNumber(4)
  void clearServerContainerUrl() => $_clearField(4);

  /// The first path segment the gateway answers on: set in
  /// GOOGLE_TAG_SERVING_MODE_GATEWAY alone.
  @$pb.TagNumber(5)
  $core.String get gatewayPath => $_getSZ(4);
  @$pb.TagNumber(5)
  set gatewayPath($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasGatewayPath() => $_has(4);
  @$pb.TagNumber(5)
  void clearGatewayPath() => $_clearField(5);

  /// Whether the reader is asked before the tag stores anything. Never
  /// GOOGLE_TAG_CONSENT_MODE_UNSPECIFIED.
  @$pb.TagNumber(6)
  $0.GoogleTagConsentMode get consentMode => $_getN(5);
  @$pb.TagNumber(6)
  set consentMode($0.GoogleTagConsentMode value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasConsentMode() => $_has(5);
  @$pb.TagNumber(6)
  void clearConsentMode() => $_clearField(6);
}

/// The codes the storefront writes into every page as <meta> tags, each one
/// the tag's content value: only letters, digits, hyphens, and underscores, so
/// safe to write into the attribute as it is.
class TenantSiteVerification extends $pb.GeneratedMessage {
  factory TenantSiteVerification({
    $core.String? googleSiteVerification,
    $core.String? bingSiteVerification,
  }) {
    final result = TenantSiteVerification._();
    if (googleSiteVerification != null)
      result.googleSiteVerification = googleSiteVerification;
    if (bingSiteVerification != null)
      result.bingSiteVerification = bingSiteVerification;
    return result;
  }

  TenantSiteVerification._();

  factory TenantSiteVerification.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantSiteVerification()..mergeFromBuffer(data, registry);
  factory TenantSiteVerification.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      TenantSiteVerification()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'TenantSiteVerification',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: TenantSiteVerification.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'googleSiteVerification')
    ..aOS(2, _omitFieldNames ? '' : 'bingSiteVerification')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantSiteVerification clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  TenantSiteVerification copyWith(
          void Function(TenantSiteVerification) updates) =>
      super.copyWith((message) => updates(message as TenantSiteVerification))
          as TenantSiteVerification;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use TenantSiteVerification() / TenantSiteVerification.new instead')
  static TenantSiteVerification create() => TenantSiteVerification._();
  static $pb.GeneratedMessage $_createMessage() => TenantSiteVerification._();
  @$core.override
  TenantSiteVerification createEmptyInstance() => TenantSiteVerification._();
  @$core.pragma('dart2js:noInline')
  static TenantSiteVerification getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<TenantSiteVerification>(
          TenantSiteVerification.$_createMessage);
  static TenantSiteVerification? _defaultInstance;

  /// The google-site-verification code. Empty where the tenant has none.
  @$pb.TagNumber(1)
  $core.String get googleSiteVerification => $_getSZ(0);
  @$pb.TagNumber(1)
  set googleSiteVerification($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasGoogleSiteVerification() => $_has(0);
  @$pb.TagNumber(1)
  void clearGoogleSiteVerification() => $_clearField(1);

  /// The msvalidate.01 code. Empty where the tenant has none.
  @$pb.TagNumber(2)
  $core.String get bingSiteVerification => $_getSZ(1);
  @$pb.TagNumber(2)
  set bingSiteVerification($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasBingSiteVerification() => $_has(1);
  @$pb.TagNumber(2)
  void clearBingSiteVerification() => $_clearField(2);
}

class GetTenantAnalyticsSettingsResponse extends $pb.GeneratedMessage {
  factory GetTenantAnalyticsSettingsResponse({
    TenantGoogleTag? googleTag,
    TenantSiteVerification? siteVerification,
    $core.bool? enforceScriptCsp,
  }) {
    final result = GetTenantAnalyticsSettingsResponse._();
    if (googleTag != null) result.googleTag = googleTag;
    if (siteVerification != null) result.siteVerification = siteVerification;
    if (enforceScriptCsp != null) result.enforceScriptCsp = enforceScriptCsp;
    return result;
  }

  GetTenantAnalyticsSettingsResponse._();

  factory GetTenantAnalyticsSettingsResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAnalyticsSettingsResponse()..mergeFromBuffer(data, registry);
  factory GetTenantAnalyticsSettingsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAnalyticsSettingsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantAnalyticsSettingsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantAnalyticsSettingsResponse.$_createMessage)
    ..aOM<TenantGoogleTag>(1, _omitFieldNames ? '' : 'googleTag',
        subBuilder: TenantGoogleTag.$_createMessage)
    ..aOM<TenantSiteVerification>(2, _omitFieldNames ? '' : 'siteVerification',
        subBuilder: TenantSiteVerification.$_createMessage)
    ..aOB(3, _omitFieldNames ? '' : 'enforceScriptCsp')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAnalyticsSettingsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAnalyticsSettingsResponse copyWith(
          void Function(GetTenantAnalyticsSettingsResponse) updates) =>
      super.copyWith((message) =>
              updates(message as GetTenantAnalyticsSettingsResponse))
          as GetTenantAnalyticsSettingsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantAnalyticsSettingsResponse() / GetTenantAnalyticsSettingsResponse.new instead')
  static GetTenantAnalyticsSettingsResponse create() =>
      GetTenantAnalyticsSettingsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantAnalyticsSettingsResponse._();
  @$core.override
  GetTenantAnalyticsSettingsResponse createEmptyInstance() =>
      GetTenantAnalyticsSettingsResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantAnalyticsSettingsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantAnalyticsSettingsResponse>(
          GetTenantAnalyticsSettingsResponse.$_createMessage);
  static GetTenantAnalyticsSettingsResponse? _defaultInstance;

  /// Absent where the tenant loads no tag: it names neither ID.
  @$pb.TagNumber(1)
  TenantGoogleTag get googleTag => $_getN(0);
  @$pb.TagNumber(1)
  set googleTag(TenantGoogleTag value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasGoogleTag() => $_has(0);
  @$pb.TagNumber(1)
  void clearGoogleTag() => $_clearField(1);
  @$pb.TagNumber(1)
  TenantGoogleTag ensureGoogleTag() => $_ensure(0);

  /// Absent where the tenant has neither code.
  @$pb.TagNumber(2)
  TenantSiteVerification get siteVerification => $_getN(1);
  @$pb.TagNumber(2)
  set siteVerification(TenantSiteVerification value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasSiteVerification() => $_has(1);
  @$pb.TagNumber(2)
  void clearSiteVerification() => $_clearField(2);
  @$pb.TagNumber(2)
  TenantSiteVerification ensureSiteVerification() => $_ensure(1);

  /// Whether storefront pages enforce the tenant's script policy, even if a
  /// Google tag has not been configured.
  @$pb.TagNumber(3)
  $core.bool get enforceScriptCsp => $_getBF(2);
  @$pb.TagNumber(3)
  set enforceScriptCsp($core.bool value) => $_setBool(2, value);
  @$pb.TagNumber(3)
  $core.bool hasEnforceScriptCsp() => $_has(2);
  @$pb.TagNumber(3)
  void clearEnforceScriptCsp() => $_clearField(3);
}

class GetTenantCrawlerSettingsRequest extends $pb.GeneratedMessage {
  factory GetTenantCrawlerSettingsRequest({
    $0.TenantContext? tenant,
  }) {
    final result = GetTenantCrawlerSettingsRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetTenantCrawlerSettingsRequest._();

  factory GetTenantCrawlerSettingsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantCrawlerSettingsRequest()..mergeFromBuffer(data, registry);
  factory GetTenantCrawlerSettingsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantCrawlerSettingsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantCrawlerSettingsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantCrawlerSettingsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantCrawlerSettingsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantCrawlerSettingsRequest copyWith(
          void Function(GetTenantCrawlerSettingsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantCrawlerSettingsRequest))
          as GetTenantCrawlerSettingsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantCrawlerSettingsRequest() / GetTenantCrawlerSettingsRequest.new instead')
  static GetTenantCrawlerSettingsRequest create() =>
      GetTenantCrawlerSettingsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantCrawlerSettingsRequest._();
  @$core.override
  GetTenantCrawlerSettingsRequest createEmptyInstance() =>
      GetTenantCrawlerSettingsRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantCrawlerSettingsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantCrawlerSettingsRequest>(
          GetTenantCrawlerSettingsRequest.$_createMessage);
  static GetTenantCrawlerSettingsRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);
}

/// What the tenant's robots.txt excludes. Both lists are empty for a tenant
/// that excludes nothing.
class GetTenantCrawlerSettingsResponse extends $pb.GeneratedMessage {
  factory GetTenantCrawlerSettingsResponse({
    $core.Iterable<$core.String>? excludedUserAgents,
    $core.Iterable<$core.String>? excludedPaths,
  }) {
    final result = GetTenantCrawlerSettingsResponse._();
    if (excludedUserAgents != null)
      result.excludedUserAgents.addAll(excludedUserAgents);
    if (excludedPaths != null) result.excludedPaths.addAll(excludedPaths);
    return result;
  }

  GetTenantCrawlerSettingsResponse._();

  factory GetTenantCrawlerSettingsResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantCrawlerSettingsResponse()..mergeFromBuffer(data, registry);
  factory GetTenantCrawlerSettingsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantCrawlerSettingsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantCrawlerSettingsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantCrawlerSettingsResponse.$_createMessage)
    ..pPS(1, _omitFieldNames ? '' : 'excludedUserAgents')
    ..pPS(2, _omitFieldNames ? '' : 'excludedPaths')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantCrawlerSettingsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantCrawlerSettingsResponse copyWith(
          void Function(GetTenantCrawlerSettingsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantCrawlerSettingsResponse))
          as GetTenantCrawlerSettingsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantCrawlerSettingsResponse() / GetTenantCrawlerSettingsResponse.new instead')
  static GetTenantCrawlerSettingsResponse create() =>
      GetTenantCrawlerSettingsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantCrawlerSettingsResponse._();
  @$core.override
  GetTenantCrawlerSettingsResponse createEmptyInstance() =>
      GetTenantCrawlerSettingsResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantCrawlerSettingsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantCrawlerSettingsResponse>(
          GetTenantCrawlerSettingsResponse.$_createMessage);
  static GetTenantCrawlerSettingsResponse? _defaultInstance;

  /// User-agent tokens to refuse every path to, each one a token the server
  /// knows (GPTBot, Googlebot-Image), so it is safe to write into a
  /// User-agent line as it is.
  @$pb.TagNumber(1)
  $pb.PbList<$core.String> get excludedUserAgents => $_getList(0);

  /// Paths to refuse to every crawler, each with what lies under it, in
  /// lexical order. A path starts with /, carries no trailing / unless it is /
  /// itself, and holds no whitespace, control character, *, $, ?, or #, so it
  /// is safe to write into a Disallow line as it is. None of them names
  /// /robots.txt, /sitemap.xml, or /sitemap or anything under it.
  @$pb.TagNumber(2)
  $pb.PbList<$core.String> get excludedPaths => $_getList(1);
}

class GetTenantAppSupportRequest extends $pb.GeneratedMessage {
  factory GetTenantAppSupportRequest({
    $0.TenantContext? tenant,
  }) {
    final result = GetTenantAppSupportRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  GetTenantAppSupportRequest._();

  factory GetTenantAppSupportRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAppSupportRequest()..mergeFromBuffer(data, registry);
  factory GetTenantAppSupportRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAppSupportRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantAppSupportRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantAppSupportRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAppSupportRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAppSupportRequest copyWith(
          void Function(GetTenantAppSupportRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantAppSupportRequest))
          as GetTenantAppSupportRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantAppSupportRequest() / GetTenantAppSupportRequest.new instead')
  static GetTenantAppSupportRequest create() => GetTenantAppSupportRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantAppSupportRequest._();
  @$core.override
  GetTenantAppSupportRequest createEmptyInstance() =>
      GetTenantAppSupportRequest._();
  @$core.pragma('dart2js:noInline')
  static GetTenantAppSupportRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantAppSupportRequest>(
          GetTenantAppSupportRequest.$_createMessage);
  static GetTenantAppSupportRequest? _defaultInstance;

  @$pb.TagNumber(1)
  $0.TenantContext get tenant => $_getN(0);
  @$pb.TagNumber(1)
  set tenant($0.TenantContext value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTenant() => $_has(0);
  @$pb.TagNumber(1)
  void clearTenant() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.TenantContext ensureTenant() => $_ensure(0);
}

/// Which releases of the tenant's app the install serves, for an app to compare
/// with the release it was built from when it starts. Releases are written as
/// their versions without the Git tag's `v`, such as "1.2.0" or "1.0.0-rc.1",
/// and compare by SemVer precedence, so a prerelease comes before its release.
///
/// An app is served when it was built from a release from oldest_app_release up
/// to install_release. One built from a release newer than install_release is
/// not, since nothing promises that an app works with an install older than its
/// own release. An empty field says nothing, and an app treats it, like a server
/// without this RPC, as serving it.
class GetTenantAppSupportResponse extends $pb.GeneratedMessage {
  factory GetTenantAppSupportResponse({
    $core.String? installRelease,
    $core.String? oldestAppRelease,
  }) {
    final result = GetTenantAppSupportResponse._();
    if (installRelease != null) result.installRelease = installRelease;
    if (oldestAppRelease != null) result.oldestAppRelease = oldestAppRelease;
    return result;
  }

  GetTenantAppSupportResponse._();

  factory GetTenantAppSupportResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAppSupportResponse()..mergeFromBuffer(data, registry);
  factory GetTenantAppSupportResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetTenantAppSupportResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetTenantAppSupportResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetTenantAppSupportResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'installRelease')
    ..aOS(2, _omitFieldNames ? '' : 'oldestAppRelease')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAppSupportResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetTenantAppSupportResponse copyWith(
          void Function(GetTenantAppSupportResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetTenantAppSupportResponse))
          as GetTenantAppSupportResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetTenantAppSupportResponse() / GetTenantAppSupportResponse.new instead')
  static GetTenantAppSupportResponse create() =>
      GetTenantAppSupportResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetTenantAppSupportResponse._();
  @$core.override
  GetTenantAppSupportResponse createEmptyInstance() =>
      GetTenantAppSupportResponse._();
  @$core.pragma('dart2js:noInline')
  static GetTenantAppSupportResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetTenantAppSupportResponse>(
          GetTenantAppSupportResponse.$_createMessage);
  static GetTenantAppSupportResponse? _defaultInstance;

  /// The release the install runs. Empty when the server was not built from a
  /// release, such as a development build.
  @$pb.TagNumber(1)
  $core.String get installRelease => $_getSZ(0);
  @$pb.TagNumber(1)
  set installRelease($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasInstallRelease() => $_has(0);
  @$pb.TagNumber(1)
  void clearInstallRelease() => $_clearField(1);

  /// The oldest release an app can be built from and still be served. Every
  /// release keeps working with the release before it, prereleases aside, so
  /// that release is the oldest a 0.x install serves. From 1.0.0 on,
  /// publira.v1 only grows, so an install on 1.0.0 or later also serves every
  /// app built from 1.0.0 or later, and this is 1.0.0 wherever the release
  /// before is newer. Empty when install_release is empty, and when a 0.x
  /// server does not know the release before its own.
  @$pb.TagNumber(2)
  $core.String get oldestAppRelease => $_getSZ(1);
  @$pb.TagNumber(2)
  set oldestAppRelease($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasOldestAppRelease() => $_has(1);
  @$pb.TagNumber(2)
  void clearOldestAppRelease() => $_clearField(2);
}

class TenantServiceApi {
  final $pb.RpcClient _client;

  TenantServiceApi(this._client);

  /// Authentication: none.
  $async.Future<GetTenantResponse> getTenant(
          $pb.ClientContext? ctx, GetTenantRequest request) =>
      _client.invoke<GetTenantResponse>(
          ctx, 'TenantService', 'GetTenant', request, GetTenantResponse());

  /// Authentication: none.
  $async.Future<GetTenantLegalPagesResponse> getTenantLegalPages(
          $pb.ClientContext? ctx, GetTenantLegalPagesRequest request) =>
      _client.invoke<GetTenantLegalPagesResponse>(ctx, 'TenantService',
          'GetTenantLegalPages', request, GetTenantLegalPagesResponse());

  /// Authentication: none.
  $async.Future<GetTenantMobileAppAssociationResponse>
      getTenantMobileAppAssociation($pb.ClientContext? ctx,
              GetTenantMobileAppAssociationRequest request) =>
          _client.invoke<GetTenantMobileAppAssociationResponse>(
              ctx,
              'TenantService',
              'GetTenantMobileAppAssociation',
              request,
              GetTenantMobileAppAssociationResponse());

  /// Authentication: none.
  $async.Future<GetTenantReaderIconPolicyResponse> getTenantReaderIconPolicy(
          $pb.ClientContext? ctx, GetTenantReaderIconPolicyRequest request) =>
      _client.invoke<GetTenantReaderIconPolicyResponse>(
          ctx,
          'TenantService',
          'GetTenantReaderIconPolicy',
          request,
          GetTenantReaderIconPolicyResponse());

  /// Authentication: none.
  $async.Future<GetTenantAnalyticsSettingsResponse> getTenantAnalyticsSettings(
          $pb.ClientContext? ctx, GetTenantAnalyticsSettingsRequest request) =>
      _client.invoke<GetTenantAnalyticsSettingsResponse>(
          ctx,
          'TenantService',
          'GetTenantAnalyticsSettings',
          request,
          GetTenantAnalyticsSettingsResponse());

  /// Authentication: none.
  $async.Future<GetTenantCrawlerSettingsResponse> getTenantCrawlerSettings(
          $pb.ClientContext? ctx, GetTenantCrawlerSettingsRequest request) =>
      _client.invoke<GetTenantCrawlerSettingsResponse>(
          ctx,
          'TenantService',
          'GetTenantCrawlerSettings',
          request,
          GetTenantCrawlerSettingsResponse());

  /// Authentication: none.
  $async.Future<GetTenantAppSupportResponse> getTenantAppSupport(
          $pb.ClientContext? ctx, GetTenantAppSupportRequest request) =>
      _client.invoke<GetTenantAppSupportResponse>(ctx, 'TenantService',
          'GetTenantAppSupport', request, GetTenantAppSupportResponse());
}

const $core.bool _omitFieldNames =
    $core.bool.fromEnvironment('protobuf.omit_field_names');
const $core.bool _omitMessageNames =
    $core.bool.fromEnvironment('protobuf.omit_message_names');
