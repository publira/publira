// This is a generated file - do not edit.
//
// Generated from publira/v1/tenant.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports
// ignore_for_file: unused_import

import 'dart:convert' as $convert;
import 'dart:core' as $core;
import 'dart:typed_data' as $typed_data;

import '../types/v1/types.pbjson.dart' as $0;

@$core.Deprecated('Use getTenantRequestDescriptor instead')
const GetTenantRequest$json = {
  '1': 'GetTenantRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
    {'1': 'locale', '3': 2, '4': 1, '5': 9, '10': 'locale'},
  ],
};

/// Descriptor for `GetTenantRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantRequestDescriptor = $convert.base64Decode(
    'ChBHZXRUZW5hbnRSZXF1ZXN0EjcKBnRlbmFudBgBIAEoCzIfLnB1YmxpcmEudHlwZXMudjEuVG'
    'VuYW50Q29udGV4dFIGdGVuYW50EhYKBmxvY2FsZRgCIAEoCVIGbG9jYWxl');

@$core.Deprecated('Use getTenantLegalPagesRequestDescriptor instead')
const GetTenantLegalPagesRequest$json = {
  '1': 'GetTenantLegalPagesRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
    {'1': 'locale', '3': 2, '4': 1, '5': 9, '10': 'locale'},
  ],
};

/// Descriptor for `GetTenantLegalPagesRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantLegalPagesRequestDescriptor =
    $convert.base64Decode(
        'ChpHZXRUZW5hbnRMZWdhbFBhZ2VzUmVxdWVzdBI3CgZ0ZW5hbnQYASABKAsyHy5wdWJsaXJhLn'
        'R5cGVzLnYxLlRlbmFudENvbnRleHRSBnRlbmFudBIWCgZsb2NhbGUYAiABKAlSBmxvY2FsZQ==');

@$core.Deprecated('Use tenantLegalPageDescriptor instead')
const TenantLegalPage$json = {
  '1': 'TenantLegalPage',
  '2': [
    {'1': 'slug', '3': 1, '4': 1, '5': 9, '10': 'slug'},
    {'1': 'title', '3': 2, '4': 1, '5': 9, '10': 'title'},
    {'1': 'version_id', '3': 3, '4': 1, '5': 9, '10': 'versionId'},
    {'1': 'locale', '3': 4, '4': 1, '5': 9, '10': 'locale'},
  ],
};

/// Descriptor for `TenantLegalPage`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantLegalPageDescriptor = $convert.base64Decode(
    'Cg9UZW5hbnRMZWdhbFBhZ2USEgoEc2x1ZxgBIAEoCVIEc2x1ZxIUCgV0aXRsZRgCIAEoCVIFdG'
    'l0bGUSHQoKdmVyc2lvbl9pZBgDIAEoCVIJdmVyc2lvbklkEhYKBmxvY2FsZRgEIAEoCVIGbG9j'
    'YWxl');

@$core.Deprecated('Use getTenantLegalPagesResponseDescriptor instead')
const GetTenantLegalPagesResponse$json = {
  '1': 'GetTenantLegalPagesResponse',
  '2': [
    {
      '1': 'terms_page',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantLegalPage',
      '10': 'termsPage'
    },
    {
      '1': 'privacy_page',
      '3': 2,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantLegalPage',
      '10': 'privacyPage'
    },
  ],
};

/// Descriptor for `GetTenantLegalPagesResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantLegalPagesResponseDescriptor =
    $convert.base64Decode(
        'ChtHZXRUZW5hbnRMZWdhbFBhZ2VzUmVzcG9uc2USOgoKdGVybXNfcGFnZRgBIAEoCzIbLnB1Ym'
        'xpcmEudjEuVGVuYW50TGVnYWxQYWdlUgl0ZXJtc1BhZ2USPgoMcHJpdmFjeV9wYWdlGAIgASgL'
        'MhsucHVibGlyYS52MS5UZW5hbnRMZWdhbFBhZ2VSC3ByaXZhY3lQYWdl');

