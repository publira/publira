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

import 'tenant.pb.dart' as $1;
import 'tenant.pbjson.dart';

export 'tenant.pb.dart';

abstract class TenantServiceBase extends $pb.GeneratedService {
  $async.Future<$1.GetTenantResponse> getTenant(
      $pb.ServerContext ctx, $1.GetTenantRequest request);
  $async.Future<$1.GetTenantLegalPagesResponse> getTenantLegalPages(
      $pb.ServerContext ctx, $1.GetTenantLegalPagesRequest request);
  $async.Future<$1.GetTenantMobileAppAssociationResponse>
      getTenantMobileAppAssociation($pb.ServerContext ctx,
          $1.GetTenantMobileAppAssociationRequest request);
  $async.Future<$1.GetTenantReaderIconPolicyResponse> getTenantReaderIconPolicy(
      $pb.ServerContext ctx, $1.GetTenantReaderIconPolicyRequest request);
  $async.Future<$1.GetTenantAnalyticsSettingsResponse>
      getTenantAnalyticsSettings(
          $pb.ServerContext ctx, $1.GetTenantAnalyticsSettingsRequest request);
  $async.Future<$1.GetTenantCrawlerSettingsResponse> getTenantCrawlerSettings(
      $pb.ServerContext ctx, $1.GetTenantCrawlerSettingsRequest request);
  $async.Future<$1.GetTenantAppSupportResponse> getTenantAppSupport(
      $pb.ServerContext ctx, $1.GetTenantAppSupportRequest request);

  $pb.GeneratedMessage createRequest($core.String methodName) {
    switch (methodName) {
      case 'GetTenant':
        return $1.GetTenantRequest();
      case 'GetTenantLegalPages':
        return $1.GetTenantLegalPagesRequest();
      case 'GetTenantMobileAppAssociation':
        return $1.GetTenantMobileAppAssociationRequest();
      case 'GetTenantReaderIconPolicy':
        return $1.GetTenantReaderIconPolicyRequest();
      case 'GetTenantAnalyticsSettings':
        return $1.GetTenantAnalyticsSettingsRequest();
      case 'GetTenantCrawlerSettings':
        return $1.GetTenantCrawlerSettingsRequest();
      case 'GetTenantAppSupport':
        return $1.GetTenantAppSupportRequest();
      default:
        throw $core.ArgumentError('Unknown method: $methodName');
    }
  }

  $async.Future<$pb.GeneratedMessage> handleCall($pb.ServerContext ctx,
      $core.String methodName, $pb.GeneratedMessage request) {
    switch (methodName) {
      case 'GetTenant':
        return getTenant(ctx, request as $1.GetTenantRequest);
      case 'GetTenantLegalPages':
        return getTenantLegalPages(
            ctx, request as $1.GetTenantLegalPagesRequest);
      case 'GetTenantMobileAppAssociation':
        return getTenantMobileAppAssociation(
            ctx, request as $1.GetTenantMobileAppAssociationRequest);
      case 'GetTenantReaderIconPolicy':
        return getTenantReaderIconPolicy(
            ctx, request as $1.GetTenantReaderIconPolicyRequest);
      case 'GetTenantAnalyticsSettings':
        return getTenantAnalyticsSettings(
            ctx, request as $1.GetTenantAnalyticsSettingsRequest);
      case 'GetTenantCrawlerSettings':
        return getTenantCrawlerSettings(
            ctx, request as $1.GetTenantCrawlerSettingsRequest);
      case 'GetTenantAppSupport':
        return getTenantAppSupport(
            ctx, request as $1.GetTenantAppSupportRequest);
      default:
        throw $core.ArgumentError('Unknown method: $methodName');
    }
  }

  $core.Map<$core.String, $core.dynamic> get $json => TenantServiceBase$json;
  $core.Map<$core.String, $core.Map<$core.String, $core.dynamic>>
      get $messageJson => TenantServiceBase$messageJson;
}