@$core.Deprecated('Use getTenantResponseDescriptor instead')
const GetTenantResponse$json = {
  '1': 'GetTenantResponse',
  '2': [
    {'1': 'tenant_public_id', '3': 1, '4': 1, '5': 9, '10': 'tenantPublicId'},
    {'1': 'tenant_name', '3': 2, '4': 1, '5': 9, '10': 'tenantName'},
    {'1': 'tenant_domain', '3': 3, '4': 1, '5': 9, '10': 'tenantDomain'},
    {'1': 'copyright_text', '3': 4, '4': 1, '5': 9, '10': 'copyrightText'},
    {'1': 'site_description', '3': 5, '4': 1, '5': 9, '10': 'siteDescription'},
    {'1': 'site_tagline', '3': 6, '4': 1, '5': 9, '10': 'siteTagline'},
    {
      '1': 'theme',
      '3': 7,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantTheme',
      '10': 'theme'
    },
    {'1': 'timezone', '3': 8, '4': 1, '5': 9, '10': 'timezone'},
    {'1': 'default_locale', '3': 9, '4': 1, '5': 9, '10': 'defaultLocale'},
    {'1': 'accepts_payments', '3': 10, '4': 1, '5': 8, '10': 'acceptsPayments'},
    {
      '1': 'comment_mode',
      '3': 11,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.CommentMode',
      '10': 'commentMode'
    },
    {
      '1': 'age_verification',
      '3': 12,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.AgeVerification',
      '10': 'ageVerification'
    },
    {
      '1': 'web_push_vapid_public_key',
      '3': 13,
      '4': 1,
      '5': 9,
      '10': 'webPushVapidPublicKey'
    },
    {'1': 'app_store_url', '3': 14, '4': 1, '5': 9, '10': 'appStoreUrl'},
    {'1': 'google_play_url', '3': 15, '4': 1, '5': 9, '10': 'googlePlayUrl'},
    {
      '1': 'app_purchase_route',
      '3': 18,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.AppPurchaseRoute',
      '10': 'appPurchaseRoute'
    },
    {
      '1': 'accepts_app_store_payments',
      '3': 19,
      '4': 1,
      '5': 8,
      '10': 'acceptsAppStorePayments'
    },
    {
      '1': 'accepts_google_play_payments',
      '3': 20,
      '4': 1,
      '5': 8,
      '10': 'acceptsGooglePlayPayments'
    },
    {
      '1': 'apple_sign_in',
      '3': 21,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantAppleSignIn',
      '10': 'appleSignIn'
    },
    {
      '1': 'google_sign_in',
      '3': 22,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantGoogleSignIn',
      '10': 'googleSignIn'
    },
    {'1': 'currency', '3': 23, '4': 1, '5': 9, '10': 'currency'},
    {
      '1': 'supported_locales',
      '3': 24,
      '4': 3,
      '5': 9,
      '10': 'supportedLocales'
    },
    {'1': 'sign_up_open', '3': 25, '4': 1, '5': 8, '10': 'signUpOpen'},
    {
      '1': 'sign_up_closed_message',
      '3': 26,
      '4': 1,
      '5': 9,
      '10': 'signUpClosedMessage'
    },
    {
      '1': 'brand_marks',
      '3': 27,
      '4': 3,
      '5': 11,
      '6': '.publira.types.v1.TenantBrandMark',
      '10': 'brandMarks'
    },
    {
      '1': 'dark_theme',
      '3': 28,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantThemePalette',
      '10': 'darkTheme'
    },
    {
      '1': 'creator_pages_enabled',
      '3': 29,
      '4': 1,
      '5': 8,
      '10': 'creatorPagesEnabled'
    },
    {
      '1': 'invoice',
      '3': 30,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantInvoiceDetails',
      '10': 'invoice'
    },
    {
      '1': 'accepts_promotion_codes',
      '3': 31,
      '4': 1,
      '5': 8,
      '10': 'acceptsPromotionCodes'
    },
    {
      '1': 'payment_providers',
      '3': 32,
      '4': 3,
      '5': 11,
      '6': '.publira.v1.TenantPaymentProvider',
      '10': 'paymentProviders'
    },
    {
      '1': 'microsoft_sign_in',
      '3': 33,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantMicrosoftSignIn',
      '10': 'microsoftSignIn'
    },
  ],
  '9': [
    {'1': 16, '2': 17},
    {'1': 17, '2': 18},
  ],
  '10': ['terms_page', 'privacy_page'],
};

/// Descriptor for `GetTenantResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantResponseDescriptor = $convert.base64Decode(
    'ChFHZXRUZW5hbnRSZXNwb25zZRIoChB0ZW5hbnRfcHVibGljX2lkGAEgASgJUg50ZW5hbnRQdW'
    'JsaWNJZBIfCgt0ZW5hbnRfbmFtZRgCIAEoCVIKdGVuYW50TmFtZRIjCg10ZW5hbnRfZG9tYWlu'
    'GAMgASgJUgx0ZW5hbnREb21haW4SJQoOY29weXJpZ2h0X3RleHQYBCABKAlSDWNvcHlyaWdodF'
    'RleHQSKQoQc2l0ZV9kZXNjcmlwdGlvbhgFIAEoCVIPc2l0ZURlc2NyaXB0aW9uEiEKDHNpdGVf'
    'dGFnbGluZRgGIAEoCVILc2l0ZVRhZ2xpbmUSMwoFdGhlbWUYByABKAsyHS5wdWJsaXJhLnR5cG'
    'VzLnYxLlRlbmFudFRoZW1lUgV0aGVtZRIaCgh0aW1lem9uZRgIIAEoCVIIdGltZXpvbmUSJQoO'
    'ZGVmYXVsdF9sb2NhbGUYCSABKAlSDWRlZmF1bHRMb2NhbGUSKQoQYWNjZXB0c19wYXltZW50cx'
    'gKIAEoCFIPYWNjZXB0c1BheW1lbnRzEkAKDGNvbW1lbnRfbW9kZRgLIAEoDjIdLnB1YmxpcmEu'
    'dHlwZXMudjEuQ29tbWVudE1vZGVSC2NvbW1lbnRNb2RlEkwKEGFnZV92ZXJpZmljYXRpb24YDC'
    'ABKA4yIS5wdWJsaXJhLnR5cGVzLnYxLkFnZVZlcmlmaWNhdGlvblIPYWdlVmVyaWZpY2F0aW9u'
    'EjgKGXdlYl9wdXNoX3ZhcGlkX3B1YmxpY19rZXkYDSABKAlSFXdlYlB1c2hWYXBpZFB1YmxpY0'
    'tleRIiCg1hcHBfc3RvcmVfdXJsGA4gASgJUgthcHBTdG9yZVVybBImCg9nb29nbGVfcGxheV91'
    'cmwYDyABKAlSDWdvb2dsZVBsYXlVcmwSUAoSYXBwX3B1cmNoYXNlX3JvdXRlGBIgASgOMiIucH'
    'VibGlyYS50eXBlcy52MS5BcHBQdXJjaGFzZVJvdXRlUhBhcHBQdXJjaGFzZVJvdXRlEjsKGmFj'
    'Y2VwdHNfYXBwX3N0b3JlX3BheW1lbnRzGBMgASgIUhdhY2NlcHRzQXBwU3RvcmVQYXltZW50cx'
    'I/ChxhY2NlcHRzX2dvb2dsZV9wbGF5X3BheW1lbnRzGBQgASgIUhlhY2NlcHRzR29vZ2xlUGxh'
    'eVBheW1lbnRzEkEKDWFwcGxlX3NpZ25faW4YFSABKAsyHS5wdWJsaXJhLnYxLlRlbmFudEFwcG'
    'xlU2lnbkluUgthcHBsZVNpZ25JbhJECg5nb29nbGVfc2lnbl9pbhgWIAEoCzIeLnB1YmxpcmEu'
    'djEuVGVuYW50R29vZ2xlU2lnbkluUgxnb29nbGVTaWduSW4SGgoIY3VycmVuY3kYFyABKAlSCG'
    'N1cnJlbmN5EisKEXN1cHBvcnRlZF9sb2NhbGVzGBggAygJUhBzdXBwb3J0ZWRMb2NhbGVzEiAK'
    'DHNpZ25fdXBfb3BlbhgZIAEoCFIKc2lnblVwT3BlbhIzChZzaWduX3VwX2Nsb3NlZF9tZXNzYW'
    'dlGBogASgJUhNzaWduVXBDbG9zZWRNZXNzYWdlEkIKC2JyYW5kX21hcmtzGBsgAygLMiEucHVi'
    'bGlyYS50eXBlcy52MS5UZW5hbnRCcmFuZE1hcmtSCmJyYW5kTWFya3MSQwoKZGFya190aGVtZR'
    'gcIAEoCzIkLnB1YmxpcmEudHlwZXMudjEuVGVuYW50VGhlbWVQYWxldHRlUglkYXJrVGhlbWUS'
    'MgoVY3JlYXRvcl9wYWdlc19lbmFibGVkGB0gASgIUhNjcmVhdG9yUGFnZXNFbmFibGVkEjoKB2'
    'ludm9pY2UYHiABKAsyIC5wdWJsaXJhLnYxLlRlbmFudEludm9pY2VEZXRhaWxzUgdpbnZvaWNl'
    'EjYKF2FjY2VwdHNfcHJvbW90aW9uX2NvZGVzGB8gASgIUhVhY2NlcHRzUHJvbW90aW9uQ29kZX'
    'MSTgoRcGF5bWVudF9wcm92aWRlcnMYICADKAsyIS5wdWJsaXJhLnYxLlRlbmFudFBheW1lbnRQ'
    'cm92aWRlclIQcGF5bWVudFByb3ZpZGVycxJNChFtaWNyb3NvZnRfc2lnbl9pbhghIAEoCzIhLn'
    'B1YmxpcmEudjEuVGVuYW50TWljcm9zb2Z0U2lnbkluUg9taWNyb3NvZnRTaWduSW5KBAgQEBFK'
    'BAgREBJSCnRlcm1zX3BhZ2VSDHByaXZhY3lfcGFnZQ==');

@$core.Deprecated('Use tenantPaymentProviderDescriptor instead')
const TenantPaymentProvider$json = {
  '1': 'TenantPaymentProvider',
  '2': [
    {'1': 'id', '3': 1, '4': 1, '5': 9, '10': 'id'},
    {'1': 'display_name', '3': 2, '4': 1, '5': 9, '10': 'displayName'},
    {'1': 'subscriptions', '3': 3, '4': 1, '5': 8, '10': 'subscriptions'},
  ],
};

/// Descriptor for `TenantPaymentProvider`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantPaymentProviderDescriptor = $convert.base64Decode(
    'ChVUZW5hbnRQYXltZW50UHJvdmlkZXISDgoCaWQYASABKAlSAmlkEiEKDGRpc3BsYXlfbmFtZR'
    'gCIAEoCVILZGlzcGxheU5hbWUSJAoNc3Vic2NyaXB0aW9ucxgDIAEoCFINc3Vic2NyaXB0aW9u'
    'cw==');

@$core.Deprecated('Use tenantInvoiceDetailsDescriptor instead')
const TenantInvoiceDetails$json = {
  '1': 'TenantInvoiceDetails',
  '2': [
    {
      '1': 'tax_rate_bps',
      '3': 1,
      '4': 1,
      '5': 5,
      '9': 0,
      '10': 'taxRateBps',
      '17': true
    },
    {'1': 'legal_name', '3': 2, '4': 1, '5': 9, '10': 'legalName'},
    {
      '1': 'registration_number',
      '3': 3,
      '4': 1,
      '5': 9,
      '10': 'registrationNumber'
    },
  ],
  '8': [
    {'1': '_tax_rate_bps'},
  ],
};

/// Descriptor for `TenantInvoiceDetails`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantInvoiceDetailsDescriptor = $convert.base64Decode(
    'ChRUZW5hbnRJbnZvaWNlRGV0YWlscxIlCgx0YXhfcmF0ZV9icHMYASABKAVIAFIKdGF4UmF0ZU'
    'Jwc4gBARIdCgpsZWdhbF9uYW1lGAIgASgJUglsZWdhbE5hbWUSLwoTcmVnaXN0cmF0aW9uX251'
    'bWJlchgDIAEoCVIScmVnaXN0cmF0aW9uTnVtYmVyQg8KDV90YXhfcmF0ZV9icHM=');

@$core.Deprecated('Use tenantAppleSignInDescriptor instead')
const TenantAppleSignIn$json = {
  '1': 'TenantAppleSignIn',
  '2': [
    {'1': 'services_id', '3': 1, '4': 1, '5': 9, '10': 'servicesId'},
  ],
};

/// Descriptor for `TenantAppleSignIn`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantAppleSignInDescriptor = $convert.base64Decode(
    'ChFUZW5hbnRBcHBsZVNpZ25JbhIfCgtzZXJ2aWNlc19pZBgBIAEoCVIKc2VydmljZXNJZA==');

@$core.Deprecated('Use tenantGoogleSignInDescriptor instead')
const TenantGoogleSignIn$json = {
  '1': 'TenantGoogleSignIn',
  '2': [
    {'1': 'web_client_id', '3': 1, '4': 1, '5': 9, '10': 'webClientId'},
    {'1': 'ios_client_id', '3': 2, '4': 1, '5': 9, '10': 'iosClientId'},
  ],
};

/// Descriptor for `TenantGoogleSignIn`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantGoogleSignInDescriptor = $convert.base64Decode(
    'ChJUZW5hbnRHb29nbGVTaWduSW4SIgoNd2ViX2NsaWVudF9pZBgBIAEoCVILd2ViQ2xpZW50SW'
    'QSIgoNaW9zX2NsaWVudF9pZBgCIAEoCVILaW9zQ2xpZW50SWQ=');

@$core.Deprecated('Use tenantMicrosoftSignInDescriptor instead')
const TenantMicrosoftSignIn$json = {
  '1': 'TenantMicrosoftSignIn',
  '2': [
    {'1': 'client_id', '3': 1, '4': 1, '5': 9, '10': 'clientId'},
  ],
};

/// Descriptor for `TenantMicrosoftSignIn`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantMicrosoftSignInDescriptor = $convert.base64Decode(
    'ChVUZW5hbnRNaWNyb3NvZnRTaWduSW4SGwoJY2xpZW50X2lkGAEgASgJUghjbGllbnRJZA==');

@$core.Deprecated('Use getTenantReaderIconPolicyRequestDescriptor instead')
const GetTenantReaderIconPolicyRequest$json = {
  '1': 'GetTenantReaderIconPolicyRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
  ],
};

/// Descriptor for `GetTenantReaderIconPolicyRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantReaderIconPolicyRequestDescriptor =
    $convert.base64Decode(
        'CiBHZXRUZW5hbnRSZWFkZXJJY29uUG9saWN5UmVxdWVzdBI3CgZ0ZW5hbnQYASABKAsyHy5wdW'
        'JsaXJhLnR5cGVzLnYxLlRlbmFudENvbnRleHRSBnRlbmFudA==');

@$core.Deprecated('Use getTenantReaderIconPolicyResponseDescriptor instead')
const GetTenantReaderIconPolicyResponse$json = {
  '1': 'GetTenantReaderIconPolicyResponse',
  '2': [
    {
      '1': 'policy',
      '3': 1,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.ReaderIconPolicy',
      '10': 'policy'
    },
    {
      '1': 'presets',
      '3': 2,
      '4': 3,
      '5': 11,
      '6': '.publira.types.v1.ReaderIconPreset',
      '10': 'presets'
    },
  ],
};

/// Descriptor for `GetTenantReaderIconPolicyResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantReaderIconPolicyResponseDescriptor =
    $convert.base64Decode(
        'CiFHZXRUZW5hbnRSZWFkZXJJY29uUG9saWN5UmVzcG9uc2USOgoGcG9saWN5GAEgASgOMiIucH'
        'VibGlyYS50eXBlcy52MS5SZWFkZXJJY29uUG9saWN5UgZwb2xpY3kSPAoHcHJlc2V0cxgCIAMo'
        'CzIiLnB1YmxpcmEudHlwZXMudjEuUmVhZGVySWNvblByZXNldFIHcHJlc2V0cw==');

@$core.Deprecated('Use getTenantMobileAppAssociationRequestDescriptor instead')
const GetTenantMobileAppAssociationRequest$json = {
  '1': 'GetTenantMobileAppAssociationRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
  ],
};

/// Descriptor for `GetTenantMobileAppAssociationRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantMobileAppAssociationRequestDescriptor =
    $convert.base64Decode(
        'CiRHZXRUZW5hbnRNb2JpbGVBcHBBc3NvY2lhdGlvblJlcXVlc3QSNwoGdGVuYW50GAEgASgLMh'
        '8ucHVibGlyYS50eXBlcy52MS5UZW5hbnRDb250ZXh0UgZ0ZW5hbnQ=');

@$core.Deprecated('Use tenantAndroidAppAssociationDescriptor instead')
const TenantAndroidAppAssociation$json = {
  '1': 'TenantAndroidAppAssociation',
  '2': [
    {'1': 'application_id', '3': 1, '4': 1, '5': 9, '10': 'applicationId'},
    {
      '1': 'sha256_cert_fingerprints',
      '3': 2,
      '4': 3,
      '5': 9,
      '10': 'sha256CertFingerprints'
    },
  ],
};

/// Descriptor for `TenantAndroidAppAssociation`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantAndroidAppAssociationDescriptor =
    $convert.base64Decode(
        'ChtUZW5hbnRBbmRyb2lkQXBwQXNzb2NpYXRpb24SJQoOYXBwbGljYXRpb25faWQYASABKAlSDW'
        'FwcGxpY2F0aW9uSWQSOAoYc2hhMjU2X2NlcnRfZmluZ2VycHJpbnRzGAIgAygJUhZzaGEyNTZD'
        'ZXJ0RmluZ2VycHJpbnRz');

@$core.Deprecated('Use tenantIosAppAssociationDescriptor instead')
const TenantIosAppAssociation$json = {
  '1': 'TenantIosAppAssociation',
  '2': [
    {'1': 'team_id', '3': 1, '4': 1, '5': 9, '10': 'teamId'},
    {
      '1': 'bundle_identifier',
      '3': 2,
      '4': 1,
      '5': 9,
      '10': 'bundleIdentifier'
    },
  ],
};

/// Descriptor for `TenantIosAppAssociation`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantIosAppAssociationDescriptor =
    $convert.base64Decode(
        'ChdUZW5hbnRJb3NBcHBBc3NvY2lhdGlvbhIXCgd0ZWFtX2lkGAEgASgJUgZ0ZWFtSWQSKwoRYn'
        'VuZGxlX2lkZW50aWZpZXIYAiABKAlSEGJ1bmRsZUlkZW50aWZpZXI=');

@$core.Deprecated('Use getTenantMobileAppAssociationResponseDescriptor instead')
const GetTenantMobileAppAssociationResponse$json = {
  '1': 'GetTenantMobileAppAssociationResponse',
  '2': [
    {
      '1': 'android',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantAndroidAppAssociation',
      '10': 'android'
    },
    {
      '1': 'ios',
      '3': 2,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantIosAppAssociation',
      '10': 'ios'
    },
  ],
};

/// Descriptor for `GetTenantMobileAppAssociationResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantMobileAppAssociationResponseDescriptor =
    $convert.base64Decode(
        'CiVHZXRUZW5hbnRNb2JpbGVBcHBBc3NvY2lhdGlvblJlc3BvbnNlEkEKB2FuZHJvaWQYASABKA'
        'syJy5wdWJsaXJhLnYxLlRlbmFudEFuZHJvaWRBcHBBc3NvY2lhdGlvblIHYW5kcm9pZBI1CgNp'
        'b3MYAiABKAsyIy5wdWJsaXJhLnYxLlRlbmFudElvc0FwcEFzc29jaWF0aW9uUgNpb3M=');

@$core.Deprecated('Use getTenantAnalyticsSettingsRequestDescriptor instead')
const GetTenantAnalyticsSettingsRequest$json = {
  '1': 'GetTenantAnalyticsSettingsRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
  ],
};

/// Descriptor for `GetTenantAnalyticsSettingsRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantAnalyticsSettingsRequestDescriptor =
    $convert.base64Decode(
        'CiFHZXRUZW5hbnRBbmFseXRpY3NTZXR0aW5nc1JlcXVlc3QSNwoGdGVuYW50GAEgASgLMh8ucH'
        'VibGlyYS50eXBlcy52MS5UZW5hbnRDb250ZXh0UgZ0ZW5hbnQ=');

@$core.Deprecated('Use tenantGoogleTagDescriptor instead')
const TenantGoogleTag$json = {
  '1': 'TenantGoogleTag',
  '2': [
    {
      '1': 'ga4_measurement_id',
      '3': 1,
      '4': 1,
      '5': 9,
      '10': 'ga4MeasurementId'
    },
    {'1': 'gtm_container_id', '3': 2, '4': 1, '5': 9, '10': 'gtmContainerId'},
    {
      '1': 'serving_mode',
      '3': 3,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.GoogleTagServingMode',
      '10': 'servingMode'
    },
    {
      '1': 'server_container_url',
      '3': 4,
      '4': 1,
      '5': 9,
      '10': 'serverContainerUrl'
    },
    {'1': 'gateway_path', '3': 5, '4': 1, '5': 9, '10': 'gatewayPath'},
    {
      '1': 'consent_mode',
      '3': 6,
      '4': 1,
      '5': 14,
      '6': '.publira.types.v1.GoogleTagConsentMode',
      '10': 'consentMode'
    },
  ],
};

/// Descriptor for `TenantGoogleTag`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantGoogleTagDescriptor = $convert.base64Decode(
    'Cg9UZW5hbnRHb29nbGVUYWcSLAoSZ2E0X21lYXN1cmVtZW50X2lkGAEgASgJUhBnYTRNZWFzdX'
    'JlbWVudElkEigKEGd0bV9jb250YWluZXJfaWQYAiABKAlSDmd0bUNvbnRhaW5lcklkEkkKDHNl'
    'cnZpbmdfbW9kZRgDIAEoDjImLnB1YmxpcmEudHlwZXMudjEuR29vZ2xlVGFnU2VydmluZ01vZG'
    'VSC3NlcnZpbmdNb2RlEjAKFHNlcnZlcl9jb250YWluZXJfdXJsGAQgASgJUhJzZXJ2ZXJDb250'
    'YWluZXJVcmwSIQoMZ2F0ZXdheV9wYXRoGAUgASgJUgtnYXRld2F5UGF0aBJJCgxjb25zZW50X2'
    '1vZGUYBiABKA4yJi5wdWJsaXJhLnR5cGVzLnYxLkdvb2dsZVRhZ0NvbnNlbnRNb2RlUgtjb25z'
    'ZW50TW9kZQ==');

@$core.Deprecated('Use tenantSiteVerificationDescriptor instead')
const TenantSiteVerification$json = {
  '1': 'TenantSiteVerification',
  '2': [
    {
      '1': 'google_site_verification',
      '3': 1,
      '4': 1,
      '5': 9,
      '10': 'googleSiteVerification'
    },
    {
      '1': 'bing_site_verification',
      '3': 2,
      '4': 1,
      '5': 9,
      '10': 'bingSiteVerification'
    },
  ],
};

/// Descriptor for `TenantSiteVerification`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List tenantSiteVerificationDescriptor = $convert.base64Decode(
    'ChZUZW5hbnRTaXRlVmVyaWZpY2F0aW9uEjgKGGdvb2dsZV9zaXRlX3ZlcmlmaWNhdGlvbhgBIA'
    'EoCVIWZ29vZ2xlU2l0ZVZlcmlmaWNhdGlvbhI0ChZiaW5nX3NpdGVfdmVyaWZpY2F0aW9uGAIg'
    'ASgJUhRiaW5nU2l0ZVZlcmlmaWNhdGlvbg==');

@$core.Deprecated('Use getTenantAnalyticsSettingsResponseDescriptor instead')
const GetTenantAnalyticsSettingsResponse$json = {
  '1': 'GetTenantAnalyticsSettingsResponse',
  '2': [
    {
      '1': 'google_tag',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantGoogleTag',
      '10': 'googleTag'
    },
    {
      '1': 'site_verification',
      '3': 2,
      '4': 1,
      '5': 11,
      '6': '.publira.v1.TenantSiteVerification',
      '10': 'siteVerification'
    },
    {
      '1': 'enforce_script_csp',
      '3': 3,
      '4': 1,
      '5': 8,
      '10': 'enforceScriptCsp'
    },
  ],
};

/// Descriptor for `GetTenantAnalyticsSettingsResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantAnalyticsSettingsResponseDescriptor =
    $convert.base64Decode(
        'CiJHZXRUZW5hbnRBbmFseXRpY3NTZXR0aW5nc1Jlc3BvbnNlEjoKCmdvb2dsZV90YWcYASABKA'
        'syGy5wdWJsaXJhLnYxLlRlbmFudEdvb2dsZVRhZ1IJZ29vZ2xlVGFnEk8KEXNpdGVfdmVyaWZp'
        'Y2F0aW9uGAIgASgLMiIucHVibGlyYS52MS5UZW5hbnRTaXRlVmVyaWZpY2F0aW9uUhBzaXRlVm'
        'VyaWZpY2F0aW9uEiwKEmVuZm9yY2Vfc2NyaXB0X2NzcBgDIAEoCFIQZW5mb3JjZVNjcmlwdENz'
        'cA==');

@$core.Deprecated('Use getTenantCrawlerSettingsRequestDescriptor instead')
const GetTenantCrawlerSettingsRequest$json = {
  '1': 'GetTenantCrawlerSettingsRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
  ],
};

/// Descriptor for `GetTenantCrawlerSettingsRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantCrawlerSettingsRequestDescriptor =
    $convert.base64Decode(
        'Ch9HZXRUZW5hbnRDcmF3bGVyU2V0dGluZ3NSZXF1ZXN0EjcKBnRlbmFudBgBIAEoCzIfLnB1Ym'
        'xpcmEudHlwZXMudjEuVGVuYW50Q29udGV4dFIGdGVuYW50');

@$core.Deprecated('Use getTenantCrawlerSettingsResponseDescriptor instead')
const GetTenantCrawlerSettingsResponse$json = {
  '1': 'GetTenantCrawlerSettingsResponse',
  '2': [
    {
      '1': 'excluded_user_agents',
      '3': 1,
      '4': 3,
      '5': 9,
      '10': 'excludedUserAgents'
    },
    {'1': 'excluded_paths', '3': 2, '4': 3, '5': 9, '10': 'excludedPaths'},
  ],
};

/// Descriptor for `GetTenantCrawlerSettingsResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantCrawlerSettingsResponseDescriptor =
    $convert.base64Decode(
        'CiBHZXRUZW5hbnRDcmF3bGVyU2V0dGluZ3NSZXNwb25zZRIwChRleGNsdWRlZF91c2VyX2FnZW'
        '50cxgBIAMoCVISZXhjbHVkZWRVc2VyQWdlbnRzEiUKDmV4Y2x1ZGVkX3BhdGhzGAIgAygJUg1l'
        'eGNsdWRlZFBhdGhz');

@$core.Deprecated('Use getTenantAppSupportRequestDescriptor instead')
const GetTenantAppSupportRequest$json = {
  '1': 'GetTenantAppSupportRequest',
  '2': [
    {
      '1': 'tenant',
      '3': 1,
      '4': 1,
      '5': 11,
      '6': '.publira.types.v1.TenantContext',
      '10': 'tenant'
    },
  ],
};

/// Descriptor for `GetTenantAppSupportRequest`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantAppSupportRequestDescriptor =
    $convert.base64Decode(
        'ChpHZXRUZW5hbnRBcHBTdXBwb3J0UmVxdWVzdBI3CgZ0ZW5hbnQYASABKAsyHy5wdWJsaXJhLn'
        'R5cGVzLnYxLlRlbmFudENvbnRleHRSBnRlbmFudA==');

@$core.Deprecated('Use getTenantAppSupportResponseDescriptor instead')
const GetTenantAppSupportResponse$json = {
  '1': 'GetTenantAppSupportResponse',
  '2': [
    {'1': 'install_release', '3': 1, '4': 1, '5': 9, '10': 'installRelease'},
    {
      '1': 'oldest_app_release',
      '3': 2,
      '4': 1,
      '5': 9,
      '10': 'oldestAppRelease'
    },
  ],
};

/// Descriptor for `GetTenantAppSupportResponse`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List getTenantAppSupportResponseDescriptor =
    $convert.base64Decode(
        'ChtHZXRUZW5hbnRBcHBTdXBwb3J0UmVzcG9uc2USJwoPaW5zdGFsbF9yZWxlYXNlGAEgASgJUg'
        '5pbnN0YWxsUmVsZWFzZRIsChJvbGRlc3RfYXBwX3JlbGVhc2UYAiABKAlSEG9sZGVzdEFwcFJl'
        'bGVhc2U=');

const $core.Map<$core.String, $core.dynamic> TenantServiceBase$json = {
  '1': 'TenantService',
  '2': [
    {
      '1': 'GetTenant',
      '2': '.publira.v1.GetTenantRequest',
      '3': '.publira.v1.GetTenantResponse'
    },
    {
      '1': 'GetTenantLegalPages',
      '2': '.publira.v1.GetTenantLegalPagesRequest',
      '3': '.publira.v1.GetTenantLegalPagesResponse'
    },
    {
      '1': 'GetTenantMobileAppAssociation',
      '2': '.publira.v1.GetTenantMobileAppAssociationRequest',
      '3': '.publira.v1.GetTenantMobileAppAssociationResponse'
    },
    {
      '1': 'GetTenantReaderIconPolicy',
      '2': '.publira.v1.GetTenantReaderIconPolicyRequest',
      '3': '.publira.v1.GetTenantReaderIconPolicyResponse'
    },
    {
      '1': 'GetTenantAnalyticsSettings',
      '2': '.publira.v1.GetTenantAnalyticsSettingsRequest',
      '3': '.publira.v1.GetTenantAnalyticsSettingsResponse'
    },
    {
      '1': 'GetTenantCrawlerSettings',
      '2': '.publira.v1.GetTenantCrawlerSettingsRequest',
      '3': '.publira.v1.GetTenantCrawlerSettingsResponse'
    },
    {
      '1': 'GetTenantAppSupport',
      '2': '.publira.v1.GetTenantAppSupportRequest',
      '3': '.publira.v1.GetTenantAppSupportResponse'
    },
  ],
};

@$core.Deprecated('Use tenantServiceDescriptor instead')
const $core.Map<$core.String, $core.Map<$core.String, $core.dynamic>>
    TenantServiceBase$messageJson = {
  '.publira.v1.GetTenantRequest': GetTenantRequest$json,
  '.publira.types.v1.TenantContext': $0.TenantContext$json,
  '.publira.v1.GetTenantResponse': GetTenantResponse$json,
  '.publira.types.v1.TenantTheme': $0.TenantTheme$json,
  '.publira.types.v1.TenantImageVariant': $0.TenantImageVariant$json,
  '.publira.v1.TenantAppleSignIn': TenantAppleSignIn$json,
  '.publira.v1.TenantGoogleSignIn': TenantGoogleSignIn$json,
  '.publira.types.v1.TenantBrandMark': $0.TenantBrandMark$json,
  '.publira.types.v1.TenantThemePalette': $0.TenantThemePalette$json,
  '.publira.v1.TenantInvoiceDetails': TenantInvoiceDetails$json,
  '.publira.v1.TenantPaymentProvider': TenantPaymentProvider$json,
  '.publira.v1.TenantMicrosoftSignIn': TenantMicrosoftSignIn$json,
  '.publira.v1.GetTenantLegalPagesRequest': GetTenantLegalPagesRequest$json,
  '.publira.v1.GetTenantLegalPagesResponse': GetTenantLegalPagesResponse$json,
  '.publira.v1.TenantLegalPage': TenantLegalPage$json,
  '.publira.v1.GetTenantMobileAppAssociationRequest':
      GetTenantMobileAppAssociationRequest$json,
  '.publira.v1.GetTenantMobileAppAssociationResponse':
      GetTenantMobileAppAssociationResponse$json,
  '.publira.v1.TenantAndroidAppAssociation': TenantAndroidAppAssociation$json,
  '.publira.v1.TenantIosAppAssociation': TenantIosAppAssociation$json,
  '.publira.v1.GetTenantReaderIconPolicyRequest':
      GetTenantReaderIconPolicyRequest$json,
  '.publira.v1.GetTenantReaderIconPolicyResponse':
      GetTenantReaderIconPolicyResponse$json,
  '.publira.types.v1.ReaderIconPreset': $0.ReaderIconPreset$json,
  '.publira.types.v1.UserIconVariant': $0.UserIconVariant$json,
  '.publira.v1.GetTenantAnalyticsSettingsRequest':
      GetTenantAnalyticsSettingsRequest$json,
  '.publira.v1.GetTenantAnalyticsSettingsResponse':
      GetTenantAnalyticsSettingsResponse$json,
  '.publira.v1.TenantGoogleTag': TenantGoogleTag$json,
  '.publira.v1.TenantSiteVerification': TenantSiteVerification$json,
  '.publira.v1.GetTenantCrawlerSettingsRequest':
      GetTenantCrawlerSettingsRequest$json,
  '.publira.v1.GetTenantCrawlerSettingsResponse':
      GetTenantCrawlerSettingsResponse$json,
  '.publira.v1.GetTenantAppSupportRequest': GetTenantAppSupportRequest$json,
  '.publira.v1.GetTenantAppSupportResponse': GetTenantAppSupportResponse$json,
};

/// Descriptor for `TenantService`. Decode as a `google.protobuf.ServiceDescriptorProto`.
final $typed_data.Uint8List tenantServiceDescriptor = $convert.base64Decode(
    'Cg1UZW5hbnRTZXJ2aWNlEkgKCUdldFRlbmFudBIcLnB1YmxpcmEudjEuR2V0VGVuYW50UmVxdW'
    'VzdBodLnB1YmxpcmEudjEuR2V0VGVuYW50UmVzcG9uc2USZgoTR2V0VGVuYW50TGVnYWxQYWdl'
    'cxImLnB1YmxpcmEudjEuR2V0VGVuYW50TGVnYWxQYWdlc1JlcXVlc3QaJy5wdWJsaXJhLnYxLk'
    'dldFRlbmFudExlZ2FsUGFnZXNSZXNwb25zZRKEAQodR2V0VGVuYW50TW9iaWxlQXBwQXNzb2Np'
    'YXRpb24SMC5wdWJsaXJhLnYxLkdldFRlbmFudE1vYmlsZUFwcEFzc29jaWF0aW9uUmVxdWVzdB'
    'oxLnB1YmxpcmEudjEuR2V0VGVuYW50TW9iaWxlQXBwQXNzb2NpYXRpb25SZXNwb25zZRJ4ChlH'
    'ZXRUZW5hbnRSZWFkZXJJY29uUG9saWN5EiwucHVibGlyYS52MS5HZXRUZW5hbnRSZWFkZXJJY2'
    '9uUG9saWN5UmVxdWVzdBotLnB1YmxpcmEudjEuR2V0VGVuYW50UmVhZGVySWNvblBvbGljeVJl'
    'c3BvbnNlEnsKGkdldFRlbmFudEFuYWx5dGljc1NldHRpbmdzEi0ucHVibGlyYS52MS5HZXRUZW'
    '5hbnRBbmFseXRpY3NTZXR0aW5nc1JlcXVlc3QaLi5wdWJsaXJhLnYxLkdldFRlbmFudEFuYWx5'
    'dGljc1NldHRpbmdzUmVzcG9uc2USdQoYR2V0VGVuYW50Q3Jhd2xlclNldHRpbmdzEisucHVibG'
    'lyYS52MS5HZXRUZW5hbnRDcmF3bGVyU2V0dGluZ3NSZXF1ZXN0GiwucHVibGlyYS52MS5HZXRU'
    'ZW5hbnRDcmF3bGVyU2V0dGluZ3NSZXNwb25zZRJmChNHZXRUZW5hbnRBcHBTdXBwb3J0EiYucH'
    'VibGlyYS52MS5HZXRUZW5hbnRBcHBTdXBwb3J0UmVxdWVzdBonLnB1YmxpcmEudjEuR2V0VGVu'
    'YW50QXBwU3VwcG9ydFJlc3BvbnNl');
