// This is a generated file - do not edit.
//
// Generated from publira/v1/catalog.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports

import 'dart:async' as $async;
import 'dart:core' as $core;

import 'package:fixnum/fixnum.dart' as $fixnum;
import 'package:protobuf/protobuf.dart' as $pb;

import '../types/v1/types.pb.dart' as $0;
import 'catalog.pbenum.dart';

export 'package:protobuf/protobuf.dart' show GeneratedMessageGenericExtensions;

export 'catalog.pbenum.dart';

/// Cursor pagination. Field shape and token rules: proto/README.md.
class ListPublishedLabelsRequest extends $pb.GeneratedMessage {
  factory ListPublishedLabelsRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.bool? hasPublishedSeries,
  }) {
    final result = ListPublishedLabelsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (hasPublishedSeries != null)
      result.hasPublishedSeries = hasPublishedSeries;
    return result;
  }

  ListPublishedLabelsRequest._();

  factory ListPublishedLabelsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedLabelsRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedLabelsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedLabelsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedLabelsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedLabelsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOB(6, _omitFieldNames ? '' : 'hasPublishedSeries')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedLabelsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedLabelsRequest copyWith(
          void Function(ListPublishedLabelsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedLabelsRequest))
          as ListPublishedLabelsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedLabelsRequest() / ListPublishedLabelsRequest.new instead')
  static ListPublishedLabelsRequest create() => ListPublishedLabelsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedLabelsRequest._();
  @$core.override
  ListPublishedLabelsRequest createEmptyInstance() =>
      ListPublishedLabelsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedLabelsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedLabelsRequest>(
          ListPublishedLabelsRequest.$_createMessage);
  static ListPublishedLabelsRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// Keep only the labels with at least one series published on the calling
  /// surface — the labels SearchPublishedLabels answers — for a list that
  /// features labels rather than one that keeps every label's URL reachable.
  /// False lists every label, as the RPC states. A token names the filter it
  /// was built under, so sending it with the other value is invalid_argument
  /// and changing the filter restarts at page 1.
  @$pb.TagNumber(6)
  $core.bool get hasPublishedSeries => $_getBF(4);
  @$pb.TagNumber(6)
  set hasPublishedSeries($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(6)
  $core.bool hasHasPublishedSeries() => $_has(4);
  @$pb.TagNumber(6)
  void clearHasPublishedSeries() => $_clearField(6);
}

class ListPublishedLabelsResponse extends $pb.GeneratedMessage {
  factory ListPublishedLabelsResponse({
    $core.Iterable<PublishedLabel>? labels,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedLabelsResponse._();
    if (labels != null) result.labels.addAll(labels);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedLabelsResponse._();

  factory ListPublishedLabelsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedLabelsResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedLabelsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedLabelsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedLabelsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedLabelsResponse.$_createMessage)
    ..pPM<PublishedLabel>(1, _omitFieldNames ? '' : 'labels',
        subBuilder: PublishedLabel.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedLabelsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedLabelsResponse copyWith(
          void Function(ListPublishedLabelsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedLabelsResponse))
          as ListPublishedLabelsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedLabelsResponse() / ListPublishedLabelsResponse.new instead')
  static ListPublishedLabelsResponse create() =>
      ListPublishedLabelsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedLabelsResponse._();
  @$core.override
  ListPublishedLabelsResponse createEmptyInstance() =>
      ListPublishedLabelsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedLabelsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedLabelsResponse>(
          ListPublishedLabelsResponse.$_createMessage);
  static ListPublishedLabelsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedLabel> get labels => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
class ListPublishedSeriesRequest extends $pb.GeneratedMessage {
  factory ListPublishedSeriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    SeriesOrder? order,
    $core.bool? hasFreeEpisodes,
    $core.String? genrePublicId,
    $core.String? tagSlug,
    $0.SeriesStatus? status,
    $core.int? weekday,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListPublishedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (order != null) result.order = order;
    if (hasFreeEpisodes != null) result.hasFreeEpisodes = hasFreeEpisodes;
    if (genrePublicId != null) result.genrePublicId = genrePublicId;
    if (tagSlug != null) result.tagSlug = tagSlug;
    if (status != null) result.status = status;
    if (weekday != null) result.weekday = weekday;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListPublishedSeriesRequest._();

  factory ListPublishedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<SeriesOrder>(5, _omitFieldNames ? '' : 'order',
        enumValues: SeriesOrder.values)
    ..aOB(6, _omitFieldNames ? '' : 'hasFreeEpisodes')
    ..aOS(7, _omitFieldNames ? '' : 'genrePublicId')
    ..aOS(8, _omitFieldNames ? '' : 'tagSlug')
    ..aE<$0.SeriesStatus>(9, _omitFieldNames ? '' : 'status',
        enumValues: $0.SeriesStatus.values)
    ..aI(10, _omitFieldNames ? '' : 'weekday')
    ..aE<$0.ClientSurface>(11, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(12, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedSeriesRequest copyWith(
          void Function(ListPublishedSeriesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedSeriesRequest))
          as ListPublishedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedSeriesRequest() / ListPublishedSeriesRequest.new instead')
  static ListPublishedSeriesRequest create() => ListPublishedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedSeriesRequest._();
  @$core.override
  ListPublishedSeriesRequest createEmptyInstance() =>
      ListPublishedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedSeriesRequest>(
          ListPublishedSeriesRequest.$_createMessage);
  static ListPublishedSeriesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// Sort order. A token carries the order it was built for; sending it with a
  /// different order is invalid_argument, because the page it points at no
  /// longer exists in the new order. Changing the order restarts at page 1.
  @$pb.TagNumber(5)
  SeriesOrder get order => $_getN(3);
  @$pb.TagNumber(5)
  set order(SeriesOrder value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasOrder() => $_has(3);
  @$pb.TagNumber(5)
  void clearOrder() => $_clearField(5);

  /// Keep only the series a reader can start without paying: those whose
  /// free_episode_count is above zero right now. A token carries the filters it
  /// was built for next to the order, and for the same reason — the row it names
  /// sits somewhere else in a differently filtered list — so sending it with a
  /// different filter is invalid_argument and changing the filter restarts at
  /// page 1. Every filter below is bound to the token the same way.
  @$pb.TagNumber(6)
  $core.bool get hasFreeEpisodes => $_getBF(4);
  @$pb.TagNumber(6)
  set hasFreeEpisodes($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(6)
  $core.bool hasHasFreeEpisodes() => $_has(4);
  @$pb.TagNumber(6)
  void clearHasFreeEpisodes() => $_clearField(6);

  /// Keep only the series carrying this genre, named by the public ID
  /// ListPublishedGenres reports. Empty applies no genre filter. A public ID
  /// naming no genre of the tenant is not_found rather than an empty list: the
  /// storefront asked for a page that does not exist, and a genre of another
  /// tenant has to be indistinguishable from one that was never there.
  @$pb.TagNumber(7)
  $core.String get genrePublicId => $_getSZ(5);
  @$pb.TagNumber(7)
  set genrePublicId($core.String value) => $_setString(5, value);
  @$pb.TagNumber(7)
  $core.bool hasGenrePublicId() => $_has(5);
  @$pb.TagNumber(7)
  void clearGenrePublicId() => $_clearField(7);

  /// Keep only the series carrying this tag, named by the slug
  /// ListPublishedTags reports. Empty applies no tag filter. A slug naming no
  /// tag of the tenant is not_found, for the reason genre_public_id is.
  @$pb.TagNumber(8)
  $core.String get tagSlug => $_getSZ(6);
  @$pb.TagNumber(8)
  set tagSlug($core.String value) => $_setString(6, value);
  @$pb.TagNumber(8)
  $core.bool hasTagSlug() => $_has(6);
  @$pb.TagNumber(8)
  void clearTagSlug() => $_clearField(8);

  /// Keep only the series in this serialization state. Unlike the status a
  /// series is saved with, where unspecified means the column default, an
  /// unspecified status here applies no filter: a list nobody narrowed holds
  /// every state.
  @$pb.TagNumber(9)
  $0.SeriesStatus get status => $_getN(7);
  @$pb.TagNumber(9)
  set status($0.SeriesStatus value) => $_setField(9, value);
  @$pb.TagNumber(9)
  $core.bool hasStatus() => $_has(7);
  @$pb.TagNumber(9)
  void clearStatus() => $_clearField(9);

  /// Keep only the series expecting an episode on this weekday, as an
  /// EXTRACT(DOW) number: 0 is Sunday and 6 is Saturday. It is optional because
  /// 0 is Sunday rather than "no weekday"; a weekday outside 0 to 6 is
  /// invalid_argument.
  @$pb.TagNumber(10)
  $core.int get weekday => $_getIZ(8);
  @$pb.TagNumber(10)
  set weekday($core.int value) => $_setSignedInt32(8, value);
  @$pb.TagNumber(10)
  $core.bool hasWeekday() => $_has(8);
  @$pb.TagNumber(10)
  void clearWeekday() => $_clearField(10);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(11)
  $0.ClientSurface get surface => $_getN(9);
  @$pb.TagNumber(11)
  set surface($0.ClientSurface value) => $_setField(11, value);
  @$pb.TagNumber(11)
  $core.bool hasSurface() => $_has(9);
  @$pb.TagNumber(11)
  void clearSurface() => $_clearField(11);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  /// The title orders sort by those titles, so a token of a title order carries
  /// the locale as well, and sending it in another locale is invalid_argument.
  @$pb.TagNumber(12)
  $core.String get locale => $_getSZ(10);
  @$pb.TagNumber(12)
  set locale($core.String value) => $_setString(10, value);
  @$pb.TagNumber(12)
  $core.bool hasLocale() => $_has(10);
  @$pb.TagNumber(12)
  void clearLocale() => $_clearField(12);
}

class ListPublishedSeriesResponse extends $pb.GeneratedMessage {
  factory ListPublishedSeriesResponse({
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedSeriesResponse._();

  factory ListPublishedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedSeriesResponse.$_createMessage)
    ..pPM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedSeriesResponse copyWith(
          void Function(ListPublishedSeriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedSeriesResponse))
          as ListPublishedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedSeriesResponse() / ListPublishedSeriesResponse.new instead')
  static ListPublishedSeriesResponse create() =>
      ListPublishedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedSeriesResponse._();
  @$core.override
  ListPublishedSeriesResponse createEmptyInstance() =>
      ListPublishedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedSeriesResponse>(
          ListPublishedSeriesResponse.$_createMessage);
  static ListPublishedSeriesResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<$0.Series> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// One published episode, and the series it belongs to.
class PublishedEpisode extends $pb.GeneratedMessage {
  factory PublishedEpisode({
    $0.Series? series,
    $0.Episode? episode,
  }) {
    final result = PublishedEpisode._();
    if (series != null) result.series = series;
    if (episode != null) result.episode = episode;
    return result;
  }

  PublishedEpisode._();

  factory PublishedEpisode.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedEpisode()..mergeFromBuffer(data, registry);
  factory PublishedEpisode.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedEpisode()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedEpisode',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedEpisode.$_createMessage)
    ..aOM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOM<$0.Episode>(2, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedEpisode clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedEpisode copyWith(void Function(PublishedEpisode) updates) =>
      super.copyWith((message) => updates(message as PublishedEpisode))
          as PublishedEpisode;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PublishedEpisode() / PublishedEpisode.new instead')
  static PublishedEpisode create() => PublishedEpisode._();
  static $pb.GeneratedMessage $_createMessage() => PublishedEpisode._();
  @$core.override
  PublishedEpisode createEmptyInstance() => PublishedEpisode._();
  @$core.pragma('dart2js:noInline')
  static PublishedEpisode getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PublishedEpisode>(
          PublishedEpisode.$_createMessage);
  static PublishedEpisode? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Series get series => $_getN(0);
  @$pb.TagNumber(1)
  set series($0.Series value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSeries() => $_has(0);
  @$pb.TagNumber(1)
  void clearSeries() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Series ensureSeries() => $_ensure(0);

  @$pb.TagNumber(2)
  $0.Episode get episode => $_getN(1);
  @$pb.TagNumber(2)
  set episode($0.Episode value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisode() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisode() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Episode ensureEpisode() => $_ensure(1);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
class ListPublishedEpisodesRequest extends $pb.GeneratedMessage {
  factory ListPublishedEpisodesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $core.bool? latestPerSeries,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListPublishedEpisodesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (latestPerSeries != null) result.latestPerSeries = latestPerSeries;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListPublishedEpisodesRequest._();

  factory ListPublishedEpisodesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedEpisodesRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedEpisodesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedEpisodesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedEpisodesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedEpisodesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aOB(4, _omitFieldNames ? '' : 'latestPerSeries')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(6, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedEpisodesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedEpisodesRequest copyWith(
          void Function(ListPublishedEpisodesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedEpisodesRequest))
          as ListPublishedEpisodesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedEpisodesRequest() / ListPublishedEpisodesRequest.new instead')
  static ListPublishedEpisodesRequest create() =>
      ListPublishedEpisodesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedEpisodesRequest._();
  @$core.override
  ListPublishedEpisodesRequest createEmptyInstance() =>
      ListPublishedEpisodesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedEpisodesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedEpisodesRequest>(
          ListPublishedEpisodesRequest.$_createMessage);
  static ListPublishedEpisodesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// Keep only the latest episode of each series: of those the calling surface
  /// may show, the one published last. A token carries this filter, so sending
  /// it with the other value is invalid_argument.
  @$pb.TagNumber(4)
  $core.bool get latestPerSeries => $_getBF(3);
  @$pb.TagNumber(4)
  set latestPerSeries($core.bool value) => $_setBool(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLatestPerSeries() => $_has(3);
  @$pb.TagNumber(4)
  void clearLatestPerSeries() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(6)
  $core.String get locale => $_getSZ(5);
  @$pb.TagNumber(6)
  set locale($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasLocale() => $_has(5);
  @$pb.TagNumber(6)
  void clearLocale() => $_clearField(6);
}

class ListPublishedEpisodesResponse extends $pb.GeneratedMessage {
  factory ListPublishedEpisodesResponse({
    $core.Iterable<PublishedEpisode>? episodes,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedEpisodesResponse._();
    if (episodes != null) result.episodes.addAll(episodes);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedEpisodesResponse._();

  factory ListPublishedEpisodesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedEpisodesResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedEpisodesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedEpisodesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedEpisodesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedEpisodesResponse.$_createMessage)
    ..pPM<PublishedEpisode>(1, _omitFieldNames ? '' : 'episodes',
        subBuilder: PublishedEpisode.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedEpisodesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedEpisodesResponse copyWith(
          void Function(ListPublishedEpisodesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedEpisodesResponse))
          as ListPublishedEpisodesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedEpisodesResponse() / ListPublishedEpisodesResponse.new instead')
  static ListPublishedEpisodesResponse create() =>
      ListPublishedEpisodesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedEpisodesResponse._();
  @$core.override
  ListPublishedEpisodesResponse createEmptyInstance() =>
      ListPublishedEpisodesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedEpisodesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedEpisodesResponse>(
          ListPublishedEpisodesResponse.$_createMessage);
  static ListPublishedEpisodesResponse? _defaultInstance;

  /// Most recently published first.
  @$pb.TagNumber(1)
  $pb.PbList<PublishedEpisode> get episodes => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

class GetSeriesDetailRequest extends $pb.GeneratedMessage {
  factory GetSeriesDetailRequest({
    $0.TenantContext? tenant,
    $core.String? publicId,
    $0.ClientSurface? surface,
    $core.String? locale,
    $core.String? previewGrant,
  }) {
    final result = GetSeriesDetailRequest._();
    if (tenant != null) result.tenant = tenant;
    if (publicId != null) result.publicId = publicId;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    if (previewGrant != null) result.previewGrant = previewGrant;
    return result;
  }

  GetSeriesDetailRequest._();

  factory GetSeriesDetailRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesDetailRequest()..mergeFromBuffer(data, registry);
  factory GetSeriesDetailRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesDetailRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetSeriesDetailRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetSeriesDetailRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'locale')
    ..aOS(5, _omitFieldNames ? '' : 'previewGrant')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesDetailRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesDetailRequest copyWith(
          void Function(GetSeriesDetailRequest) updates) =>
      super.copyWith((message) => updates(message as GetSeriesDetailRequest))
          as GetSeriesDetailRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetSeriesDetailRequest() / GetSeriesDetailRequest.new instead')
  static GetSeriesDetailRequest create() => GetSeriesDetailRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetSeriesDetailRequest._();
  @$core.override
  GetSeriesDetailRequest createEmptyInstance() => GetSeriesDetailRequest._();
  @$core.pragma('dart2js:noInline')
  static GetSeriesDetailRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetSeriesDetailRequest>(
          GetSeriesDetailRequest.$_createMessage);
  static GetSeriesDetailRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(4)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(4)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(4)
  void clearLocale() => $_clearField(4);

  /// A grant AdminSeriesService.IssueSeriesPreviewGrant issued for this series.
  /// With a valid one the series and its episodes are answered whatever their
  /// publication state, and nothing is recorded for the request. One that is
  /// expired, malformed, or for another series or tenant is ignored, and the
  /// answer is the one given without it.
  @$pb.TagNumber(5)
  $core.String get previewGrant => $_getSZ(4);
  @$pb.TagNumber(5)
  set previewGrant($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPreviewGrant() => $_has(4);
  @$pb.TagNumber(5)
  void clearPreviewGrant() => $_clearField(5);
}

/// A series' wait-for-free rule as a reader is told it: a signed-in reader may
/// open one priced episode of the series for access_hours, and the next ticket
/// is ready recharge_hours after using one. Whether this reader has a ticket
/// ready is WaitFreeService.GetMyTicketState.
class WaitFreeRule extends $pb.GeneratedMessage {
  factory WaitFreeRule({
    $core.int? rechargeHours,
    $core.int? accessHours,
    $core.int? excludedLatestCount,
    $core.Iterable<$core.String>? excludedEpisodeIds,
  }) {
    final result = WaitFreeRule._();
    if (rechargeHours != null) result.rechargeHours = rechargeHours;
    if (accessHours != null) result.accessHours = accessHours;
    if (excludedLatestCount != null)
      result.excludedLatestCount = excludedLatestCount;
    if (excludedEpisodeIds != null)
      result.excludedEpisodeIds.addAll(excludedEpisodeIds);
    return result;
  }

  WaitFreeRule._();

  factory WaitFreeRule.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      WaitFreeRule()..mergeFromBuffer(data, registry);
  factory WaitFreeRule.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      WaitFreeRule()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'WaitFreeRule',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: WaitFreeRule.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'rechargeHours')
    ..aI(2, _omitFieldNames ? '' : 'accessHours')
    ..aI(3, _omitFieldNames ? '' : 'excludedLatestCount')
    ..pPS(4, _omitFieldNames ? '' : 'excludedEpisodeIds')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  WaitFreeRule clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  WaitFreeRule copyWith(void Function(WaitFreeRule) updates) =>
      super.copyWith((message) => updates(message as WaitFreeRule))
          as WaitFreeRule;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use WaitFreeRule() / WaitFreeRule.new instead')
  static WaitFreeRule create() => WaitFreeRule._();
  static $pb.GeneratedMessage $_createMessage() => WaitFreeRule._();
  @$core.override
  WaitFreeRule createEmptyInstance() => WaitFreeRule._();
  @$core.pragma('dart2js:noInline')
  static WaitFreeRule getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<WaitFreeRule>(
          WaitFreeRule.$_createMessage);
  static WaitFreeRule? _defaultInstance;

  @$pb.TagNumber(1)
  $core.int get rechargeHours => $_getIZ(0);
  @$pb.TagNumber(1)
  set rechargeHours($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasRechargeHours() => $_has(0);
  @$pb.TagNumber(1)
  void clearRechargeHours() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.int get accessHours => $_getIZ(1);
  @$pb.TagNumber(2)
  set accessHours($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasAccessHours() => $_has(1);
  @$pb.TagNumber(2)
  void clearAccessHours() => $_clearField(2);

  /// How many of the latest episodes the rule keeps a ticket off.
  @$pb.TagNumber(3)
  $core.int get excludedLatestCount => $_getIZ(2);
  @$pb.TagNumber(3)
  set excludedLatestCount($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasExcludedLatestCount() => $_has(2);
  @$pb.TagNumber(3)
  void clearExcludedLatestCount() => $_clearField(3);

  /// The episodes it keeps a ticket off, by Episode.id: the last
  /// excluded_latest_count of GetSeriesDetailResponse.episodes, resolved here so
  /// a client marks them without counting. UseTicket refuses exactly these.
  @$pb.TagNumber(4)
  $pb.PbList<$core.String> get excludedEpisodeIds => $_getList(3);
}

class GetSeriesDetailResponse extends $pb.GeneratedMessage {
  factory GetSeriesDetailResponse({
    $0.Series? series,
    $core.Iterable<$0.Episode>? episodes,
    $core.int? requiredMinimumAge,
    $0.CommentMode? commentMode,
    WaitFreeRule? waitFree,
    $core.Iterable<$core.String>? publishedLocales,
    $core.Iterable<$0.Volume>? volumes,
    $core.bool? previewed,
  }) {
    final result = GetSeriesDetailResponse._();
    if (series != null) result.series = series;
    if (episodes != null) result.episodes.addAll(episodes);
    if (requiredMinimumAge != null)
      result.requiredMinimumAge = requiredMinimumAge;
    if (commentMode != null) result.commentMode = commentMode;
    if (waitFree != null) result.waitFree = waitFree;
    if (publishedLocales != null)
      result.publishedLocales.addAll(publishedLocales);
    if (volumes != null) result.volumes.addAll(volumes);
    if (previewed != null) result.previewed = previewed;
    return result;
  }

  GetSeriesDetailResponse._();

  factory GetSeriesDetailResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesDetailResponse()..mergeFromBuffer(data, registry);
  factory GetSeriesDetailResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesDetailResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetSeriesDetailResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetSeriesDetailResponse.$_createMessage)
    ..aOM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..pPM<$0.Episode>(2, _omitFieldNames ? '' : 'episodes',
        subBuilder: $0.Episode.$_createMessage)
    ..aI(3, _omitFieldNames ? '' : 'requiredMinimumAge')
    ..aE<$0.CommentMode>(4, _omitFieldNames ? '' : 'commentMode',
        enumValues: $0.CommentMode.values)
    ..aOM<WaitFreeRule>(5, _omitFieldNames ? '' : 'waitFree',
        subBuilder: WaitFreeRule.$_createMessage)
    ..pPS(6, _omitFieldNames ? '' : 'publishedLocales')
    ..pPM<$0.Volume>(7, _omitFieldNames ? '' : 'volumes',
        subBuilder: $0.Volume.$_createMessage)
    ..aOB(9, _omitFieldNames ? '' : 'previewed')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesDetailResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesDetailResponse copyWith(
          void Function(GetSeriesDetailResponse) updates) =>
      super.copyWith((message) => updates(message as GetSeriesDetailResponse))
          as GetSeriesDetailResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetSeriesDetailResponse() / GetSeriesDetailResponse.new instead')
  static GetSeriesDetailResponse create() => GetSeriesDetailResponse._();
  static $pb.GeneratedMessage $_createMessage() => GetSeriesDetailResponse._();
  @$core.override
  GetSeriesDetailResponse createEmptyInstance() => GetSeriesDetailResponse._();
  @$core.pragma('dart2js:noInline')
  static GetSeriesDetailResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetSeriesDetailResponse>(
          GetSeriesDetailResponse.$_createMessage);
  static GetSeriesDetailResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Series get series => $_getN(0);
  @$pb.TagNumber(1)
  set series($0.Series value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSeries() => $_has(0);
  @$pb.TagNumber(1)
  void clearSeries() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Series ensureSeries() => $_ensure(0);

  @$pb.TagNumber(2)
  $pb.PbList<$0.Episode> get episodes => $_getList(1);

  /// How old the tenant's age rule makes a reader prove they are before it will
  /// open this series' bodies, and 0 when the rule asks nothing of it. It is
  /// the rating and the tenant setting resolved together, so a client applies
  /// one number to the reader in front of it instead of carrying its own copy
  /// of which rule covers which rating.
  ///
  /// It says nothing about the reader, which is what keeps this response the
  /// same bytes for everyone: whether a particular reader clears the number is
  /// decided where the body is asked for, by GetEpisodeDetail.
  @$pb.TagNumber(3)
  $core.int get requiredMinimumAge => $_getIZ(2);
  @$pb.TagNumber(3)
  set requiredMinimumAge($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasRequiredMinimumAge() => $_has(2);
  @$pb.TagNumber(3)
  void clearRequiredMinimumAge() => $_clearField(3);

  /// How comments on this series' episodes are published: the series' own mode
  /// when it states one, and the tenant's when it does not. It is the resolved
  /// answer rather than the override, so a client hides or shows the comment
  /// section from this field alone.
  ///
  /// Never COMMENT_MODE_UNSPECIFIED: a series that states nothing follows a
  /// tenant setting that always names a mode, and a stored value naming none
  /// fails this RPC.
  @$pb.TagNumber(4)
  $0.CommentMode get commentMode => $_getN(3);
  @$pb.TagNumber(4)
  set commentMode($0.CommentMode value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasCommentMode() => $_has(3);
  @$pb.TagNumber(4)
  void clearCommentMode() => $_clearField(4);

  /// The series' wait-for-free rule, and unset when the series does not offer
  /// one. Like the rest of this response it says nothing about the reader.
  @$pb.TagNumber(5)
  WaitFreeRule get waitFree => $_getN(4);
  @$pb.TagNumber(5)
  set waitFree(WaitFreeRule value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasWaitFree() => $_has(4);
  @$pb.TagNumber(5)
  void clearWaitFree() => $_clearField(5);
  @$pb.TagNumber(5)
  WaitFreeRule ensureWaitFree() => $_ensure(4);

  /// Every locale the series has a translation in that the tenant offers, in
  /// code order: the language alternates of the series. It includes
  /// Series.locale whenever the tenant offers that locale.
  @$pb.TagNumber(6)
  $pb.PbList<$core.String> get publishedLocales => $_getList(5);

  /// The series' volumes on sale on the calling surface, in the tenant's
  /// order: each holds at least one of `episodes`, and every one of its
  /// episodes may be bought on the surface (Episode.purchase_availability),
  /// since buying the volume is buying each of them. Like the rest of this response it says nothing about
  /// the reader: whether the reader already owns one is told by the episodes it
  /// holds, which GetSeriesEpisodeAccess reports as entitled.
  @$pb.TagNumber(7)
  $pb.PbList<$0.Volume> get volumes => $_getList(6);

  /// Whether the request's preview_grant was accepted, so that a client knows to
  /// mark the page as a preview and keep it to itself. It is true on a series
  /// that is public too.
  @$pb.TagNumber(9)
  $core.bool get previewed => $_getBF(7);
  @$pb.TagNumber(9)
  set previewed($core.bool value) => $_setBool(7, value);
  @$pb.TagNumber(9)
  $core.bool hasPreviewed() => $_has(7);
  @$pb.TagNumber(9)
  void clearPreviewed() => $_clearField(9);
}

class GetSeriesEpisodeAccessRequest extends $pb.GeneratedMessage {
  factory GetSeriesEpisodeAccessRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? seriesId,
    $core.String? previewGrant,
  }) {
    final result = GetSeriesEpisodeAccessRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (seriesId != null) result.seriesId = seriesId;
    if (previewGrant != null) result.previewGrant = previewGrant;
    return result;
  }

  GetSeriesEpisodeAccessRequest._();

  factory GetSeriesEpisodeAccessRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesEpisodeAccessRequest()..mergeFromBuffer(data, registry);
  factory GetSeriesEpisodeAccessRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesEpisodeAccessRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetSeriesEpisodeAccessRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetSeriesEpisodeAccessRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'seriesId')
    ..aOS(5, _omitFieldNames ? '' : 'previewGrant')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesEpisodeAccessRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesEpisodeAccessRequest copyWith(
          void Function(GetSeriesEpisodeAccessRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetSeriesEpisodeAccessRequest))
          as GetSeriesEpisodeAccessRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetSeriesEpisodeAccessRequest() / GetSeriesEpisodeAccessRequest.new instead')
  static GetSeriesEpisodeAccessRequest create() =>
      GetSeriesEpisodeAccessRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetSeriesEpisodeAccessRequest._();
  @$core.override
  GetSeriesEpisodeAccessRequest createEmptyInstance() =>
      GetSeriesEpisodeAccessRequest._();
  @$core.pragma('dart2js:noInline')
  static GetSeriesEpisodeAccessRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetSeriesEpisodeAccessRequest>(
          GetSeriesEpisodeAccessRequest.$_createMessage);
  static GetSeriesEpisodeAccessRequest? _defaultInstance;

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

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get seriesId => $_getSZ(2);
  @$pb.TagNumber(4)
  set seriesId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasSeriesId() => $_has(2);
  @$pb.TagNumber(4)
  void clearSeriesId() => $_clearField(4);

  /// As GetSeriesDetailRequest.preview_grant.
  @$pb.TagNumber(5)
  $core.String get previewGrant => $_getSZ(3);
  @$pb.TagNumber(5)
  set previewGrant($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasPreviewGrant() => $_has(3);
  @$pb.TagNumber(5)
  void clearPreviewGrant() => $_clearField(5);
}

/// What the caller may do with one published episode's body.
class SeriesEpisodeAccess extends $pb.GeneratedMessage {
  factory SeriesEpisodeAccess({
    $core.String? episodePublicId,
    EpisodeAccess? access,
    $core.String? episodeId,
    $core.bool? owned,
    EpisodeEntitlementSource? entitlementSource,
  }) {
    final result = SeriesEpisodeAccess._();
    if (episodePublicId != null) result.episodePublicId = episodePublicId;
    if (access != null) result.access = access;
    if (episodeId != null) result.episodeId = episodeId;
    if (owned != null) result.owned = owned;
    if (entitlementSource != null) result.entitlementSource = entitlementSource;
    return result;
  }

  SeriesEpisodeAccess._();

  factory SeriesEpisodeAccess.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesEpisodeAccess()..mergeFromBuffer(data, registry);
  factory SeriesEpisodeAccess.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesEpisodeAccess()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SeriesEpisodeAccess',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SeriesEpisodeAccess.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'episodePublicId')
    ..aE<EpisodeAccess>(2, _omitFieldNames ? '' : 'access',
        enumValues: EpisodeAccess.values)
    ..aOS(3, _omitFieldNames ? '' : 'episodeId')
    ..aOB(4, _omitFieldNames ? '' : 'owned')
    ..aE<EpisodeEntitlementSource>(
        5, _omitFieldNames ? '' : 'entitlementSource',
        enumValues: EpisodeEntitlementSource.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesEpisodeAccess clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesEpisodeAccess copyWith(void Function(SeriesEpisodeAccess) updates) =>
      super.copyWith((message) => updates(message as SeriesEpisodeAccess))
          as SeriesEpisodeAccess;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core
      .Deprecated('Use SeriesEpisodeAccess() / SeriesEpisodeAccess.new instead')
  static SeriesEpisodeAccess create() => SeriesEpisodeAccess._();
  static $pb.GeneratedMessage $_createMessage() => SeriesEpisodeAccess._();
  @$core.override
  SeriesEpisodeAccess createEmptyInstance() => SeriesEpisodeAccess._();
  @$core.pragma('dart2js:noInline')
  static SeriesEpisodeAccess getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SeriesEpisodeAccess>(
          SeriesEpisodeAccess.$_createMessage);
  static SeriesEpisodeAccess? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get episodePublicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set episodePublicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisodePublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisodePublicId() => $_clearField(1);

  /// Never EPISODE_ACCESS_UNSPECIFIED.
  @$pb.TagNumber(2)
  EpisodeAccess get access => $_getN(1);
  @$pb.TagNumber(2)
  set access(EpisodeAccess value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasAccess() => $_has(1);
  @$pb.TagNumber(2)
  void clearAccess() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(3)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(3)
  void clearEpisodeId() => $_clearField(3);

  /// Whether the caller holds an active permanent copy of the episode: a
  /// purchase of its permanent copy, of a volume holding it, or of the rest of
  /// the series. A rental, an access ticket, a creator's own episode, a
  /// subscription, and a staff role open it without owning it, so `access` may
  /// be EPISODE_ACCESS_ENTITLED while this is false. Always false for a guest.
  /// It says nothing about the age rule, which may still keep an owned episode
  /// closed.
  @$pb.TagNumber(4)
  $core.bool get owned => $_getBF(3);
  @$pb.TagNumber(4)
  set owned($core.bool value) => $_setBool(3, value);
  @$pb.TagNumber(4)
  $core.bool hasOwned() => $_has(3);
  @$pb.TagNumber(4)
  void clearOwned() => $_clearField(4);

  /// Which grant opens the episode, as GetEpisodeDetailResponse reports it. Set
  /// only when access is EPISODE_ACCESS_ENTITLED, and unspecified otherwise.
  @$pb.TagNumber(5)
  EpisodeEntitlementSource get entitlementSource => $_getN(4);
  @$pb.TagNumber(5)
  set entitlementSource(EpisodeEntitlementSource value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasEntitlementSource() => $_has(4);
  @$pb.TagNumber(5)
  void clearEntitlementSource() => $_clearField(5);
}

class GetSeriesEpisodeAccessResponse extends $pb.GeneratedMessage {
  factory GetSeriesEpisodeAccessResponse({
    $core.Iterable<SeriesEpisodeAccess>? episodes,
    SeriesRemainderOffer? remainder,
  }) {
    final result = GetSeriesEpisodeAccessResponse._();
    if (episodes != null) result.episodes.addAll(episodes);
    if (remainder != null) result.remainder = remainder;
    return result;
  }

  GetSeriesEpisodeAccessResponse._();

  factory GetSeriesEpisodeAccessResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesEpisodeAccessResponse()..mergeFromBuffer(data, registry);
  factory GetSeriesEpisodeAccessResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetSeriesEpisodeAccessResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetSeriesEpisodeAccessResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetSeriesEpisodeAccessResponse.$_createMessage)
    ..pPM<SeriesEpisodeAccess>(1, _omitFieldNames ? '' : 'episodes',
        subBuilder: SeriesEpisodeAccess.$_createMessage)
    ..aOM<SeriesRemainderOffer>(2, _omitFieldNames ? '' : 'remainder',
        subBuilder: SeriesRemainderOffer.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesEpisodeAccessResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetSeriesEpisodeAccessResponse copyWith(
          void Function(GetSeriesEpisodeAccessResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetSeriesEpisodeAccessResponse))
          as GetSeriesEpisodeAccessResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetSeriesEpisodeAccessResponse() / GetSeriesEpisodeAccessResponse.new instead')
  static GetSeriesEpisodeAccessResponse create() =>
      GetSeriesEpisodeAccessResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetSeriesEpisodeAccessResponse._();
  @$core.override
  GetSeriesEpisodeAccessResponse createEmptyInstance() =>
      GetSeriesEpisodeAccessResponse._();
  @$core.pragma('dart2js:noInline')
  static GetSeriesEpisodeAccessResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetSeriesEpisodeAccessResponse>(
          GetSeriesEpisodeAccessResponse.$_createMessage);
  static GetSeriesEpisodeAccessResponse? _defaultInstance;

  /// Every episode of the series GetSeriesDetail lists, in its order.
  @$pb.TagNumber(1)
  $pb.PbList<SeriesEpisodeAccess> get episodes => $_getList(0);

  /// The rest of the series as StartSeriesRemainderCheckout would sell it to the
  /// caller from this surface now, a guest as a reader who holds nothing.
  /// Unset when that call would sell nothing: no episode is left to buy, more
  /// are left than one checkout lists, or the caller is credited on one of
  /// them. It does not say whether the tenant takes payments, or whether its
  /// app may send a reader to the provider's checkout at all.
  @$pb.TagNumber(2)
  SeriesRemainderOffer get remainder => $_getN(1);
  @$pb.TagNumber(2)
  set remainder(SeriesRemainderOffer value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasRemainder() => $_has(1);
  @$pb.TagNumber(2)
  void clearRemainder() => $_clearField(2);
  @$pb.TagNumber(2)
  SeriesRemainderOffer ensureRemainder() => $_ensure(1);
}

/// What StartSeriesRemainderCheckout would charge, in the minor unit of the
/// tenant currency, as Episode.price is.
class SeriesRemainderOffer extends $pb.GeneratedMessage {
  factory SeriesRemainderOffer({
    $core.int? episodeCount,
    $core.int? listPrice,
    $core.int? discountPercent,
    $core.int? price,
  }) {
    final result = SeriesRemainderOffer._();
    if (episodeCount != null) result.episodeCount = episodeCount;
    if (listPrice != null) result.listPrice = listPrice;
    if (discountPercent != null) result.discountPercent = discountPercent;
    if (price != null) result.price = price;
    return result;
  }

  SeriesRemainderOffer._();

  factory SeriesRemainderOffer.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesRemainderOffer()..mergeFromBuffer(data, registry);
  factory SeriesRemainderOffer.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesRemainderOffer()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SeriesRemainderOffer',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SeriesRemainderOffer.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'episodeCount')
    ..aI(2, _omitFieldNames ? '' : 'listPrice')
    ..aI(3, _omitFieldNames ? '' : 'discountPercent')
    ..aI(4, _omitFieldNames ? '' : 'price')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesRemainderOffer clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesRemainderOffer copyWith(void Function(SeriesRemainderOffer) updates) =>
      super.copyWith((message) => updates(message as SeriesRemainderOffer))
          as SeriesRemainderOffer;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SeriesRemainderOffer() / SeriesRemainderOffer.new instead')
  static SeriesRemainderOffer create() => SeriesRemainderOffer._();
  static $pb.GeneratedMessage $_createMessage() => SeriesRemainderOffer._();
  @$core.override
  SeriesRemainderOffer createEmptyInstance() => SeriesRemainderOffer._();
  @$core.pragma('dart2js:noInline')
  static SeriesRemainderOffer getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SeriesRemainderOffer>(
          SeriesRemainderOffer.$_createMessage);
  static SeriesRemainderOffer? _defaultInstance;

  /// How many episodes the checkout would sell, never 0.
  @$pb.TagNumber(1)
  $core.int get episodeCount => $_getIZ(0);
  @$pb.TagNumber(1)
  set episodeCount($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisodeCount() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisodeCount() => $_clearField(1);

  /// The sum of what those episodes cost bought one by one now: each one's
  /// Episode.campaign_price while a campaign is open on it, its Episode.price
  /// otherwise.
  @$pb.TagNumber(2)
  $core.int get listPrice => $_getIZ(1);
  @$pb.TagNumber(2)
  set listPrice($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasListPrice() => $_has(1);
  @$pb.TagNumber(2)
  void clearListPrice() => $_clearField(2);

  /// Series.bundle_discount_percent; 0 when the series takes none off.
  @$pb.TagNumber(3)
  $core.int get discountPercent => $_getIZ(2);
  @$pb.TagNumber(3)
  set discountPercent($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasDiscountPercent() => $_has(2);
  @$pb.TagNumber(3)
  void clearDiscountPercent() => $_clearField(3);

  /// What the reader pays: list_price less the discount, rounded down to the
  /// minor unit.
  @$pb.TagNumber(4)
  $core.int get price => $_getIZ(3);
  @$pb.TagNumber(4)
  set price($core.int value) => $_setSignedInt32(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPrice() => $_has(3);
  @$pb.TagNumber(4)
  void clearPrice() => $_clearField(4);
}

class GetEpisodeDetailRequest extends $pb.GeneratedMessage {
  factory GetEpisodeDetailRequest({
    $0.TenantContext? tenant,
    $core.String? publicId,
    $0.ClientSurface? surface,
    $core.String? locale,
    $core.String? previewGrant,
  }) {
    final result = GetEpisodeDetailRequest._();
    if (tenant != null) result.tenant = tenant;
    if (publicId != null) result.publicId = publicId;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    if (previewGrant != null) result.previewGrant = previewGrant;
    return result;
  }

  GetEpisodeDetailRequest._();

  factory GetEpisodeDetailRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetEpisodeDetailRequest()..mergeFromBuffer(data, registry);
  factory GetEpisodeDetailRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetEpisodeDetailRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetEpisodeDetailRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetEpisodeDetailRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'locale')
    ..aOS(5, _omitFieldNames ? '' : 'previewGrant')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetEpisodeDetailRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetEpisodeDetailRequest copyWith(
          void Function(GetEpisodeDetailRequest) updates) =>
      super.copyWith((message) => updates(message as GetEpisodeDetailRequest))
          as GetEpisodeDetailRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetEpisodeDetailRequest() / GetEpisodeDetailRequest.new instead')
  static GetEpisodeDetailRequest create() => GetEpisodeDetailRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetEpisodeDetailRequest._();
  @$core.override
  GetEpisodeDetailRequest createEmptyInstance() => GetEpisodeDetailRequest._();
  @$core.pragma('dart2js:noInline')
  static GetEpisodeDetailRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetEpisodeDetailRequest>(
          GetEpisodeDetailRequest.$_createMessage);
  static GetEpisodeDetailRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(4)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(4)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(4)
  void clearLocale() => $_clearField(4);

  /// As GetSeriesDetailRequest.preview_grant, for the series the episode
  /// belongs to. The image URLs of an answer given under a grant carry a media
  /// token of their own, preview_images included, and work for minutes.
  @$pb.TagNumber(5)
  $core.String get previewGrant => $_getSZ(4);
  @$pb.TagNumber(5)
  set previewGrant($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPreviewGrant() => $_has(4);
  @$pb.TagNumber(5)
  void clearPreviewGrant() => $_clearField(5);
}

/// A published episode of the series being read that the episode detail links
/// to: one either side of it, or the next one free to read. It holds what a
/// link to that episode needs and nothing about the reader, so an episode
/// detail carrying it stays as cacheable as it was; what the reader may do with
/// the linked episode's body is decided when they open it.
class EpisodeNeighbor extends $pb.GeneratedMessage {
  factory EpisodeNeighbor({
    $core.String? publicId,
    $core.String? title,
    $core.int? orderIndex,
    $core.int? price,
    $core.bool? isFree,
    $core.Iterable<$0.Creator>? creators,
    $0.SurfaceAvailability? purchaseAvailability,
    $core.String? locale,
    $core.int? campaignPrice,
    $core.String? campaignEndsAt,
  }) {
    final result = EpisodeNeighbor._();
    if (publicId != null) result.publicId = publicId;
    if (title != null) result.title = title;
    if (orderIndex != null) result.orderIndex = orderIndex;
    if (price != null) result.price = price;
    if (isFree != null) result.isFree = isFree;
    if (creators != null) result.creators.addAll(creators);
    if (purchaseAvailability != null)
      result.purchaseAvailability = purchaseAvailability;
    if (locale != null) result.locale = locale;
    if (campaignPrice != null) result.campaignPrice = campaignPrice;
    if (campaignEndsAt != null) result.campaignEndsAt = campaignEndsAt;
    return result;
  }

  EpisodeNeighbor._();

  factory EpisodeNeighbor.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      EpisodeNeighbor()..mergeFromBuffer(data, registry);
  factory EpisodeNeighbor.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      EpisodeNeighbor()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'EpisodeNeighbor',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: EpisodeNeighbor.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'title')
    ..aI(3, _omitFieldNames ? '' : 'orderIndex')
    ..aI(4, _omitFieldNames ? '' : 'price')
    ..aOB(5, _omitFieldNames ? '' : 'isFree')
    ..pPM<$0.Creator>(6, _omitFieldNames ? '' : 'creators',
        subBuilder: $0.Creator.$_createMessage)
    ..aE<$0.SurfaceAvailability>(
        7, _omitFieldNames ? '' : 'purchaseAvailability',
        enumValues: $0.SurfaceAvailability.values)
    ..aOS(8, _omitFieldNames ? '' : 'locale')
    ..aI(9, _omitFieldNames ? '' : 'campaignPrice')
    ..aOS(10, _omitFieldNames ? '' : 'campaignEndsAt')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  EpisodeNeighbor clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  EpisodeNeighbor copyWith(void Function(EpisodeNeighbor) updates) =>
      super.copyWith((message) => updates(message as EpisodeNeighbor))
          as EpisodeNeighbor;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use EpisodeNeighbor() / EpisodeNeighbor.new instead')
  static EpisodeNeighbor create() => EpisodeNeighbor._();
  static $pb.GeneratedMessage $_createMessage() => EpisodeNeighbor._();
  @$core.override
  EpisodeNeighbor createEmptyInstance() => EpisodeNeighbor._();
  @$core.pragma('dart2js:noInline')
  static EpisodeNeighbor getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<EpisodeNeighbor>(
          EpisodeNeighbor.$_createMessage);
  static EpisodeNeighbor? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get title => $_getSZ(1);
  @$pb.TagNumber(2)
  set title($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasTitle() => $_has(1);
  @$pb.TagNumber(2)
  void clearTitle() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.int get orderIndex => $_getIZ(2);
  @$pb.TagNumber(3)
  set orderIndex($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasOrderIndex() => $_has(2);
  @$pb.TagNumber(3)
  void clearOrderIndex() => $_clearField(3);

  /// What the episode costs. It stays the stored price while a free window is
  /// open, because that is what the episode costs again once the window closes.
  @$pb.TagNumber(4)
  $core.int get price => $_getIZ(3);
  @$pb.TagNumber(4)
  set price($core.int value) => $_setSignedInt32(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPrice() => $_has(3);
  @$pb.TagNumber(4)
  void clearPrice() => $_clearField(4);

  /// Whether the body is public right now: price is 0, or a free window is open
  /// on it. It is resolved here rather than read off the price, so a link
  /// cannot say "paid" about an episode that is free at the moment the reader
  /// follows it.
  @$pb.TagNumber(5)
  $core.bool get isFree => $_getBF(4);
  @$pb.TagNumber(5)
  set isFree($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(5)
  $core.bool hasIsFree() => $_has(4);
  @$pb.TagNumber(5)
  void clearIsFree() => $_clearField(5);

  /// Who the neighbouring episode is credited to, in role priority order. A
  /// series whose artist changed part way through credits its episodes
  /// differently, so a link to the next one names the team the reader will
  /// actually find on it.
  @$pb.TagNumber(6)
  $pb.PbList<$0.Creator> get creators => $_getList(5);

  /// Which surfaces the episode may be bought on, resolved as
  /// Episode.purchase_availability is, so a link to a paid episode sold on the
  /// other surface alone does not quote a price this surface cannot take.
  @$pb.TagNumber(7)
  $0.SurfaceAvailability get purchaseAvailability => $_getN(6);
  @$pb.TagNumber(7)
  set purchaseAvailability($0.SurfaceAvailability value) =>
      $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasPurchaseAvailability() => $_has(6);
  @$pb.TagNumber(7)
  void clearPurchaseAvailability() => $_clearField(7);

  /// The locale of the translation `title` comes from, named the way
  /// Episode.locale is. Each episode falls back on its own, so it may differ
  /// from the locale of the episode it is a neighbour of.
  @$pb.TagNumber(8)
  $core.String get locale => $_getSZ(7);
  @$pb.TagNumber(8)
  set locale($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasLocale() => $_has(7);
  @$pb.TagNumber(8)
  void clearLocale() => $_clearField(8);

  /// The campaign price open on the episode and when it ends, as
  /// Episode.campaign_price and Episode.campaign_ends_at, so a link quotes what
  /// the reader would pay on following it. Set on previous_episode and
  /// next_episode; next_free_episode is free and carries neither.
  @$pb.TagNumber(9)
  $core.int get campaignPrice => $_getIZ(8);
  @$pb.TagNumber(9)
  set campaignPrice($core.int value) => $_setSignedInt32(8, value);
  @$pb.TagNumber(9)
  $core.bool hasCampaignPrice() => $_has(8);
  @$pb.TagNumber(9)
  void clearCampaignPrice() => $_clearField(9);

  @$pb.TagNumber(10)
  $core.String get campaignEndsAt => $_getSZ(9);
  @$pb.TagNumber(10)
  set campaignEndsAt($core.String value) => $_setString(9, value);
  @$pb.TagNumber(10)
  $core.bool hasCampaignEndsAt() => $_has(9);
  @$pb.TagNumber(10)
  void clearCampaignEndsAt() => $_clearField(10);
}

class GetEpisodeDetailResponse extends $pb.GeneratedMessage {
  factory GetEpisodeDetailResponse({
    $0.Episode? episode,
    $0.Series? series,
    $core.Iterable<$0.EpisodeImage>? images,
    EpisodeAccess? access,
    $core.String? freeUntil,
    EpisodeNeighbor? previousEpisode,
    EpisodeNeighbor? nextEpisode,
    EpisodeEntitlementSource? entitlementSource,
    $core.Iterable<$0.EpisodeImage>? previewImages,
    EpisodeNeighbor? nextFreeEpisode,
    $core.Iterable<$core.String>? publishedLocales,
    $core.Iterable<$0.EpisodeImage>? previewPages,
    $core.Iterable<$core.int>? tipAmounts,
    $core.String? entitlementEndsAt,
    $0.EpisodeText? text,
    $0.EpisodeText? previewText,
    $core.bool? previewed,
  }) {
    final result = GetEpisodeDetailResponse._();
    if (episode != null) result.episode = episode;
    if (series != null) result.series = series;
    if (images != null) result.images.addAll(images);
    if (access != null) result.access = access;
    if (freeUntil != null) result.freeUntil = freeUntil;
    if (previousEpisode != null) result.previousEpisode = previousEpisode;
    if (nextEpisode != null) result.nextEpisode = nextEpisode;
    if (entitlementSource != null) result.entitlementSource = entitlementSource;
    if (previewImages != null) result.previewImages.addAll(previewImages);
    if (nextFreeEpisode != null) result.nextFreeEpisode = nextFreeEpisode;
    if (publishedLocales != null)
      result.publishedLocales.addAll(publishedLocales);
    if (previewPages != null) result.previewPages.addAll(previewPages);
    if (tipAmounts != null) result.tipAmounts.addAll(tipAmounts);
    if (entitlementEndsAt != null) result.entitlementEndsAt = entitlementEndsAt;
    if (text != null) result.text = text;
    if (previewText != null) result.previewText = previewText;
    if (previewed != null) result.previewed = previewed;
    return result;
  }

  GetEpisodeDetailResponse._();

  factory GetEpisodeDetailResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetEpisodeDetailResponse()..mergeFromBuffer(data, registry);
  factory GetEpisodeDetailResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetEpisodeDetailResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetEpisodeDetailResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetEpisodeDetailResponse.$_createMessage)
    ..aOM<$0.Episode>(1, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aOM<$0.Series>(2, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..pPM<$0.EpisodeImage>(3, _omitFieldNames ? '' : 'images',
        subBuilder: $0.EpisodeImage.$_createMessage)
    ..aE<EpisodeAccess>(4, _omitFieldNames ? '' : 'access',
        enumValues: EpisodeAccess.values)
    ..aOS(5, _omitFieldNames ? '' : 'freeUntil')
    ..aOM<EpisodeNeighbor>(6, _omitFieldNames ? '' : 'previousEpisode',
        subBuilder: EpisodeNeighbor.$_createMessage)
    ..aOM<EpisodeNeighbor>(7, _omitFieldNames ? '' : 'nextEpisode',
        subBuilder: EpisodeNeighbor.$_createMessage)
    ..aE<EpisodeEntitlementSource>(
        8, _omitFieldNames ? '' : 'entitlementSource',
        enumValues: EpisodeEntitlementSource.values)
    ..pPM<$0.EpisodeImage>(9, _omitFieldNames ? '' : 'previewImages',
        subBuilder: $0.EpisodeImage.$_createMessage)
    ..aOM<EpisodeNeighbor>(10, _omitFieldNames ? '' : 'nextFreeEpisode',
        subBuilder: EpisodeNeighbor.$_createMessage)
    ..pPS(11, _omitFieldNames ? '' : 'publishedLocales')
    ..pPM<$0.EpisodeImage>(12, _omitFieldNames ? '' : 'previewPages',
        subBuilder: $0.EpisodeImage.$_createMessage)
    ..p<$core.int>(13, _omitFieldNames ? '' : 'tipAmounts', $pb.PbFieldType.K3)
    ..aOS(14, _omitFieldNames ? '' : 'entitlementEndsAt')
    ..aOM<$0.EpisodeText>(15, _omitFieldNames ? '' : 'text',
        subBuilder: $0.EpisodeText.$_createMessage)
    ..aOM<$0.EpisodeText>(16, _omitFieldNames ? '' : 'previewText',
        subBuilder: $0.EpisodeText.$_createMessage)
    ..aOB(17, _omitFieldNames ? '' : 'previewed')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetEpisodeDetailResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetEpisodeDetailResponse copyWith(
          void Function(GetEpisodeDetailResponse) updates) =>
      super.copyWith((message) => updates(message as GetEpisodeDetailResponse))
          as GetEpisodeDetailResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetEpisodeDetailResponse() / GetEpisodeDetailResponse.new instead')
  static GetEpisodeDetailResponse create() => GetEpisodeDetailResponse._();
  static $pb.GeneratedMessage $_createMessage() => GetEpisodeDetailResponse._();
  @$core.override
  GetEpisodeDetailResponse createEmptyInstance() =>
      GetEpisodeDetailResponse._();
  @$core.pragma('dart2js:noInline')
  static GetEpisodeDetailResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetEpisodeDetailResponse>(
          GetEpisodeDetailResponse.$_createMessage);
  static GetEpisodeDetailResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Episode get episode => $_getN(0);
  @$pb.TagNumber(1)
  set episode($0.Episode value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisode() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisode() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Episode ensureEpisode() => $_ensure(0);

  @$pb.TagNumber(2)
  $0.Series get series => $_getN(1);
  @$pb.TagNumber(2)
  set series($0.Series value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasSeries() => $_has(1);
  @$pb.TagNumber(2)
  void clearSeries() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Series ensureSeries() => $_ensure(1);

  /// Body images. Empty when access is EPISODE_ACCESS_LOCKED or
  /// EPISODE_ACCESS_AGE_RESTRICTED; preview_images stands in for them there,
  /// and preview_pages for as many of them as the episode opens as a preview.
  /// Empty as well on an episode whose body is text, along with those two.
  @$pb.TagNumber(3)
  $pb.PbList<$0.EpisodeImage> get images => $_getList(2);

  @$pb.TagNumber(4)
  EpisodeAccess get access => $_getN(3);
  @$pb.TagNumber(4)
  set access(EpisodeAccess value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasAccess() => $_has(3);
  @$pb.TagNumber(4)
  void clearAccess() => $_clearField(4);

  /// RFC 3339 end of the free window open on this episode, empty when none is.
  /// A priced episode reads as free until this instant and is locked again
  /// afterwards, which is what a countdown on the reader's screen counts down
  /// to. An episode whose price is 0 carries no value here: it is not free
  /// until anything. 9999-12-31T00:00:00Z is a window the series'
  /// free-after-publication rule opened, which no countdown reaches.
  /// episode.free_until carries the same value.
  @$pb.TagNumber(5)
  $core.String get freeUntil => $_getSZ(4);
  @$pb.TagNumber(5)
  set freeUntil($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasFreeUntil() => $_has(4);
  @$pb.TagNumber(5)
  void clearFreeUntil() => $_clearField(5);

  /// The published episodes either side of this one in the same series, by
  /// order_index and then id, which is the order the series detail lists them
  /// in. Unset at the ends of the series, and both unset when the series has
  /// this episode alone. A draft or scheduled episode is never one of them
  /// without a preview_grant, so the pair moves as episodes are published,
  /// reordered, or taken down.
  @$pb.TagNumber(6)
  EpisodeNeighbor get previousEpisode => $_getN(5);
  @$pb.TagNumber(6)
  set previousEpisode(EpisodeNeighbor value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasPreviousEpisode() => $_has(5);
  @$pb.TagNumber(6)
  void clearPreviousEpisode() => $_clearField(6);
  @$pb.TagNumber(6)
  EpisodeNeighbor ensurePreviousEpisode() => $_ensure(5);

  @$pb.TagNumber(7)
  EpisodeNeighbor get nextEpisode => $_getN(6);
  @$pb.TagNumber(7)
  set nextEpisode(EpisodeNeighbor value) => $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasNextEpisode() => $_has(6);
  @$pb.TagNumber(7)
  void clearNextEpisode() => $_clearField(7);
  @$pb.TagNumber(7)
  EpisodeNeighbor ensureNextEpisode() => $_ensure(6);

  /// Set only when access is EPISODE_ACCESS_ENTITLED, and unspecified
  /// otherwise.
  @$pb.TagNumber(8)
  EpisodeEntitlementSource get entitlementSource => $_getN(7);
  @$pb.TagNumber(8)
  set entitlementSource(EpisodeEntitlementSource value) => $_setField(8, value);
  @$pb.TagNumber(8)
  $core.bool hasEntitlementSource() => $_has(7);
  @$pb.TagNumber(8)
  void clearEntitlementSource() => $_clearField(8);

  /// A blurred, downscaled rendition of each of the body's opening pages, in
  /// reading order: the first two, or fewer when the body is shorter. Set only
  /// when access is EPISODE_ACCESS_LOCKED or EPISODE_ACCESS_AGE_RESTRICTED, and
  /// empty otherwise, whatever the series' rating.
  ///
  /// The blur is the server's, applied before the image leaves it, so what a
  /// client holds is the rendition and never the page: a client draws it as it
  /// comes and adds no blur of its own. Without a preview_grant each image_url
  /// needs no token and is the same for every reader. width and height are the
  /// rendition's own, which keeps the page's aspect ratio and is far smaller
  /// than the page; file_size_bytes is 0, since the rendition is rendered on
  /// request and its size is not known until then.
  @$pb.TagNumber(9)
  $pb.PbList<$0.EpisodeImage> get previewImages => $_getList(8);

  /// The first published episode after this one in the same series, in the
  /// order previous_episode and next_episode follow, whose body is public at
  /// the moment of the read: price is 0, or a free window is open on it. It may
  /// be the same episode as next_episode. Unset when no later episode is free.
  @$pb.TagNumber(10)
  EpisodeNeighbor get nextFreeEpisode => $_getN(9);
  @$pb.TagNumber(10)
  set nextFreeEpisode(EpisodeNeighbor value) => $_setField(10, value);
  @$pb.TagNumber(10)
  $core.bool hasNextFreeEpisode() => $_has(9);
  @$pb.TagNumber(10)
  void clearNextFreeEpisode() => $_clearField(10);
  @$pb.TagNumber(10)
  EpisodeNeighbor ensureNextFreeEpisode() => $_ensure(9);

  /// Every locale the episode has a translation in that the tenant offers, in
  /// code order: the language alternates of the episode. It includes
  /// Episode.locale whenever the tenant offers that locale.
  @$pb.TagNumber(11)
  $pb.PbList<$core.String> get publishedLocales => $_getList(10);

  /// The body's opening pages that the episode opens to every reader as a
  /// preview: the first Episode.preview_page_count of them, in reading order,
  /// or fewer when the body is shorter. They are the pages themselves, in the
  /// shape `images` carries them, and a reader goes on to the purchase gate
  /// after the last of them. Set only when access is EPISODE_ACCESS_LOCKED and
  /// empty otherwise: an open body is all in `images`, and a reader the
  /// tenant's age rule stops is shown no page.
  ///
  /// Each image_url carries the media token a free body's pages carry, so it
  /// is the same for every reader on a series the age rule does not cover and
  /// the reader's own on one it does.
  @$pb.TagNumber(12)
  $pb.PbList<$0.EpisodeImage> get previewPages => $_getList(11);

  /// The amounts a reader may tip the episode's Authors, in the minor unit of
  /// the tenant's currency, in ascending order: one to six of them while the
  /// tenant takes tips, and empty while it does not. They are the tenant's,
  /// the same on every episode and for every reader, so a reader the episode
  /// credits, whom StartTipCheckout refuses, is answered them too; such a
  /// reader is told apart by GetMyEpisodeRatingResponse.reader_credited, since
  /// entitlement_source says so only of a priced episode. A tip is paid on the
  /// site through StartTipCheckout, and in an app that sells through the stores
  /// as the product `tip_` followed by the amount, through StartStoreTip.
  @$pb.TagNumber(13)
  $pb.PbList<$core.int> get tipAmounts => $_getList(12);

  /// RFC 3339 instant at which the reader stops being entitled to the episode,
  /// so a client that keeps the body for reading offline knows when to stop
  /// opening it: the end of a rental (MyPurchase.expires_at), of a wait-for-free
  /// or other access ticket, of a bundle's reading period, or of the period a
  /// subscription set to cancel was paid for. A reader holding several grants
  /// is entitled until the last of them ends, so it is empty when any of them
  /// has no end: a permanent purchase, a creator's credit, the staff grant, or a
  /// subscription that renews. Set only when access is EPISODE_ACCESS_ENTITLED,
  /// and empty otherwise; a free body's window is free_until.
  @$pb.TagNumber(14)
  $core.String get entitlementEndsAt => $_getSZ(13);
  @$pb.TagNumber(14)
  set entitlementEndsAt($core.String value) => $_setString(13, value);
  @$pb.TagNumber(14)
  $core.bool hasEntitlementEndsAt() => $_has(13);
  @$pb.TagNumber(14)
  void clearEntitlementEndsAt() => $_clearField(14);

  /// The whole body of an episode whose Episode.body_kind is
  /// EPISODE_BODY_KIND_TEXT. Unset when access is EPISODE_ACCESS_LOCKED or
  /// EPISODE_ACCESS_AGE_RESTRICTED, as `images` is empty, and on an episode made
  /// of pages.
  @$pb.TagNumber(15)
  $0.EpisodeText get text => $_getN(14);
  @$pb.TagNumber(15)
  set text($0.EpisodeText value) => $_setField(15, value);
  @$pb.TagNumber(15)
  $core.bool hasText() => $_has(14);
  @$pb.TagNumber(15)
  void clearText() => $_clearField(15);
  @$pb.TagNumber(15)
  $0.EpisodeText ensureText() => $_ensure(14);

  /// The opening of a text body the reader may not open, in place of `text`: at
  /// most 200 characters and at most a fifth of the body, readings included in
  /// both, so that a short one is not given away, cut inside a paragraph where
  /// that is where it ends.
  /// Unset when the body is too short to open any of it.
  ///
  /// Set only when access is EPISODE_ACCESS_LOCKED. An excerpt is readable,
  /// which preview_images are not, so a reader the tenant's age rule stops is
  /// answered none of it.
  @$pb.TagNumber(16)
  $0.EpisodeText get previewText => $_getN(15);
  @$pb.TagNumber(16)
  set previewText($0.EpisodeText value) => $_setField(16, value);
  @$pb.TagNumber(16)
  $core.bool hasPreviewText() => $_has(15);
  @$pb.TagNumber(16)
  void clearPreviewText() => $_clearField(16);
  @$pb.TagNumber(16)
  $0.EpisodeText ensurePreviewText() => $_ensure(15);

  /// As GetSeriesDetailResponse.previewed.
  @$pb.TagNumber(17)
  $core.bool get previewed => $_getBF(16);
  @$pb.TagNumber(17)
  set previewed($core.bool value) => $_setBool(16, value);
  @$pb.TagNumber(17)
  $core.bool hasPreviewed() => $_has(16);
  @$pb.TagNumber(17)
  void clearPreviewed() => $_clearField(17);
}

/// A creator that currently has at least one published series.
class PublishedCreator extends $pb.GeneratedMessage {
  factory PublishedCreator({
    $core.String? publicId,
    $core.String? name,
    $core.String? profileText,
    $core.String? iconImageUrl,
    $fixnum.Int64? iconImageFileSizeBytes,
    $core.String? iconImageUpdatedAt,
    $core.int? publishedSeriesCount,
    $core.String? id,
  }) {
    final result = PublishedCreator._();
    if (publicId != null) result.publicId = publicId;
    if (name != null) result.name = name;
    if (profileText != null) result.profileText = profileText;
    if (iconImageUrl != null) result.iconImageUrl = iconImageUrl;
    if (iconImageFileSizeBytes != null)
      result.iconImageFileSizeBytes = iconImageFileSizeBytes;
    if (iconImageUpdatedAt != null)
      result.iconImageUpdatedAt = iconImageUpdatedAt;
    if (publishedSeriesCount != null)
      result.publishedSeriesCount = publishedSeriesCount;
    if (id != null) result.id = id;
    return result;
  }

  PublishedCreator._();

  factory PublishedCreator.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedCreator()..mergeFromBuffer(data, registry);
  factory PublishedCreator.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedCreator()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedCreator',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedCreator.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'name')
    ..aOS(3, _omitFieldNames ? '' : 'profileText')
    ..aOS(4, _omitFieldNames ? '' : 'iconImageUrl')
    ..aInt64(5, _omitFieldNames ? '' : 'iconImageFileSizeBytes')
    ..aOS(6, _omitFieldNames ? '' : 'iconImageUpdatedAt')
    ..aI(7, _omitFieldNames ? '' : 'publishedSeriesCount')
    ..aOS(8, _omitFieldNames ? '' : 'id')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedCreator clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedCreator copyWith(void Function(PublishedCreator) updates) =>
      super.copyWith((message) => updates(message as PublishedCreator))
          as PublishedCreator;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PublishedCreator() / PublishedCreator.new instead')
  static PublishedCreator create() => PublishedCreator._();
  static $pb.GeneratedMessage $_createMessage() => PublishedCreator._();
  @$core.override
  PublishedCreator createEmptyInstance() => PublishedCreator._();
  @$core.pragma('dart2js:noInline')
  static PublishedCreator getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PublishedCreator>(
          PublishedCreator.$_createMessage);
  static PublishedCreator? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get name => $_getSZ(1);
  @$pb.TagNumber(2)
  set name($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasName() => $_has(1);
  @$pb.TagNumber(2)
  void clearName() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get profileText => $_getSZ(2);
  @$pb.TagNumber(3)
  set profileText($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasProfileText() => $_has(2);
  @$pb.TagNumber(3)
  void clearProfileText() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get iconImageUrl => $_getSZ(3);
  @$pb.TagNumber(4)
  set iconImageUrl($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasIconImageUrl() => $_has(3);
  @$pb.TagNumber(4)
  void clearIconImageUrl() => $_clearField(4);

  @$pb.TagNumber(5)
  $fixnum.Int64 get iconImageFileSizeBytes => $_getI64(4);
  @$pb.TagNumber(5)
  set iconImageFileSizeBytes($fixnum.Int64 value) => $_setInt64(4, value);
  @$pb.TagNumber(5)
  $core.bool hasIconImageFileSizeBytes() => $_has(4);
  @$pb.TagNumber(5)
  void clearIconImageFileSizeBytes() => $_clearField(5);

  @$pb.TagNumber(6)
  $core.String get iconImageUpdatedAt => $_getSZ(5);
  @$pb.TagNumber(6)
  set iconImageUpdatedAt($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasIconImageUpdatedAt() => $_has(5);
  @$pb.TagNumber(6)
  void clearIconImageUpdatedAt() => $_clearField(6);

  @$pb.TagNumber(7)
  $core.int get publishedSeriesCount => $_getIZ(6);
  @$pb.TagNumber(7)
  set publishedSeriesCount($core.int value) => $_setSignedInt32(6, value);
  @$pb.TagNumber(7)
  $core.bool hasPublishedSeriesCount() => $_has(6);
  @$pb.TagNumber(7)
  void clearPublishedSeriesCount() => $_clearField(7);

  @$pb.TagNumber(8)
  $core.String get id => $_getSZ(7);
  @$pb.TagNumber(8)
  set id($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasId() => $_has(7);
  @$pb.TagNumber(8)
  void clearId() => $_clearField(8);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Sorted by creator name, then id. There is no order field: name order is the
/// only list the storefront needs.
class ListPublishedCreatorsRequest extends $pb.GeneratedMessage {
  factory ListPublishedCreatorsRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
  }) {
    final result = ListPublishedCreatorsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    return result;
  }

  ListPublishedCreatorsRequest._();

  factory ListPublishedCreatorsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedCreatorsRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedCreatorsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedCreatorsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedCreatorsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedCreatorsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedCreatorsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedCreatorsRequest copyWith(
          void Function(ListPublishedCreatorsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedCreatorsRequest))
          as ListPublishedCreatorsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedCreatorsRequest() / ListPublishedCreatorsRequest.new instead')
  static ListPublishedCreatorsRequest create() =>
      ListPublishedCreatorsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedCreatorsRequest._();
  @$core.override
  ListPublishedCreatorsRequest createEmptyInstance() =>
      ListPublishedCreatorsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedCreatorsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedCreatorsRequest>(
          ListPublishedCreatorsRequest.$_createMessage);
  static ListPublishedCreatorsRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);
}

class ListPublishedCreatorsResponse extends $pb.GeneratedMessage {
  factory ListPublishedCreatorsResponse({
    $core.Iterable<PublishedCreator>? creators,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedCreatorsResponse._();
    if (creators != null) result.creators.addAll(creators);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedCreatorsResponse._();

  factory ListPublishedCreatorsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedCreatorsResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedCreatorsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedCreatorsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedCreatorsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedCreatorsResponse.$_createMessage)
    ..pPM<PublishedCreator>(1, _omitFieldNames ? '' : 'creators',
        subBuilder: PublishedCreator.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedCreatorsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedCreatorsResponse copyWith(
          void Function(ListPublishedCreatorsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedCreatorsResponse))
          as ListPublishedCreatorsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedCreatorsResponse() / ListPublishedCreatorsResponse.new instead')
  static ListPublishedCreatorsResponse create() =>
      ListPublishedCreatorsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedCreatorsResponse._();
  @$core.override
  ListPublishedCreatorsResponse createEmptyInstance() =>
      ListPublishedCreatorsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedCreatorsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedCreatorsResponse>(
          ListPublishedCreatorsResponse.$_createMessage);
  static ListPublishedCreatorsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedCreator> get creators => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination for the creator's published series. Field shape and token
/// rules: proto/README.md. Sorted by title, then id. There is no order field:
/// title order is the only series list the creator page needs.
class GetPublishedCreatorDetailRequest extends $pb.GeneratedMessage {
  factory GetPublishedCreatorDetailRequest({
    $0.TenantContext? tenant,
    $core.String? publicId,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = GetPublishedCreatorDetailRequest._();
    if (tenant != null) result.tenant = tenant;
    if (publicId != null) result.publicId = publicId;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  GetPublishedCreatorDetailRequest._();

  factory GetPublishedCreatorDetailRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedCreatorDetailRequest()..mergeFromBuffer(data, registry);
  factory GetPublishedCreatorDetailRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedCreatorDetailRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetPublishedCreatorDetailRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetPublishedCreatorDetailRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(6, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedCreatorDetailRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedCreatorDetailRequest copyWith(
          void Function(GetPublishedCreatorDetailRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetPublishedCreatorDetailRequest))
          as GetPublishedCreatorDetailRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetPublishedCreatorDetailRequest() / GetPublishedCreatorDetailRequest.new instead')
  static GetPublishedCreatorDetailRequest create() =>
      GetPublishedCreatorDetailRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetPublishedCreatorDetailRequest._();
  @$core.override
  GetPublishedCreatorDetailRequest createEmptyInstance() =>
      GetPublishedCreatorDetailRequest._();
  @$core.pragma('dart2js:noInline')
  static GetPublishedCreatorDetailRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetPublishedCreatorDetailRequest>(
          GetPublishedCreatorDetailRequest.$_createMessage);
  static GetPublishedCreatorDetailRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  /// Max series in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  /// The series are sorted by those titles, so a token carries the locale as
  /// well, and sending it in another locale is invalid_argument.
  @$pb.TagNumber(6)
  $core.String get locale => $_getSZ(5);
  @$pb.TagNumber(6)
  set locale($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasLocale() => $_has(5);
  @$pb.TagNumber(6)
  void clearLocale() => $_clearField(6);
}

class GetPublishedCreatorDetailResponse extends $pb.GeneratedMessage {
  factory GetPublishedCreatorDetailResponse({
    PublishedCreator? creator,
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = GetPublishedCreatorDetailResponse._();
    if (creator != null) result.creator = creator;
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  GetPublishedCreatorDetailResponse._();

  factory GetPublishedCreatorDetailResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedCreatorDetailResponse()..mergeFromBuffer(data, registry);
  factory GetPublishedCreatorDetailResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedCreatorDetailResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetPublishedCreatorDetailResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetPublishedCreatorDetailResponse.$_createMessage)
    ..aOM<PublishedCreator>(1, _omitFieldNames ? '' : 'creator',
        subBuilder: PublishedCreator.$_createMessage)
    ..pPM<$0.Series>(2, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(3, _omitFieldNames ? '' : 'previousToken')
    ..aOS(4, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedCreatorDetailResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedCreatorDetailResponse copyWith(
          void Function(GetPublishedCreatorDetailResponse) updates) =>
      super.copyWith((message) =>
              updates(message as GetPublishedCreatorDetailResponse))
          as GetPublishedCreatorDetailResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetPublishedCreatorDetailResponse() / GetPublishedCreatorDetailResponse.new instead')
  static GetPublishedCreatorDetailResponse create() =>
      GetPublishedCreatorDetailResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetPublishedCreatorDetailResponse._();
  @$core.override
  GetPublishedCreatorDetailResponse createEmptyInstance() =>
      GetPublishedCreatorDetailResponse._();
  @$core.pragma('dart2js:noInline')
  static GetPublishedCreatorDetailResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetPublishedCreatorDetailResponse>(
          GetPublishedCreatorDetailResponse.$_createMessage);
  static GetPublishedCreatorDetailResponse? _defaultInstance;

  @$pb.TagNumber(1)
  PublishedCreator get creator => $_getN(0);
  @$pb.TagNumber(1)
  set creator(PublishedCreator value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasCreator() => $_has(0);
  @$pb.TagNumber(1)
  void clearCreator() => $_clearField(1);
  @$pb.TagNumber(1)
  PublishedCreator ensureCreator() => $_ensure(0);

  /// One page of published series credited to this creator, title ascending.
  @$pb.TagNumber(2)
  $pb.PbList<$0.Series> get series => $_getList(1);

  /// Token for the previous series page. Empty on the first page.
  @$pb.TagNumber(3)
  $core.String get previousToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set previousToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPreviousToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearPreviousToken() => $_clearField(3);

  /// Token for the next series page. Empty on the last page.
  @$pb.TagNumber(4)
  $core.String get nextToken => $_getSZ(3);
  @$pb.TagNumber(4)
  set nextToken($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasNextToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearNextToken() => $_clearField(4);
}

/// A label that belongs to the requested tenant, plus how many of its series
/// are currently published on the calling surface. Labels have no unpublished
/// state of their own; a label with zero published series is still returned
/// by GetPublishedLabelDetail and ListPublishedLabels, so a shareable detail
/// URL stays valid after its last series is taken down. SearchPublishedLabels,
/// and ListPublishedLabels with has_published_series, answer only labels whose
/// count is above zero.
class PublishedLabel extends $pb.GeneratedMessage {
  factory PublishedLabel({
    $core.String? publicId,
    $core.String? name,
    $core.String? eyeCatchImageUpdatedAt,
    $core.Iterable<$0.SeriesEyeCatchVariant>? eyeCatchImageVariants,
    $core.int? publishedSeriesCount,
  }) {
    final result = PublishedLabel._();
    if (publicId != null) result.publicId = publicId;
    if (name != null) result.name = name;
    if (eyeCatchImageUpdatedAt != null)
      result.eyeCatchImageUpdatedAt = eyeCatchImageUpdatedAt;
    if (eyeCatchImageVariants != null)
      result.eyeCatchImageVariants.addAll(eyeCatchImageVariants);
    if (publishedSeriesCount != null)
      result.publishedSeriesCount = publishedSeriesCount;
    return result;
  }

  PublishedLabel._();

  factory PublishedLabel.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedLabel()..mergeFromBuffer(data, registry);
  factory PublishedLabel.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedLabel()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedLabel',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedLabel.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'name')
    ..aOS(3, _omitFieldNames ? '' : 'eyeCatchImageUpdatedAt')
    ..pPM<$0.SeriesEyeCatchVariant>(
        4, _omitFieldNames ? '' : 'eyeCatchImageVariants',
        subBuilder: $0.SeriesEyeCatchVariant.$_createMessage)
    ..aI(5, _omitFieldNames ? '' : 'publishedSeriesCount')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedLabel clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedLabel copyWith(void Function(PublishedLabel) updates) =>
      super.copyWith((message) => updates(message as PublishedLabel))
          as PublishedLabel;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PublishedLabel() / PublishedLabel.new instead')
  static PublishedLabel create() => PublishedLabel._();
  static $pb.GeneratedMessage $_createMessage() => PublishedLabel._();
  @$core.override
  PublishedLabel createEmptyInstance() => PublishedLabel._();
  @$core.pragma('dart2js:noInline')
  static PublishedLabel getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PublishedLabel>(
          PublishedLabel.$_createMessage);
  static PublishedLabel? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get name => $_getSZ(1);
  @$pb.TagNumber(2)
  set name($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasName() => $_has(1);
  @$pb.TagNumber(2)
  void clearName() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get eyeCatchImageUpdatedAt => $_getSZ(2);
  @$pb.TagNumber(3)
  set eyeCatchImageUpdatedAt($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasEyeCatchImageUpdatedAt() => $_has(2);
  @$pb.TagNumber(3)
  void clearEyeCatchImageUpdatedAt() => $_clearField(3);

  @$pb.TagNumber(4)
  $pb.PbList<$0.SeriesEyeCatchVariant> get eyeCatchImageVariants =>
      $_getList(3);

  @$pb.TagNumber(5)
  $core.int get publishedSeriesCount => $_getIZ(4);
  @$pb.TagNumber(5)
  set publishedSeriesCount($core.int value) => $_setSignedInt32(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPublishedSeriesCount() => $_has(4);
  @$pb.TagNumber(5)
  void clearPublishedSeriesCount() => $_clearField(5);
}

/// Cursor pagination for the label's published series. Field shape and token
/// rules: proto/README.md. Sorted by title, then id. There is no order field:
/// title order is the only series list the label page needs.
class GetPublishedLabelDetailRequest extends $pb.GeneratedMessage {
  factory GetPublishedLabelDetailRequest({
    $0.TenantContext? tenant,
    $core.String? publicId,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = GetPublishedLabelDetailRequest._();
    if (tenant != null) result.tenant = tenant;
    if (publicId != null) result.publicId = publicId;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  GetPublishedLabelDetailRequest._();

  factory GetPublishedLabelDetailRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedLabelDetailRequest()..mergeFromBuffer(data, registry);
  factory GetPublishedLabelDetailRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedLabelDetailRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetPublishedLabelDetailRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetPublishedLabelDetailRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(6, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedLabelDetailRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedLabelDetailRequest copyWith(
          void Function(GetPublishedLabelDetailRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetPublishedLabelDetailRequest))
          as GetPublishedLabelDetailRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetPublishedLabelDetailRequest() / GetPublishedLabelDetailRequest.new instead')
  static GetPublishedLabelDetailRequest create() =>
      GetPublishedLabelDetailRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetPublishedLabelDetailRequest._();
  @$core.override
  GetPublishedLabelDetailRequest createEmptyInstance() =>
      GetPublishedLabelDetailRequest._();
  @$core.pragma('dart2js:noInline')
  static GetPublishedLabelDetailRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetPublishedLabelDetailRequest>(
          GetPublishedLabelDetailRequest.$_createMessage);
  static GetPublishedLabelDetailRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  /// Max series in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  /// The series are sorted by those titles, so a token carries the locale as
  /// well, and sending it in another locale is invalid_argument.
  @$pb.TagNumber(6)
  $core.String get locale => $_getSZ(5);
  @$pb.TagNumber(6)
  set locale($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasLocale() => $_has(5);
  @$pb.TagNumber(6)
  void clearLocale() => $_clearField(6);
}

class GetPublishedLabelDetailResponse extends $pb.GeneratedMessage {
  factory GetPublishedLabelDetailResponse({
    PublishedLabel? label,
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = GetPublishedLabelDetailResponse._();
    if (label != null) result.label = label;
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  GetPublishedLabelDetailResponse._();

  factory GetPublishedLabelDetailResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedLabelDetailResponse()..mergeFromBuffer(data, registry);
  factory GetPublishedLabelDetailResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetPublishedLabelDetailResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetPublishedLabelDetailResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetPublishedLabelDetailResponse.$_createMessage)
    ..aOM<PublishedLabel>(1, _omitFieldNames ? '' : 'label',
        subBuilder: PublishedLabel.$_createMessage)
    ..pPM<$0.Series>(2, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(3, _omitFieldNames ? '' : 'previousToken')
    ..aOS(4, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedLabelDetailResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetPublishedLabelDetailResponse copyWith(
          void Function(GetPublishedLabelDetailResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetPublishedLabelDetailResponse))
          as GetPublishedLabelDetailResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetPublishedLabelDetailResponse() / GetPublishedLabelDetailResponse.new instead')
  static GetPublishedLabelDetailResponse create() =>
      GetPublishedLabelDetailResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetPublishedLabelDetailResponse._();
  @$core.override
  GetPublishedLabelDetailResponse createEmptyInstance() =>
      GetPublishedLabelDetailResponse._();
  @$core.pragma('dart2js:noInline')
  static GetPublishedLabelDetailResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetPublishedLabelDetailResponse>(
          GetPublishedLabelDetailResponse.$_createMessage);
  static GetPublishedLabelDetailResponse? _defaultInstance;

  @$pb.TagNumber(1)
  PublishedLabel get label => $_getN(0);
  @$pb.TagNumber(1)
  set label(PublishedLabel value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasLabel() => $_has(0);
  @$pb.TagNumber(1)
  void clearLabel() => $_clearField(1);
  @$pb.TagNumber(1)
  PublishedLabel ensureLabel() => $_ensure(0);

  /// One page of published series on this label, title ascending.
  @$pb.TagNumber(2)
  $pb.PbList<$0.Series> get series => $_getList(1);

  /// Token for the previous series page. Empty on the first page.
  @$pb.TagNumber(3)
  $core.String get previousToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set previousToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPreviousToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearPreviousToken() => $_clearField(3);

  /// Token for the next series page. Empty on the last page.
  @$pb.TagNumber(4)
  $core.String get nextToken => $_getSZ(3);
  @$pb.TagNumber(4)
  set nextToken($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasNextToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearNextToken() => $_clearField(4);
}

/// A genre the tenant curates, next to how many of its series are published
/// right now. The count is what a browse page puts beside the name; it is
/// counted per read rather than stored, so a series taken down stops counting
/// the moment it does.
class PublishedGenre extends $pb.GeneratedMessage {
  factory PublishedGenre({
    $core.String? publicId,
    $core.String? name,
    $core.String? slug,
    $core.int? publishedSeriesCount,
    $core.Iterable<PublishedGenreFeaturedSeries>? featuredSeries,
    $core.Iterable<$0.SeriesEyeCatchVariant>? eyeCatchImageVariants,
    $core.String? locale,
  }) {
    final result = PublishedGenre._();
    if (publicId != null) result.publicId = publicId;
    if (name != null) result.name = name;
    if (slug != null) result.slug = slug;
    if (publishedSeriesCount != null)
      result.publishedSeriesCount = publishedSeriesCount;
    if (featuredSeries != null) result.featuredSeries.addAll(featuredSeries);
    if (eyeCatchImageVariants != null)
      result.eyeCatchImageVariants.addAll(eyeCatchImageVariants);
    if (locale != null) result.locale = locale;
    return result;
  }

  PublishedGenre._();

  factory PublishedGenre.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedGenre()..mergeFromBuffer(data, registry);
  factory PublishedGenre.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedGenre()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedGenre',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedGenre.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'name')
    ..aOS(3, _omitFieldNames ? '' : 'slug')
    ..aI(4, _omitFieldNames ? '' : 'publishedSeriesCount')
    ..pPM<PublishedGenreFeaturedSeries>(
        5, _omitFieldNames ? '' : 'featuredSeries',
        subBuilder: PublishedGenreFeaturedSeries.$_createMessage)
    ..pPM<$0.SeriesEyeCatchVariant>(
        6, _omitFieldNames ? '' : 'eyeCatchImageVariants',
        subBuilder: $0.SeriesEyeCatchVariant.$_createMessage)
    ..aOS(7, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedGenre clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedGenre copyWith(void Function(PublishedGenre) updates) =>
      super.copyWith((message) => updates(message as PublishedGenre))
          as PublishedGenre;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PublishedGenre() / PublishedGenre.new instead')
  static PublishedGenre create() => PublishedGenre._();
  static $pb.GeneratedMessage $_createMessage() => PublishedGenre._();
  @$core.override
  PublishedGenre createEmptyInstance() => PublishedGenre._();
  @$core.pragma('dart2js:noInline')
  static PublishedGenre getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PublishedGenre>(
          PublishedGenre.$_createMessage);
  static PublishedGenre? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get name => $_getSZ(1);
  @$pb.TagNumber(2)
  set name($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasName() => $_has(1);
  @$pb.TagNumber(2)
  void clearName() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get slug => $_getSZ(2);
  @$pb.TagNumber(3)
  set slug($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasSlug() => $_has(2);
  @$pb.TagNumber(3)
  void clearSlug() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.int get publishedSeriesCount => $_getIZ(3);
  @$pb.TagNumber(4)
  set publishedSeriesCount($core.int value) => $_setSignedInt32(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPublishedSeriesCount() => $_has(3);
  @$pb.TagNumber(4)
  void clearPublishedSeriesCount() => $_clearField(4);

  /// Up to four series to draw the genre's tile from: the genre's weekly
  /// leaderboard first, in its order, then its newest published series. Each
  /// is published now and visible on the requested surface. Its age rating is
  /// included so a client can hide a rated cover until the reader confirms it.
  /// Empty when the genre has no such series.
  @$pb.TagNumber(5)
  $pb.PbList<PublishedGenreFeaturedSeries> get featuredSeries => $_getList(4);

  /// The eye-catch the console uploaded for the genre. Empty when it has none.
  @$pb.TagNumber(6)
  $pb.PbList<$0.SeriesEyeCatchVariant> get eyeCatchImageVariants =>
      $_getList(5);

  /// The locale of the translation `name` comes from, named the way
  /// Series.locale is.
  @$pb.TagNumber(7)
  $core.String get locale => $_getSZ(6);
  @$pb.TagNumber(7)
  set locale($core.String value) => $_setString(6, value);
  @$pb.TagNumber(7)
  $core.bool hasLocale() => $_has(6);
  @$pb.TagNumber(7)
  void clearLocale() => $_clearField(7);
}

/// A series on a genre's tile. The title is what a frame shows for a work with
/// no artwork.
class PublishedGenreFeaturedSeries extends $pb.GeneratedMessage {
  factory PublishedGenreFeaturedSeries({
    $core.String? publicId,
    $core.String? title,
    $core.Iterable<$0.SeriesEyeCatchVariant>? eyeCatchImageVariants,
    $core.String? locale,
    $0.SeriesAgeRating? ageRating,
  }) {
    final result = PublishedGenreFeaturedSeries._();
    if (publicId != null) result.publicId = publicId;
    if (title != null) result.title = title;
    if (eyeCatchImageVariants != null)
      result.eyeCatchImageVariants.addAll(eyeCatchImageVariants);
    if (locale != null) result.locale = locale;
    if (ageRating != null) result.ageRating = ageRating;
    return result;
  }

  PublishedGenreFeaturedSeries._();

  factory PublishedGenreFeaturedSeries.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedGenreFeaturedSeries()..mergeFromBuffer(data, registry);
  factory PublishedGenreFeaturedSeries.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedGenreFeaturedSeries()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedGenreFeaturedSeries',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedGenreFeaturedSeries.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'title')
    ..pPM<$0.SeriesEyeCatchVariant>(
        3, _omitFieldNames ? '' : 'eyeCatchImageVariants',
        subBuilder: $0.SeriesEyeCatchVariant.$_createMessage)
    ..aOS(4, _omitFieldNames ? '' : 'locale')
    ..aE<$0.SeriesAgeRating>(5, _omitFieldNames ? '' : 'ageRating',
        enumValues: $0.SeriesAgeRating.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedGenreFeaturedSeries clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedGenreFeaturedSeries copyWith(
          void Function(PublishedGenreFeaturedSeries) updates) =>
      super.copyWith(
              (message) => updates(message as PublishedGenreFeaturedSeries))
          as PublishedGenreFeaturedSeries;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use PublishedGenreFeaturedSeries() / PublishedGenreFeaturedSeries.new instead')
  static PublishedGenreFeaturedSeries create() =>
      PublishedGenreFeaturedSeries._();
  static $pb.GeneratedMessage $_createMessage() =>
      PublishedGenreFeaturedSeries._();
  @$core.override
  PublishedGenreFeaturedSeries createEmptyInstance() =>
      PublishedGenreFeaturedSeries._();
  @$core.pragma('dart2js:noInline')
  static PublishedGenreFeaturedSeries getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<PublishedGenreFeaturedSeries>(
          PublishedGenreFeaturedSeries.$_createMessage);
  static PublishedGenreFeaturedSeries? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get title => $_getSZ(1);
  @$pb.TagNumber(2)
  set title($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasTitle() => $_has(1);
  @$pb.TagNumber(2)
  void clearTitle() => $_clearField(2);

  @$pb.TagNumber(3)
  $pb.PbList<$0.SeriesEyeCatchVariant> get eyeCatchImageVariants =>
      $_getList(2);

  /// The locale of the translation `title` comes from, named the way
  /// Series.locale is.
  @$pb.TagNumber(4)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(4)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(4)
  void clearLocale() => $_clearField(4);

  /// The featured cover can be shown only after the reader confirms this rating.
  @$pb.TagNumber(5)
  $0.SeriesAgeRating get ageRating => $_getN(4);
  @$pb.TagNumber(5)
  set ageRating($0.SeriesAgeRating value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasAgeRating() => $_has(4);
  @$pb.TagNumber(5)
  void clearAgeRating() => $_clearField(5);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Sorted by the tenant's own genre order, then id. There is no order field:
/// the console decides where a genre sits, and a browse page that reordered
/// them would be showing a list the tenant did not arrange.
/// A genre no published series carries is still listed, for the reason a label
/// with no published series is: the URL of its page has to keep working after
/// its last series is taken down.
class ListPublishedGenresRequest extends $pb.GeneratedMessage {
  factory ListPublishedGenresRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
    $core.bool? includeAgeRatedFeaturedSeries,
  }) {
    final result = ListPublishedGenresRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    if (includeAgeRatedFeaturedSeries != null)
      result.includeAgeRatedFeaturedSeries = includeAgeRatedFeaturedSeries;
    return result;
  }

  ListPublishedGenresRequest._();

  factory ListPublishedGenresRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedGenresRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedGenresRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedGenresRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedGenresRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedGenresRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..aOB(6, _omitFieldNames ? '' : 'includeAgeRatedFeaturedSeries')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedGenresRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedGenresRequest copyWith(
          void Function(ListPublishedGenresRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedGenresRequest))
          as ListPublishedGenresRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedGenresRequest() / ListPublishedGenresRequest.new instead')
  static ListPublishedGenresRequest create() => ListPublishedGenresRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedGenresRequest._();
  @$core.override
  ListPublishedGenresRequest createEmptyInstance() =>
      ListPublishedGenresRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedGenresRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedGenresRequest>(
          ListPublishedGenresRequest.$_createMessage);
  static ListPublishedGenresRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every genre name and every series title in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);

  /// Include rated series in featured_series. Clients that send this must use
  /// each series' age rating when deciding whether to display its cover.
  @$pb.TagNumber(6)
  $core.bool get includeAgeRatedFeaturedSeries => $_getBF(5);
  @$pb.TagNumber(6)
  set includeAgeRatedFeaturedSeries($core.bool value) => $_setBool(5, value);
  @$pb.TagNumber(6)
  $core.bool hasIncludeAgeRatedFeaturedSeries() => $_has(5);
  @$pb.TagNumber(6)
  void clearIncludeAgeRatedFeaturedSeries() => $_clearField(6);
}

class ListPublishedGenresResponse extends $pb.GeneratedMessage {
  factory ListPublishedGenresResponse({
    $core.Iterable<PublishedGenre>? genres,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedGenresResponse._();
    if (genres != null) result.genres.addAll(genres);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedGenresResponse._();

  factory ListPublishedGenresResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedGenresResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedGenresResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedGenresResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedGenresResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedGenresResponse.$_createMessage)
    ..pPM<PublishedGenre>(1, _omitFieldNames ? '' : 'genres',
        subBuilder: PublishedGenre.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedGenresResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedGenresResponse copyWith(
          void Function(ListPublishedGenresResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListPublishedGenresResponse))
          as ListPublishedGenresResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedGenresResponse() / ListPublishedGenresResponse.new instead')
  static ListPublishedGenresResponse create() =>
      ListPublishedGenresResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedGenresResponse._();
  @$core.override
  ListPublishedGenresResponse createEmptyInstance() =>
      ListPublishedGenresResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedGenresResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedGenresResponse>(
          ListPublishedGenresResponse.$_createMessage);
  static ListPublishedGenresResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedGenre> get genres => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// A tag at least one published series carries, next to how many carry it. A
/// tag is addressed by slug, which is why it has no public ID of its own.
class PublishedTag extends $pb.GeneratedMessage {
  factory PublishedTag({
    $core.String? name,
    $core.String? slug,
    $core.int? publishedSeriesCount,
  }) {
    final result = PublishedTag._();
    if (name != null) result.name = name;
    if (slug != null) result.slug = slug;
    if (publishedSeriesCount != null)
      result.publishedSeriesCount = publishedSeriesCount;
    return result;
  }

  PublishedTag._();

  factory PublishedTag.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedTag()..mergeFromBuffer(data, registry);
  factory PublishedTag.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PublishedTag()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PublishedTag',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PublishedTag.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'name')
    ..aOS(2, _omitFieldNames ? '' : 'slug')
    ..aI(3, _omitFieldNames ? '' : 'publishedSeriesCount')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedTag clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PublishedTag copyWith(void Function(PublishedTag) updates) =>
      super.copyWith((message) => updates(message as PublishedTag))
          as PublishedTag;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PublishedTag() / PublishedTag.new instead')
  static PublishedTag create() => PublishedTag._();
  static $pb.GeneratedMessage $_createMessage() => PublishedTag._();
  @$core.override
  PublishedTag createEmptyInstance() => PublishedTag._();
  @$core.pragma('dart2js:noInline')
  static PublishedTag getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PublishedTag>(
          PublishedTag.$_createMessage);
  static PublishedTag? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get name => $_getSZ(0);
  @$pb.TagNumber(1)
  set name($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasName() => $_has(0);
  @$pb.TagNumber(1)
  void clearName() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get slug => $_getSZ(1);
  @$pb.TagNumber(2)
  set slug($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasSlug() => $_has(1);
  @$pb.TagNumber(2)
  void clearSlug() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.int get publishedSeriesCount => $_getIZ(2);
  @$pb.TagNumber(3)
  set publishedSeriesCount($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPublishedSeriesCount() => $_has(2);
  @$pb.TagNumber(3)
  void clearPublishedSeriesCount() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Sorted by how many published series carry the tag, most first, then by slug,
/// which is unique within the tenant and therefore breaks every tie. There is
/// no order field: a tag cloud has one order, the one that puts the tags a
/// storefront actually uses in front.
/// Unlike a genre, a tag nothing published carries is not listed: a tag exists
/// because a series carries it, so one no published series carries has no page
/// to keep working.
class ListPublishedTagsRequest extends $pb.GeneratedMessage {
  factory ListPublishedTagsRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
  }) {
    final result = ListPublishedTagsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    return result;
  }

  ListPublishedTagsRequest._();

  factory ListPublishedTagsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedTagsRequest()..mergeFromBuffer(data, registry);
  factory ListPublishedTagsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedTagsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedTagsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedTagsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedTagsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedTagsRequest copyWith(
          void Function(ListPublishedTagsRequest) updates) =>
      super.copyWith((message) => updates(message as ListPublishedTagsRequest))
          as ListPublishedTagsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedTagsRequest() / ListPublishedTagsRequest.new instead')
  static ListPublishedTagsRequest create() => ListPublishedTagsRequest._();
  static $pb.GeneratedMessage $_createMessage() => ListPublishedTagsRequest._();
  @$core.override
  ListPublishedTagsRequest createEmptyInstance() =>
      ListPublishedTagsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedTagsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedTagsRequest>(
          ListPublishedTagsRequest.$_createMessage);
  static ListPublishedTagsRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);
}

class ListPublishedTagsResponse extends $pb.GeneratedMessage {
  factory ListPublishedTagsResponse({
    $core.Iterable<PublishedTag>? tags,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListPublishedTagsResponse._();
    if (tags != null) result.tags.addAll(tags);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListPublishedTagsResponse._();

  factory ListPublishedTagsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedTagsResponse()..mergeFromBuffer(data, registry);
  factory ListPublishedTagsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListPublishedTagsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListPublishedTagsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListPublishedTagsResponse.$_createMessage)
    ..pPM<PublishedTag>(1, _omitFieldNames ? '' : 'tags',
        subBuilder: PublishedTag.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedTagsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListPublishedTagsResponse copyWith(
          void Function(ListPublishedTagsResponse) updates) =>
      super.copyWith((message) => updates(message as ListPublishedTagsResponse))
          as ListPublishedTagsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListPublishedTagsResponse() / ListPublishedTagsResponse.new instead')
  static ListPublishedTagsResponse create() => ListPublishedTagsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListPublishedTagsResponse._();
  @$core.override
  ListPublishedTagsResponse createEmptyInstance() =>
      ListPublishedTagsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListPublishedTagsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListPublishedTagsResponse>(
          ListPublishedTagsResponse.$_createMessage);
  static ListPublishedTagsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedTag> get tags => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Matches published series whose title or synopsis, or the name of a creator
/// they credit, contains `query` (case-insensitive substring), narrowed and
/// sorted the way ListPublishedSeries narrows and sorts the catalogue.
/// The token carries the Unicode-lowercased query it was built for; that same
/// string is the ILIKE pattern. Sending the token with a query that lowers to
/// a different string is invalid_argument. ASCII case changes of the same
/// query are the same search. Changing to a different query restarts at page 1.
/// The token carries the order, the filters, and the locale as well, under
/// the rule ListPublishedSeriesRequest states for the order and the filters:
/// sending it with a different order, filter, or locale is invalid_argument,
/// and changing any of them restarts at page 1.
/// The query is matched against the title and the synopsis a reader in
/// `locale` is shown: those of the translation in it, else the tenant's
/// default locale's, else the oldest one's. A creator's name is the same
/// in every locale. Only the series' own credits are matched, not those of its
/// episodes.
class SearchPublishedSeriesRequest extends $pb.GeneratedMessage {
  factory SearchPublishedSeriesRequest({
    $0.TenantContext? tenant,
    $core.String? query,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    SeriesOrder? order,
    $core.bool? hasFreeEpisodes,
    $core.String? genrePublicId,
    $core.String? tagSlug,
    $0.SeriesStatus? status,
    $core.int? weekday,
    $core.String? locale,
  }) {
    final result = SearchPublishedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (query != null) result.query = query;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (order != null) result.order = order;
    if (hasFreeEpisodes != null) result.hasFreeEpisodes = hasFreeEpisodes;
    if (genrePublicId != null) result.genrePublicId = genrePublicId;
    if (tagSlug != null) result.tagSlug = tagSlug;
    if (status != null) result.status = status;
    if (weekday != null) result.weekday = weekday;
    if (locale != null) result.locale = locale;
    return result;
  }

  SearchPublishedSeriesRequest._();

  factory SearchPublishedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedSeriesRequest()..mergeFromBuffer(data, registry);
  factory SearchPublishedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'query')
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aE<SeriesOrder>(6, _omitFieldNames ? '' : 'order',
        enumValues: SeriesOrder.values)
    ..aOB(7, _omitFieldNames ? '' : 'hasFreeEpisodes')
    ..aOS(8, _omitFieldNames ? '' : 'genrePublicId')
    ..aOS(9, _omitFieldNames ? '' : 'tagSlug')
    ..aE<$0.SeriesStatus>(10, _omitFieldNames ? '' : 'status',
        enumValues: $0.SeriesStatus.values)
    ..aI(11, _omitFieldNames ? '' : 'weekday')
    ..aOS(12, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedSeriesRequest copyWith(
          void Function(SearchPublishedSeriesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedSeriesRequest))
          as SearchPublishedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedSeriesRequest() / SearchPublishedSeriesRequest.new instead')
  static SearchPublishedSeriesRequest create() =>
      SearchPublishedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedSeriesRequest._();
  @$core.override
  SearchPublishedSeriesRequest createEmptyInstance() =>
      SearchPublishedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedSeriesRequest>(
          SearchPublishedSeriesRequest.$_createMessage);
  static SearchPublishedSeriesRequest? _defaultInstance;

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

  /// Trimmed keyword. Empty after trim is invalid_argument. Max 100 runes.
  /// Not restricted to ASCII; Japanese titles are the expected input.
  @$pb.TagNumber(2)
  $core.String get query => $_getSZ(1);
  @$pb.TagNumber(2)
  set query($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasQuery() => $_has(1);
  @$pb.TagNumber(2)
  void clearQuery() => $_clearField(2);

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// Sort order. Unspecified is the search's own order rather than the newest
  /// first a list falls back to: by relevance on a search backend that ranks
  /// its hits, and by title, then id, on one that does not. Every other value
  /// sorts the hits exactly as it sorts ListPublishedSeries.
  @$pb.TagNumber(6)
  SeriesOrder get order => $_getN(5);
  @$pb.TagNumber(6)
  set order(SeriesOrder value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasOrder() => $_has(5);
  @$pb.TagNumber(6)
  void clearOrder() => $_clearField(6);

  /// Keep only the series a reader can start without paying, as
  /// ListPublishedSeriesRequest.has_free_episodes does.
  @$pb.TagNumber(7)
  $core.bool get hasFreeEpisodes => $_getBF(6);
  @$pb.TagNumber(7)
  set hasFreeEpisodes($core.bool value) => $_setBool(6, value);
  @$pb.TagNumber(7)
  $core.bool hasHasFreeEpisodes() => $_has(6);
  @$pb.TagNumber(7)
  void clearHasFreeEpisodes() => $_clearField(7);

  /// Keep only the series carrying this genre, as
  /// ListPublishedSeriesRequest.genre_public_id does. A public ID naming no
  /// genre of the tenant is not_found.
  @$pb.TagNumber(8)
  $core.String get genrePublicId => $_getSZ(7);
  @$pb.TagNumber(8)
  set genrePublicId($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasGenrePublicId() => $_has(7);
  @$pb.TagNumber(8)
  void clearGenrePublicId() => $_clearField(8);

  /// Keep only the series carrying this tag, as
  /// ListPublishedSeriesRequest.tag_slug does. A slug naming no tag of the
  /// tenant is not_found.
  @$pb.TagNumber(9)
  $core.String get tagSlug => $_getSZ(8);
  @$pb.TagNumber(9)
  set tagSlug($core.String value) => $_setString(8, value);
  @$pb.TagNumber(9)
  $core.bool hasTagSlug() => $_has(8);
  @$pb.TagNumber(9)
  void clearTagSlug() => $_clearField(9);

  /// Keep only the series in this serialization state, as
  /// ListPublishedSeriesRequest.status does; unspecified applies no filter.
  @$pb.TagNumber(10)
  $0.SeriesStatus get status => $_getN(9);
  @$pb.TagNumber(10)
  set status($0.SeriesStatus value) => $_setField(10, value);
  @$pb.TagNumber(10)
  $core.bool hasStatus() => $_has(9);
  @$pb.TagNumber(10)
  void clearStatus() => $_clearField(10);

  /// Keep only the series expecting an episode on this weekday, as
  /// ListPublishedSeriesRequest.weekday does: 0 is Sunday, and a weekday
  /// outside 0 to 6 is invalid_argument.
  @$pb.TagNumber(11)
  $core.int get weekday => $_getIZ(10);
  @$pb.TagNumber(11)
  set weekday($core.int value) => $_setSignedInt32(10, value);
  @$pb.TagNumber(11)
  $core.bool hasWeekday() => $_has(10);
  @$pb.TagNumber(11)
  void clearWeekday() => $_clearField(11);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(12)
  $core.String get locale => $_getSZ(11);
  @$pb.TagNumber(12)
  set locale($core.String value) => $_setString(11, value);
  @$pb.TagNumber(12)
  $core.bool hasLocale() => $_has(11);
  @$pb.TagNumber(12)
  void clearLocale() => $_clearField(12);
}

class SearchPublishedSeriesResponse extends $pb.GeneratedMessage {
  factory SearchPublishedSeriesResponse({
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = SearchPublishedSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  SearchPublishedSeriesResponse._();

  factory SearchPublishedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedSeriesResponse()..mergeFromBuffer(data, registry);
  factory SearchPublishedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedSeriesResponse.$_createMessage)
    ..pPM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedSeriesResponse copyWith(
          void Function(SearchPublishedSeriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedSeriesResponse))
          as SearchPublishedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedSeriesResponse() / SearchPublishedSeriesResponse.new instead')
  static SearchPublishedSeriesResponse create() =>
      SearchPublishedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedSeriesResponse._();
  @$core.override
  SearchPublishedSeriesResponse createEmptyInstance() =>
      SearchPublishedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedSeriesResponse>(
          SearchPublishedSeriesResponse.$_createMessage);
  static SearchPublishedSeriesResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<$0.Series> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Matches creators whose name contains `query` (case-insensitive substring)
/// and who hold at least one currently published series, the same population
/// ListPublishedCreators shows. Sorted by name, then id. There is no order
/// field: name order is the only creator list the storefront needs.
/// Only the name is matched. A biography mentioning another creator answers a
/// name search with someone the reader did not ask for.
/// The token carries the Unicode-lowercased query it was built for, exactly as
/// SearchPublishedSeries does; sending it with a query that lowers to a
/// different string is invalid_argument.
class SearchPublishedCreatorsRequest extends $pb.GeneratedMessage {
  factory SearchPublishedCreatorsRequest({
    $0.TenantContext? tenant,
    $core.String? query,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
  }) {
    final result = SearchPublishedCreatorsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (query != null) result.query = query;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    return result;
  }

  SearchPublishedCreatorsRequest._();

  factory SearchPublishedCreatorsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedCreatorsRequest()..mergeFromBuffer(data, registry);
  factory SearchPublishedCreatorsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedCreatorsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedCreatorsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedCreatorsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'query')
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedCreatorsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedCreatorsRequest copyWith(
          void Function(SearchPublishedCreatorsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedCreatorsRequest))
          as SearchPublishedCreatorsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedCreatorsRequest() / SearchPublishedCreatorsRequest.new instead')
  static SearchPublishedCreatorsRequest create() =>
      SearchPublishedCreatorsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedCreatorsRequest._();
  @$core.override
  SearchPublishedCreatorsRequest createEmptyInstance() =>
      SearchPublishedCreatorsRequest._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedCreatorsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedCreatorsRequest>(
          SearchPublishedCreatorsRequest.$_createMessage);
  static SearchPublishedCreatorsRequest? _defaultInstance;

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

  /// Trimmed keyword. Empty after trim is invalid_argument. Max 100 runes.
  /// Not restricted to ASCII; Japanese names are the expected input.
  @$pb.TagNumber(2)
  $core.String get query => $_getSZ(1);
  @$pb.TagNumber(2)
  set query($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasQuery() => $_has(1);
  @$pb.TagNumber(2)
  void clearQuery() => $_clearField(2);

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);
}

class SearchPublishedCreatorsResponse extends $pb.GeneratedMessage {
  factory SearchPublishedCreatorsResponse({
    $core.Iterable<PublishedCreator>? creators,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = SearchPublishedCreatorsResponse._();
    if (creators != null) result.creators.addAll(creators);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  SearchPublishedCreatorsResponse._();

  factory SearchPublishedCreatorsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedCreatorsResponse()..mergeFromBuffer(data, registry);
  factory SearchPublishedCreatorsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedCreatorsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedCreatorsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedCreatorsResponse.$_createMessage)
    ..pPM<PublishedCreator>(1, _omitFieldNames ? '' : 'creators',
        subBuilder: PublishedCreator.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedCreatorsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedCreatorsResponse copyWith(
          void Function(SearchPublishedCreatorsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedCreatorsResponse))
          as SearchPublishedCreatorsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedCreatorsResponse() / SearchPublishedCreatorsResponse.new instead')
  static SearchPublishedCreatorsResponse create() =>
      SearchPublishedCreatorsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedCreatorsResponse._();
  @$core.override
  SearchPublishedCreatorsResponse createEmptyInstance() =>
      SearchPublishedCreatorsResponse._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedCreatorsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedCreatorsResponse>(
          SearchPublishedCreatorsResponse.$_createMessage);
  static SearchPublishedCreatorsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedCreator> get creators => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Matches labels whose name contains `query` (case-insensitive substring) and
/// that hold at least one currently published series. Sorted by name, then id.
/// There is no order field: name order is the only label search the storefront
/// needs.
/// The published-series requirement is what separates this from
/// GetPublishedLabelDetail, which keeps answering for a label whose last series
/// was taken down so a shared URL stays valid. Nothing links to a search hit
/// that has nothing behind it.
/// The token carries the Unicode-lowercased query it was built for, exactly as
/// SearchPublishedSeries does; sending it with a query that lowers to a
/// different string is invalid_argument.
class SearchPublishedLabelsRequest extends $pb.GeneratedMessage {
  factory SearchPublishedLabelsRequest({
    $0.TenantContext? tenant,
    $core.String? query,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
  }) {
    final result = SearchPublishedLabelsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (query != null) result.query = query;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    return result;
  }

  SearchPublishedLabelsRequest._();

  factory SearchPublishedLabelsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedLabelsRequest()..mergeFromBuffer(data, registry);
  factory SearchPublishedLabelsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedLabelsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedLabelsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedLabelsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'query')
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedLabelsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedLabelsRequest copyWith(
          void Function(SearchPublishedLabelsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedLabelsRequest))
          as SearchPublishedLabelsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedLabelsRequest() / SearchPublishedLabelsRequest.new instead')
  static SearchPublishedLabelsRequest create() =>
      SearchPublishedLabelsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedLabelsRequest._();
  @$core.override
  SearchPublishedLabelsRequest createEmptyInstance() =>
      SearchPublishedLabelsRequest._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedLabelsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedLabelsRequest>(
          SearchPublishedLabelsRequest.$_createMessage);
  static SearchPublishedLabelsRequest? _defaultInstance;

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

  /// Trimmed keyword. Empty after trim is invalid_argument. Max 100 runes.
  /// Not restricted to ASCII; Japanese names are the expected input.
  @$pb.TagNumber(2)
  $core.String get query => $_getSZ(1);
  @$pb.TagNumber(2)
  set query($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasQuery() => $_has(1);
  @$pb.TagNumber(2)
  void clearQuery() => $_clearField(2);

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);
}

class SearchPublishedLabelsResponse extends $pb.GeneratedMessage {
  factory SearchPublishedLabelsResponse({
    $core.Iterable<PublishedLabel>? labels,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = SearchPublishedLabelsResponse._();
    if (labels != null) result.labels.addAll(labels);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  SearchPublishedLabelsResponse._();

  factory SearchPublishedLabelsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedLabelsResponse()..mergeFromBuffer(data, registry);
  factory SearchPublishedLabelsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SearchPublishedLabelsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SearchPublishedLabelsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SearchPublishedLabelsResponse.$_createMessage)
    ..pPM<PublishedLabel>(1, _omitFieldNames ? '' : 'labels',
        subBuilder: PublishedLabel.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedLabelsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SearchPublishedLabelsResponse copyWith(
          void Function(SearchPublishedLabelsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as SearchPublishedLabelsResponse))
          as SearchPublishedLabelsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SearchPublishedLabelsResponse() / SearchPublishedLabelsResponse.new instead')
  static SearchPublishedLabelsResponse create() =>
      SearchPublishedLabelsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      SearchPublishedLabelsResponse._();
  @$core.override
  SearchPublishedLabelsResponse createEmptyInstance() =>
      SearchPublishedLabelsResponse._();
  @$core.pragma('dart2js:noInline')
  static SearchPublishedLabelsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SearchPublishedLabelsResponse>(
          SearchPublishedLabelsResponse.$_createMessage);
  static SearchPublishedLabelsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<PublishedLabel> get labels => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: the recommendation order is the one this RPC exists
/// to produce.
class ListRecommendedSeriesRequest extends $pb.GeneratedMessage {
  factory ListRecommendedSeriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListRecommendedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListRecommendedSeriesRequest._();

  factory ListRecommendedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRecommendedSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListRecommendedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRecommendedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRecommendedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRecommendedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRecommendedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRecommendedSeriesRequest copyWith(
          void Function(ListRecommendedSeriesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListRecommendedSeriesRequest))
          as ListRecommendedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRecommendedSeriesRequest() / ListRecommendedSeriesRequest.new instead')
  static ListRecommendedSeriesRequest create() =>
      ListRecommendedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListRecommendedSeriesRequest._();
  @$core.override
  ListRecommendedSeriesRequest createEmptyInstance() =>
      ListRecommendedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListRecommendedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRecommendedSeriesRequest>(
          ListRecommendedSeriesRequest.$_createMessage);
  static ListRecommendedSeriesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListRecommendedSeriesResponse extends $pb.GeneratedMessage {
  factory ListRecommendedSeriesResponse({
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
    RecommendationSource? source,
  }) {
    final result = ListRecommendedSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    if (source != null) result.source = source;
    return result;
  }

  ListRecommendedSeriesResponse._();

  factory ListRecommendedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRecommendedSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListRecommendedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRecommendedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRecommendedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRecommendedSeriesResponse.$_createMessage)
    ..pPM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..aE<RecommendationSource>(4, _omitFieldNames ? '' : 'source',
        enumValues: RecommendationSource.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRecommendedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRecommendedSeriesResponse copyWith(
          void Function(ListRecommendedSeriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListRecommendedSeriesResponse))
          as ListRecommendedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRecommendedSeriesResponse() / ListRecommendedSeriesResponse.new instead')
  static ListRecommendedSeriesResponse create() =>
      ListRecommendedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListRecommendedSeriesResponse._();
  @$core.override
  ListRecommendedSeriesResponse createEmptyInstance() =>
      ListRecommendedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListRecommendedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRecommendedSeriesResponse>(
          ListRecommendedSeriesResponse.$_createMessage);
  static ListRecommendedSeriesResponse? _defaultInstance;

  /// Ranked series first, in ranking order, then every other published series
  /// newest first.
  @$pb.TagNumber(1)
  $pb.PbList<$0.Series> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);

  @$pb.TagNumber(4)
  RecommendationSource get source => $_getN(3);
  @$pb.TagNumber(4)
  set source(RecommendationSource value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSource() => $_has(3);
  @$pb.TagNumber(4)
  void clearSource() => $_clearField(4);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: the recommendation order is the one this RPC exists
/// to produce. The token carries which of the two orders it was built in — the
/// reader's own, or the tenant-wide one a reader without features gets — and a
/// token from the other one is invalid_argument. That happens when the daily
/// batch writes or drops the reader's features between two pages, and the
/// client starts again at the first page.
class ListMyRecommendedSeriesRequest extends $pb.GeneratedMessage {
  factory ListMyRecommendedSeriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyRecommendedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyRecommendedSeriesRequest._();

  factory ListMyRecommendedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecommendedSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListMyRecommendedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecommendedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyRecommendedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyRecommendedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecommendedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecommendedSeriesRequest copyWith(
          void Function(ListMyRecommendedSeriesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyRecommendedSeriesRequest))
          as ListMyRecommendedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyRecommendedSeriesRequest() / ListMyRecommendedSeriesRequest.new instead')
  static ListMyRecommendedSeriesRequest create() =>
      ListMyRecommendedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyRecommendedSeriesRequest._();
  @$core.override
  ListMyRecommendedSeriesRequest createEmptyInstance() =>
      ListMyRecommendedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyRecommendedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyRecommendedSeriesRequest>(
          ListMyRecommendedSeriesRequest.$_createMessage);
  static ListMyRecommendedSeriesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyRecommendedSeriesResponse extends $pb.GeneratedMessage {
  factory ListMyRecommendedSeriesResponse({
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
    RecommendationSource? source,
  }) {
    final result = ListMyRecommendedSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    if (source != null) result.source = source;
    return result;
  }

  ListMyRecommendedSeriesResponse._();

  factory ListMyRecommendedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecommendedSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListMyRecommendedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecommendedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyRecommendedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyRecommendedSeriesResponse.$_createMessage)
    ..pPM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..aE<RecommendationSource>(4, _omitFieldNames ? '' : 'source',
        enumValues: RecommendationSource.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecommendedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecommendedSeriesResponse copyWith(
          void Function(ListMyRecommendedSeriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyRecommendedSeriesResponse))
          as ListMyRecommendedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyRecommendedSeriesResponse() / ListMyRecommendedSeriesResponse.new instead')
  static ListMyRecommendedSeriesResponse create() =>
      ListMyRecommendedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyRecommendedSeriesResponse._();
  @$core.override
  ListMyRecommendedSeriesResponse createEmptyInstance() =>
      ListMyRecommendedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyRecommendedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyRecommendedSeriesResponse>(
          ListMyRecommendedSeriesResponse.$_createMessage);
  static ListMyRecommendedSeriesResponse? _defaultInstance;

  /// Every published series, in the order ListMyRecommendedSeries describes.
  @$pb.TagNumber(1)
  $pb.PbList<$0.Series> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);

  /// READER_FEATURES when the reader's own features ordered the list, and
  /// otherwise whatever ListRecommendedSeries answers for the tenant.
  @$pb.TagNumber(4)
  RecommendationSource get source => $_getN(3);
  @$pb.TagNumber(4)
  set source(RecommendationSource value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSource() => $_has(3);
  @$pb.TagNumber(4)
  void clearSource() => $_clearField(4);
}

/// One series at the position a ranking snapshot gave it.
class RankedSeries extends $pb.GeneratedMessage {
  factory RankedSeries({
    $core.int? rank,
    $0.Series? series,
    $core.int? previousRank,
  }) {
    final result = RankedSeries._();
    if (rank != null) result.rank = rank;
    if (series != null) result.series = series;
    if (previousRank != null) result.previousRank = previousRank;
    return result;
  }

  RankedSeries._();

  factory RankedSeries.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RankedSeries()..mergeFromBuffer(data, registry);
  factory RankedSeries.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RankedSeries()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RankedSeries',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RankedSeries.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'rank')
    ..aOM<$0.Series>(2, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aI(3, _omitFieldNames ? '' : 'previousRank')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RankedSeries clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RankedSeries copyWith(void Function(RankedSeries) updates) =>
      super.copyWith((message) => updates(message as RankedSeries))
          as RankedSeries;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use RankedSeries() / RankedSeries.new instead')
  static RankedSeries create() => RankedSeries._();
  static $pb.GeneratedMessage $_createMessage() => RankedSeries._();
  @$core.override
  RankedSeries createEmptyInstance() => RankedSeries._();
  @$core.pragma('dart2js:noInline')
  static RankedSeries getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<RankedSeries>(
          RankedSeries.$_createMessage);
  static RankedSeries? _defaultInstance;

  /// The position in the snapshot, counting from 1. Positions are the
  /// snapshot's own, so they stay put when a series between them is
  /// unpublished: a page can run 1, 2, 4.
  @$pb.TagNumber(1)
  $core.int get rank => $_getIZ(0);
  @$pb.TagNumber(1)
  set rank($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasRank() => $_has(0);
  @$pb.TagNumber(1)
  void clearRank() => $_clearField(1);

  @$pb.TagNumber(2)
  $0.Series get series => $_getN(1);
  @$pb.TagNumber(2)
  set series($0.Series value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasSeries() => $_has(1);
  @$pb.TagNumber(2)
  void clearSeries() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Series ensureSeries() => $_ensure(1);

  /// The position this series held in the snapshot before the current one, for
  /// an up / down marker. Absent when there is no earlier snapshot, or when
  /// that snapshot did not rank this series — a new entry has no movement to
  /// draw, which is not the same as having moved from position 0.
  @$pb.TagNumber(3)
  $core.int get previousRank => $_getIZ(2);
  @$pb.TagNumber(3)
  set previousRank($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPreviousRank() => $_has(2);
  @$pb.TagNumber(3)
  void clearPreviousRank() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: a ranking has one order, the one it was computed
/// in. The token carries the period, the age rating, and the genre it was
/// built for, because the same position names a different series in another
/// ranking; sending it with a different period, rating, or genre — a genre's
/// token with none, or the tenant-wide token with a genre, included — is
/// invalid_argument.
/// It also pins the snapshot the first page came from, so the rest of a
/// traversal keeps the positions of one ranking even when the batch writes a
/// new one in between. A token whose snapshot has since been dropped by the
/// retention purge is invalid_argument: the page it names no longer exists, and
/// the client starts again at the first page of the current ranking.
class ListRankedSeriesRequest extends $pb.GeneratedMessage {
  factory ListRankedSeriesRequest({
    $0.TenantContext? tenant,
    RankingPeriod? period,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $0.SeriesAgeRating? ageRating,
    $core.String? genrePublicId,
    $core.String? locale,
    $core.bool? publicCatalogVisibility,
  }) {
    final result = ListRankedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (period != null) result.period = period;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (ageRating != null) result.ageRating = ageRating;
    if (genrePublicId != null) result.genrePublicId = genrePublicId;
    if (locale != null) result.locale = locale;
    if (publicCatalogVisibility != null)
      result.publicCatalogVisibility = publicCatalogVisibility;
    return result;
  }

  ListRankedSeriesRequest._();

  factory ListRankedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRankedSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListRankedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRankedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRankedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRankedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<RankingPeriod>(2, _omitFieldNames ? '' : 'period',
        enumValues: RankingPeriod.values)
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aE<$0.SeriesAgeRating>(6, _omitFieldNames ? '' : 'ageRating',
        enumValues: $0.SeriesAgeRating.values)
    ..aOS(7, _omitFieldNames ? '' : 'genrePublicId')
    ..aOS(8, _omitFieldNames ? '' : 'locale')
    ..aOB(9, _omitFieldNames ? '' : 'publicCatalogVisibility')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRankedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRankedSeriesRequest copyWith(
          void Function(ListRankedSeriesRequest) updates) =>
      super.copyWith((message) => updates(message as ListRankedSeriesRequest))
          as ListRankedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRankedSeriesRequest() / ListRankedSeriesRequest.new instead')
  static ListRankedSeriesRequest create() => ListRankedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() => ListRankedSeriesRequest._();
  @$core.override
  ListRankedSeriesRequest createEmptyInstance() => ListRankedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListRankedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRankedSeriesRequest>(
          ListRankedSeriesRequest.$_createMessage);
  static ListRankedSeriesRequest? _defaultInstance;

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

  /// Which period to rank. Unspecified is the daily ranking.
  @$pb.TagNumber(2)
  RankingPeriod get period => $_getN(1);
  @$pb.TagNumber(2)
  set period(RankingPeriod value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasPeriod() => $_has(1);
  @$pb.TagNumber(2)
  void clearPeriod() => $_clearField(2);

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(2);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(2);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(3);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(3);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(4);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(4);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// Which age rating to rank. Each rating is a leaderboard of its own, and
  /// unspecified is the all-ages one. A series with no rating is ranked as
  /// all-ages.
  @$pb.TagNumber(6)
  $0.SeriesAgeRating get ageRating => $_getN(5);
  @$pb.TagNumber(6)
  set ageRating($0.SeriesAgeRating value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasAgeRating() => $_has(5);
  @$pb.TagNumber(6)
  void clearAgeRating() => $_clearField(6);

  /// Rank only this genre's series, named by the public ID ListPublishedGenres
  /// reports. Each genre is a leaderboard of its own, so a position and its
  /// previous_rank are both counted within the genre: a series can climb in its
  /// genre without moving in the tenant-wide ranking. Empty is the tenant-wide
  /// ranking. A public ID naming no genre of the tenant is not_found, for the
  /// reason ListPublishedSeriesRequest.genre_public_id is.
  ///
  /// A genre's ranking is the all-ages leaderboard for that genre, so naming a
  /// genre together with any other age_rating is invalid_argument rather than
  /// an empty chart that would read as a genre nobody has engaged with.
  @$pb.TagNumber(7)
  $core.String get genrePublicId => $_getSZ(6);
  @$pb.TagNumber(7)
  set genrePublicId($core.String value) => $_setString(6, value);
  @$pb.TagNumber(7)
  $core.bool hasGenrePublicId() => $_has(6);
  @$pb.TagNumber(7)
  void clearGenrePublicId() => $_clearField(7);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(8)
  $core.String get locale => $_getSZ(7);
  @$pb.TagNumber(8)
  set locale($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasLocale() => $_has(7);
  @$pb.TagNumber(8)
  void clearLocale() => $_clearField(8);

  /// Apply the same public visibility as search and recommendations to the
  /// chart's series metadata. When false, a rating covered by the tenant's
  /// age verification rule still requires a reader who clears that rule.
  @$pb.TagNumber(9)
  $core.bool get publicCatalogVisibility => $_getBF(8);
  @$pb.TagNumber(9)
  set publicCatalogVisibility($core.bool value) => $_setBool(8, value);
  @$pb.TagNumber(9)
  $core.bool hasPublicCatalogVisibility() => $_has(8);
  @$pb.TagNumber(9)
  void clearPublicCatalogVisibility() => $_clearField(9);
}

class ListRankedSeriesResponse extends $pb.GeneratedMessage {
  factory ListRankedSeriesResponse({
    $core.Iterable<RankedSeries>? rankedSeries,
    $core.String? previousToken,
    $core.String? nextToken,
    $core.String? computedAt,
    $core.String? periodStart,
    $core.String? periodEnd,
  }) {
    final result = ListRankedSeriesResponse._();
    if (rankedSeries != null) result.rankedSeries.addAll(rankedSeries);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    if (computedAt != null) result.computedAt = computedAt;
    if (periodStart != null) result.periodStart = periodStart;
    if (periodEnd != null) result.periodEnd = periodEnd;
    return result;
  }

  ListRankedSeriesResponse._();

  factory ListRankedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRankedSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListRankedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRankedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRankedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRankedSeriesResponse.$_createMessage)
    ..pPM<RankedSeries>(1, _omitFieldNames ? '' : 'rankedSeries',
        subBuilder: RankedSeries.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..aOS(4, _omitFieldNames ? '' : 'computedAt')
    ..aOS(5, _omitFieldNames ? '' : 'periodStart')
    ..aOS(6, _omitFieldNames ? '' : 'periodEnd')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRankedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRankedSeriesResponse copyWith(
          void Function(ListRankedSeriesResponse) updates) =>
      super.copyWith((message) => updates(message as ListRankedSeriesResponse))
          as ListRankedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRankedSeriesResponse() / ListRankedSeriesResponse.new instead')
  static ListRankedSeriesResponse create() => ListRankedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() => ListRankedSeriesResponse._();
  @$core.override
  ListRankedSeriesResponse createEmptyInstance() =>
      ListRankedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListRankedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRankedSeriesResponse>(
          ListRankedSeriesResponse.$_createMessage);
  static ListRankedSeriesResponse? _defaultInstance;

  /// One page of the snapshot, in ranking order.
  @$pb.TagNumber(1)
  $pb.PbList<RankedSeries> get rankedSeries => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);

  /// When the batch computed the snapshot this page comes from (RFC 3339).
  /// Every page of one traversal reports the same instant, because they are all
  /// pages of the same snapshot. Empty when the tenant has no snapshot yet.
  @$pb.TagNumber(4)
  $core.String get computedAt => $_getSZ(3);
  @$pb.TagNumber(4)
  set computedAt($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasComputedAt() => $_has(3);
  @$pb.TagNumber(4)
  void clearComputedAt() => $_clearField(4);

  /// The ranked period, as inclusive calendar dates (YYYY-MM-DD) in the
  /// tenant's time zone, which is the zone the daily stats behind the ranking
  /// are counted in. Empty when the tenant has no snapshot yet.
  @$pb.TagNumber(5)
  $core.String get periodStart => $_getSZ(4);
  @$pb.TagNumber(5)
  set periodStart($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPeriodStart() => $_has(4);
  @$pb.TagNumber(5)
  void clearPeriodStart() => $_clearField(5);

  @$pb.TagNumber(6)
  $core.String get periodEnd => $_getSZ(5);
  @$pb.TagNumber(6)
  set periodEnd($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasPeriodEnd() => $_has(5);
  @$pb.TagNumber(6)
  void clearPeriodEnd() => $_clearField(6);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: relatedness to one series is the order this RPC
/// exists to produce. The token carries the series it was built for, because a
/// score means nothing outside the list it was scored against; sending it with
/// a different series is invalid_argument, and changing the series restarts at
/// page 1.
class ListRelatedSeriesRequest extends $pb.GeneratedMessage {
  factory ListRelatedSeriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? seriesId,
    $core.String? locale,
  }) {
    final result = ListRelatedSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (seriesId != null) result.seriesId = seriesId;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListRelatedSeriesRequest._();

  factory ListRelatedSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRelatedSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListRelatedSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRelatedSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRelatedSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRelatedSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(3, _omitFieldNames ? '' : 'limit')
    ..aOS(4, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(5, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(6, _omitFieldNames ? '' : 'seriesId')
    ..aOS(7, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRelatedSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRelatedSeriesRequest copyWith(
          void Function(ListRelatedSeriesRequest) updates) =>
      super.copyWith((message) => updates(message as ListRelatedSeriesRequest))
          as ListRelatedSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRelatedSeriesRequest() / ListRelatedSeriesRequest.new instead')
  static ListRelatedSeriesRequest create() => ListRelatedSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() => ListRelatedSeriesRequest._();
  @$core.override
  ListRelatedSeriesRequest createEmptyInstance() =>
      ListRelatedSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListRelatedSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRelatedSeriesRequest>(
          ListRelatedSeriesRequest.$_createMessage);
  static ListRelatedSeriesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 12, which is what a
  /// "more like this" strip on the series page and the end-of-episode panel
  /// show.
  @$pb.TagNumber(3)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(3)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(3)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(3)
  void clearLimit() => $_clearField(3);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(4)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(4)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(4)
  void clearToken() => $_clearField(4);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(5)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(5)
  set surface($0.ClientSurface value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(5)
  void clearSurface() => $_clearField(5);

  /// The series to find neighbours for. Unpublished, cross-tenant, and missing
  /// series, and a series the calling surface may not show, are all surfaced as
  /// not_found, the way every other public read of a series is.
  @$pb.TagNumber(6)
  $core.String get seriesId => $_getSZ(4);
  @$pb.TagNumber(6)
  set seriesId($core.String value) => $_setString(4, value);
  @$pb.TagNumber(6)
  $core.bool hasSeriesId() => $_has(4);
  @$pb.TagNumber(6)
  void clearSeriesId() => $_clearField(6);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(7)
  $core.String get locale => $_getSZ(5);
  @$pb.TagNumber(7)
  set locale($core.String value) => $_setString(5, value);
  @$pb.TagNumber(7)
  $core.bool hasLocale() => $_has(5);
  @$pb.TagNumber(7)
  void clearLocale() => $_clearField(7);
}

class ListRelatedSeriesResponse extends $pb.GeneratedMessage {
  factory ListRelatedSeriesResponse({
    $core.Iterable<$0.Series>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListRelatedSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListRelatedSeriesResponse._();

  factory ListRelatedSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRelatedSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListRelatedSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListRelatedSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListRelatedSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListRelatedSeriesResponse.$_createMessage)
    ..pPM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRelatedSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListRelatedSeriesResponse copyWith(
          void Function(ListRelatedSeriesResponse) updates) =>
      super.copyWith((message) => updates(message as ListRelatedSeriesResponse))
          as ListRelatedSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListRelatedSeriesResponse() / ListRelatedSeriesResponse.new instead')
  static ListRelatedSeriesResponse create() => ListRelatedSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListRelatedSeriesResponse._();
  @$core.override
  ListRelatedSeriesResponse createEmptyInstance() =>
      ListRelatedSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListRelatedSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListRelatedSeriesResponse>(
          ListRelatedSeriesResponse.$_createMessage);
  static ListRelatedSeriesResponse? _defaultInstance;

  /// One page of the tenant's other published series, most related first.
  @$pb.TagNumber(1)
  $pb.PbList<$0.Series> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// One page of the web storefront, named by the identifiers its URL is made of.
class SitemapEntry extends $pb.GeneratedMessage {
  factory SitemapEntry({
    SitemapEntryKind? kind,
    $core.String? publicId,
    $core.String? seriesPublicId,
    $core.String? slug,
    $core.String? lastModifiedAt,
    $core.Iterable<$core.String>? publishedLocales,
  }) {
    final result = SitemapEntry._();
    if (kind != null) result.kind = kind;
    if (publicId != null) result.publicId = publicId;
    if (seriesPublicId != null) result.seriesPublicId = seriesPublicId;
    if (slug != null) result.slug = slug;
    if (lastModifiedAt != null) result.lastModifiedAt = lastModifiedAt;
    if (publishedLocales != null)
      result.publishedLocales.addAll(publishedLocales);
    return result;
  }

  SitemapEntry._();

  factory SitemapEntry.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SitemapEntry()..mergeFromBuffer(data, registry);
  factory SitemapEntry.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SitemapEntry()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SitemapEntry',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SitemapEntry.$_createMessage)
    ..aE<SitemapEntryKind>(1, _omitFieldNames ? '' : 'kind',
        enumValues: SitemapEntryKind.values)
    ..aOS(2, _omitFieldNames ? '' : 'publicId')
    ..aOS(3, _omitFieldNames ? '' : 'seriesPublicId')
    ..aOS(4, _omitFieldNames ? '' : 'slug')
    ..aOS(5, _omitFieldNames ? '' : 'lastModifiedAt')
    ..pPS(6, _omitFieldNames ? '' : 'publishedLocales')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SitemapEntry clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SitemapEntry copyWith(void Function(SitemapEntry) updates) =>
      super.copyWith((message) => updates(message as SitemapEntry))
          as SitemapEntry;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use SitemapEntry() / SitemapEntry.new instead')
  static SitemapEntry create() => SitemapEntry._();
  static $pb.GeneratedMessage $_createMessage() => SitemapEntry._();
  @$core.override
  SitemapEntry createEmptyInstance() => SitemapEntry._();
  @$core.pragma('dart2js:noInline')
  static SitemapEntry getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<SitemapEntry>(
          SitemapEntry.$_createMessage);
  static SitemapEntry? _defaultInstance;

  @$pb.TagNumber(1)
  SitemapEntryKind get kind => $_getN(0);
  @$pb.TagNumber(1)
  set kind(SitemapEntryKind value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasKind() => $_has(0);
  @$pb.TagNumber(1)
  void clearKind() => $_clearField(1);

  /// The public ID of the series, episode, label, creator, or genre. Empty for a
  /// page, which is addressed by slug.
  @$pb.TagNumber(2)
  $core.String get publicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set publicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearPublicId() => $_clearField(2);

  /// The public ID of the series an episode belongs to. Empty for every other
  /// kind.
  @$pb.TagNumber(3)
  $core.String get seriesPublicId => $_getSZ(2);
  @$pb.TagNumber(3)
  set seriesPublicId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasSeriesPublicId() => $_has(2);
  @$pb.TagNumber(3)
  void clearSeriesPublicId() => $_clearField(3);

  /// A page's slug in storage form ("/privacy"). Empty for every other kind.
  @$pb.TagNumber(4)
  $core.String get slug => $_getSZ(3);
  @$pb.TagNumber(4)
  set slug($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasSlug() => $_has(3);
  @$pb.TagNumber(4)
  void clearSlug() => $_clearField(4);

  /// When what the page shows last changed, RFC 3339. A series counts its
  /// newest published episode, since its page lists them, an episode counts
  /// its translations, a deleted one included, and a page counts its published
  /// translations. Empty for a label, a creator, and a genre, whose rows keep
  /// no such time.
  @$pb.TagNumber(5)
  $core.String get lastModifiedAt => $_getSZ(4);
  @$pb.TagNumber(5)
  set lastModifiedAt($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLastModifiedAt() => $_has(4);
  @$pb.TagNumber(5)
  void clearLastModifiedAt() => $_clearField(5);

  /// Every locale a series, an episode, or a page has a translation in that the
  /// tenant offers, in registry order: the language alternates its page names,
  /// as GetSeriesDetail, GetEpisodeDetail, and GetPublishedPage answer them in
  /// published_locales. Empty for a label, a creator, and a genre, which are
  /// shown in every offered language.
  @$pb.TagNumber(6)
  $pb.PbList<$core.String> get publishedLocales => $_getList(5);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// Every page the web storefront publishes for the tenant: its published series
/// and their published episodes, the labels and creators ListPublishedLabels and
/// ListPublishedCreators list, every genre, and every page with a published
/// translation. Sorted by kind in SitemapEntryKind order, then by id. There is
/// no surface field: a sitemap is for the web, so the read answers for the web
/// storefront.
///
/// Every entry has a URL of its own in at least one locale the tenant offers:
/// a series, an episode, or a page translated into none of them is left out,
/// and so is a page whose slug is the home page's or one the site does not
/// serve a page at. A page of `limit` entries therefore covers `limit` rows of
/// the list, which is what lets ListSitemapFileStarts count files in entries.
class ListSitemapEntriesRequest extends $pb.GeneratedMessage {
  factory ListSitemapEntriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
  }) {
    final result = ListSitemapEntriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    return result;
  }

  ListSitemapEntriesRequest._();

  factory ListSitemapEntriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapEntriesRequest()..mergeFromBuffer(data, registry);
  factory ListSitemapEntriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapEntriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSitemapEntriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSitemapEntriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapEntriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapEntriesRequest copyWith(
          void Function(ListSitemapEntriesRequest) updates) =>
      super.copyWith((message) => updates(message as ListSitemapEntriesRequest))
          as ListSitemapEntriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSitemapEntriesRequest() / ListSitemapEntriesRequest.new instead')
  static ListSitemapEntriesRequest create() => ListSitemapEntriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSitemapEntriesRequest._();
  @$core.override
  ListSitemapEntriesRequest createEmptyInstance() =>
      ListSitemapEntriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListSitemapEntriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSitemapEntriesRequest>(
          ListSitemapEntriesRequest.$_createMessage);
  static ListSitemapEntriesRequest? _defaultInstance;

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

  /// Max entries in one page. <= 0 or > 1000 falls back to 1000: a sitemap is
  /// walked to the end rather than browsed, so a page holds as much as a
  /// response comfortably carries.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);
}

class ListSitemapEntriesResponse extends $pb.GeneratedMessage {
  factory ListSitemapEntriesResponse({
    $core.Iterable<SitemapEntry>? entries,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListSitemapEntriesResponse._();
    if (entries != null) result.entries.addAll(entries);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListSitemapEntriesResponse._();

  factory ListSitemapEntriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapEntriesResponse()..mergeFromBuffer(data, registry);
  factory ListSitemapEntriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapEntriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSitemapEntriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSitemapEntriesResponse.$_createMessage)
    ..pPM<SitemapEntry>(1, _omitFieldNames ? '' : 'entries',
        subBuilder: SitemapEntry.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapEntriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapEntriesResponse copyWith(
          void Function(ListSitemapEntriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListSitemapEntriesResponse))
          as ListSitemapEntriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSitemapEntriesResponse() / ListSitemapEntriesResponse.new instead')
  static ListSitemapEntriesResponse create() => ListSitemapEntriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSitemapEntriesResponse._();
  @$core.override
  ListSitemapEntriesResponse createEmptyInstance() =>
      ListSitemapEntriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListSitemapEntriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSitemapEntriesResponse>(
          ListSitemapEntriesResponse.$_createMessage);
  static ListSitemapEntriesResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<SitemapEntry> get entries => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// The list ListSitemapEntries walks, cut into files of entries_per_file
/// entries each, in order.
class ListSitemapFileStartsRequest extends $pb.GeneratedMessage {
  factory ListSitemapFileStartsRequest({
    $0.TenantContext? tenant,
    $core.int? entriesPerFile,
  }) {
    final result = ListSitemapFileStartsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (entriesPerFile != null) result.entriesPerFile = entriesPerFile;
    return result;
  }

  ListSitemapFileStartsRequest._();

  factory ListSitemapFileStartsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapFileStartsRequest()..mergeFromBuffer(data, registry);
  factory ListSitemapFileStartsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapFileStartsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSitemapFileStartsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSitemapFileStartsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'entriesPerFile')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapFileStartsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapFileStartsRequest copyWith(
          void Function(ListSitemapFileStartsRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListSitemapFileStartsRequest))
          as ListSitemapFileStartsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSitemapFileStartsRequest() / ListSitemapFileStartsRequest.new instead')
  static ListSitemapFileStartsRequest create() =>
      ListSitemapFileStartsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSitemapFileStartsRequest._();
  @$core.override
  ListSitemapFileStartsRequest createEmptyInstance() =>
      ListSitemapFileStartsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListSitemapFileStartsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSitemapFileStartsRequest>(
          ListSitemapFileStartsRequest.$_createMessage);
  static ListSitemapFileStartsRequest? _defaultInstance;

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

  /// Entries in each file, from 1 to 50000, the most URLs a sitemap file may
  /// hold. Any other value is invalid_argument.
  @$pb.TagNumber(2)
  $core.int get entriesPerFile => $_getIZ(1);
  @$pb.TagNumber(2)
  set entriesPerFile($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasEntriesPerFile() => $_has(1);
  @$pb.TagNumber(2)
  void clearEntriesPerFile() => $_clearField(2);
}

class ListSitemapFileStartsResponse extends $pb.GeneratedMessage {
  factory ListSitemapFileStartsResponse({
    $core.Iterable<$core.String>? tokens,
  }) {
    final result = ListSitemapFileStartsResponse._();
    if (tokens != null) result.tokens.addAll(tokens);
    return result;
  }

  ListSitemapFileStartsResponse._();

  factory ListSitemapFileStartsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapFileStartsResponse()..mergeFromBuffer(data, registry);
  factory ListSitemapFileStartsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListSitemapFileStartsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListSitemapFileStartsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListSitemapFileStartsResponse.$_createMessage)
    ..pPS(1, _omitFieldNames ? '' : 'tokens')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapFileStartsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListSitemapFileStartsResponse copyWith(
          void Function(ListSitemapFileStartsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListSitemapFileStartsResponse))
          as ListSitemapFileStartsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListSitemapFileStartsResponse() / ListSitemapFileStartsResponse.new instead')
  static ListSitemapFileStartsResponse create() =>
      ListSitemapFileStartsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListSitemapFileStartsResponse._();
  @$core.override
  ListSitemapFileStartsResponse createEmptyInstance() =>
      ListSitemapFileStartsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListSitemapFileStartsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListSitemapFileStartsResponse>(
          ListSitemapFileStartsResponse.$_createMessage);
  static ListSitemapFileStartsResponse? _defaultInstance;

  /// The ListSitemapEntries token each file starts at, one per file: empty for
  /// the first, and for each later one the next_token a walk from the first
  /// page is handed after the last entry of the file before it. Every file
  /// holds at least one entry but the first, which is the only file of a list
  /// with no entries.
  @$pb.TagNumber(1)
  $pb.PbList<$core.String> get tokens => $_getList(0);
}

/// A campaign banner showing on the storefront now: an image the tenant
/// scheduled, linking wherever the operator pointed it.
class CampaignBanner extends $pb.GeneratedMessage {
  factory CampaignBanner({
    $core.String? publicId,
    $core.String? linkUrl,
    $core.String? imageUpdatedAt,
    $core.Iterable<$0.SeriesEyeCatchVariant>? imageVariants,
    $core.String? altText,
  }) {
    final result = CampaignBanner._();
    if (publicId != null) result.publicId = publicId;
    if (linkUrl != null) result.linkUrl = linkUrl;
    if (imageUpdatedAt != null) result.imageUpdatedAt = imageUpdatedAt;
    if (imageVariants != null) result.imageVariants.addAll(imageVariants);
    if (altText != null) result.altText = altText;
    return result;
  }

  CampaignBanner._();

  factory CampaignBanner.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CampaignBanner()..mergeFromBuffer(data, registry);
  factory CampaignBanner.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CampaignBanner()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'CampaignBanner',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: CampaignBanner.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'publicId')
    ..aOS(2, _omitFieldNames ? '' : 'linkUrl')
    ..aOS(3, _omitFieldNames ? '' : 'imageUpdatedAt')
    ..pPM<$0.SeriesEyeCatchVariant>(4, _omitFieldNames ? '' : 'imageVariants',
        subBuilder: $0.SeriesEyeCatchVariant.$_createMessage)
    ..aOS(5, _omitFieldNames ? '' : 'altText')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CampaignBanner clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CampaignBanner copyWith(void Function(CampaignBanner) updates) =>
      super.copyWith((message) => updates(message as CampaignBanner))
          as CampaignBanner;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use CampaignBanner() / CampaignBanner.new instead')
  static CampaignBanner create() => CampaignBanner._();
  static $pb.GeneratedMessage $_createMessage() => CampaignBanner._();
  @$core.override
  CampaignBanner createEmptyInstance() => CampaignBanner._();
  @$core.pragma('dart2js:noInline')
  static CampaignBanner getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<CampaignBanner>(
          CampaignBanner.$_createMessage);
  static CampaignBanner? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get publicId => $_getSZ(0);
  @$pb.TagNumber(1)
  set publicId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasPublicId() => $_has(0);
  @$pb.TagNumber(1)
  void clearPublicId() => $_clearField(1);

  /// A path on the tenant's own site ("/series/…"), which the client resolves
  /// against the storefront it is showing, or an absolute http(s) URL.
  @$pb.TagNumber(2)
  $core.String get linkUrl => $_getSZ(1);
  @$pb.TagNumber(2)
  set linkUrl($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLinkUrl() => $_has(1);
  @$pb.TagNumber(2)
  void clearLinkUrl() => $_clearField(2);

  /// The image, stored the way an eye-catch is: each ratio at several widths.
  /// The landscape ratio, the one the band is drawn in, is always among them;
  /// another ratio is among them only once the console has uploaded an image
  /// for it.
  @$pb.TagNumber(3)
  $core.String get imageUpdatedAt => $_getSZ(2);
  @$pb.TagNumber(3)
  set imageUpdatedAt($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasImageUpdatedAt() => $_has(2);
  @$pb.TagNumber(3)
  void clearImageUpdatedAt() => $_clearField(3);

  @$pb.TagNumber(4)
  $pb.PbList<$0.SeriesEyeCatchVariant> get imageVariants => $_getList(3);

  /// The words drawn into the image, for the name of the banner's link. Empty
  /// when the operator has not written them, in which case the client names
  /// the link with a generic text of its own.
  @$pb.TagNumber(5)
  $core.String get altText => $_getSZ(4);
  @$pb.TagNumber(5)
  set altText($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasAltText() => $_has(4);
  @$pb.TagNumber(5)
  void clearAltText() => $_clearField(5);
}

class ListCampaignBannersRequest extends $pb.GeneratedMessage {
  factory ListCampaignBannersRequest({
    $0.TenantContext? tenant,
  }) {
    final result = ListCampaignBannersRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  ListCampaignBannersRequest._();

  factory ListCampaignBannersRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListCampaignBannersRequest()..mergeFromBuffer(data, registry);
  factory ListCampaignBannersRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListCampaignBannersRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListCampaignBannersRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListCampaignBannersRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListCampaignBannersRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListCampaignBannersRequest copyWith(
          void Function(ListCampaignBannersRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListCampaignBannersRequest))
          as ListCampaignBannersRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListCampaignBannersRequest() / ListCampaignBannersRequest.new instead')
  static ListCampaignBannersRequest create() => ListCampaignBannersRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListCampaignBannersRequest._();
  @$core.override
  ListCampaignBannersRequest createEmptyInstance() =>
      ListCampaignBannersRequest._();
  @$core.pragma('dart2js:noInline')
  static ListCampaignBannersRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListCampaignBannersRequest>(
          ListCampaignBannersRequest.$_createMessage);
  static ListCampaignBannersRequest? _defaultInstance;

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

/// The banners showing at the moment of the read, in the tenant's own order. A
/// tenant holds at most 50 banners, so the list is never paged. Empty when
/// nothing is scheduled now, which a client draws as no band at all.
class ListCampaignBannersResponse extends $pb.GeneratedMessage {
  factory ListCampaignBannersResponse({
    $core.Iterable<CampaignBanner>? banners,
  }) {
    final result = ListCampaignBannersResponse._();
    if (banners != null) result.banners.addAll(banners);
    return result;
  }

  ListCampaignBannersResponse._();

  factory ListCampaignBannersResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListCampaignBannersResponse()..mergeFromBuffer(data, registry);
  factory ListCampaignBannersResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListCampaignBannersResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListCampaignBannersResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListCampaignBannersResponse.$_createMessage)
    ..pPM<CampaignBanner>(1, _omitFieldNames ? '' : 'banners',
        subBuilder: CampaignBanner.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListCampaignBannersResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListCampaignBannersResponse copyWith(
          void Function(ListCampaignBannersResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListCampaignBannersResponse))
          as ListCampaignBannersResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListCampaignBannersResponse() / ListCampaignBannersResponse.new instead')
  static ListCampaignBannersResponse create() =>
      ListCampaignBannersResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListCampaignBannersResponse._();
  @$core.override
  ListCampaignBannersResponse createEmptyInstance() =>
      ListCampaignBannersResponse._();
  @$core.pragma('dart2js:noInline')
  static ListCampaignBannersResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListCampaignBannersResponse>(
          ListCampaignBannersResponse.$_createMessage);
  static ListCampaignBannersResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<CampaignBanner> get banners => $_getList(0);
}

class MarkEpisodeAsReadRequest extends $pb.GeneratedMessage {
  factory MarkEpisodeAsReadRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? episodeId,
  }) {
    final result = MarkEpisodeAsReadRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  MarkEpisodeAsReadRequest._();

  factory MarkEpisodeAsReadRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MarkEpisodeAsReadRequest()..mergeFromBuffer(data, registry);
  factory MarkEpisodeAsReadRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MarkEpisodeAsReadRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'MarkEpisodeAsReadRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: MarkEpisodeAsReadRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MarkEpisodeAsReadRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MarkEpisodeAsReadRequest copyWith(
          void Function(MarkEpisodeAsReadRequest) updates) =>
      super.copyWith((message) => updates(message as MarkEpisodeAsReadRequest))
          as MarkEpisodeAsReadRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use MarkEpisodeAsReadRequest() / MarkEpisodeAsReadRequest.new instead')
  static MarkEpisodeAsReadRequest create() => MarkEpisodeAsReadRequest._();
  static $pb.GeneratedMessage $_createMessage() => MarkEpisodeAsReadRequest._();
  @$core.override
  MarkEpisodeAsReadRequest createEmptyInstance() =>
      MarkEpisodeAsReadRequest._();
  @$core.pragma('dart2js:noInline')
  static MarkEpisodeAsReadRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<MarkEpisodeAsReadRequest>(
          MarkEpisodeAsReadRequest.$_createMessage);
  static MarkEpisodeAsReadRequest? _defaultInstance;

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

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  /// The episode the signed-in member finished reading.
  @$pb.TagNumber(4)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(4)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(4)
  void clearEpisodeId() => $_clearField(4);
}

class MarkEpisodeAsReadResponse extends $pb.GeneratedMessage {
  factory MarkEpisodeAsReadResponse({
    $core.String? readAt,
  }) {
    final result = MarkEpisodeAsReadResponse._();
    if (readAt != null) result.readAt = readAt;
    return result;
  }

  MarkEpisodeAsReadResponse._();

  factory MarkEpisodeAsReadResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MarkEpisodeAsReadResponse()..mergeFromBuffer(data, registry);
  factory MarkEpisodeAsReadResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MarkEpisodeAsReadResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'MarkEpisodeAsReadResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: MarkEpisodeAsReadResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'readAt')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MarkEpisodeAsReadResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MarkEpisodeAsReadResponse copyWith(
          void Function(MarkEpisodeAsReadResponse) updates) =>
      super.copyWith((message) => updates(message as MarkEpisodeAsReadResponse))
          as MarkEpisodeAsReadResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use MarkEpisodeAsReadResponse() / MarkEpisodeAsReadResponse.new instead')
  static MarkEpisodeAsReadResponse create() => MarkEpisodeAsReadResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      MarkEpisodeAsReadResponse._();
  @$core.override
  MarkEpisodeAsReadResponse createEmptyInstance() =>
      MarkEpisodeAsReadResponse._();
  @$core.pragma('dart2js:noInline')
  static MarkEpisodeAsReadResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<MarkEpisodeAsReadResponse>(
          MarkEpisodeAsReadResponse.$_createMessage);
  static MarkEpisodeAsReadResponse? _defaultInstance;

  /// The first time this member marked the episode as read. Repeated calls keep
  /// this value unchanged.
  @$pb.TagNumber(1)
  $core.String get readAt => $_getSZ(0);
  @$pb.TagNumber(1)
  set readAt($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasReadAt() => $_has(0);
  @$pb.TagNumber(1)
  void clearReadAt() => $_clearField(1);
}

/// Where a reader stopped inside one episode. page_index is zero-based, so the
/// last page is page_count - 1; page_count is what the episode held when the
/// position was saved, which is what lets a client show progress without
/// reading the episode itself.
///
/// In a text body the blocks of its EpisodeText count as the pages: page_index
/// is the index of the block at the top of what the reader sees, and page_count
/// is how many blocks the body has. A block stays the same one whatever size the
/// text is shown at, so the position survives a change of font size or screen.
/// A reader who has reached the end is on the last block, wherever the top of
/// their screen is.
class ReadingPosition extends $pb.GeneratedMessage {
  factory ReadingPosition({
    $core.int? pageIndex,
    $core.int? pageCount,
    $core.String? updatedAt,
    $core.String? episodeId,
  }) {
    final result = ReadingPosition._();
    if (pageIndex != null) result.pageIndex = pageIndex;
    if (pageCount != null) result.pageCount = pageCount;
    if (updatedAt != null) result.updatedAt = updatedAt;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  ReadingPosition._();

  factory ReadingPosition.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ReadingPosition()..mergeFromBuffer(data, registry);
  factory ReadingPosition.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ReadingPosition()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ReadingPosition',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ReadingPosition.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'pageIndex')
    ..aI(3, _omitFieldNames ? '' : 'pageCount')
    ..aOS(4, _omitFieldNames ? '' : 'updatedAt')
    ..aOS(5, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ReadingPosition clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ReadingPosition copyWith(void Function(ReadingPosition) updates) =>
      super.copyWith((message) => updates(message as ReadingPosition))
          as ReadingPosition;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use ReadingPosition() / ReadingPosition.new instead')
  static ReadingPosition create() => ReadingPosition._();
  static $pb.GeneratedMessage $_createMessage() => ReadingPosition._();
  @$core.override
  ReadingPosition createEmptyInstance() => ReadingPosition._();
  @$core.pragma('dart2js:noInline')
  static ReadingPosition getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<ReadingPosition>(
          ReadingPosition.$_createMessage);
  static ReadingPosition? _defaultInstance;

  @$pb.TagNumber(2)
  $core.int get pageIndex => $_getIZ(0);
  @$pb.TagNumber(2)
  set pageIndex($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(2)
  $core.bool hasPageIndex() => $_has(0);
  @$pb.TagNumber(2)
  void clearPageIndex() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.int get pageCount => $_getIZ(1);
  @$pb.TagNumber(3)
  set pageCount($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(3)
  $core.bool hasPageCount() => $_has(1);
  @$pb.TagNumber(3)
  void clearPageCount() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get updatedAt => $_getSZ(2);
  @$pb.TagNumber(4)
  set updatedAt($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasUpdatedAt() => $_has(2);
  @$pb.TagNumber(4)
  void clearUpdatedAt() => $_clearField(4);

  /// The episode the position is in, by primary key.
  @$pb.TagNumber(5)
  $core.String get episodeId => $_getSZ(3);
  @$pb.TagNumber(5)
  set episodeId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasEpisodeId() => $_has(3);
  @$pb.TagNumber(5)
  void clearEpisodeId() => $_clearField(5);
}

class SaveReadingPositionRequest extends $pb.GeneratedMessage {
  factory SaveReadingPositionRequest({
    $0.TenantContext? tenant,
    $core.int? pageIndex,
    $0.ClientSurface? surface,
    $core.String? episodeId,
  }) {
    final result = SaveReadingPositionRequest._();
    if (tenant != null) result.tenant = tenant;
    if (pageIndex != null) result.pageIndex = pageIndex;
    if (surface != null) result.surface = surface;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  SaveReadingPositionRequest._();

  factory SaveReadingPositionRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SaveReadingPositionRequest()..mergeFromBuffer(data, registry);
  factory SaveReadingPositionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SaveReadingPositionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SaveReadingPositionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SaveReadingPositionRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(3, _omitFieldNames ? '' : 'pageIndex')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SaveReadingPositionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SaveReadingPositionRequest copyWith(
          void Function(SaveReadingPositionRequest) updates) =>
      super.copyWith(
              (message) => updates(message as SaveReadingPositionRequest))
          as SaveReadingPositionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SaveReadingPositionRequest() / SaveReadingPositionRequest.new instead')
  static SaveReadingPositionRequest create() => SaveReadingPositionRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      SaveReadingPositionRequest._();
  @$core.override
  SaveReadingPositionRequest createEmptyInstance() =>
      SaveReadingPositionRequest._();
  @$core.pragma('dart2js:noInline')
  static SaveReadingPositionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SaveReadingPositionRequest>(
          SaveReadingPositionRequest.$_createMessage);
  static SaveReadingPositionRequest? _defaultInstance;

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

  /// The zero-based page the member stopped on, or the block of a text body, as
  /// ReadingPosition says. One outside the episode is invalid_argument.
  @$pb.TagNumber(3)
  $core.int get pageIndex => $_getIZ(1);
  @$pb.TagNumber(3)
  set pageIndex($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(3)
  $core.bool hasPageIndex() => $_has(1);
  @$pb.TagNumber(3)
  void clearPageIndex() => $_clearField(3);

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The episode the signed-in member is reading.
  @$pb.TagNumber(5)
  $core.String get episodeId => $_getSZ(3);
  @$pb.TagNumber(5)
  set episodeId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasEpisodeId() => $_has(3);
  @$pb.TagNumber(5)
  void clearEpisodeId() => $_clearField(5);
}

class SaveReadingPositionResponse extends $pb.GeneratedMessage {
  factory SaveReadingPositionResponse({
    ReadingPosition? position,
  }) {
    final result = SaveReadingPositionResponse._();
    if (position != null) result.position = position;
    return result;
  }

  SaveReadingPositionResponse._();

  factory SaveReadingPositionResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SaveReadingPositionResponse()..mergeFromBuffer(data, registry);
  factory SaveReadingPositionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SaveReadingPositionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SaveReadingPositionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SaveReadingPositionResponse.$_createMessage)
    ..aOM<ReadingPosition>(1, _omitFieldNames ? '' : 'position',
        subBuilder: ReadingPosition.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SaveReadingPositionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SaveReadingPositionResponse copyWith(
          void Function(SaveReadingPositionResponse) updates) =>
      super.copyWith(
              (message) => updates(message as SaveReadingPositionResponse))
          as SaveReadingPositionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use SaveReadingPositionResponse() / SaveReadingPositionResponse.new instead')
  static SaveReadingPositionResponse create() =>
      SaveReadingPositionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      SaveReadingPositionResponse._();
  @$core.override
  SaveReadingPositionResponse createEmptyInstance() =>
      SaveReadingPositionResponse._();
  @$core.pragma('dart2js:noInline')
  static SaveReadingPositionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<SaveReadingPositionResponse>(
          SaveReadingPositionResponse.$_createMessage);
  static SaveReadingPositionResponse? _defaultInstance;

  @$pb.TagNumber(1)
  ReadingPosition get position => $_getN(0);
  @$pb.TagNumber(1)
  set position(ReadingPosition value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasPosition() => $_has(0);
  @$pb.TagNumber(1)
  void clearPosition() => $_clearField(1);
  @$pb.TagNumber(1)
  ReadingPosition ensurePosition() => $_ensure(0);
}

class GetMyReadingPositionRequest extends $pb.GeneratedMessage {
  factory GetMyReadingPositionRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? episodeId,
  }) {
    final result = GetMyReadingPositionRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  GetMyReadingPositionRequest._();

  factory GetMyReadingPositionRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyReadingPositionRequest()..mergeFromBuffer(data, registry);
  factory GetMyReadingPositionRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyReadingPositionRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyReadingPositionRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyReadingPositionRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyReadingPositionRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyReadingPositionRequest copyWith(
          void Function(GetMyReadingPositionRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetMyReadingPositionRequest))
          as GetMyReadingPositionRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyReadingPositionRequest() / GetMyReadingPositionRequest.new instead')
  static GetMyReadingPositionRequest create() =>
      GetMyReadingPositionRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMyReadingPositionRequest._();
  @$core.override
  GetMyReadingPositionRequest createEmptyInstance() =>
      GetMyReadingPositionRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMyReadingPositionRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyReadingPositionRequest>(
          GetMyReadingPositionRequest.$_createMessage);
  static GetMyReadingPositionRequest? _defaultInstance;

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

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(4)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(4)
  void clearEpisodeId() => $_clearField(4);
}

class GetMyReadingPositionResponse extends $pb.GeneratedMessage {
  factory GetMyReadingPositionResponse({
    ReadingPosition? position,
  }) {
    final result = GetMyReadingPositionResponse._();
    if (position != null) result.position = position;
    return result;
  }

  GetMyReadingPositionResponse._();

  factory GetMyReadingPositionResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyReadingPositionResponse()..mergeFromBuffer(data, registry);
  factory GetMyReadingPositionResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyReadingPositionResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyReadingPositionResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyReadingPositionResponse.$_createMessage)
    ..aOM<ReadingPosition>(1, _omitFieldNames ? '' : 'position',
        subBuilder: ReadingPosition.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyReadingPositionResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyReadingPositionResponse copyWith(
          void Function(GetMyReadingPositionResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetMyReadingPositionResponse))
          as GetMyReadingPositionResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyReadingPositionResponse() / GetMyReadingPositionResponse.new instead')
  static GetMyReadingPositionResponse create() =>
      GetMyReadingPositionResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMyReadingPositionResponse._();
  @$core.override
  GetMyReadingPositionResponse createEmptyInstance() =>
      GetMyReadingPositionResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMyReadingPositionResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyReadingPositionResponse>(
          GetMyReadingPositionResponse.$_createMessage);
  static GetMyReadingPositionResponse? _defaultInstance;

  /// Unset when this member has no saved position in the episode, which is what
  /// a viewer opening it for the first time gets.
  @$pb.TagNumber(1)
  ReadingPosition get position => $_getN(0);
  @$pb.TagNumber(1)
  set position(ReadingPosition value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasPosition() => $_has(0);
  @$pb.TagNumber(1)
  void clearPosition() => $_clearField(1);
  @$pb.TagNumber(1)
  ReadingPosition ensurePosition() => $_ensure(0);
}

class GetMySeriesProgressRequest extends $pb.GeneratedMessage {
  factory GetMySeriesProgressRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? seriesId,
    $core.String? locale,
  }) {
    final result = GetMySeriesProgressRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (seriesId != null) result.seriesId = seriesId;
    if (locale != null) result.locale = locale;
    return result;
  }

  GetMySeriesProgressRequest._();

  factory GetMySeriesProgressRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesProgressRequest()..mergeFromBuffer(data, registry);
  factory GetMySeriesProgressRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesProgressRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySeriesProgressRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySeriesProgressRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'seriesId')
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesProgressRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesProgressRequest copyWith(
          void Function(GetMySeriesProgressRequest) updates) =>
      super.copyWith(
              (message) => updates(message as GetMySeriesProgressRequest))
          as GetMySeriesProgressRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySeriesProgressRequest() / GetMySeriesProgressRequest.new instead')
  static GetMySeriesProgressRequest create() => GetMySeriesProgressRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMySeriesProgressRequest._();
  @$core.override
  GetMySeriesProgressRequest createEmptyInstance() =>
      GetMySeriesProgressRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMySeriesProgressRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySeriesProgressRequest>(
          GetMySeriesProgressRequest.$_createMessage);
  static GetMySeriesProgressRequest? _defaultInstance;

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

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get seriesId => $_getSZ(2);
  @$pb.TagNumber(4)
  set seriesId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasSeriesId() => $_has(2);
  @$pb.TagNumber(4)
  void clearSeriesId() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

/// The member's standing in one series: the episode they last moved in, where
/// they stopped in it, and whether they already finished it. A series page
/// turns these three into "continue from here" or "start the next episode".
class SeriesProgress extends $pb.GeneratedMessage {
  factory SeriesProgress({
    $0.Episode? episode,
    ReadingPosition? position,
    $core.bool? isFinished,
  }) {
    final result = SeriesProgress._();
    if (episode != null) result.episode = episode;
    if (position != null) result.position = position;
    if (isFinished != null) result.isFinished = isFinished;
    return result;
  }

  SeriesProgress._();

  factory SeriesProgress.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesProgress()..mergeFromBuffer(data, registry);
  factory SeriesProgress.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      SeriesProgress()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'SeriesProgress',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: SeriesProgress.$_createMessage)
    ..aOM<$0.Episode>(1, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aOM<ReadingPosition>(2, _omitFieldNames ? '' : 'position',
        subBuilder: ReadingPosition.$_createMessage)
    ..aOB(3, _omitFieldNames ? '' : 'isFinished')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesProgress clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  SeriesProgress copyWith(void Function(SeriesProgress) updates) =>
      super.copyWith((message) => updates(message as SeriesProgress))
          as SeriesProgress;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use SeriesProgress() / SeriesProgress.new instead')
  static SeriesProgress create() => SeriesProgress._();
  static $pb.GeneratedMessage $_createMessage() => SeriesProgress._();
  @$core.override
  SeriesProgress createEmptyInstance() => SeriesProgress._();
  @$core.pragma('dart2js:noInline')
  static SeriesProgress getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<SeriesProgress>(
          SeriesProgress.$_createMessage);
  static SeriesProgress? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Episode get episode => $_getN(0);
  @$pb.TagNumber(1)
  set episode($0.Episode value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisode() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisode() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Episode ensureEpisode() => $_ensure(0);

  @$pb.TagNumber(2)
  ReadingPosition get position => $_getN(1);
  @$pb.TagNumber(2)
  set position(ReadingPosition value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasPosition() => $_has(1);
  @$pb.TagNumber(2)
  void clearPosition() => $_clearField(2);
  @$pb.TagNumber(2)
  ReadingPosition ensurePosition() => $_ensure(1);

  @$pb.TagNumber(3)
  $core.bool get isFinished => $_getBF(2);
  @$pb.TagNumber(3)
  set isFinished($core.bool value) => $_setBool(2, value);
  @$pb.TagNumber(3)
  $core.bool hasIsFinished() => $_has(2);
  @$pb.TagNumber(3)
  void clearIsFinished() => $_clearField(3);
}

class GetMySeriesProgressResponse extends $pb.GeneratedMessage {
  factory GetMySeriesProgressResponse({
    SeriesProgress? progress,
    $core.Iterable<$core.String>? finishedEpisodePublicIds,
  }) {
    final result = GetMySeriesProgressResponse._();
    if (progress != null) result.progress = progress;
    if (finishedEpisodePublicIds != null)
      result.finishedEpisodePublicIds.addAll(finishedEpisodePublicIds);
    return result;
  }

  GetMySeriesProgressResponse._();

  factory GetMySeriesProgressResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesProgressResponse()..mergeFromBuffer(data, registry);
  factory GetMySeriesProgressResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesProgressResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySeriesProgressResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySeriesProgressResponse.$_createMessage)
    ..aOM<SeriesProgress>(1, _omitFieldNames ? '' : 'progress',
        subBuilder: SeriesProgress.$_createMessage)
    ..pPS(2, _omitFieldNames ? '' : 'finishedEpisodePublicIds')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesProgressResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesProgressResponse copyWith(
          void Function(GetMySeriesProgressResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetMySeriesProgressResponse))
          as GetMySeriesProgressResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySeriesProgressResponse() / GetMySeriesProgressResponse.new instead')
  static GetMySeriesProgressResponse create() =>
      GetMySeriesProgressResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMySeriesProgressResponse._();
  @$core.override
  GetMySeriesProgressResponse createEmptyInstance() =>
      GetMySeriesProgressResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMySeriesProgressResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySeriesProgressResponse>(
          GetMySeriesProgressResponse.$_createMessage);
  static GetMySeriesProgressResponse? _defaultInstance;

  /// Unset when the member has opened no episode of the series they can still
  /// read.
  @$pb.TagNumber(1)
  SeriesProgress get progress => $_getN(0);
  @$pb.TagNumber(1)
  set progress(SeriesProgress value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasProgress() => $_has(0);
  @$pb.TagNumber(1)
  void clearProgress() => $_clearField(1);
  @$pb.TagNumber(1)
  SeriesProgress ensureProgress() => $_ensure(0);

  /// The public IDs of this series' episodes the member has already finished,
  /// in the order the series detail lists them. It rides on this response
  /// rather than on GetSeriesDetail because it is the member's own state, and
  /// rather than on an RPC of its own because the series page already makes
  /// this one private read; the episode list marks its rows from it.
  ///
  /// It is not derived from `progress`: a member is marked as having finished
  /// an episode by MarkEpisodeAsRead, which is a different write from the
  /// position SaveReadingPosition stores, so a reader can have finished
  /// episodes while `progress` is unset.
  @$pb.TagNumber(2)
  $pb.PbList<$core.String> get finishedEpisodePublicIds => $_getList(1);
}

/// One series in the reader's "continue reading" row: the series itself, the
/// episode the offer points at, and where they stopped in that episode.
class RecentSeries extends $pb.GeneratedMessage {
  factory RecentSeries({
    $0.Series? series,
    $0.Episode? episode,
    ReadingPosition? position,
    $core.String? lastActivityAt,
    EpisodeAccess? access,
  }) {
    final result = RecentSeries._();
    if (series != null) result.series = series;
    if (episode != null) result.episode = episode;
    if (position != null) result.position = position;
    if (lastActivityAt != null) result.lastActivityAt = lastActivityAt;
    if (access != null) result.access = access;
    return result;
  }

  RecentSeries._();

  factory RecentSeries.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecentSeries()..mergeFromBuffer(data, registry);
  factory RecentSeries.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecentSeries()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RecentSeries',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RecentSeries.$_createMessage)
    ..aOM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOM<$0.Episode>(2, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aOM<ReadingPosition>(3, _omitFieldNames ? '' : 'position',
        subBuilder: ReadingPosition.$_createMessage)
    ..aOS(4, _omitFieldNames ? '' : 'lastActivityAt')
    ..aE<EpisodeAccess>(5, _omitFieldNames ? '' : 'access',
        enumValues: EpisodeAccess.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecentSeries clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecentSeries copyWith(void Function(RecentSeries) updates) =>
      super.copyWith((message) => updates(message as RecentSeries))
          as RecentSeries;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use RecentSeries() / RecentSeries.new instead')
  static RecentSeries create() => RecentSeries._();
  static $pb.GeneratedMessage $_createMessage() => RecentSeries._();
  @$core.override
  RecentSeries createEmptyInstance() => RecentSeries._();
  @$core.pragma('dart2js:noInline')
  static RecentSeries getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<RecentSeries>(
          RecentSeries.$_createMessage);
  static RecentSeries? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Series get series => $_getN(0);
  @$pb.TagNumber(1)
  set series($0.Series value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSeries() => $_has(0);
  @$pb.TagNumber(1)
  void clearSeries() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Series ensureSeries() => $_ensure(0);

  /// The episode to open: the one the reader last moved in while it is still
  /// unfinished, and otherwise the first published episode after it they have
  /// not finished. It is offered whatever the reader may do with its body, so a
  /// paid episode they have not bought is the episode they are sent to buy.
  @$pb.TagNumber(2)
  $0.Episode get episode => $_getN(1);
  @$pb.TagNumber(2)
  set episode($0.Episode value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisode() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisode() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Episode ensureEpisode() => $_ensure(1);

  /// Where the reader stopped in that episode. Unset when they have never
  /// opened it, and also when they can no longer open its body: a page they
  /// cannot reach is not a place to resume, which is the answer
  /// GetMyReadingPosition gives for the same episode.
  @$pb.TagNumber(3)
  ReadingPosition get position => $_getN(2);
  @$pb.TagNumber(3)
  set position(ReadingPosition value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasPosition() => $_has(2);
  @$pb.TagNumber(3)
  void clearPosition() => $_clearField(3);
  @$pb.TagNumber(3)
  ReadingPosition ensurePosition() => $_ensure(2);

  /// The last time the reader moved in this series, over every published
  /// episode of it they saved a position in or finished. It is the sort key of
  /// the list.
  @$pb.TagNumber(4)
  $core.String get lastActivityAt => $_getSZ(3);
  @$pb.TagNumber(4)
  set lastActivityAt($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLastActivityAt() => $_has(3);
  @$pb.TagNumber(4)
  void clearLastActivityAt() => $_clearField(4);

  /// What the reader may do with that episode's body. A client draws the row
  /// without a mark when it is EPISODE_ACCESS_UNSPECIFIED, which is what a server
  /// from before this field answers.
  @$pb.TagNumber(5)
  EpisodeAccess get access => $_getN(4);
  @$pb.TagNumber(5)
  set access(EpisodeAccess value) => $_setField(5, value);
  @$pb.TagNumber(5)
  $core.bool hasAccess() => $_has(4);
  @$pb.TagNumber(5)
  void clearAccess() => $_clearField(5);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: the reader's own most recent activity is the one
/// order a "continue reading" row has.
class ListMyRecentSeriesRequest extends $pb.GeneratedMessage {
  factory ListMyRecentSeriesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyRecentSeriesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyRecentSeriesRequest._();

  factory ListMyRecentSeriesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecentSeriesRequest()..mergeFromBuffer(data, registry);
  factory ListMyRecentSeriesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecentSeriesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyRecentSeriesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyRecentSeriesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecentSeriesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecentSeriesRequest copyWith(
          void Function(ListMyRecentSeriesRequest) updates) =>
      super.copyWith((message) => updates(message as ListMyRecentSeriesRequest))
          as ListMyRecentSeriesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyRecentSeriesRequest() / ListMyRecentSeriesRequest.new instead')
  static ListMyRecentSeriesRequest create() => ListMyRecentSeriesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyRecentSeriesRequest._();
  @$core.override
  ListMyRecentSeriesRequest createEmptyInstance() =>
      ListMyRecentSeriesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyRecentSeriesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyRecentSeriesRequest>(
          ListMyRecentSeriesRequest.$_createMessage);
  static ListMyRecentSeriesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyRecentSeriesResponse extends $pb.GeneratedMessage {
  factory ListMyRecentSeriesResponse({
    $core.Iterable<RecentSeries>? series,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListMyRecentSeriesResponse._();
    if (series != null) result.series.addAll(series);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListMyRecentSeriesResponse._();

  factory ListMyRecentSeriesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecentSeriesResponse()..mergeFromBuffer(data, registry);
  factory ListMyRecentSeriesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyRecentSeriesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyRecentSeriesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyRecentSeriesResponse.$_createMessage)
    ..pPM<RecentSeries>(1, _omitFieldNames ? '' : 'series',
        subBuilder: RecentSeries.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecentSeriesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyRecentSeriesResponse copyWith(
          void Function(ListMyRecentSeriesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyRecentSeriesResponse))
          as ListMyRecentSeriesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyRecentSeriesResponse() / ListMyRecentSeriesResponse.new instead')
  static ListMyRecentSeriesResponse create() => ListMyRecentSeriesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyRecentSeriesResponse._();
  @$core.override
  ListMyRecentSeriesResponse createEmptyInstance() =>
      ListMyRecentSeriesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyRecentSeriesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyRecentSeriesResponse>(
          ListMyRecentSeriesResponse.$_createMessage);
  static ListMyRecentSeriesResponse? _defaultInstance;

  /// Newest activity first.
  @$pb.TagNumber(1)
  $pb.PbList<RecentSeries> get series => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// One episode the reader has finished, with the series it belongs to, which is
/// what a reading history entry links to, names, and draws: the episode's own
/// eye-catch where it has one, and its series' eye-catch in its place.
class MyEpisodeRead extends $pb.GeneratedMessage {
  factory MyEpisodeRead({
    $0.Series? series,
    $0.Episode? episode,
    $core.String? readAt,
  }) {
    final result = MyEpisodeRead._();
    if (series != null) result.series = series;
    if (episode != null) result.episode = episode;
    if (readAt != null) result.readAt = readAt;
    return result;
  }

  MyEpisodeRead._();

  factory MyEpisodeRead.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyEpisodeRead()..mergeFromBuffer(data, registry);
  factory MyEpisodeRead.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyEpisodeRead()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'MyEpisodeRead',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: MyEpisodeRead.$_createMessage)
    ..aOM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOM<$0.Episode>(2, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aOS(3, _omitFieldNames ? '' : 'readAt')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyEpisodeRead clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyEpisodeRead copyWith(void Function(MyEpisodeRead) updates) =>
      super.copyWith((message) => updates(message as MyEpisodeRead))
          as MyEpisodeRead;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use MyEpisodeRead() / MyEpisodeRead.new instead')
  static MyEpisodeRead create() => MyEpisodeRead._();
  static $pb.GeneratedMessage $_createMessage() => MyEpisodeRead._();
  @$core.override
  MyEpisodeRead createEmptyInstance() => MyEpisodeRead._();
  @$core.pragma('dart2js:noInline')
  static MyEpisodeRead getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<MyEpisodeRead>(
          MyEpisodeRead.$_createMessage);
  static MyEpisodeRead? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Series get series => $_getN(0);
  @$pb.TagNumber(1)
  set series($0.Series value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSeries() => $_has(0);
  @$pb.TagNumber(1)
  void clearSeries() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Series ensureSeries() => $_ensure(0);

  @$pb.TagNumber(2)
  $0.Episode get episode => $_getN(1);
  @$pb.TagNumber(2)
  set episode($0.Episode value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisode() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisode() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Episode ensureEpisode() => $_ensure(1);

  /// When the reader first finished it. A re-read keeps this instant, so the
  /// history is ordered by when each episode was finished rather than by when
  /// it was last opened.
  @$pb.TagNumber(3)
  $core.String get readAt => $_getSZ(2);
  @$pb.TagNumber(3)
  set readAt($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasReadAt() => $_has(2);
  @$pb.TagNumber(3)
  void clearReadAt() => $_clearField(3);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: a reading history is read newest first, and the
/// reader has no second order to ask for.
class ListMyEpisodeReadsRequest extends $pb.GeneratedMessage {
  factory ListMyEpisodeReadsRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyEpisodeReadsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyEpisodeReadsRequest._();

  factory ListMyEpisodeReadsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyEpisodeReadsRequest()..mergeFromBuffer(data, registry);
  factory ListMyEpisodeReadsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyEpisodeReadsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyEpisodeReadsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyEpisodeReadsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyEpisodeReadsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyEpisodeReadsRequest copyWith(
          void Function(ListMyEpisodeReadsRequest) updates) =>
      super.copyWith((message) => updates(message as ListMyEpisodeReadsRequest))
          as ListMyEpisodeReadsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyEpisodeReadsRequest() / ListMyEpisodeReadsRequest.new instead')
  static ListMyEpisodeReadsRequest create() => ListMyEpisodeReadsRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyEpisodeReadsRequest._();
  @$core.override
  ListMyEpisodeReadsRequest createEmptyInstance() =>
      ListMyEpisodeReadsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyEpisodeReadsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyEpisodeReadsRequest>(
          ListMyEpisodeReadsRequest.$_createMessage);
  static ListMyEpisodeReadsRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyEpisodeReadsResponse extends $pb.GeneratedMessage {
  factory ListMyEpisodeReadsResponse({
    $core.Iterable<MyEpisodeRead>? reads,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListMyEpisodeReadsResponse._();
    if (reads != null) result.reads.addAll(reads);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListMyEpisodeReadsResponse._();

  factory ListMyEpisodeReadsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyEpisodeReadsResponse()..mergeFromBuffer(data, registry);
  factory ListMyEpisodeReadsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyEpisodeReadsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyEpisodeReadsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyEpisodeReadsResponse.$_createMessage)
    ..pPM<MyEpisodeRead>(1, _omitFieldNames ? '' : 'reads',
        subBuilder: MyEpisodeRead.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyEpisodeReadsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyEpisodeReadsResponse copyWith(
          void Function(ListMyEpisodeReadsResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyEpisodeReadsResponse))
          as ListMyEpisodeReadsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyEpisodeReadsResponse() / ListMyEpisodeReadsResponse.new instead')
  static ListMyEpisodeReadsResponse create() => ListMyEpisodeReadsResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyEpisodeReadsResponse._();
  @$core.override
  ListMyEpisodeReadsResponse createEmptyInstance() =>
      ListMyEpisodeReadsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyEpisodeReadsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyEpisodeReadsResponse>(
          ListMyEpisodeReadsResponse.$_createMessage);
  static ListMyEpisodeReadsResponse? _defaultInstance;

  /// Most recently finished first.
  @$pb.TagNumber(1)
  $pb.PbList<MyEpisodeRead> get reads => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

class DeleteMyReadingHistoryEntryRequest extends $pb.GeneratedMessage {
  factory DeleteMyReadingHistoryEntryRequest({
    $0.TenantContext? tenant,
    $core.String? episodeId,
  }) {
    final result = DeleteMyReadingHistoryEntryRequest._();
    if (tenant != null) result.tenant = tenant;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  DeleteMyReadingHistoryEntryRequest._();

  factory DeleteMyReadingHistoryEntryRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      DeleteMyReadingHistoryEntryRequest()..mergeFromBuffer(data, registry);
  factory DeleteMyReadingHistoryEntryRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      DeleteMyReadingHistoryEntryRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'DeleteMyReadingHistoryEntryRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: DeleteMyReadingHistoryEntryRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  DeleteMyReadingHistoryEntryRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  DeleteMyReadingHistoryEntryRequest copyWith(
          void Function(DeleteMyReadingHistoryEntryRequest) updates) =>
      super.copyWith((message) =>
              updates(message as DeleteMyReadingHistoryEntryRequest))
          as DeleteMyReadingHistoryEntryRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use DeleteMyReadingHistoryEntryRequest() / DeleteMyReadingHistoryEntryRequest.new instead')
  static DeleteMyReadingHistoryEntryRequest create() =>
      DeleteMyReadingHistoryEntryRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      DeleteMyReadingHistoryEntryRequest._();
  @$core.override
  DeleteMyReadingHistoryEntryRequest createEmptyInstance() =>
      DeleteMyReadingHistoryEntryRequest._();
  @$core.pragma('dart2js:noInline')
  static DeleteMyReadingHistoryEntryRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<DeleteMyReadingHistoryEntryRequest>(
          DeleteMyReadingHistoryEntryRequest.$_createMessage);
  static DeleteMyReadingHistoryEntryRequest? _defaultInstance;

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

  /// The episode to take out of the history.
  @$pb.TagNumber(2)
  $core.String get episodeId => $_getSZ(1);
  @$pb.TagNumber(2)
  set episodeId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisodeId() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisodeId() => $_clearField(2);
}

class DeleteMyReadingHistoryEntryResponse extends $pb.GeneratedMessage {
  factory DeleteMyReadingHistoryEntryResponse() =>
      DeleteMyReadingHistoryEntryResponse._();

  DeleteMyReadingHistoryEntryResponse._();

  factory DeleteMyReadingHistoryEntryResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      DeleteMyReadingHistoryEntryResponse()..mergeFromBuffer(data, registry);
  factory DeleteMyReadingHistoryEntryResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      DeleteMyReadingHistoryEntryResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'DeleteMyReadingHistoryEntryResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: DeleteMyReadingHistoryEntryResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  DeleteMyReadingHistoryEntryResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  DeleteMyReadingHistoryEntryResponse copyWith(
          void Function(DeleteMyReadingHistoryEntryResponse) updates) =>
      super.copyWith((message) =>
              updates(message as DeleteMyReadingHistoryEntryResponse))
          as DeleteMyReadingHistoryEntryResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use DeleteMyReadingHistoryEntryResponse() / DeleteMyReadingHistoryEntryResponse.new instead')
  static DeleteMyReadingHistoryEntryResponse create() =>
      DeleteMyReadingHistoryEntryResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      DeleteMyReadingHistoryEntryResponse._();
  @$core.override
  DeleteMyReadingHistoryEntryResponse createEmptyInstance() =>
      DeleteMyReadingHistoryEntryResponse._();
  @$core.pragma('dart2js:noInline')
  static DeleteMyReadingHistoryEntryResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              DeleteMyReadingHistoryEntryResponse>(
          DeleteMyReadingHistoryEntryResponse.$_createMessage);
  static DeleteMyReadingHistoryEntryResponse? _defaultInstance;
}

class ClearMyReadingHistoryRequest extends $pb.GeneratedMessage {
  factory ClearMyReadingHistoryRequest({
    $0.TenantContext? tenant,
  }) {
    final result = ClearMyReadingHistoryRequest._();
    if (tenant != null) result.tenant = tenant;
    return result;
  }

  ClearMyReadingHistoryRequest._();

  factory ClearMyReadingHistoryRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ClearMyReadingHistoryRequest()..mergeFromBuffer(data, registry);
  factory ClearMyReadingHistoryRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ClearMyReadingHistoryRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ClearMyReadingHistoryRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ClearMyReadingHistoryRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ClearMyReadingHistoryRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ClearMyReadingHistoryRequest copyWith(
          void Function(ClearMyReadingHistoryRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ClearMyReadingHistoryRequest))
          as ClearMyReadingHistoryRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ClearMyReadingHistoryRequest() / ClearMyReadingHistoryRequest.new instead')
  static ClearMyReadingHistoryRequest create() =>
      ClearMyReadingHistoryRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ClearMyReadingHistoryRequest._();
  @$core.override
  ClearMyReadingHistoryRequest createEmptyInstance() =>
      ClearMyReadingHistoryRequest._();
  @$core.pragma('dart2js:noInline')
  static ClearMyReadingHistoryRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ClearMyReadingHistoryRequest>(
          ClearMyReadingHistoryRequest.$_createMessage);
  static ClearMyReadingHistoryRequest? _defaultInstance;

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

class ClearMyReadingHistoryResponse extends $pb.GeneratedMessage {
  factory ClearMyReadingHistoryResponse() => ClearMyReadingHistoryResponse._();

  ClearMyReadingHistoryResponse._();

  factory ClearMyReadingHistoryResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ClearMyReadingHistoryResponse()..mergeFromBuffer(data, registry);
  factory ClearMyReadingHistoryResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ClearMyReadingHistoryResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ClearMyReadingHistoryResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ClearMyReadingHistoryResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ClearMyReadingHistoryResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ClearMyReadingHistoryResponse copyWith(
          void Function(ClearMyReadingHistoryResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ClearMyReadingHistoryResponse))
          as ClearMyReadingHistoryResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ClearMyReadingHistoryResponse() / ClearMyReadingHistoryResponse.new instead')
  static ClearMyReadingHistoryResponse create() =>
      ClearMyReadingHistoryResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ClearMyReadingHistoryResponse._();
  @$core.override
  ClearMyReadingHistoryResponse createEmptyInstance() =>
      ClearMyReadingHistoryResponse._();
  @$core.pragma('dart2js:noInline')
  static ClearMyReadingHistoryResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ClearMyReadingHistoryResponse>(
          ClearMyReadingHistoryResponse.$_createMessage);
  static ClearMyReadingHistoryResponse? _defaultInstance;
}

/// A public catalog target. The ID is interpreted according to type.
class FollowTarget extends $pb.GeneratedMessage {
  factory FollowTarget({
    FollowTargetType? type,
    $core.String? id,
  }) {
    final result = FollowTarget._();
    if (type != null) result.type = type;
    if (id != null) result.id = id;
    return result;
  }

  FollowTarget._();

  factory FollowTarget.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowTarget()..mergeFromBuffer(data, registry);
  factory FollowTarget.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowTarget()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'FollowTarget',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: FollowTarget.$_createMessage)
    ..aE<FollowTargetType>(1, _omitFieldNames ? '' : 'type',
        enumValues: FollowTargetType.values)
    ..aOS(3, _omitFieldNames ? '' : 'id')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowTarget clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowTarget copyWith(void Function(FollowTarget) updates) =>
      super.copyWith((message) => updates(message as FollowTarget))
          as FollowTarget;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use FollowTarget() / FollowTarget.new instead')
  static FollowTarget create() => FollowTarget._();
  static $pb.GeneratedMessage $_createMessage() => FollowTarget._();
  @$core.override
  FollowTarget createEmptyInstance() => FollowTarget._();
  @$core.pragma('dart2js:noInline')
  static FollowTarget getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<FollowTarget>(
          FollowTarget.$_createMessage);
  static FollowTarget? _defaultInstance;

  @$pb.TagNumber(1)
  FollowTargetType get type => $_getN(0);
  @$pb.TagNumber(1)
  set type(FollowTargetType value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasType() => $_has(0);
  @$pb.TagNumber(1)
  void clearType() => $_clearField(1);

  @$pb.TagNumber(3)
  $core.String get id => $_getSZ(1);
  @$pb.TagNumber(3)
  set id($core.String value) => $_setString(1, value);
  @$pb.TagNumber(3)
  $core.bool hasId() => $_has(1);
  @$pb.TagNumber(3)
  void clearId() => $_clearField(3);
}

/// The current member's state for one public target. This is deliberately kept
/// separate from CatalogService so catalog reads remain shared-cacheable.
class GetMyFollowStatusRequest extends $pb.GeneratedMessage {
  factory GetMyFollowStatusRequest({
    $0.TenantContext? tenant,
    FollowTarget? target,
    $0.ClientSurface? surface,
  }) {
    final result = GetMyFollowStatusRequest._();
    if (tenant != null) result.tenant = tenant;
    if (target != null) result.target = target;
    if (surface != null) result.surface = surface;
    return result;
  }

  GetMyFollowStatusRequest._();

  factory GetMyFollowStatusRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyFollowStatusRequest()..mergeFromBuffer(data, registry);
  factory GetMyFollowStatusRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyFollowStatusRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyFollowStatusRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyFollowStatusRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOM<FollowTarget>(2, _omitFieldNames ? '' : 'target',
        subBuilder: FollowTarget.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyFollowStatusRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyFollowStatusRequest copyWith(
          void Function(GetMyFollowStatusRequest) updates) =>
      super.copyWith((message) => updates(message as GetMyFollowStatusRequest))
          as GetMyFollowStatusRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyFollowStatusRequest() / GetMyFollowStatusRequest.new instead')
  static GetMyFollowStatusRequest create() => GetMyFollowStatusRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetMyFollowStatusRequest._();
  @$core.override
  GetMyFollowStatusRequest createEmptyInstance() =>
      GetMyFollowStatusRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMyFollowStatusRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyFollowStatusRequest>(
          GetMyFollowStatusRequest.$_createMessage);
  static GetMyFollowStatusRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  FollowTarget get target => $_getN(1);
  @$pb.TagNumber(2)
  set target(FollowTarget value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasTarget() => $_has(1);
  @$pb.TagNumber(2)
  void clearTarget() => $_clearField(2);
  @$pb.TagNumber(2)
  FollowTarget ensureTarget() => $_ensure(1);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

class GetMyFollowStatusResponse extends $pb.GeneratedMessage {
  factory GetMyFollowStatusResponse({
    $core.bool? isFollowing,
  }) {
    final result = GetMyFollowStatusResponse._();
    if (isFollowing != null) result.isFollowing = isFollowing;
    return result;
  }

  GetMyFollowStatusResponse._();

  factory GetMyFollowStatusResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyFollowStatusResponse()..mergeFromBuffer(data, registry);
  factory GetMyFollowStatusResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyFollowStatusResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyFollowStatusResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyFollowStatusResponse.$_createMessage)
    ..aOB(1, _omitFieldNames ? '' : 'isFollowing')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyFollowStatusResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyFollowStatusResponse copyWith(
          void Function(GetMyFollowStatusResponse) updates) =>
      super.copyWith((message) => updates(message as GetMyFollowStatusResponse))
          as GetMyFollowStatusResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyFollowStatusResponse() / GetMyFollowStatusResponse.new instead')
  static GetMyFollowStatusResponse create() => GetMyFollowStatusResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMyFollowStatusResponse._();
  @$core.override
  GetMyFollowStatusResponse createEmptyInstance() =>
      GetMyFollowStatusResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMyFollowStatusResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyFollowStatusResponse>(
          GetMyFollowStatusResponse.$_createMessage);
  static GetMyFollowStatusResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.bool get isFollowing => $_getBF(0);
  @$pb.TagNumber(1)
  set isFollowing($core.bool value) => $_setBool(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIsFollowing() => $_has(0);
  @$pb.TagNumber(1)
  void clearIsFollowing() => $_clearField(1);
}

class FollowRequest extends $pb.GeneratedMessage {
  factory FollowRequest({
    $0.TenantContext? tenant,
    FollowTarget? target,
    $0.ClientSurface? surface,
  }) {
    final result = FollowRequest._();
    if (tenant != null) result.tenant = tenant;
    if (target != null) result.target = target;
    if (surface != null) result.surface = surface;
    return result;
  }

  FollowRequest._();

  factory FollowRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowRequest()..mergeFromBuffer(data, registry);
  factory FollowRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'FollowRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: FollowRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOM<FollowTarget>(2, _omitFieldNames ? '' : 'target',
        subBuilder: FollowTarget.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowRequest copyWith(void Function(FollowRequest) updates) =>
      super.copyWith((message) => updates(message as FollowRequest))
          as FollowRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use FollowRequest() / FollowRequest.new instead')
  static FollowRequest create() => FollowRequest._();
  static $pb.GeneratedMessage $_createMessage() => FollowRequest._();
  @$core.override
  FollowRequest createEmptyInstance() => FollowRequest._();
  @$core.pragma('dart2js:noInline')
  static FollowRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<FollowRequest>(
          FollowRequest.$_createMessage);
  static FollowRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  FollowTarget get target => $_getN(1);
  @$pb.TagNumber(2)
  set target(FollowTarget value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasTarget() => $_has(1);
  @$pb.TagNumber(2)
  void clearTarget() => $_clearField(2);
  @$pb.TagNumber(2)
  FollowTarget ensureTarget() => $_ensure(1);

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

class FollowResponse extends $pb.GeneratedMessage {
  factory FollowResponse({
    $core.bool? isFollowing,
  }) {
    final result = FollowResponse._();
    if (isFollowing != null) result.isFollowing = isFollowing;
    return result;
  }

  FollowResponse._();

  factory FollowResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowResponse()..mergeFromBuffer(data, registry);
  factory FollowResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'FollowResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: FollowResponse.$_createMessage)
    ..aOB(1, _omitFieldNames ? '' : 'isFollowing')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowResponse copyWith(void Function(FollowResponse) updates) =>
      super.copyWith((message) => updates(message as FollowResponse))
          as FollowResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use FollowResponse() / FollowResponse.new instead')
  static FollowResponse create() => FollowResponse._();
  static $pb.GeneratedMessage $_createMessage() => FollowResponse._();
  @$core.override
  FollowResponse createEmptyInstance() => FollowResponse._();
  @$core.pragma('dart2js:noInline')
  static FollowResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<FollowResponse>(
          FollowResponse.$_createMessage);
  static FollowResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.bool get isFollowing => $_getBF(0);
  @$pb.TagNumber(1)
  set isFollowing($core.bool value) => $_setBool(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIsFollowing() => $_has(0);
  @$pb.TagNumber(1)
  void clearIsFollowing() => $_clearField(1);
}

class UnfollowRequest extends $pb.GeneratedMessage {
  factory UnfollowRequest({
    $0.TenantContext? tenant,
    FollowTarget? target,
    $0.ClientSurface? surface,
  }) {
    final result = UnfollowRequest._();
    if (tenant != null) result.tenant = tenant;
    if (target != null) result.target = target;
    if (surface != null) result.surface = surface;
    return result;
  }

  UnfollowRequest._();

  factory UnfollowRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UnfollowRequest()..mergeFromBuffer(data, registry);
  factory UnfollowRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UnfollowRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'UnfollowRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: UnfollowRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOM<FollowTarget>(2, _omitFieldNames ? '' : 'target',
        subBuilder: FollowTarget.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UnfollowRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UnfollowRequest copyWith(void Function(UnfollowRequest) updates) =>
      super.copyWith((message) => updates(message as UnfollowRequest))
          as UnfollowRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use UnfollowRequest() / UnfollowRequest.new instead')
  static UnfollowRequest create() => UnfollowRequest._();
  static $pb.GeneratedMessage $_createMessage() => UnfollowRequest._();
  @$core.override
  UnfollowRequest createEmptyInstance() => UnfollowRequest._();
  @$core.pragma('dart2js:noInline')
  static UnfollowRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<UnfollowRequest>(
          UnfollowRequest.$_createMessage);
  static UnfollowRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  FollowTarget get target => $_getN(1);
  @$pb.TagNumber(2)
  set target(FollowTarget value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasTarget() => $_has(1);
  @$pb.TagNumber(2)
  void clearTarget() => $_clearField(2);
  @$pb.TagNumber(2)
  FollowTarget ensureTarget() => $_ensure(1);

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

class UnfollowResponse extends $pb.GeneratedMessage {
  factory UnfollowResponse({
    $core.bool? isFollowing,
  }) {
    final result = UnfollowResponse._();
    if (isFollowing != null) result.isFollowing = isFollowing;
    return result;
  }

  UnfollowResponse._();

  factory UnfollowResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UnfollowResponse()..mergeFromBuffer(data, registry);
  factory UnfollowResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UnfollowResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'UnfollowResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: UnfollowResponse.$_createMessage)
    ..aOB(1, _omitFieldNames ? '' : 'isFollowing')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UnfollowResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UnfollowResponse copyWith(void Function(UnfollowResponse) updates) =>
      super.copyWith((message) => updates(message as UnfollowResponse))
          as UnfollowResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use UnfollowResponse() / UnfollowResponse.new instead')
  static UnfollowResponse create() => UnfollowResponse._();
  static $pb.GeneratedMessage $_createMessage() => UnfollowResponse._();
  @$core.override
  UnfollowResponse createEmptyInstance() => UnfollowResponse._();
  @$core.pragma('dart2js:noInline')
  static UnfollowResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<UnfollowResponse>(
          UnfollowResponse.$_createMessage);
  static UnfollowResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.bool get isFollowing => $_getBF(0);
  @$pb.TagNumber(1)
  set isFollowing($core.bool value) => $_setBool(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIsFollowing() => $_has(0);
  @$pb.TagNumber(1)
  void clearIsFollowing() => $_clearField(1);
}

/// One currently public target followed by the authenticated member.
class MyFollow extends $pb.GeneratedMessage {
  factory MyFollow({
    FollowTargetType? targetType,
    $core.String? targetPublicId,
    $core.String? followedAt,
    $core.String? targetId,
    $core.String? targetName,
    $core.String? targetNameLocale,
  }) {
    final result = MyFollow._();
    if (targetType != null) result.targetType = targetType;
    if (targetPublicId != null) result.targetPublicId = targetPublicId;
    if (followedAt != null) result.followedAt = followedAt;
    if (targetId != null) result.targetId = targetId;
    if (targetName != null) result.targetName = targetName;
    if (targetNameLocale != null) result.targetNameLocale = targetNameLocale;
    return result;
  }

  MyFollow._();

  factory MyFollow.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyFollow()..mergeFromBuffer(data, registry);
  factory MyFollow.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyFollow()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'MyFollow',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: MyFollow.$_createMessage)
    ..aE<FollowTargetType>(1, _omitFieldNames ? '' : 'targetType',
        enumValues: FollowTargetType.values)
    ..aOS(2, _omitFieldNames ? '' : 'targetPublicId')
    ..aOS(3, _omitFieldNames ? '' : 'followedAt')
    ..aOS(4, _omitFieldNames ? '' : 'targetId')
    ..aOS(5, _omitFieldNames ? '' : 'targetName')
    ..aOS(6, _omitFieldNames ? '' : 'targetNameLocale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyFollow clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyFollow copyWith(void Function(MyFollow) updates) =>
      super.copyWith((message) => updates(message as MyFollow)) as MyFollow;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use MyFollow() / MyFollow.new instead')
  static MyFollow create() => MyFollow._();
  static $pb.GeneratedMessage $_createMessage() => MyFollow._();
  @$core.override
  MyFollow createEmptyInstance() => MyFollow._();
  @$core.pragma('dart2js:noInline')
  static MyFollow getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<MyFollow>(MyFollow.$_createMessage);
  static MyFollow? _defaultInstance;

  /// Explicitly distinguishes episode, creator, and series follows in a mixed timeline.
  @$pb.TagNumber(1)
  FollowTargetType get targetType => $_getN(0);
  @$pb.TagNumber(1)
  set targetType(FollowTargetType value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTargetType() => $_has(0);
  @$pb.TagNumber(1)
  void clearTargetType() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get targetPublicId => $_getSZ(1);
  @$pb.TagNumber(2)
  set targetPublicId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasTargetPublicId() => $_has(1);
  @$pb.TagNumber(2)
  void clearTargetPublicId() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get followedAt => $_getSZ(2);
  @$pb.TagNumber(3)
  set followedAt($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasFollowedAt() => $_has(2);
  @$pb.TagNumber(3)
  void clearFollowedAt() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get targetId => $_getSZ(3);
  @$pb.TagNumber(4)
  set targetId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasTargetId() => $_has(3);
  @$pb.TagNumber(4)
  void clearTargetId() => $_clearField(4);

  /// The title of the series or the episode, in the translation for the
  /// request's locale, else the tenant's default locale's, else the oldest one,
  /// or the name of the Author. A server that predates the field leaves it
  /// empty.
  @$pb.TagNumber(5)
  $core.String get targetName => $_getSZ(4);
  @$pb.TagNumber(5)
  set targetName($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasTargetName() => $_has(4);
  @$pb.TagNumber(5)
  void clearTargetName() => $_clearField(5);

  /// The locale of the translation `target_name` comes from, which can differ
  /// from the one asked for. Empty for an Author, whose name is not translated.
  @$pb.TagNumber(6)
  $core.String get targetNameLocale => $_getSZ(5);
  @$pb.TagNumber(6)
  set targetNameLocale($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasTargetNameLocale() => $_has(5);
  @$pb.TagNumber(6)
  void clearTargetNameLocale() => $_clearField(6);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
class ListMyFollowsRequest extends $pb.GeneratedMessage {
  factory ListMyFollowsRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyFollowsRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyFollowsRequest._();

  factory ListMyFollowsRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowsRequest()..mergeFromBuffer(data, registry);
  factory ListMyFollowsRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowsRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyFollowsRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyFollowsRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowsRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowsRequest copyWith(void Function(ListMyFollowsRequest) updates) =>
      super.copyWith((message) => updates(message as ListMyFollowsRequest))
          as ListMyFollowsRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyFollowsRequest() / ListMyFollowsRequest.new instead')
  static ListMyFollowsRequest create() => ListMyFollowsRequest._();
  static $pb.GeneratedMessage $_createMessage() => ListMyFollowsRequest._();
  @$core.override
  ListMyFollowsRequest createEmptyInstance() => ListMyFollowsRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyFollowsRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyFollowsRequest>(
          ListMyFollowsRequest.$_createMessage);
  static ListMyFollowsRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale, which picks the translation every series and episode
  /// is named in. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyFollowsResponse extends $pb.GeneratedMessage {
  factory ListMyFollowsResponse({
    $core.Iterable<MyFollow>? follows,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListMyFollowsResponse._();
    if (follows != null) result.follows.addAll(follows);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListMyFollowsResponse._();

  factory ListMyFollowsResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowsResponse()..mergeFromBuffer(data, registry);
  factory ListMyFollowsResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowsResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyFollowsResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyFollowsResponse.$_createMessage)
    ..pPM<MyFollow>(1, _omitFieldNames ? '' : 'follows',
        subBuilder: MyFollow.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowsResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowsResponse copyWith(
          void Function(ListMyFollowsResponse) updates) =>
      super.copyWith((message) => updates(message as ListMyFollowsResponse))
          as ListMyFollowsResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyFollowsResponse() / ListMyFollowsResponse.new instead')
  static ListMyFollowsResponse create() => ListMyFollowsResponse._();
  static $pb.GeneratedMessage $_createMessage() => ListMyFollowsResponse._();
  @$core.override
  ListMyFollowsResponse createEmptyInstance() => ListMyFollowsResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyFollowsResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyFollowsResponse>(
          ListMyFollowsResponse.$_createMessage);
  static ListMyFollowsResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<MyFollow> get follows => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// One episode that has arrived in what a member follows: the episode, and the
/// series it belongs to, which is what the row links to and names.
class FollowUpdate extends $pb.GeneratedMessage {
  factory FollowUpdate({
    $0.Series? series,
    $0.Episode? episode,
    EpisodeAccess? access,
    $core.bool? finished,
  }) {
    final result = FollowUpdate._();
    if (series != null) result.series = series;
    if (episode != null) result.episode = episode;
    if (access != null) result.access = access;
    if (finished != null) result.finished = finished;
    return result;
  }

  FollowUpdate._();

  factory FollowUpdate.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowUpdate()..mergeFromBuffer(data, registry);
  factory FollowUpdate.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      FollowUpdate()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'FollowUpdate',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: FollowUpdate.$_createMessage)
    ..aOM<$0.Series>(1, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aOM<$0.Episode>(2, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aE<EpisodeAccess>(3, _omitFieldNames ? '' : 'access',
        enumValues: EpisodeAccess.values)
    ..aOB(4, _omitFieldNames ? '' : 'finished')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowUpdate clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  FollowUpdate copyWith(void Function(FollowUpdate) updates) =>
      super.copyWith((message) => updates(message as FollowUpdate))
          as FollowUpdate;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use FollowUpdate() / FollowUpdate.new instead')
  static FollowUpdate create() => FollowUpdate._();
  static $pb.GeneratedMessage $_createMessage() => FollowUpdate._();
  @$core.override
  FollowUpdate createEmptyInstance() => FollowUpdate._();
  @$core.pragma('dart2js:noInline')
  static FollowUpdate getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<FollowUpdate>(
          FollowUpdate.$_createMessage);
  static FollowUpdate? _defaultInstance;

  @$pb.TagNumber(1)
  $0.Series get series => $_getN(0);
  @$pb.TagNumber(1)
  set series($0.Series value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasSeries() => $_has(0);
  @$pb.TagNumber(1)
  void clearSeries() => $_clearField(1);
  @$pb.TagNumber(1)
  $0.Series ensureSeries() => $_ensure(0);

  @$pb.TagNumber(2)
  $0.Episode get episode => $_getN(1);
  @$pb.TagNumber(2)
  set episode($0.Episode value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisode() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisode() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Episode ensureEpisode() => $_ensure(1);

  /// What the reader may do with the episode's body. A client draws the row
  /// without a mark when it is EPISODE_ACCESS_UNSPECIFIED, which is what a server
  /// from before this field answers.
  @$pb.TagNumber(3)
  EpisodeAccess get access => $_getN(2);
  @$pb.TagNumber(3)
  set access(EpisodeAccess value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasAccess() => $_has(2);
  @$pb.TagNumber(3)
  void clearAccess() => $_clearField(3);

  /// Whether the reader has finished the episode, which
  /// GetMySeriesProgressResponse.finished_episode_public_ids reports for a
  /// series.
  @$pb.TagNumber(4)
  $core.bool get finished => $_getBF(3);
  @$pb.TagNumber(4)
  set finished($core.bool value) => $_setBool(3, value);
  @$pb.TagNumber(4)
  $core.bool hasFinished() => $_has(3);
  @$pb.TagNumber(4)
  void clearFinished() => $_clearField(4);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
/// There is no order field: what is new is read newest first, and a member has
/// no second order to ask for.
class ListMyFollowUpdatesRequest extends $pb.GeneratedMessage {
  factory ListMyFollowUpdatesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyFollowUpdatesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyFollowUpdatesRequest._();

  factory ListMyFollowUpdatesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowUpdatesRequest()..mergeFromBuffer(data, registry);
  factory ListMyFollowUpdatesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowUpdatesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyFollowUpdatesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyFollowUpdatesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowUpdatesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowUpdatesRequest copyWith(
          void Function(ListMyFollowUpdatesRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyFollowUpdatesRequest))
          as ListMyFollowUpdatesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyFollowUpdatesRequest() / ListMyFollowUpdatesRequest.new instead')
  static ListMyFollowUpdatesRequest create() => ListMyFollowUpdatesRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyFollowUpdatesRequest._();
  @$core.override
  ListMyFollowUpdatesRequest createEmptyInstance() =>
      ListMyFollowUpdatesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyFollowUpdatesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyFollowUpdatesRequest>(
          ListMyFollowUpdatesRequest.$_createMessage);
  static ListMyFollowUpdatesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyFollowUpdatesResponse extends $pb.GeneratedMessage {
  factory ListMyFollowUpdatesResponse({
    $core.Iterable<FollowUpdate>? updates,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListMyFollowUpdatesResponse._();
    if (updates != null) result.updates.addAll(updates);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListMyFollowUpdatesResponse._();

  factory ListMyFollowUpdatesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowUpdatesResponse()..mergeFromBuffer(data, registry);
  factory ListMyFollowUpdatesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyFollowUpdatesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyFollowUpdatesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyFollowUpdatesResponse.$_createMessage)
    ..pPM<FollowUpdate>(1, _omitFieldNames ? '' : 'updates',
        subBuilder: FollowUpdate.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowUpdatesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyFollowUpdatesResponse copyWith(
          void Function(ListMyFollowUpdatesResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ListMyFollowUpdatesResponse))
          as ListMyFollowUpdatesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyFollowUpdatesResponse() / ListMyFollowUpdatesResponse.new instead')
  static ListMyFollowUpdatesResponse create() =>
      ListMyFollowUpdatesResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ListMyFollowUpdatesResponse._();
  @$core.override
  ListMyFollowUpdatesResponse createEmptyInstance() =>
      ListMyFollowUpdatesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyFollowUpdatesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyFollowUpdatesResponse>(
          ListMyFollowUpdatesResponse.$_createMessage);
  static ListMyFollowUpdatesResponse? _defaultInstance;

  /// Most recently published first.
  @$pb.TagNumber(1)
  $pb.PbList<FollowUpdate> get updates => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// Records the authenticated reader's reaction to one episode, on the 1-5 scale
/// with no neutral point: more is better, and there is no way to call an episode
/// bad. A rating cannot be taken back or lowered, so there is no RPC for either,
/// and pressing again only ever raises the score towards its ceiling.
class RateEpisodeRequest extends $pb.GeneratedMessage {
  factory RateEpisodeRequest({
    $0.TenantContext? tenant,
    $core.int? presses,
    $0.ClientSurface? surface,
    $core.String? episodeId,
  }) {
    final result = RateEpisodeRequest._();
    if (tenant != null) result.tenant = tenant;
    if (presses != null) result.presses = presses;
    if (surface != null) result.surface = surface;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  RateEpisodeRequest._();

  factory RateEpisodeRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RateEpisodeRequest()..mergeFromBuffer(data, registry);
  factory RateEpisodeRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RateEpisodeRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RateEpisodeRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RateEpisodeRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(3, _omitFieldNames ? '' : 'presses')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RateEpisodeRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RateEpisodeRequest copyWith(void Function(RateEpisodeRequest) updates) =>
      super.copyWith((message) => updates(message as RateEpisodeRequest))
          as RateEpisodeRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use RateEpisodeRequest() / RateEpisodeRequest.new instead')
  static RateEpisodeRequest create() => RateEpisodeRequest._();
  static $pb.GeneratedMessage $_createMessage() => RateEpisodeRequest._();
  @$core.override
  RateEpisodeRequest createEmptyInstance() => RateEpisodeRequest._();
  @$core.pragma('dart2js:noInline')
  static RateEpisodeRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<RateEpisodeRequest>(
          RateEpisodeRequest.$_createMessage);
  static RateEpisodeRequest? _defaultInstance;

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

  /// How many presses this call reports, so a client that batched a burst of
  /// them makes one request. <= 0 counts as one, and anything above 5 is capped.
  /// Ignored in EPISODE_RATING_MODE_SINGLE, where one press is the whole rating.
  @$pb.TagNumber(3)
  $core.int get presses => $_getIZ(1);
  @$pb.TagNumber(3)
  set presses($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(3)
  $core.bool hasPresses() => $_has(1);
  @$pb.TagNumber(3)
  void clearPresses() => $_clearField(3);

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  @$pb.TagNumber(5)
  $core.String get episodeId => $_getSZ(3);
  @$pb.TagNumber(5)
  set episodeId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasEpisodeId() => $_has(3);
  @$pb.TagNumber(5)
  void clearEpisodeId() => $_clearField(5);
}

class RateEpisodeResponse extends $pb.GeneratedMessage {
  factory RateEpisodeResponse({
    $core.int? score,
    $fixnum.Int64? ratingCount,
    EpisodeRatingMode? mode,
  }) {
    final result = RateEpisodeResponse._();
    if (score != null) result.score = score;
    if (ratingCount != null) result.ratingCount = ratingCount;
    if (mode != null) result.mode = mode;
    return result;
  }

  RateEpisodeResponse._();

  factory RateEpisodeResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RateEpisodeResponse()..mergeFromBuffer(data, registry);
  factory RateEpisodeResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RateEpisodeResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RateEpisodeResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RateEpisodeResponse.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'score')
    ..aInt64(2, _omitFieldNames ? '' : 'ratingCount')
    ..aE<EpisodeRatingMode>(3, _omitFieldNames ? '' : 'mode',
        enumValues: EpisodeRatingMode.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RateEpisodeResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RateEpisodeResponse copyWith(void Function(RateEpisodeResponse) updates) =>
      super.copyWith((message) => updates(message as RateEpisodeResponse))
          as RateEpisodeResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core
      .Deprecated('Use RateEpisodeResponse() / RateEpisodeResponse.new instead')
  static RateEpisodeResponse create() => RateEpisodeResponse._();
  static $pb.GeneratedMessage $_createMessage() => RateEpisodeResponse._();
  @$core.override
  RateEpisodeResponse createEmptyInstance() => RateEpisodeResponse._();
  @$core.pragma('dart2js:noInline')
  static RateEpisodeResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<RateEpisodeResponse>(
          RateEpisodeResponse.$_createMessage);
  static RateEpisodeResponse? _defaultInstance;

  /// The reader's score after this call, 1 to 5.
  @$pb.TagNumber(1)
  $core.int get score => $_getIZ(0);
  @$pb.TagNumber(1)
  set score($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasScore() => $_has(0);
  @$pb.TagNumber(1)
  void clearScore() => $_clearField(1);

  /// How many readers have rated this episode, the same figure
  /// `publira.types.v1.Episode.rating_count` carries. It counts readers rather
  /// than presses, so it means the same thing whichever mode the tenant chose.
  @$pb.TagNumber(2)
  $fixnum.Int64 get ratingCount => $_getI64(1);
  @$pb.TagNumber(2)
  set ratingCount($fixnum.Int64 value) => $_setInt64(1, value);
  @$pb.TagNumber(2)
  $core.bool hasRatingCount() => $_has(1);
  @$pb.TagNumber(2)
  void clearRatingCount() => $_clearField(2);

  @$pb.TagNumber(3)
  EpisodeRatingMode get mode => $_getN(2);
  @$pb.TagNumber(3)
  set mode(EpisodeRatingMode value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasMode() => $_has(2);
  @$pb.TagNumber(3)
  void clearMode() => $_clearField(3);
}

class GetMyEpisodeRatingRequest extends $pb.GeneratedMessage {
  factory GetMyEpisodeRatingRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? episodeId,
  }) {
    final result = GetMyEpisodeRatingRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (episodeId != null) result.episodeId = episodeId;
    return result;
  }

  GetMyEpisodeRatingRequest._();

  factory GetMyEpisodeRatingRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyEpisodeRatingRequest()..mergeFromBuffer(data, registry);
  factory GetMyEpisodeRatingRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyEpisodeRatingRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyEpisodeRatingRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyEpisodeRatingRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'episodeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyEpisodeRatingRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyEpisodeRatingRequest copyWith(
          void Function(GetMyEpisodeRatingRequest) updates) =>
      super.copyWith((message) => updates(message as GetMyEpisodeRatingRequest))
          as GetMyEpisodeRatingRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyEpisodeRatingRequest() / GetMyEpisodeRatingRequest.new instead')
  static GetMyEpisodeRatingRequest create() => GetMyEpisodeRatingRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMyEpisodeRatingRequest._();
  @$core.override
  GetMyEpisodeRatingRequest createEmptyInstance() =>
      GetMyEpisodeRatingRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMyEpisodeRatingRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyEpisodeRatingRequest>(
          GetMyEpisodeRatingRequest.$_createMessage);
  static GetMyEpisodeRatingRequest? _defaultInstance;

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

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(4)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(4)
  void clearEpisodeId() => $_clearField(4);
}

class GetMyEpisodeRatingResponse extends $pb.GeneratedMessage {
  factory GetMyEpisodeRatingResponse({
    $core.int? score,
    $fixnum.Int64? ratingCount,
    EpisodeRatingMode? mode,
    $core.bool? readerCredited,
    $core.bool? readerIsStaff,
  }) {
    final result = GetMyEpisodeRatingResponse._();
    if (score != null) result.score = score;
    if (ratingCount != null) result.ratingCount = ratingCount;
    if (mode != null) result.mode = mode;
    if (readerCredited != null) result.readerCredited = readerCredited;
    if (readerIsStaff != null) result.readerIsStaff = readerIsStaff;
    return result;
  }

  GetMyEpisodeRatingResponse._();

  factory GetMyEpisodeRatingResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyEpisodeRatingResponse()..mergeFromBuffer(data, registry);
  factory GetMyEpisodeRatingResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyEpisodeRatingResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyEpisodeRatingResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyEpisodeRatingResponse.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'score')
    ..aInt64(2, _omitFieldNames ? '' : 'ratingCount')
    ..aE<EpisodeRatingMode>(3, _omitFieldNames ? '' : 'mode',
        enumValues: EpisodeRatingMode.values)
    ..aOB(4, _omitFieldNames ? '' : 'readerCredited')
    ..aOB(5, _omitFieldNames ? '' : 'readerIsStaff')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyEpisodeRatingResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyEpisodeRatingResponse copyWith(
          void Function(GetMyEpisodeRatingResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetMyEpisodeRatingResponse))
          as GetMyEpisodeRatingResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyEpisodeRatingResponse() / GetMyEpisodeRatingResponse.new instead')
  static GetMyEpisodeRatingResponse create() => GetMyEpisodeRatingResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMyEpisodeRatingResponse._();
  @$core.override
  GetMyEpisodeRatingResponse createEmptyInstance() =>
      GetMyEpisodeRatingResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMyEpisodeRatingResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyEpisodeRatingResponse>(
          GetMyEpisodeRatingResponse.$_createMessage);
  static GetMyEpisodeRatingResponse? _defaultInstance;

  /// 0 when this reader has not rated the episode, 1 to 5 once they have.
  @$pb.TagNumber(1)
  $core.int get score => $_getIZ(0);
  @$pb.TagNumber(1)
  set score($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasScore() => $_has(0);
  @$pb.TagNumber(1)
  void clearScore() => $_clearField(1);

  @$pb.TagNumber(2)
  $fixnum.Int64 get ratingCount => $_getI64(1);
  @$pb.TagNumber(2)
  set ratingCount($fixnum.Int64 value) => $_setInt64(1, value);
  @$pb.TagNumber(2)
  $core.bool hasRatingCount() => $_has(1);
  @$pb.TagNumber(2)
  void clearRatingCount() => $_clearField(2);

  @$pb.TagNumber(3)
  EpisodeRatingMode get mode => $_getN(2);
  @$pb.TagNumber(3)
  set mode(EpisodeRatingMode value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasMode() => $_has(2);
  @$pb.TagNumber(3)
  void clearMode() => $_clearField(3);

  /// Whether the reader's account is linked to a creator the episode credits,
  /// free or not. RateEpisode refuses such a reader, so a client can withhold
  /// the control instead of offering a press that ends in that refusal.
  @$pb.TagNumber(4)
  $core.bool get readerCredited => $_getBF(3);
  @$pb.TagNumber(4)
  set readerCredited($core.bool value) => $_setBool(3, value);
  @$pb.TagNumber(4)
  $core.bool hasReaderCredited() => $_has(3);
  @$pb.TagNumber(4)
  void clearReaderCredited() => $_clearField(4);

  /// Whether the reader's account holds a staff role in the tenant, which
  /// RateEpisode refuses the same way, free episode or not.
  @$pb.TagNumber(5)
  $core.bool get readerIsStaff => $_getBF(4);
  @$pb.TagNumber(5)
  set readerIsStaff($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(5)
  $core.bool hasReaderIsStaff() => $_has(4);
  @$pb.TagNumber(5)
  void clearReaderIsStaff() => $_clearField(5);
}

class GetMySeriesRatingRequest extends $pb.GeneratedMessage {
  factory GetMySeriesRatingRequest({
    $0.TenantContext? tenant,
    $0.ClientSurface? surface,
    $core.String? seriesId,
  }) {
    final result = GetMySeriesRatingRequest._();
    if (tenant != null) result.tenant = tenant;
    if (surface != null) result.surface = surface;
    if (seriesId != null) result.seriesId = seriesId;
    return result;
  }

  GetMySeriesRatingRequest._();

  factory GetMySeriesRatingRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesRatingRequest()..mergeFromBuffer(data, registry);
  factory GetMySeriesRatingRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesRatingRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySeriesRatingRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySeriesRatingRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(4, _omitFieldNames ? '' : 'seriesId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesRatingRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesRatingRequest copyWith(
          void Function(GetMySeriesRatingRequest) updates) =>
      super.copyWith((message) => updates(message as GetMySeriesRatingRequest))
          as GetMySeriesRatingRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySeriesRatingRequest() / GetMySeriesRatingRequest.new instead')
  static GetMySeriesRatingRequest create() => GetMySeriesRatingRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetMySeriesRatingRequest._();
  @$core.override
  GetMySeriesRatingRequest createEmptyInstance() =>
      GetMySeriesRatingRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMySeriesRatingRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySeriesRatingRequest>(
          GetMySeriesRatingRequest.$_createMessage);
  static GetMySeriesRatingRequest? _defaultInstance;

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

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(1);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(1);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get seriesId => $_getSZ(2);
  @$pb.TagNumber(4)
  set seriesId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasSeriesId() => $_has(2);
  @$pb.TagNumber(4)
  void clearSeriesId() => $_clearField(4);
}

class GetMySeriesRatingResponse extends $pb.GeneratedMessage {
  factory GetMySeriesRatingResponse({
    $core.double? ratingAverage,
    $core.int? ratedEpisodeCount,
  }) {
    final result = GetMySeriesRatingResponse._();
    if (ratingAverage != null) result.ratingAverage = ratingAverage;
    if (ratedEpisodeCount != null) result.ratedEpisodeCount = ratedEpisodeCount;
    return result;
  }

  GetMySeriesRatingResponse._();

  factory GetMySeriesRatingResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesRatingResponse()..mergeFromBuffer(data, registry);
  factory GetMySeriesRatingResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMySeriesRatingResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMySeriesRatingResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMySeriesRatingResponse.$_createMessage)
    ..aD(1, _omitFieldNames ? '' : 'ratingAverage')
    ..aI(2, _omitFieldNames ? '' : 'ratedEpisodeCount')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesRatingResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMySeriesRatingResponse copyWith(
          void Function(GetMySeriesRatingResponse) updates) =>
      super.copyWith((message) => updates(message as GetMySeriesRatingResponse))
          as GetMySeriesRatingResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMySeriesRatingResponse() / GetMySeriesRatingResponse.new instead')
  static GetMySeriesRatingResponse create() => GetMySeriesRatingResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetMySeriesRatingResponse._();
  @$core.override
  GetMySeriesRatingResponse createEmptyInstance() =>
      GetMySeriesRatingResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMySeriesRatingResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMySeriesRatingResponse>(
          GetMySeriesRatingResponse.$_createMessage);
  static GetMySeriesRatingResponse? _defaultInstance;

  /// The mean of the scores this reader gave the series' episodes, to one
  /// decimal, and 0 when they have reacted to none of them. It is the reader's
  /// own statement rather than a rate over a cohort, so it is neither pulled
  /// towards a mean nor held to the bottom of the scale the way
  /// `publira.types.v1.Series.rating_average` is.
  @$pb.TagNumber(1)
  $core.double get ratingAverage => $_getN(0);
  @$pb.TagNumber(1)
  set ratingAverage($core.double value) => $_setDouble(0, value);
  @$pb.TagNumber(1)
  $core.bool hasRatingAverage() => $_has(0);
  @$pb.TagNumber(1)
  void clearRatingAverage() => $_clearField(1);

  /// How many of the series' episodes this reader has reacted to, which is what
  /// the figure above is the mean of.
  @$pb.TagNumber(2)
  $core.int get ratedEpisodeCount => $_getIZ(1);
  @$pb.TagNumber(2)
  set ratedEpisodeCount($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasRatedEpisodeCount() => $_has(1);
  @$pb.TagNumber(2)
  void clearRatedEpisodeCount() => $_clearField(2);
}

/// A public catalog target. The ID is interpreted according to type.
class ContentViewTarget extends $pb.GeneratedMessage {
  factory ContentViewTarget({
    ContentViewTargetType? type,
    $core.String? id,
  }) {
    final result = ContentViewTarget._();
    if (type != null) result.type = type;
    if (id != null) result.id = id;
    return result;
  }

  ContentViewTarget._();

  factory ContentViewTarget.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ContentViewTarget()..mergeFromBuffer(data, registry);
  factory ContentViewTarget.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ContentViewTarget()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ContentViewTarget',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ContentViewTarget.$_createMessage)
    ..aE<ContentViewTargetType>(1, _omitFieldNames ? '' : 'type',
        enumValues: ContentViewTargetType.values)
    ..aOS(3, _omitFieldNames ? '' : 'id')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ContentViewTarget clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ContentViewTarget copyWith(void Function(ContentViewTarget) updates) =>
      super.copyWith((message) => updates(message as ContentViewTarget))
          as ContentViewTarget;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use ContentViewTarget() / ContentViewTarget.new instead')
  static ContentViewTarget create() => ContentViewTarget._();
  static $pb.GeneratedMessage $_createMessage() => ContentViewTarget._();
  @$core.override
  ContentViewTarget createEmptyInstance() => ContentViewTarget._();
  @$core.pragma('dart2js:noInline')
  static ContentViewTarget getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<ContentViewTarget>(
          ContentViewTarget.$_createMessage);
  static ContentViewTarget? _defaultInstance;

  @$pb.TagNumber(1)
  ContentViewTargetType get type => $_getN(0);
  @$pb.TagNumber(1)
  set type(ContentViewTargetType value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasType() => $_has(0);
  @$pb.TagNumber(1)
  void clearType() => $_clearField(1);

  @$pb.TagNumber(3)
  $core.String get id => $_getSZ(1);
  @$pb.TagNumber(3)
  set id($core.String value) => $_setString(1, value);
  @$pb.TagNumber(3)
  $core.bool hasId() => $_has(1);
  @$pb.TagNumber(3)
  void clearId() => $_clearField(3);
}

/// Records that a reader opened the target's detail page.
class RecordContentViewRequest extends $pb.GeneratedMessage {
  factory RecordContentViewRequest({
    $0.TenantContext? tenant,
    ContentViewTarget? target,
    $0.ClientSurface? surface,
  }) {
    final result = RecordContentViewRequest._();
    if (tenant != null) result.tenant = tenant;
    if (target != null) result.target = target;
    if (surface != null) result.surface = surface;
    return result;
  }

  RecordContentViewRequest._();

  factory RecordContentViewRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecordContentViewRequest()..mergeFromBuffer(data, registry);
  factory RecordContentViewRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecordContentViewRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RecordContentViewRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RecordContentViewRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOM<ContentViewTarget>(2, _omitFieldNames ? '' : 'target',
        subBuilder: ContentViewTarget.$_createMessage)
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecordContentViewRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecordContentViewRequest copyWith(
          void Function(RecordContentViewRequest) updates) =>
      super.copyWith((message) => updates(message as RecordContentViewRequest))
          as RecordContentViewRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use RecordContentViewRequest() / RecordContentViewRequest.new instead')
  static RecordContentViewRequest create() => RecordContentViewRequest._();
  static $pb.GeneratedMessage $_createMessage() => RecordContentViewRequest._();
  @$core.override
  RecordContentViewRequest createEmptyInstance() =>
      RecordContentViewRequest._();
  @$core.pragma('dart2js:noInline')
  static RecordContentViewRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<RecordContentViewRequest>(
          RecordContentViewRequest.$_createMessage);
  static RecordContentViewRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  ContentViewTarget get target => $_getN(1);
  @$pb.TagNumber(2)
  set target(ContentViewTarget value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasTarget() => $_has(1);
  @$pb.TagNumber(2)
  void clearTarget() => $_clearField(2);
  @$pb.TagNumber(2)
  ContentViewTarget ensureTarget() => $_ensure(1);

  /// The client making the call. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

/// Deliberately empty. The caller reports a view it already rendered, so there
/// is nothing for it to learn back; whether the view was recorded, deduplicated,
/// or dropped is not the reader's concern.
class RecordContentViewResponse extends $pb.GeneratedMessage {
  factory RecordContentViewResponse() => RecordContentViewResponse._();

  RecordContentViewResponse._();

  factory RecordContentViewResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecordContentViewResponse()..mergeFromBuffer(data, registry);
  factory RecordContentViewResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      RecordContentViewResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'RecordContentViewResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: RecordContentViewResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecordContentViewResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  RecordContentViewResponse copyWith(
          void Function(RecordContentViewResponse) updates) =>
      super.copyWith((message) => updates(message as RecordContentViewResponse))
          as RecordContentViewResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use RecordContentViewResponse() / RecordContentViewResponse.new instead')
  static RecordContentViewResponse create() => RecordContentViewResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      RecordContentViewResponse._();
  @$core.override
  RecordContentViewResponse createEmptyInstance() =>
      RecordContentViewResponse._();
  @$core.pragma('dart2js:noInline')
  static RecordContentViewResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<RecordContentViewResponse>(
          RecordContentViewResponse.$_createMessage);
  static RecordContentViewResponse? _defaultInstance;
}

/// A one-time paid-episode checkout on the tenant's payment provider, answered
/// as the URL of the provider's checkout page. Purchases are created only by the
/// provider's webhook after a successful payment, never by the browser's return
/// URL.
///
/// The permanent copy is charged Episode.campaign_price while a campaign is
/// open on the episode, and Episode.price otherwise, resolved when the checkout
/// starts; the rental is always charged Episode.rental_price. A provider that
/// takes promotion codes lets the reader enter one on its checkout page, and
/// the purchase records what the reader paid once the code's discount is
/// taken off (MyPurchase.price_at_purchase).
///
/// `promotion_code` applies one of the tenant's own codes to that price
/// before the provider is reached, as PreviewPromotionCode quotes it: the
/// checkout charges the discounted price, and the provider's own code input is
/// not offered on it, so a reader never takes two discounts. A code that takes
/// the whole price off opens no checkout: the purchase is recorded at once,
/// and checkout_url is the URL the provider would have returned the reader to
/// on success. A code is refused as failed_precondition with an ErrorInfo
/// reason: one PreviewPromotionCode fails a call with, or
/// PROMOTION_CODE_NOT_APPLICABLE when it does not apply to the episode. Its
/// lookup spends one from the reader's allowance for promotion codes, on top
/// of the one for checkouts, before the code is read. The code is redeemed
/// when the purchase is recorded, and until then the checkout counts toward
/// the reader's limit, for as long as it can be paid.
///
/// `surface` names the surface the checkout is started from. An episode that
/// surface may not show is not_found, as it is in the catalog, and one it shows
/// but may not sell (Episode.purchase_availability) is failed_precondition. An episode
/// that credits a creator the reader's account is linked to is
/// permission_denied with the ErrorInfo reason READER_CREDITED_ON_EPISODE.
class StartEpisodeCheckoutRequest extends $pb.GeneratedMessage {
  factory StartEpisodeCheckoutRequest({
    $0.TenantContext? tenant,
    @$core.Deprecated('This field is deprecated.')
    StartEpisodeCheckoutRequest_Client? client,
    $core.String? episodeId,
    $core.String? locale,
    $0.PurchaseKind? kind,
    $core.String? promotionCode,
    $core.String? provider,
    $0.ClientSurface? surface,
  }) {
    final result = StartEpisodeCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (client != null) result.client = client;
    if (episodeId != null) result.episodeId = episodeId;
    if (locale != null) result.locale = locale;
    if (kind != null) result.kind = kind;
    if (promotionCode != null) result.promotionCode = promotionCode;
    if (provider != null) result.provider = provider;
    if (surface != null) result.surface = surface;
    return result;
  }

  StartEpisodeCheckoutRequest._();

  factory StartEpisodeCheckoutRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartEpisodeCheckoutRequest()..mergeFromBuffer(data, registry);
  factory StartEpisodeCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartEpisodeCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartEpisodeCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartEpisodeCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<StartEpisodeCheckoutRequest_Client>(3, _omitFieldNames ? '' : 'client',
        enumValues: StartEpisodeCheckoutRequest_Client.values)
    ..aOS(4, _omitFieldNames ? '' : 'episodeId')
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..aE<$0.PurchaseKind>(6, _omitFieldNames ? '' : 'kind',
        enumValues: $0.PurchaseKind.values)
    ..aOS(7, _omitFieldNames ? '' : 'promotionCode')
    ..aOS(8, _omitFieldNames ? '' : 'provider')
    ..aE<$0.ClientSurface>(9, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartEpisodeCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartEpisodeCheckoutRequest copyWith(
          void Function(StartEpisodeCheckoutRequest) updates) =>
      super.copyWith(
              (message) => updates(message as StartEpisodeCheckoutRequest))
          as StartEpisodeCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartEpisodeCheckoutRequest() / StartEpisodeCheckoutRequest.new instead')
  static StartEpisodeCheckoutRequest create() =>
      StartEpisodeCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartEpisodeCheckoutRequest._();
  @$core.override
  StartEpisodeCheckoutRequest createEmptyInstance() =>
      StartEpisodeCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static StartEpisodeCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartEpisodeCheckoutRequest>(
          StartEpisodeCheckoutRequest.$_createMessage);
  static StartEpisodeCheckoutRequest? _defaultInstance;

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

  /// Deprecated: Use `surface`. CLIENT_MOBILE is the app; every other value is
  /// the storefront.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  StartEpisodeCheckoutRequest_Client get client => $_getN(1);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  set client(StartEpisodeCheckoutRequest_Client value) => $_setField(3, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  $core.bool hasClient() => $_has(1);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  void clearClient() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(4)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(4)
  void clearEpisodeId() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);

  /// Which of the episode's sales the checkout is for. Unspecified is the
  /// permanent copy. A rental of an episode that is not rented is
  /// failed_precondition. A reader who holds an active permanent copy is
  /// already_exists for either kind, and one who holds an active rental for
  /// another rental, but may still buy the permanent copy.
  @$pb.TagNumber(6)
  $0.PurchaseKind get kind => $_getN(4);
  @$pb.TagNumber(6)
  set kind($0.PurchaseKind value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasKind() => $_has(4);
  @$pb.TagNumber(6)
  void clearKind() => $_clearField(6);

  /// One of the tenant's promotion codes, matched without regard to case.
  /// Empty is no code.
  @$pb.TagNumber(7)
  $core.String get promotionCode => $_getSZ(5);
  @$pb.TagNumber(7)
  set promotionCode($core.String value) => $_setString(5, value);
  @$pb.TagNumber(7)
  $core.bool hasPromotionCode() => $_has(5);
  @$pb.TagNumber(7)
  void clearPromotionCode() => $_clearField(7);

  /// The payment provider to pay through (Tenant.payment_providers). Empty is
  /// the one provider the tenant can sell this through, and invalid_argument
  /// while it can through more than one. A provider the tenant does not hold,
  /// or has retired, is invalid_argument, and one it holds that is not ready is
  /// failed_precondition.
  @$pb.TagNumber(8)
  $core.String get provider => $_getSZ(6);
  @$pb.TagNumber(8)
  set provider($core.String value) => $_setString(6, value);
  @$pb.TagNumber(8)
  $core.bool hasProvider() => $_has(6);
  @$pb.TagNumber(8)
  void clearProvider() => $_clearField(8);

  /// The surface the checkout is started from. When set, takes precedence over
  /// the deprecated `client` field.
  @$pb.TagNumber(9)
  $0.ClientSurface get surface => $_getN(7);
  @$pb.TagNumber(9)
  set surface($0.ClientSurface value) => $_setField(9, value);
  @$pb.TagNumber(9)
  $core.bool hasSurface() => $_has(7);
  @$pb.TagNumber(9)
  void clearSurface() => $_clearField(9);
}

class StartEpisodeCheckoutResponse extends $pb.GeneratedMessage {
  factory StartEpisodeCheckoutResponse({
    $core.String? checkoutUrl,
  }) {
    final result = StartEpisodeCheckoutResponse._();
    if (checkoutUrl != null) result.checkoutUrl = checkoutUrl;
    return result;
  }

  StartEpisodeCheckoutResponse._();

  factory StartEpisodeCheckoutResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartEpisodeCheckoutResponse()..mergeFromBuffer(data, registry);
  factory StartEpisodeCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartEpisodeCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartEpisodeCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartEpisodeCheckoutResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'checkoutUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartEpisodeCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartEpisodeCheckoutResponse copyWith(
          void Function(StartEpisodeCheckoutResponse) updates) =>
      super.copyWith(
              (message) => updates(message as StartEpisodeCheckoutResponse))
          as StartEpisodeCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartEpisodeCheckoutResponse() / StartEpisodeCheckoutResponse.new instead')
  static StartEpisodeCheckoutResponse create() =>
      StartEpisodeCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartEpisodeCheckoutResponse._();
  @$core.override
  StartEpisodeCheckoutResponse createEmptyInstance() =>
      StartEpisodeCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static StartEpisodeCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartEpisodeCheckoutResponse>(
          StartEpisodeCheckoutResponse.$_createMessage);
  static StartEpisodeCheckoutResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get checkoutUrl => $_getSZ(0);
  @$pb.TagNumber(1)
  set checkoutUrl($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasCheckoutUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearCheckoutUrl() => $_clearField(1);
}

/// Starts a provider checkout of a volume, as StartEpisodeCheckout does of an
/// episode, and answers the URL of the provider's checkout page, which names
/// the sale by the volume's title. The purchase
/// is created by the provider's webhook alone, and it opens every episode the
/// volume holds, for good: a volume is never rented and has no reading period.
///
/// `surface` names the surface the checkout is started from. A volume
/// GetSeriesDetail does not list for that
/// surface is not_found: one not on sale, one holding an episode not sold on
/// the surface, and one none of whose episodes the surface lists. A reader who
/// already holds a purchase of the volume that still opens it is
/// already_exists, and one whose account is linked to a creator any episode of
/// the volume credits is permission_denied with the ErrorInfo reason
/// READER_CREDITED_ON_EPISODE.
///
/// The storefront is returned to the series page with `checkout` and `volume`
/// in the query; the app to `/{locale}/checkout/return` with `series`,
/// `volume`, and `status`.
///
/// `promotion_code` applies one of the tenant's codes to the volume's price as
/// it does on StartEpisodeCheckout, with the same refusals and the same
/// purchase recorded at once for a code that takes the whole price off.
class StartVolumeCheckoutRequest extends $pb.GeneratedMessage {
  factory StartVolumeCheckoutRequest({
    $0.TenantContext? tenant,
    $core.String? volumeId,
    @$core.Deprecated('This field is deprecated.')
    StartEpisodeCheckoutRequest_Client? client,
    $core.String? promotionCode,
    $core.String? provider,
    $0.ClientSurface? surface,
  }) {
    final result = StartVolumeCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (volumeId != null) result.volumeId = volumeId;
    if (client != null) result.client = client;
    if (promotionCode != null) result.promotionCode = promotionCode;
    if (provider != null) result.provider = provider;
    if (surface != null) result.surface = surface;
    return result;
  }

  StartVolumeCheckoutRequest._();

  factory StartVolumeCheckoutRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartVolumeCheckoutRequest()..mergeFromBuffer(data, registry);
  factory StartVolumeCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartVolumeCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartVolumeCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartVolumeCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'volumeId')
    ..aE<StartEpisodeCheckoutRequest_Client>(3, _omitFieldNames ? '' : 'client',
        enumValues: StartEpisodeCheckoutRequest_Client.values)
    ..aOS(4, _omitFieldNames ? '' : 'promotionCode')
    ..aOS(5, _omitFieldNames ? '' : 'provider')
    ..aE<$0.ClientSurface>(6, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartVolumeCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartVolumeCheckoutRequest copyWith(
          void Function(StartVolumeCheckoutRequest) updates) =>
      super.copyWith(
              (message) => updates(message as StartVolumeCheckoutRequest))
          as StartVolumeCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartVolumeCheckoutRequest() / StartVolumeCheckoutRequest.new instead')
  static StartVolumeCheckoutRequest create() => StartVolumeCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartVolumeCheckoutRequest._();
  @$core.override
  StartVolumeCheckoutRequest createEmptyInstance() =>
      StartVolumeCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static StartVolumeCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartVolumeCheckoutRequest>(
          StartVolumeCheckoutRequest.$_createMessage);
  static StartVolumeCheckoutRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get volumeId => $_getSZ(1);
  @$pb.TagNumber(2)
  set volumeId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasVolumeId() => $_has(1);
  @$pb.TagNumber(2)
  void clearVolumeId() => $_clearField(2);

  /// Deprecated: Use `surface`. CLIENT_MOBILE is the app; every other value is
  /// the storefront.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  StartEpisodeCheckoutRequest_Client get client => $_getN(2);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  set client(StartEpisodeCheckoutRequest_Client value) => $_setField(3, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  $core.bool hasClient() => $_has(2);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  void clearClient() => $_clearField(3);

  /// One of the tenant's promotion codes, matched without regard to case.
  /// Empty is no code.
  @$pb.TagNumber(4)
  $core.String get promotionCode => $_getSZ(3);
  @$pb.TagNumber(4)
  set promotionCode($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPromotionCode() => $_has(3);
  @$pb.TagNumber(4)
  void clearPromotionCode() => $_clearField(4);

  /// The payment provider to pay through (Tenant.payment_providers). Empty is
  /// the one provider the tenant can sell this through, and invalid_argument
  /// while it can through more than one. A provider the tenant does not hold,
  /// or has retired, is invalid_argument, and one it holds that is not ready is
  /// failed_precondition.
  @$pb.TagNumber(5)
  $core.String get provider => $_getSZ(4);
  @$pb.TagNumber(5)
  set provider($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasProvider() => $_has(4);
  @$pb.TagNumber(5)
  void clearProvider() => $_clearField(5);

  /// The surface the checkout is started from. When set, takes precedence over
  /// the deprecated `client` field.
  @$pb.TagNumber(6)
  $0.ClientSurface get surface => $_getN(5);
  @$pb.TagNumber(6)
  set surface($0.ClientSurface value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasSurface() => $_has(5);
  @$pb.TagNumber(6)
  void clearSurface() => $_clearField(6);
}

class StartVolumeCheckoutResponse extends $pb.GeneratedMessage {
  factory StartVolumeCheckoutResponse({
    $core.String? checkoutUrl,
  }) {
    final result = StartVolumeCheckoutResponse._();
    if (checkoutUrl != null) result.checkoutUrl = checkoutUrl;
    return result;
  }

  StartVolumeCheckoutResponse._();

  factory StartVolumeCheckoutResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartVolumeCheckoutResponse()..mergeFromBuffer(data, registry);
  factory StartVolumeCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartVolumeCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartVolumeCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartVolumeCheckoutResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'checkoutUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartVolumeCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartVolumeCheckoutResponse copyWith(
          void Function(StartVolumeCheckoutResponse) updates) =>
      super.copyWith(
              (message) => updates(message as StartVolumeCheckoutResponse))
          as StartVolumeCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartVolumeCheckoutResponse() / StartVolumeCheckoutResponse.new instead')
  static StartVolumeCheckoutResponse create() =>
      StartVolumeCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartVolumeCheckoutResponse._();
  @$core.override
  StartVolumeCheckoutResponse createEmptyInstance() =>
      StartVolumeCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static StartVolumeCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartVolumeCheckoutResponse>(
          StartVolumeCheckoutResponse.$_createMessage);
  static StartVolumeCheckoutResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get checkoutUrl => $_getSZ(0);
  @$pb.TagNumber(1)
  set checkoutUrl($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasCheckoutUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearCheckoutUrl() => $_clearField(1);
}

/// Starts a provider checkout of the rest of a series: every episode of it the
/// calling surface lists and may sell, that has a price, and that the reader
/// holds no active permanent copy of, each as a line item at the price its
/// permanent copy sells for on its own when the checkout starts
/// (Episode.campaign_price while a campaign is open on it, Episode.price
/// otherwise), with the series' bundle discount
/// (Series.bundle_discount_percent) taken off the total. It answers the URL of the provider's checkout page. The purchase is
/// created by the provider's webhook alone, and opens each of those episodes as
/// buying its permanent copy would: for good, or for the reading period that
/// copy had when the checkout started. GetSeriesEpisodeAccess quotes the same
/// sale beforehand.
///
/// `surface` names the surface the checkout is started from, and `locale` the
/// language the line items name the
/// episodes in. A series the surface may not show is not_found. A series with
/// no priced episode the surface sells is failed_precondition, and so is one
/// with more such episodes left than the 100 line items one checkout holds. A
/// reader who holds every one of them is already_exists, and one whose account
/// is linked to a creator any of them credits is permission_denied with the
/// ErrorInfo reason READER_CREDITED_ON_EPISODE.
///
/// The storefront is returned to the series page with `checkout` and
/// `remainder` in the query; the app to `/{locale}/checkout/return` with
/// `series`, `remainder`, and `status`.
class StartSeriesRemainderCheckoutRequest extends $pb.GeneratedMessage {
  factory StartSeriesRemainderCheckoutRequest({
    $0.TenantContext? tenant,
    $core.String? seriesId,
    @$core.Deprecated('This field is deprecated.')
    StartEpisodeCheckoutRequest_Client? client,
    $core.String? locale,
    $core.String? provider,
    $0.ClientSurface? surface,
  }) {
    final result = StartSeriesRemainderCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (seriesId != null) result.seriesId = seriesId;
    if (client != null) result.client = client;
    if (locale != null) result.locale = locale;
    if (provider != null) result.provider = provider;
    if (surface != null) result.surface = surface;
    return result;
  }

  StartSeriesRemainderCheckoutRequest._();

  factory StartSeriesRemainderCheckoutRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSeriesRemainderCheckoutRequest()..mergeFromBuffer(data, registry);
  factory StartSeriesRemainderCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSeriesRemainderCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartSeriesRemainderCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartSeriesRemainderCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'seriesId')
    ..aE<StartEpisodeCheckoutRequest_Client>(3, _omitFieldNames ? '' : 'client',
        enumValues: StartEpisodeCheckoutRequest_Client.values)
    ..aOS(4, _omitFieldNames ? '' : 'locale')
    ..aOS(5, _omitFieldNames ? '' : 'provider')
    ..aE<$0.ClientSurface>(6, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSeriesRemainderCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSeriesRemainderCheckoutRequest copyWith(
          void Function(StartSeriesRemainderCheckoutRequest) updates) =>
      super.copyWith((message) =>
              updates(message as StartSeriesRemainderCheckoutRequest))
          as StartSeriesRemainderCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartSeriesRemainderCheckoutRequest() / StartSeriesRemainderCheckoutRequest.new instead')
  static StartSeriesRemainderCheckoutRequest create() =>
      StartSeriesRemainderCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartSeriesRemainderCheckoutRequest._();
  @$core.override
  StartSeriesRemainderCheckoutRequest createEmptyInstance() =>
      StartSeriesRemainderCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static StartSeriesRemainderCheckoutRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              StartSeriesRemainderCheckoutRequest>(
          StartSeriesRemainderCheckoutRequest.$_createMessage);
  static StartSeriesRemainderCheckoutRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get seriesId => $_getSZ(1);
  @$pb.TagNumber(2)
  set seriesId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasSeriesId() => $_has(1);
  @$pb.TagNumber(2)
  void clearSeriesId() => $_clearField(2);

  /// Deprecated: Use `surface`. CLIENT_MOBILE is the app; every other value is
  /// the storefront.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  StartEpisodeCheckoutRequest_Client get client => $_getN(2);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  set client(StartEpisodeCheckoutRequest_Client value) => $_setField(3, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  $core.bool hasClient() => $_has(2);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(3)
  void clearClient() => $_clearField(3);

  /// The reader's locale. Every episode title on the checkout page is that of
  /// the translation in this locale, else the tenant's default locale's, else
  /// the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(4)
  $core.String get locale => $_getSZ(3);
  @$pb.TagNumber(4)
  set locale($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLocale() => $_has(3);
  @$pb.TagNumber(4)
  void clearLocale() => $_clearField(4);

  /// The payment provider to pay through (Tenant.payment_providers). Empty is
  /// the one provider the tenant can sell this through, and invalid_argument
  /// while it can through more than one. A provider the tenant does not hold,
  /// or has retired, is invalid_argument, and one it holds that is not ready is
  /// failed_precondition.
  @$pb.TagNumber(5)
  $core.String get provider => $_getSZ(4);
  @$pb.TagNumber(5)
  set provider($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasProvider() => $_has(4);
  @$pb.TagNumber(5)
  void clearProvider() => $_clearField(5);

  /// The surface the checkout is started from. When set, takes precedence over
  /// the deprecated `client` field.
  @$pb.TagNumber(6)
  $0.ClientSurface get surface => $_getN(5);
  @$pb.TagNumber(6)
  set surface($0.ClientSurface value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasSurface() => $_has(5);
  @$pb.TagNumber(6)
  void clearSurface() => $_clearField(6);
}

class StartSeriesRemainderCheckoutResponse extends $pb.GeneratedMessage {
  factory StartSeriesRemainderCheckoutResponse({
    $core.String? checkoutUrl,
  }) {
    final result = StartSeriesRemainderCheckoutResponse._();
    if (checkoutUrl != null) result.checkoutUrl = checkoutUrl;
    return result;
  }

  StartSeriesRemainderCheckoutResponse._();

  factory StartSeriesRemainderCheckoutResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSeriesRemainderCheckoutResponse()..mergeFromBuffer(data, registry);
  factory StartSeriesRemainderCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartSeriesRemainderCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartSeriesRemainderCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartSeriesRemainderCheckoutResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'checkoutUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSeriesRemainderCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartSeriesRemainderCheckoutResponse copyWith(
          void Function(StartSeriesRemainderCheckoutResponse) updates) =>
      super.copyWith((message) =>
              updates(message as StartSeriesRemainderCheckoutResponse))
          as StartSeriesRemainderCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartSeriesRemainderCheckoutResponse() / StartSeriesRemainderCheckoutResponse.new instead')
  static StartSeriesRemainderCheckoutResponse create() =>
      StartSeriesRemainderCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartSeriesRemainderCheckoutResponse._();
  @$core.override
  StartSeriesRemainderCheckoutResponse createEmptyInstance() =>
      StartSeriesRemainderCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static StartSeriesRemainderCheckoutResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              StartSeriesRemainderCheckoutResponse>(
          StartSeriesRemainderCheckoutResponse.$_createMessage);
  static StartSeriesRemainderCheckoutResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get checkoutUrl => $_getSZ(0);
  @$pb.TagNumber(1)
  set checkoutUrl($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasCheckoutUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearCheckoutUrl() => $_clearField(1);
}

/// One purchase belonging to the signed-in reader. `is_active` is evaluated by
/// the API at read time: a purchase is active until it is revoked or its
/// expiry passes, and one without an expiry stays active until it is revoked.
/// A tip (PURCHASE_KIND_TIP) opens nothing, and is never active.
///
/// A purchase is of one episode, of one volume, or of the rest of a series:
/// exactly one of `episode`, `volume`, and `series_bundle` is set, and `series`
/// is the series of any of them.
class MyPurchase extends $pb.GeneratedMessage {
  factory MyPurchase({
    $core.String? id,
    $0.Episode? episode,
    $0.Series? series,
    $core.int? priceAtPurchase,
    $core.String? purchasedAt,
    $core.String? expiresAt,
    $core.bool? isActive,
    $core.String? currency,
    $core.int? refundedAmount,
    $core.String? refundedAt,
    $core.String? revokedAt,
    $0.PurchaseKind? kind,
    $0.Volume? volume,
    $0.SeriesBundle? seriesBundle,
    $core.int? coinsSpent,
    $core.String? coinName,
    $0.PurchasedCoinPack? coinPack,
    $core.int? taxRateBps,
    $core.int? taxAmount,
    $core.int? listPrice,
    $core.String? promotionCode,
    @$core.Deprecated('This field is deprecated.') $core.String? store,
    InAppPurchaseStore? inAppPurchaseStore,
    $core.int? refundRequestedAmount,
  }) {
    final result = MyPurchase._();
    if (id != null) result.id = id;
    if (episode != null) result.episode = episode;
    if (series != null) result.series = series;
    if (priceAtPurchase != null) result.priceAtPurchase = priceAtPurchase;
    if (purchasedAt != null) result.purchasedAt = purchasedAt;
    if (expiresAt != null) result.expiresAt = expiresAt;
    if (isActive != null) result.isActive = isActive;
    if (currency != null) result.currency = currency;
    if (refundedAmount != null) result.refundedAmount = refundedAmount;
    if (refundedAt != null) result.refundedAt = refundedAt;
    if (revokedAt != null) result.revokedAt = revokedAt;
    if (kind != null) result.kind = kind;
    if (volume != null) result.volume = volume;
    if (seriesBundle != null) result.seriesBundle = seriesBundle;
    if (coinsSpent != null) result.coinsSpent = coinsSpent;
    if (coinName != null) result.coinName = coinName;
    if (coinPack != null) result.coinPack = coinPack;
    if (taxRateBps != null) result.taxRateBps = taxRateBps;
    if (taxAmount != null) result.taxAmount = taxAmount;
    if (listPrice != null) result.listPrice = listPrice;
    if (promotionCode != null) result.promotionCode = promotionCode;
    if (store != null) result.store = store;
    if (inAppPurchaseStore != null)
      result.inAppPurchaseStore = inAppPurchaseStore;
    if (refundRequestedAmount != null)
      result.refundRequestedAmount = refundRequestedAmount;
    return result;
  }

  MyPurchase._();

  factory MyPurchase.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyPurchase()..mergeFromBuffer(data, registry);
  factory MyPurchase.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      MyPurchase()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'MyPurchase',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: MyPurchase.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'id')
    ..aOM<$0.Episode>(2, _omitFieldNames ? '' : 'episode',
        subBuilder: $0.Episode.$_createMessage)
    ..aOM<$0.Series>(3, _omitFieldNames ? '' : 'series',
        subBuilder: $0.Series.$_createMessage)
    ..aI(4, _omitFieldNames ? '' : 'priceAtPurchase')
    ..aOS(5, _omitFieldNames ? '' : 'purchasedAt')
    ..aOS(6, _omitFieldNames ? '' : 'expiresAt')
    ..aOB(7, _omitFieldNames ? '' : 'isActive')
    ..aOS(8, _omitFieldNames ? '' : 'currency')
    ..aI(9, _omitFieldNames ? '' : 'refundedAmount')
    ..aOS(10, _omitFieldNames ? '' : 'refundedAt')
    ..aOS(11, _omitFieldNames ? '' : 'revokedAt')
    ..aE<$0.PurchaseKind>(12, _omitFieldNames ? '' : 'kind',
        enumValues: $0.PurchaseKind.values)
    ..aOM<$0.Volume>(13, _omitFieldNames ? '' : 'volume',
        subBuilder: $0.Volume.$_createMessage)
    ..aOM<$0.SeriesBundle>(14, _omitFieldNames ? '' : 'seriesBundle',
        subBuilder: $0.SeriesBundle.$_createMessage)
    ..aI(15, _omitFieldNames ? '' : 'coinsSpent')
    ..aOS(16, _omitFieldNames ? '' : 'coinName')
    ..aOM<$0.PurchasedCoinPack>(17, _omitFieldNames ? '' : 'coinPack',
        subBuilder: $0.PurchasedCoinPack.$_createMessage)
    ..aI(18, _omitFieldNames ? '' : 'taxRateBps')
    ..aI(19, _omitFieldNames ? '' : 'taxAmount')
    ..aI(20, _omitFieldNames ? '' : 'listPrice')
    ..aOS(21, _omitFieldNames ? '' : 'promotionCode')
    ..aOS(22, _omitFieldNames ? '' : 'store')
    ..aE<InAppPurchaseStore>(23, _omitFieldNames ? '' : 'inAppPurchaseStore',
        enumValues: InAppPurchaseStore.values)
    ..aI(24, _omitFieldNames ? '' : 'refundRequestedAmount')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyPurchase clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  MyPurchase copyWith(void Function(MyPurchase) updates) =>
      super.copyWith((message) => updates(message as MyPurchase)) as MyPurchase;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use MyPurchase() / MyPurchase.new instead')
  static MyPurchase create() => MyPurchase._();
  static $pb.GeneratedMessage $_createMessage() => MyPurchase._();
  @$core.override
  MyPurchase createEmptyInstance() => MyPurchase._();
  @$core.pragma('dart2js:noInline')
  static MyPurchase getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<MyPurchase>(MyPurchase.$_createMessage);
  static MyPurchase? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get id => $_getSZ(0);
  @$pb.TagNumber(1)
  set id($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasId() => $_has(0);
  @$pb.TagNumber(1)
  void clearId() => $_clearField(1);

  @$pb.TagNumber(2)
  $0.Episode get episode => $_getN(1);
  @$pb.TagNumber(2)
  set episode($0.Episode value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisode() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisode() => $_clearField(2);
  @$pb.TagNumber(2)
  $0.Episode ensureEpisode() => $_ensure(1);

  /// The series of the episode, the volume, or the rest of a series bought.
  /// Unset on a purchase of a pack of coins, which is of no series.
  @$pb.TagNumber(3)
  $0.Series get series => $_getN(2);
  @$pb.TagNumber(3)
  set series($0.Series value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSeries() => $_has(2);
  @$pb.TagNumber(3)
  void clearSeries() => $_clearField(3);
  @$pb.TagNumber(3)
  $0.Series ensureSeries() => $_ensure(2);

  /// What the reader paid, in the minor unit of currency, once any promotion
  /// code's discount was taken off (list_price).
  @$pb.TagNumber(4)
  $core.int get priceAtPurchase => $_getIZ(3);
  @$pb.TagNumber(4)
  set priceAtPurchase($core.int value) => $_setSignedInt32(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPriceAtPurchase() => $_has(3);
  @$pb.TagNumber(4)
  void clearPriceAtPurchase() => $_clearField(4);

  @$pb.TagNumber(5)
  $core.String get purchasedAt => $_getSZ(4);
  @$pb.TagNumber(5)
  set purchasedAt($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasPurchasedAt() => $_has(4);
  @$pb.TagNumber(5)
  void clearPurchasedAt() => $_clearField(5);

  /// Empty when this purchase does not expire.
  @$pb.TagNumber(6)
  $core.String get expiresAt => $_getSZ(5);
  @$pb.TagNumber(6)
  set expiresAt($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasExpiresAt() => $_has(5);
  @$pb.TagNumber(6)
  void clearExpiresAt() => $_clearField(6);

  @$pb.TagNumber(7)
  $core.bool get isActive => $_getBF(6);
  @$pb.TagNumber(7)
  set isActive($core.bool value) => $_setBool(6, value);
  @$pb.TagNumber(7)
  $core.bool hasIsActive() => $_has(6);
  @$pb.TagNumber(7)
  void clearIsActive() => $_clearField(7);

  /// The ISO 4217 code, in capitals, of the currency price_at_purchase is in:
  /// the one the reader paid in, which is the tenant's unless the payment was
  /// started before the tenant changed it.
  @$pb.TagNumber(8)
  $core.String get currency => $_getSZ(7);
  @$pb.TagNumber(8)
  set currency($core.String value) => $_setString(7, value);
  @$pb.TagNumber(8)
  $core.bool hasCurrency() => $_has(7);
  @$pb.TagNumber(8)
  void clearCurrency() => $_clearField(8);

  /// The total the payment provider has reported refunded to the reader so
  /// far, in the same minor unit as price_at_purchase. Zero while no refund
  /// has been reported.
  @$pb.TagNumber(9)
  $core.int get refundedAmount => $_getIZ(8);
  @$pb.TagNumber(9)
  set refundedAmount($core.int value) => $_setSignedInt32(8, value);
  @$pb.TagNumber(9)
  $core.bool hasRefundedAmount() => $_has(8);
  @$pb.TagNumber(9)
  void clearRefundedAmount() => $_clearField(9);

  /// RFC 3339; set once refunded_amount reaches price_at_purchase. A purchase
  /// refunded in full is never active.
  @$pb.TagNumber(10)
  $core.String get refundedAt => $_getSZ(9);
  @$pb.TagNumber(10)
  set refundedAt($core.String value) => $_setString(9, value);
  @$pb.TagNumber(10)
  $core.bool hasRefundedAt() => $_has(9);
  @$pb.TagNumber(10)
  void clearRefundedAt() => $_clearField(10);

  /// RFC 3339; set once the purchase stops opening its episode before its
  /// reading period runs out: refunded in full, disputed with the reader's
  /// bank, or refunded by staff, which revokes it before the provider reports
  /// the refund. A purchase revoked here is never active.
  @$pb.TagNumber(11)
  $core.String get revokedAt => $_getSZ(10);
  @$pb.TagNumber(11)
  set revokedAt($core.String value) => $_setString(10, value);
  @$pb.TagNumber(11)
  $core.bool hasRevokedAt() => $_has(10);
  @$pb.TagNumber(11)
  void clearRevokedAt() => $_clearField(11);

  /// Which of the episode's sales the reader bought, or PURCHASE_KIND_TIP for a
  /// tip to its Authors, never unspecified. A rental always carries expires_at.
  /// A purchase of a volume or of the rest of a series is always
  /// PURCHASE_KIND_PURCHASE.
  @$pb.TagNumber(12)
  $0.PurchaseKind get kind => $_getN(11);
  @$pb.TagNumber(12)
  set kind($0.PurchaseKind value) => $_setField(12, value);
  @$pb.TagNumber(12)
  $core.bool hasKind() => $_has(11);
  @$pb.TagNumber(12)
  void clearKind() => $_clearField(12);

  /// The volume bought, set on a purchase of a volume. It carries the id, the
  /// public_id, the title, and the order_index, and none of the volume's
  /// episodes, price, or cover.
  @$pb.TagNumber(13)
  $0.Volume get volume => $_getN(12);
  @$pb.TagNumber(13)
  set volume($0.Volume value) => $_setField(13, value);
  @$pb.TagNumber(13)
  $core.bool hasVolume() => $_has(12);
  @$pb.TagNumber(13)
  void clearVolume() => $_clearField(13);
  @$pb.TagNumber(13)
  $0.Volume ensureVolume() => $_ensure(12);

  /// The rest of the series bought, set on a purchase made by
  /// StartSeriesRemainderCheckout. Such a purchase has no expires_at of its
  /// own: an episode whose permanent copy had a reading period when the
  /// checkout started stops opening when that period runs out, and the
  /// episode reads report it.
  @$pb.TagNumber(14)
  $0.SeriesBundle get seriesBundle => $_getN(13);
  @$pb.TagNumber(14)
  set seriesBundle($0.SeriesBundle value) => $_setField(14, value);
  @$pb.TagNumber(14)
  $core.bool hasSeriesBundle() => $_has(13);
  @$pb.TagNumber(14)
  void clearSeriesBundle() => $_clearField(14);
  @$pb.TagNumber(14)
  $0.SeriesBundle ensureSeriesBundle() => $_ensure(13);

  /// Set on a purchase paid with coins (CoinService.PayEpisodeWithCoins): the
  /// coins spent. Such a purchase took no payment, so its price_at_purchase and
  /// its refunded_amount are 0, whatever its coins were worth to the tenant and
  /// whether or not the pack they came from was refunded since. It is 0 on
  /// every other purchase.
  @$pb.TagNumber(15)
  $core.int get coinsSpent => $_getIZ(14);
  @$pb.TagNumber(15)
  set coinsSpent($core.int value) => $_setSignedInt32(14, value);
  @$pb.TagNumber(15)
  $core.bool hasCoinsSpent() => $_has(14);
  @$pb.TagNumber(15)
  void clearCoinsSpent() => $_clearField(15);

  /// The tenant's word for its coins in the request's locale, set on a
  /// purchase paid with coins and on a purchase of a pack, and empty on every
  /// other purchase.
  @$pb.TagNumber(16)
  $core.String get coinName => $_getSZ(15);
  @$pb.TagNumber(16)
  set coinName($core.String value) => $_setString(15, value);
  @$pb.TagNumber(16)
  $core.bool hasCoinName() => $_has(15);
  @$pb.TagNumber(16)
  void clearCoinName() => $_clearField(16);

  /// The pack bought, set on a purchase of a pack of the tenant's coins
  /// (CoinService.StartCoinPackCheckout, or a store purchase of the pack). Such
  /// a purchase is always PURCHASE_KIND_PURCHASE, has no expires_at, and is
  /// active until it is refunded or disputed: its coins expire on their own,
  /// as CoinBalance reports. A purchase of a pack is listed on every surface.
  @$pb.TagNumber(17)
  $0.PurchasedCoinPack get coinPack => $_getN(16);
  @$pb.TagNumber(17)
  set coinPack($0.PurchasedCoinPack value) => $_setField(17, value);
  @$pb.TagNumber(17)
  $core.bool hasCoinPack() => $_has(16);
  @$pb.TagNumber(17)
  void clearCoinPack() => $_clearField(17);
  @$pb.TagNumber(17)
  $0.PurchasedCoinPack ensureCoinPack() => $_ensure(16);

  /// The tenant's tax rate when the purchase was made, in basis points, and
  /// the tax price_at_purchase includes at it, in the same minor unit. Both
  /// unset on a purchase made while the tenant had no rate, on a purchase of a
  /// pack of coins, whose coins are no taxed sale, and on a purchase paid with
  /// coins, which took no payment. GetTenantResponse.invoice names who the tax
  /// was charged by.
  @$pb.TagNumber(18)
  $core.int get taxRateBps => $_getIZ(17);
  @$pb.TagNumber(18)
  set taxRateBps($core.int value) => $_setSignedInt32(17, value);
  @$pb.TagNumber(18)
  $core.bool hasTaxRateBps() => $_has(17);
  @$pb.TagNumber(18)
  void clearTaxRateBps() => $_clearField(18);

  @$pb.TagNumber(19)
  $core.int get taxAmount => $_getIZ(18);
  @$pb.TagNumber(19)
  set taxAmount($core.int value) => $_setSignedInt32(18, value);
  @$pb.TagNumber(19)
  $core.bool hasTaxAmount() => $_has(18);
  @$pb.TagNumber(19)
  void clearTaxAmount() => $_clearField(19);

  /// The price before a promotion code took its discount off, in the same
  /// minor unit as price_at_purchase, and equal to it on a purchase no code
  /// discounted. 0 on a purchase paid with coins, as price_at_purchase is.
  @$pb.TagNumber(20)
  $core.int get listPrice => $_getIZ(19);
  @$pb.TagNumber(20)
  set listPrice($core.int value) => $_setSignedInt32(19, value);
  @$pb.TagNumber(20)
  $core.bool hasListPrice() => $_has(19);
  @$pb.TagNumber(20)
  void clearListPrice() => $_clearField(20);

  /// The tenant's promotion code the reader entered, spelled as the tenant
  /// created it. Empty on a purchase no code of the tenant's discounted,
  /// including one discounted by a code entered on the provider's checkout
  /// page.
  @$pb.TagNumber(21)
  $core.String get promotionCode => $_getSZ(20);
  @$pb.TagNumber(21)
  set promotionCode($core.String value) => $_setString(20, value);
  @$pb.TagNumber(21)
  $core.bool hasPromotionCode() => $_has(20);
  @$pb.TagNumber(21)
  void clearPromotionCode() => $_clearField(21);

  /// Deprecated: Use `in_app_purchase_store`, which v0.9.0 does not send. The
  /// store's name ("app_store", "google_play"), empty on every purchase no
  /// store charged. The second release after v0.9.0 may remove it.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(22)
  $core.String get store => $_getSZ(21);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(22)
  set store($core.String value) => $_setString(21, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(22)
  $core.bool hasStore() => $_has(21);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(22)
  void clearStore() => $_clearField(22);

  /// The store that charged the reader, which issued their receipt in place of
  /// the tenant. Unspecified on every other purchase, the tenant's own
  /// checkout's and one paid with coins among them.
  @$pb.TagNumber(23)
  InAppPurchaseStore get inAppPurchaseStore => $_getN(22);
  @$pb.TagNumber(23)
  set inAppPurchaseStore(InAppPurchaseStore value) => $_setField(23, value);
  @$pb.TagNumber(23)
  $core.bool hasInAppPurchaseStore() => $_has(22);
  @$pb.TagNumber(23)
  void clearInAppPurchaseStore() => $_clearField(23);

  /// What of a refund the tenant's staff asked the payment provider for the
  /// provider has yet to report, in the same minor unit as price_at_purchase.
  /// Zero while no such refund waits, and on a purchase paid with coins. A
  /// refund of everything not refunded yet revokes the purchase as soon as
  /// staff ask, so revoked_at is set beside it, where a refund in part leaves
  /// the purchase opening its episode meanwhile. Once the provider reports the
  /// refund it counts in refunded_amount instead; one the provider refuses or
  /// reports failed is taken back, and so is the revocation it made. A
  /// revocation with no refund waiting, such as one after a dispute with the
  /// reader's bank, leaves this zero, and so does a payment a dispute has been
  /// reported on since staff asked: the bank, not the refund, settles it then,
  /// and the purchase stays revoked if the provider refuses the refund.
  @$pb.TagNumber(24)
  $core.int get refundRequestedAmount => $_getIZ(23);
  @$pb.TagNumber(24)
  set refundRequestedAmount($core.int value) => $_setSignedInt32(23, value);
  @$pb.TagNumber(24)
  $core.bool hasRefundRequestedAmount() => $_has(23);
  @$pb.TagNumber(24)
  void clearRefundRequestedAmount() => $_clearField(24);
}

/// Cursor pagination. Field shape and token rules: proto/README.md.
class ListMyPurchasesRequest extends $pb.GeneratedMessage {
  factory ListMyPurchasesRequest({
    $0.TenantContext? tenant,
    $core.int? limit,
    $core.String? token,
    $0.ClientSurface? surface,
    $core.String? locale,
  }) {
    final result = ListMyPurchasesRequest._();
    if (tenant != null) result.tenant = tenant;
    if (limit != null) result.limit = limit;
    if (token != null) result.token = token;
    if (surface != null) result.surface = surface;
    if (locale != null) result.locale = locale;
    return result;
  }

  ListMyPurchasesRequest._();

  factory ListMyPurchasesRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyPurchasesRequest()..mergeFromBuffer(data, registry);
  factory ListMyPurchasesRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyPurchasesRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyPurchasesRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyPurchasesRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aI(2, _omitFieldNames ? '' : 'limit')
    ..aOS(3, _omitFieldNames ? '' : 'token')
    ..aE<$0.ClientSurface>(4, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyPurchasesRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyPurchasesRequest copyWith(
          void Function(ListMyPurchasesRequest) updates) =>
      super.copyWith((message) => updates(message as ListMyPurchasesRequest))
          as ListMyPurchasesRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyPurchasesRequest() / ListMyPurchasesRequest.new instead')
  static ListMyPurchasesRequest create() => ListMyPurchasesRequest._();
  static $pb.GeneratedMessage $_createMessage() => ListMyPurchasesRequest._();
  @$core.override
  ListMyPurchasesRequest createEmptyInstance() => ListMyPurchasesRequest._();
  @$core.pragma('dart2js:noInline')
  static ListMyPurchasesRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyPurchasesRequest>(
          ListMyPurchasesRequest.$_createMessage);
  static ListMyPurchasesRequest? _defaultInstance;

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

  /// Max items in one page. <= 0 or > 100 falls back to 20.
  @$pb.TagNumber(2)
  $core.int get limit => $_getIZ(1);
  @$pb.TagNumber(2)
  set limit($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasLimit() => $_has(1);
  @$pb.TagNumber(2)
  void clearLimit() => $_clearField(2);

  /// Opaque token from a previous response. Empty for the first page.
  @$pb.TagNumber(3)
  $core.String get token => $_getSZ(2);
  @$pb.TagNumber(3)
  set token($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearToken() => $_clearField(3);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(4)
  $0.ClientSurface get surface => $_getN(3);
  @$pb.TagNumber(4)
  set surface($0.ClientSurface value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasSurface() => $_has(3);
  @$pb.TagNumber(4)
  void clearSurface() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ListMyPurchasesResponse extends $pb.GeneratedMessage {
  factory ListMyPurchasesResponse({
    $core.Iterable<MyPurchase>? purchases,
    $core.String? previousToken,
    $core.String? nextToken,
  }) {
    final result = ListMyPurchasesResponse._();
    if (purchases != null) result.purchases.addAll(purchases);
    if (previousToken != null) result.previousToken = previousToken;
    if (nextToken != null) result.nextToken = nextToken;
    return result;
  }

  ListMyPurchasesResponse._();

  factory ListMyPurchasesResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyPurchasesResponse()..mergeFromBuffer(data, registry);
  factory ListMyPurchasesResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ListMyPurchasesResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ListMyPurchasesResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ListMyPurchasesResponse.$_createMessage)
    ..pPM<MyPurchase>(1, _omitFieldNames ? '' : 'purchases',
        subBuilder: MyPurchase.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'previousToken')
    ..aOS(3, _omitFieldNames ? '' : 'nextToken')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyPurchasesResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ListMyPurchasesResponse copyWith(
          void Function(ListMyPurchasesResponse) updates) =>
      super.copyWith((message) => updates(message as ListMyPurchasesResponse))
          as ListMyPurchasesResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ListMyPurchasesResponse() / ListMyPurchasesResponse.new instead')
  static ListMyPurchasesResponse create() => ListMyPurchasesResponse._();
  static $pb.GeneratedMessage $_createMessage() => ListMyPurchasesResponse._();
  @$core.override
  ListMyPurchasesResponse createEmptyInstance() => ListMyPurchasesResponse._();
  @$core.pragma('dart2js:noInline')
  static ListMyPurchasesResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ListMyPurchasesResponse>(
          ListMyPurchasesResponse.$_createMessage);
  static ListMyPurchasesResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $pb.PbList<MyPurchase> get purchases => $_getList(0);

  /// Token for the previous page. Empty on the first page.
  @$pb.TagNumber(2)
  $core.String get previousToken => $_getSZ(1);
  @$pb.TagNumber(2)
  set previousToken($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPreviousToken() => $_has(1);
  @$pb.TagNumber(2)
  void clearPreviousToken() => $_clearField(2);

  /// Token for the next page. Empty on the last page.
  @$pb.TagNumber(3)
  $core.String get nextToken => $_getSZ(2);
  @$pb.TagNumber(3)
  set nextToken($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasNextToken() => $_has(2);
  @$pb.TagNumber(3)
  void clearNextToken() => $_clearField(3);
}

/// `web-storefront` forwards a payment provider's raw request body and headers
/// to this RPC. Signature verification and all purchase validation stay on the
/// API server, which reads the signature from the header the provider declares.
///
/// A notification whose signature does not verify is unauthenticated, and so is
/// one from a provider that signs nothing when it names nothing of the
/// tenant's; one that cannot be read is invalid_argument.
class ProcessPaymentWebhookRequest extends $pb.GeneratedMessage {
  factory ProcessPaymentWebhookRequest({
    $0.TenantContext? tenant,
    $core.String? provider,
    $core.List<$core.int>? payload,
    $core.Iterable<$core.MapEntry<$core.String, $core.String>>? headers,
  }) {
    final result = ProcessPaymentWebhookRequest._();
    if (tenant != null) result.tenant = tenant;
    if (provider != null) result.provider = provider;
    if (payload != null) result.payload = payload;
    if (headers != null) result.headers.addEntries(headers);
    return result;
  }

  ProcessPaymentWebhookRequest._();

  factory ProcessPaymentWebhookRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessPaymentWebhookRequest()..mergeFromBuffer(data, registry);
  factory ProcessPaymentWebhookRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessPaymentWebhookRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessPaymentWebhookRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ProcessPaymentWebhookRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'provider')
    ..a<$core.List<$core.int>>(
        3, _omitFieldNames ? '' : 'payload', $pb.PbFieldType.OY)
    ..m<$core.String, $core.String>(4, _omitFieldNames ? '' : 'headers',
        entryClassName: 'ProcessPaymentWebhookRequest.HeadersEntry',
        keyFieldType: $pb.PbFieldType.OS,
        valueFieldType: $pb.PbFieldType.OS,
        packageName: const $pb.PackageName('publira.v1'))
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessPaymentWebhookRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessPaymentWebhookRequest copyWith(
          void Function(ProcessPaymentWebhookRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ProcessPaymentWebhookRequest))
          as ProcessPaymentWebhookRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessPaymentWebhookRequest() / ProcessPaymentWebhookRequest.new instead')
  static ProcessPaymentWebhookRequest create() =>
      ProcessPaymentWebhookRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessPaymentWebhookRequest._();
  @$core.override
  ProcessPaymentWebhookRequest createEmptyInstance() =>
      ProcessPaymentWebhookRequest._();
  @$core.pragma('dart2js:noInline')
  static ProcessPaymentWebhookRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ProcessPaymentWebhookRequest>(
          ProcessPaymentWebhookRequest.$_createMessage);
  static ProcessPaymentWebhookRequest? _defaultInstance;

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

  /// The id of the provider the notification came from, such as `stripe`.
  @$pb.TagNumber(2)
  $core.String get provider => $_getSZ(1);
  @$pb.TagNumber(2)
  set provider($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProvider() => $_has(1);
  @$pb.TagNumber(2)
  void clearProvider() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.List<$core.int> get payload => $_getN(2);
  @$pb.TagNumber(3)
  set payload($core.List<$core.int> value) => $_setBytes(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPayload() => $_has(2);
  @$pb.TagNumber(3)
  void clearPayload() => $_clearField(3);

  /// The request headers, keyed by name. Names are matched case-insensitively.
  @$pb.TagNumber(4)
  $pb.PbMap<$core.String, $core.String> get headers => $_getMap(3);
}

class ProcessPaymentWebhookResponse extends $pb.GeneratedMessage {
  factory ProcessPaymentWebhookResponse() => ProcessPaymentWebhookResponse._();

  ProcessPaymentWebhookResponse._();

  factory ProcessPaymentWebhookResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessPaymentWebhookResponse()..mergeFromBuffer(data, registry);
  factory ProcessPaymentWebhookResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessPaymentWebhookResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessPaymentWebhookResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ProcessPaymentWebhookResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessPaymentWebhookResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessPaymentWebhookResponse copyWith(
          void Function(ProcessPaymentWebhookResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ProcessPaymentWebhookResponse))
          as ProcessPaymentWebhookResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessPaymentWebhookResponse() / ProcessPaymentWebhookResponse.new instead')
  static ProcessPaymentWebhookResponse create() =>
      ProcessPaymentWebhookResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessPaymentWebhookResponse._();
  @$core.override
  ProcessPaymentWebhookResponse createEmptyInstance() =>
      ProcessPaymentWebhookResponse._();
  @$core.pragma('dart2js:noInline')
  static ProcessPaymentWebhookResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ProcessPaymentWebhookResponse>(
          ProcessPaymentWebhookResponse.$_createMessage);
  static ProcessPaymentWebhookResponse? _defaultInstance;
}

/// Reads what the storefront page of a checkout that runs in the reader's
/// browser hands the payment provider's script: the page at
/// `/pay/{provider}/{checkout_id}` that a checkout RPC answered as its
/// `checkout_url` for a provider whose payments only its own script on the
/// merchant's page can create. The page is reached by the checkout's id alone,
/// without the reader's session, since the app opens a checkout in the system
/// browser, where the reader may not be signed in.
///
/// A provider the tenant holds no checkout of under `checkout_id`, and one
/// whose checkouts do not run in the browser, are not_found; a checkout that
/// can no longer be paid, one already paid, and a provider the tenant can no
/// longer take payments through are failed_precondition.
class GetBrowserCheckoutRequest extends $pb.GeneratedMessage {
  factory GetBrowserCheckoutRequest({
    $0.TenantContext? tenant,
    $core.String? provider,
    $core.String? checkoutId,
  }) {
    final result = GetBrowserCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (provider != null) result.provider = provider;
    if (checkoutId != null) result.checkoutId = checkoutId;
    return result;
  }

  GetBrowserCheckoutRequest._();

  factory GetBrowserCheckoutRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetBrowserCheckoutRequest()..mergeFromBuffer(data, registry);
  factory GetBrowserCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetBrowserCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetBrowserCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetBrowserCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'provider')
    ..aOS(3, _omitFieldNames ? '' : 'checkoutId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetBrowserCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetBrowserCheckoutRequest copyWith(
          void Function(GetBrowserCheckoutRequest) updates) =>
      super.copyWith((message) => updates(message as GetBrowserCheckoutRequest))
          as GetBrowserCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetBrowserCheckoutRequest() / GetBrowserCheckoutRequest.new instead')
  static GetBrowserCheckoutRequest create() => GetBrowserCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetBrowserCheckoutRequest._();
  @$core.override
  GetBrowserCheckoutRequest createEmptyInstance() =>
      GetBrowserCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static GetBrowserCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetBrowserCheckoutRequest>(
          GetBrowserCheckoutRequest.$_createMessage);
  static GetBrowserCheckoutRequest? _defaultInstance;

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

  /// The id of the provider, such as `paidy`.
  @$pb.TagNumber(2)
  $core.String get provider => $_getSZ(1);
  @$pb.TagNumber(2)
  set provider($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProvider() => $_has(1);
  @$pb.TagNumber(2)
  void clearProvider() => $_clearField(2);

  /// The checkout's id, as the page's URL names it.
  @$pb.TagNumber(3)
  $core.String get checkoutId => $_getSZ(2);
  @$pb.TagNumber(3)
  set checkoutId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasCheckoutId() => $_has(2);
  @$pb.TagNumber(3)
  void clearCheckoutId() => $_clearField(3);
}

class GetBrowserCheckoutResponse extends $pb.GeneratedMessage {
  factory GetBrowserCheckoutResponse({
    $core.Iterable<$core.MapEntry<$core.String, $core.String>>? credentials,
    $core.String? payload,
    $core.String? successUrl,
    $core.String? cancelUrl,
  }) {
    final result = GetBrowserCheckoutResponse._();
    if (credentials != null) result.credentials.addEntries(credentials);
    if (payload != null) result.payload = payload;
    if (successUrl != null) result.successUrl = successUrl;
    if (cancelUrl != null) result.cancelUrl = cancelUrl;
    return result;
  }

  GetBrowserCheckoutResponse._();

  factory GetBrowserCheckoutResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetBrowserCheckoutResponse()..mergeFromBuffer(data, registry);
  factory GetBrowserCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetBrowserCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetBrowserCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetBrowserCheckoutResponse.$_createMessage)
    ..m<$core.String, $core.String>(1, _omitFieldNames ? '' : 'credentials',
        entryClassName: 'GetBrowserCheckoutResponse.CredentialsEntry',
        keyFieldType: $pb.PbFieldType.OS,
        valueFieldType: $pb.PbFieldType.OS,
        packageName: const $pb.PackageName('publira.v1'))
    ..aOS(2, _omitFieldNames ? '' : 'payload')
    ..aOS(3, _omitFieldNames ? '' : 'successUrl')
    ..aOS(4, _omitFieldNames ? '' : 'cancelUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetBrowserCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetBrowserCheckoutResponse copyWith(
          void Function(GetBrowserCheckoutResponse) updates) =>
      super.copyWith(
              (message) => updates(message as GetBrowserCheckoutResponse))
          as GetBrowserCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetBrowserCheckoutResponse() / GetBrowserCheckoutResponse.new instead')
  static GetBrowserCheckoutResponse create() => GetBrowserCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      GetBrowserCheckoutResponse._();
  @$core.override
  GetBrowserCheckoutResponse createEmptyInstance() =>
      GetBrowserCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static GetBrowserCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetBrowserCheckoutResponse>(
          GetBrowserCheckoutResponse.$_createMessage);
  static GetBrowserCheckoutResponse? _defaultInstance;

  /// The tenant's values of the provider's public credential fields, keyed by
  /// field name, which configure the script.
  @$pb.TagNumber(1)
  $pb.PbMap<$core.String, $core.String> get credentials => $_getMap(0);

  /// What the script is launched with: a JSON object in the provider's own
  /// shape, which the page passes on beside what it asks the reader for. It
  /// names the checkout, so that the payment the script makes names it back.
  @$pb.TagNumber(2)
  $core.String get payload => $_getSZ(1);
  @$pb.TagNumber(2)
  set payload($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPayload() => $_has(1);
  @$pb.TagNumber(2)
  void clearPayload() => $_clearField(2);

  /// Where the page sends the reader once the script has authorized a
  /// payment, and once it has closed without one.
  @$pb.TagNumber(3)
  $core.String get successUrl => $_getSZ(2);
  @$pb.TagNumber(3)
  set successUrl($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasSuccessUrl() => $_has(2);
  @$pb.TagNumber(3)
  void clearSuccessUrl() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.String get cancelUrl => $_getSZ(3);
  @$pb.TagNumber(4)
  set cancelUrl($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasCancelUrl() => $_has(3);
  @$pb.TagNumber(4)
  void clearCancelUrl() => $_clearField(4);
}

/// Completes the checkout `checkout_id` with the payment `payment_id` the
/// provider's script answered on its storefront page, which GetBrowserCheckout
/// describes, without the reader's session. The server reads the payment from
/// the provider, refuses one that is not the checkout's, and captures it
/// before recording the purchase, so that the purchase is recorded once the
/// money is committed. A checkout completed already with the same payment,
/// as the provider's notification of the authorization may complete it first,
/// succeeds without capturing or recording anything twice.
///
/// A provider the tenant holds no checkout of under `checkout_id`, and one
/// whose checkouts do not run in the browser, are not_found; a payment that is
/// not the checkout's, one the provider's account does not hold, one whose
/// amount, currency, or checkout differs from the checkout's, and a second
/// payment of a checkout already paid are invalid_argument; a provider the
/// tenant can no longer take payments through is failed_precondition.
class CompleteBrowserCheckoutRequest extends $pb.GeneratedMessage {
  factory CompleteBrowserCheckoutRequest({
    $0.TenantContext? tenant,
    $core.String? provider,
    $core.String? checkoutId,
    $core.String? paymentId,
  }) {
    final result = CompleteBrowserCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (provider != null) result.provider = provider;
    if (checkoutId != null) result.checkoutId = checkoutId;
    if (paymentId != null) result.paymentId = paymentId;
    return result;
  }

  CompleteBrowserCheckoutRequest._();

  factory CompleteBrowserCheckoutRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CompleteBrowserCheckoutRequest()..mergeFromBuffer(data, registry);
  factory CompleteBrowserCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CompleteBrowserCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'CompleteBrowserCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: CompleteBrowserCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'provider')
    ..aOS(3, _omitFieldNames ? '' : 'checkoutId')
    ..aOS(4, _omitFieldNames ? '' : 'paymentId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CompleteBrowserCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CompleteBrowserCheckoutRequest copyWith(
          void Function(CompleteBrowserCheckoutRequest) updates) =>
      super.copyWith(
              (message) => updates(message as CompleteBrowserCheckoutRequest))
          as CompleteBrowserCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use CompleteBrowserCheckoutRequest() / CompleteBrowserCheckoutRequest.new instead')
  static CompleteBrowserCheckoutRequest create() =>
      CompleteBrowserCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      CompleteBrowserCheckoutRequest._();
  @$core.override
  CompleteBrowserCheckoutRequest createEmptyInstance() =>
      CompleteBrowserCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static CompleteBrowserCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<CompleteBrowserCheckoutRequest>(
          CompleteBrowserCheckoutRequest.$_createMessage);
  static CompleteBrowserCheckoutRequest? _defaultInstance;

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

  /// The id of the provider, such as `paidy`.
  @$pb.TagNumber(2)
  $core.String get provider => $_getSZ(1);
  @$pb.TagNumber(2)
  set provider($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProvider() => $_has(1);
  @$pb.TagNumber(2)
  void clearProvider() => $_clearField(2);

  /// The checkout's id, as the page's URL names it.
  @$pb.TagNumber(3)
  $core.String get checkoutId => $_getSZ(2);
  @$pb.TagNumber(3)
  set checkoutId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasCheckoutId() => $_has(2);
  @$pb.TagNumber(3)
  void clearCheckoutId() => $_clearField(3);

  /// The provider's id of the payment the script answered.
  @$pb.TagNumber(4)
  $core.String get paymentId => $_getSZ(3);
  @$pb.TagNumber(4)
  set paymentId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasPaymentId() => $_has(3);
  @$pb.TagNumber(4)
  void clearPaymentId() => $_clearField(4);
}

class CompleteBrowserCheckoutResponse extends $pb.GeneratedMessage {
  factory CompleteBrowserCheckoutResponse() =>
      CompleteBrowserCheckoutResponse._();

  CompleteBrowserCheckoutResponse._();

  factory CompleteBrowserCheckoutResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CompleteBrowserCheckoutResponse()..mergeFromBuffer(data, registry);
  factory CompleteBrowserCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      CompleteBrowserCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'CompleteBrowserCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: CompleteBrowserCheckoutResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CompleteBrowserCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  CompleteBrowserCheckoutResponse copyWith(
          void Function(CompleteBrowserCheckoutResponse) updates) =>
      super.copyWith(
              (message) => updates(message as CompleteBrowserCheckoutResponse))
          as CompleteBrowserCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use CompleteBrowserCheckoutResponse() / CompleteBrowserCheckoutResponse.new instead')
  static CompleteBrowserCheckoutResponse create() =>
      CompleteBrowserCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      CompleteBrowserCheckoutResponse._();
  @$core.override
  CompleteBrowserCheckoutResponse createEmptyInstance() =>
      CompleteBrowserCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static CompleteBrowserCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<CompleteBrowserCheckoutResponse>(
          CompleteBrowserCheckoutResponse.$_createMessage);
  static CompleteBrowserCheckoutResponse? _defaultInstance;
}

/// Opens a purchase through the App Store's or Google Play's in-app purchase,
/// for a tenant whose app sells through the store. The app buys `product_id`
/// with `intent_id` as the transaction's account token (`appAccountToken` on
/// iOS, `obfuscatedAccountId` on Android), which is how ConfirmStorePurchase
/// learns what the transaction pays for. The intent keeps the terms the
/// episode or the pack is sold on at this moment, and the purchase is recorded
/// on those terms: the price and the reading period of an episode, and the
/// coins, the bonus coins, and the tenant's expiry_days of a pack.
///
/// An episode the app may not show is not_found; one it may not sell, a free
/// one, a tenant whose app does not sell through the store, and a `store` that
/// is not ready are failed_precondition, and an episode the reader already
/// holds is already_exists. An episode that credits a creator the reader's
/// account is linked to is permission_denied with the ErrorInfo reason
/// READER_CREDITED_ON_EPISODE. Asking again for the same episode at the same
/// price answers the same intent.
///
/// `promotion_code` applies one of the tenant's codes to an episode's price as
/// StartEpisodeCheckout does, with the same refusals, and the intent is opened
/// at the store product of the discounted price, which ListTenantStoreProducts
/// lists for every live code. A tenant that has not created that product in
/// its store is refused with failed_precondition and the ErrorInfo reason
/// PROMOTION_CODE_NO_STORE_PRODUCT, since the store would charge no other
/// price. A code that takes the whole price off opens no intent: the purchase
/// is recorded at once and answered as `purchase`. A code is never applied to
/// a pack.
///
/// A pack is refused as CoinService.StartCoinPackCheckout refuses one:
/// failed_precondition with the ErrorInfo reason COINS_UNAVAILABLE while the
/// platform does not allow tenant coins or the tenant's coins are off,
/// failed_precondition while the tenant is not selling packs, and not_found for
/// a pack that is not on sale. Asking again for the same pack answers the same
/// intent until a purchase consumes it, since a pack is bought again and
/// again.
class StartStorePurchaseRequest extends $pb.GeneratedMessage {
  factory StartStorePurchaseRequest({
    $0.TenantContext? tenant,
    InAppPurchaseStore? store,
    $core.String? episodeId,
    $core.String? coinPackId,
    $core.String? promotionCode,
  }) {
    final result = StartStorePurchaseRequest._();
    if (tenant != null) result.tenant = tenant;
    if (store != null) result.store = store;
    if (episodeId != null) result.episodeId = episodeId;
    if (coinPackId != null) result.coinPackId = coinPackId;
    if (promotionCode != null) result.promotionCode = promotionCode;
    return result;
  }

  StartStorePurchaseRequest._();

  factory StartStorePurchaseRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStorePurchaseRequest()..mergeFromBuffer(data, registry);
  factory StartStorePurchaseRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStorePurchaseRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStorePurchaseRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStorePurchaseRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<InAppPurchaseStore>(3, _omitFieldNames ? '' : 'store',
        enumValues: InAppPurchaseStore.values)
    ..aOS(4, _omitFieldNames ? '' : 'episodeId')
    ..aOS(5, _omitFieldNames ? '' : 'coinPackId')
    ..aOS(6, _omitFieldNames ? '' : 'promotionCode')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStorePurchaseRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStorePurchaseRequest copyWith(
          void Function(StartStorePurchaseRequest) updates) =>
      super.copyWith((message) => updates(message as StartStorePurchaseRequest))
          as StartStorePurchaseRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStorePurchaseRequest() / StartStorePurchaseRequest.new instead')
  static StartStorePurchaseRequest create() => StartStorePurchaseRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartStorePurchaseRequest._();
  @$core.override
  StartStorePurchaseRequest createEmptyInstance() =>
      StartStorePurchaseRequest._();
  @$core.pragma('dart2js:noInline')
  static StartStorePurchaseRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStorePurchaseRequest>(
          StartStorePurchaseRequest.$_createMessage);
  static StartStorePurchaseRequest? _defaultInstance;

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

  /// The store the app is about to charge through. Required.
  @$pb.TagNumber(3)
  InAppPurchaseStore get store => $_getN(1);
  @$pb.TagNumber(3)
  set store(InAppPurchaseStore value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasStore() => $_has(1);
  @$pb.TagNumber(3)
  void clearStore() => $_clearField(3);

  /// What to buy: exactly one of an episode and a pack of the tenant's coins
  /// (CoinPack.id).
  @$pb.TagNumber(4)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(4)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(4)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(4)
  void clearEpisodeId() => $_clearField(4);

  @$pb.TagNumber(5)
  $core.String get coinPackId => $_getSZ(3);
  @$pb.TagNumber(5)
  set coinPackId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(5)
  $core.bool hasCoinPackId() => $_has(3);
  @$pb.TagNumber(5)
  void clearCoinPackId() => $_clearField(5);

  /// One of the tenant's promotion codes, matched without regard to case.
  /// Empty is no code; a code beside coin_pack_id is invalid_argument.
  @$pb.TagNumber(6)
  $core.String get promotionCode => $_getSZ(4);
  @$pb.TagNumber(6)
  set promotionCode($core.String value) => $_setString(4, value);
  @$pb.TagNumber(6)
  $core.bool hasPromotionCode() => $_has(4);
  @$pb.TagNumber(6)
  void clearPromotionCode() => $_clearField(6);
}

class StartStorePurchaseResponse extends $pb.GeneratedMessage {
  factory StartStorePurchaseResponse({
    $core.String? intentId,
    $core.String? productId,
    MyPurchase? purchase,
  }) {
    final result = StartStorePurchaseResponse._();
    if (intentId != null) result.intentId = intentId;
    if (productId != null) result.productId = productId;
    if (purchase != null) result.purchase = purchase;
    return result;
  }

  StartStorePurchaseResponse._();

  factory StartStorePurchaseResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStorePurchaseResponse()..mergeFromBuffer(data, registry);
  factory StartStorePurchaseResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStorePurchaseResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStorePurchaseResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStorePurchaseResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'intentId')
    ..aOS(2, _omitFieldNames ? '' : 'productId')
    ..aOM<MyPurchase>(3, _omitFieldNames ? '' : 'purchase',
        subBuilder: MyPurchase.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStorePurchaseResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStorePurchaseResponse copyWith(
          void Function(StartStorePurchaseResponse) updates) =>
      super.copyWith(
              (message) => updates(message as StartStorePurchaseResponse))
          as StartStorePurchaseResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStorePurchaseResponse() / StartStorePurchaseResponse.new instead')
  static StartStorePurchaseResponse create() => StartStorePurchaseResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      StartStorePurchaseResponse._();
  @$core.override
  StartStorePurchaseResponse createEmptyInstance() =>
      StartStorePurchaseResponse._();
  @$core.pragma('dart2js:noInline')
  static StartStorePurchaseResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStorePurchaseResponse>(
          StartStorePurchaseResponse.$_createMessage);
  static StartStorePurchaseResponse? _defaultInstance;

  /// Empty when `purchase` is set.
  @$pb.TagNumber(1)
  $core.String get intentId => $_getSZ(0);
  @$pb.TagNumber(1)
  set intentId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIntentId() => $_has(0);
  @$pb.TagNumber(1)
  void clearIntentId() => $_clearField(1);

  /// The store product the episode's price is sold as, such as `episode_300`,
  /// or the pack, `coins_` followed by the pack's id in lowercase hexadecimal,
  /// without hyphens, which every store accepts as a product ID. Empty when
  /// `purchase` is set.
  @$pb.TagNumber(2)
  $core.String get productId => $_getSZ(1);
  @$pb.TagNumber(2)
  set productId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProductId() => $_has(1);
  @$pb.TagNumber(2)
  void clearProductId() => $_clearField(2);

  /// The purchase recorded at once for a promotion code that took the whole
  /// price off, which the app buys nothing from the store for. Unset whenever
  /// an intent is answered.
  @$pb.TagNumber(3)
  MyPurchase get purchase => $_getN(2);
  @$pb.TagNumber(3)
  set purchase(MyPurchase value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasPurchase() => $_has(2);
  @$pb.TagNumber(3)
  void clearPurchase() => $_clearField(3);
  @$pb.TagNumber(3)
  MyPurchase ensurePurchase() => $_ensure(2);
}

/// Quotes what one of the tenant's promotion codes takes off the sales a
/// reader is about to start, without starting any of them or spending the
/// code: up to 100 sales in one call, each the permanent copy or the rental
/// of an episode, or a volume (PromotionCodeSale). The price the code is
/// taken off is the one the checkout would charge now, a campaign's while one
/// is open on the permanent copy. `store` asks for the price of the app's
/// store purchase, which sells the permanent copy of an episode alone, and
/// checks that the tenant's store sells the discounted price.
///
/// One call is one lookup of the code, however many sales it carries: it spends
/// one from the reader's allowance for promotion codes before the code is read,
/// and a reader past it is resource_exhausted. A series' volumes are quoted
/// together for that one lookup, and the permanent copy and the rental of an
/// episode alike.
///
/// A refusal that belongs to the code fails the whole call as
/// failed_precondition with an ErrorInfo reason:
///
/// - PROMOTION_CODE_INVALID: no code of the tenant's is spelled so, or it is
///   deleted, paused, or its window has not opened yet.
/// - PROMOTION_CODE_EXPIRED: its window has closed.
/// - PROMOTION_CODE_EXHAUSTED: it has been redeemed as often as it may be.
/// - PROMOTION_CODE_ALREADY_REDEEMED: the reader has redeemed it as often as
///   one reader may, counting the checkouts of other sales they started with
///   it and have not paid for.
///
/// The last two are told only of a code that applies to one of the sales, so
/// a code none of them takes is answered as not applying to each. A refusal
/// that belongs to one sale is answered on its quote
/// (PromotionCodeQuote.refusal), and the other sales are still quoted.
///
/// A code's limits are counted when it is quoted and again when a checkout
/// starts. A code is redeemed only once the purchase is recorded, so checkouts
/// started before its total limit was reached may each go past it, while the
/// checkouts a reader has started with it and not paid for count toward the
/// reader's limit.
class PreviewPromotionCodeRequest extends $pb.GeneratedMessage {
  factory PreviewPromotionCodeRequest({
    $0.TenantContext? tenant,
    $core.String? code,
    $core.Iterable<PromotionCodeSale>? sales,
    @$core.Deprecated('This field is deprecated.')
    StartEpisodeCheckoutRequest_Client? client,
    $core.bool? store,
    $0.ClientSurface? surface,
  }) {
    final result = PreviewPromotionCodeRequest._();
    if (tenant != null) result.tenant = tenant;
    if (code != null) result.code = code;
    if (sales != null) result.sales.addAll(sales);
    if (client != null) result.client = client;
    if (store != null) result.store = store;
    if (surface != null) result.surface = surface;
    return result;
  }

  PreviewPromotionCodeRequest._();

  factory PreviewPromotionCodeRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PreviewPromotionCodeRequest()..mergeFromBuffer(data, registry);
  factory PreviewPromotionCodeRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PreviewPromotionCodeRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PreviewPromotionCodeRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PreviewPromotionCodeRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'code')
    ..pPM<PromotionCodeSale>(3, _omitFieldNames ? '' : 'sales',
        subBuilder: PromotionCodeSale.$_createMessage)
    ..aE<StartEpisodeCheckoutRequest_Client>(4, _omitFieldNames ? '' : 'client',
        enumValues: StartEpisodeCheckoutRequest_Client.values)
    ..aOB(5, _omitFieldNames ? '' : 'store')
    ..aE<$0.ClientSurface>(6, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PreviewPromotionCodeRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PreviewPromotionCodeRequest copyWith(
          void Function(PreviewPromotionCodeRequest) updates) =>
      super.copyWith(
              (message) => updates(message as PreviewPromotionCodeRequest))
          as PreviewPromotionCodeRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use PreviewPromotionCodeRequest() / PreviewPromotionCodeRequest.new instead')
  static PreviewPromotionCodeRequest create() =>
      PreviewPromotionCodeRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      PreviewPromotionCodeRequest._();
  @$core.override
  PreviewPromotionCodeRequest createEmptyInstance() =>
      PreviewPromotionCodeRequest._();
  @$core.pragma('dart2js:noInline')
  static PreviewPromotionCodeRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<PreviewPromotionCodeRequest>(
          PreviewPromotionCodeRequest.$_createMessage);
  static PreviewPromotionCodeRequest? _defaultInstance;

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

  /// The code the reader typed, matched without regard to case.
  @$pb.TagNumber(2)
  $core.String get code => $_getSZ(1);
  @$pb.TagNumber(2)
  set code($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasCode() => $_has(1);
  @$pb.TagNumber(2)
  void clearCode() => $_clearField(2);

  /// The sales to quote, 1 to 100 of them. They are quoted in this order, and
  /// a sale named twice is quoted twice.
  @$pb.TagNumber(3)
  $pb.PbList<PromotionCodeSale> get sales => $_getList(2);

  /// Deprecated: Use `surface`. CLIENT_MOBILE is the app; every other value is
  /// the storefront.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  StartEpisodeCheckoutRequest_Client get client => $_getN(3);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  set client(StartEpisodeCheckoutRequest_Client value) => $_setField(4, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  $core.bool hasClient() => $_has(3);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  void clearClient() => $_clearField(4);

  /// The sales are purchases through the app's store, as StartStorePurchase
  /// starts them.
  @$pb.TagNumber(5)
  $core.bool get store => $_getBF(4);
  @$pb.TagNumber(5)
  set store($core.bool value) => $_setBool(4, value);
  @$pb.TagNumber(5)
  $core.bool hasStore() => $_has(4);
  @$pb.TagNumber(5)
  void clearStore() => $_clearField(5);

  /// The surface the sales would be started from, as on StartEpisodeCheckout.
  /// `store` is always the app. When set, takes precedence over `client`.
  @$pb.TagNumber(6)
  $0.ClientSurface get surface => $_getN(5);
  @$pb.TagNumber(6)
  set surface($0.ClientSurface value) => $_setField(6, value);
  @$pb.TagNumber(6)
  $core.bool hasSurface() => $_has(5);
  @$pb.TagNumber(6)
  void clearSurface() => $_clearField(6);
}

/// One sale a promotion code is quoted against: the permanent copy or the
/// rental of an episode (`episode_id` and `kind`), or a volume (`volume_id`),
/// exactly one of the two.
class PromotionCodeSale extends $pb.GeneratedMessage {
  factory PromotionCodeSale({
    $core.String? episodeId,
    $0.PurchaseKind? kind,
    $core.String? volumeId,
  }) {
    final result = PromotionCodeSale._();
    if (episodeId != null) result.episodeId = episodeId;
    if (kind != null) result.kind = kind;
    if (volumeId != null) result.volumeId = volumeId;
    return result;
  }

  PromotionCodeSale._();

  factory PromotionCodeSale.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PromotionCodeSale()..mergeFromBuffer(data, registry);
  factory PromotionCodeSale.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PromotionCodeSale()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PromotionCodeSale',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PromotionCodeSale.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'episodeId')
    ..aE<$0.PurchaseKind>(2, _omitFieldNames ? '' : 'kind',
        enumValues: $0.PurchaseKind.values)
    ..aOS(3, _omitFieldNames ? '' : 'volumeId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PromotionCodeSale clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PromotionCodeSale copyWith(void Function(PromotionCodeSale) updates) =>
      super.copyWith((message) => updates(message as PromotionCodeSale))
          as PromotionCodeSale;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PromotionCodeSale() / PromotionCodeSale.new instead')
  static PromotionCodeSale create() => PromotionCodeSale._();
  static $pb.GeneratedMessage $_createMessage() => PromotionCodeSale._();
  @$core.override
  PromotionCodeSale createEmptyInstance() => PromotionCodeSale._();
  @$core.pragma('dart2js:noInline')
  static PromotionCodeSale getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<PromotionCodeSale>(
          PromotionCodeSale.$_createMessage);
  static PromotionCodeSale? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get episodeId => $_getSZ(0);
  @$pb.TagNumber(1)
  set episodeId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisodeId() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisodeId() => $_clearField(1);

  /// Which of the episode's sales is being bought. Unspecified is the
  /// permanent copy. Left unspecified with `volume_id`.
  @$pb.TagNumber(2)
  $0.PurchaseKind get kind => $_getN(1);
  @$pb.TagNumber(2)
  set kind($0.PurchaseKind value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasKind() => $_has(1);
  @$pb.TagNumber(2)
  void clearKind() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get volumeId => $_getSZ(2);
  @$pb.TagNumber(3)
  set volumeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasVolumeId() => $_has(2);
  @$pb.TagNumber(3)
  void clearVolumeId() => $_clearField(3);
}

class PreviewPromotionCodeResponse extends $pb.GeneratedMessage {
  factory PreviewPromotionCodeResponse({
    $core.Iterable<PromotionCodeQuote>? quotes,
    $core.String? currency,
  }) {
    final result = PreviewPromotionCodeResponse._();
    if (quotes != null) result.quotes.addAll(quotes);
    if (currency != null) result.currency = currency;
    return result;
  }

  PreviewPromotionCodeResponse._();

  factory PreviewPromotionCodeResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PreviewPromotionCodeResponse()..mergeFromBuffer(data, registry);
  factory PreviewPromotionCodeResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PreviewPromotionCodeResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PreviewPromotionCodeResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PreviewPromotionCodeResponse.$_createMessage)
    ..pPM<PromotionCodeQuote>(1, _omitFieldNames ? '' : 'quotes',
        subBuilder: PromotionCodeQuote.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'currency')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PreviewPromotionCodeResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PreviewPromotionCodeResponse copyWith(
          void Function(PreviewPromotionCodeResponse) updates) =>
      super.copyWith(
              (message) => updates(message as PreviewPromotionCodeResponse))
          as PreviewPromotionCodeResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use PreviewPromotionCodeResponse() / PreviewPromotionCodeResponse.new instead')
  static PreviewPromotionCodeResponse create() =>
      PreviewPromotionCodeResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      PreviewPromotionCodeResponse._();
  @$core.override
  PreviewPromotionCodeResponse createEmptyInstance() =>
      PreviewPromotionCodeResponse._();
  @$core.pragma('dart2js:noInline')
  static PreviewPromotionCodeResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<PreviewPromotionCodeResponse>(
          PreviewPromotionCodeResponse.$_createMessage);
  static PreviewPromotionCodeResponse? _defaultInstance;

  /// One quote for each of PreviewPromotionCodeRequest.sales, in its order.
  @$pb.TagNumber(1)
  $pb.PbList<PromotionCodeQuote> get quotes => $_getList(0);

  /// The ISO 4217 code, in capitals, of the tenant's currency.
  @$pb.TagNumber(2)
  $core.String get currency => $_getSZ(1);
  @$pb.TagNumber(2)
  set currency($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasCurrency() => $_has(1);
  @$pb.TagNumber(2)
  void clearCurrency() => $_clearField(2);
}

/// What a promotion code takes off one sale, or why it takes nothing off it.
class PromotionCodeQuote extends $pb.GeneratedMessage {
  factory PromotionCodeQuote({
    $core.int? listPrice,
    $core.int? discountAmount,
    $core.int? price,
    PromotionCodeQuote_Refusal? refusal,
    $core.String? storeProductId,
  }) {
    final result = PromotionCodeQuote._();
    if (listPrice != null) result.listPrice = listPrice;
    if (discountAmount != null) result.discountAmount = discountAmount;
    if (price != null) result.price = price;
    if (refusal != null) result.refusal = refusal;
    if (storeProductId != null) result.storeProductId = storeProductId;
    return result;
  }

  PromotionCodeQuote._();

  factory PromotionCodeQuote.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PromotionCodeQuote()..mergeFromBuffer(data, registry);
  factory PromotionCodeQuote.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      PromotionCodeQuote()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'PromotionCodeQuote',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: PromotionCodeQuote.$_createMessage)
    ..aI(1, _omitFieldNames ? '' : 'listPrice')
    ..aI(2, _omitFieldNames ? '' : 'discountAmount')
    ..aI(3, _omitFieldNames ? '' : 'price')
    ..aE<PromotionCodeQuote_Refusal>(4, _omitFieldNames ? '' : 'refusal',
        enumValues: PromotionCodeQuote_Refusal.values)
    ..aOS(5, _omitFieldNames ? '' : 'storeProductId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PromotionCodeQuote clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  PromotionCodeQuote copyWith(void Function(PromotionCodeQuote) updates) =>
      super.copyWith((message) => updates(message as PromotionCodeQuote))
          as PromotionCodeQuote;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use PromotionCodeQuote() / PromotionCodeQuote.new instead')
  static PromotionCodeQuote create() => PromotionCodeQuote._();
  static $pb.GeneratedMessage $_createMessage() => PromotionCodeQuote._();
  @$core.override
  PromotionCodeQuote createEmptyInstance() => PromotionCodeQuote._();
  @$core.pragma('dart2js:noInline')
  static PromotionCodeQuote getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<PromotionCodeQuote>(
          PromotionCodeQuote.$_createMessage);
  static PromotionCodeQuote? _defaultInstance;

  /// The price before the code, in the minor unit of currency. 0 with
  /// REFUSAL_NOT_SOLD, REFUSAL_HELD, and REFUSAL_READER_CREDITED.
  @$pb.TagNumber(1)
  $core.int get listPrice => $_getIZ(0);
  @$pb.TagNumber(1)
  set listPrice($core.int value) => $_setSignedInt32(0, value);
  @$pb.TagNumber(1)
  $core.bool hasListPrice() => $_has(0);
  @$pb.TagNumber(1)
  void clearListPrice() => $_clearField(1);

  /// What the code takes off list_price, never more than it, and 0 with a
  /// refusal.
  @$pb.TagNumber(2)
  $core.int get discountAmount => $_getIZ(1);
  @$pb.TagNumber(2)
  set discountAmount($core.int value) => $_setSignedInt32(1, value);
  @$pb.TagNumber(2)
  $core.bool hasDiscountAmount() => $_has(1);
  @$pb.TagNumber(2)
  void clearDiscountAmount() => $_clearField(2);

  /// What the reader would pay: list_price less discount_amount. 0 when the
  /// code takes the whole price off, and the sale is then recorded without a
  /// payment.
  @$pb.TagNumber(3)
  $core.int get price => $_getIZ(2);
  @$pb.TagNumber(3)
  set price($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasPrice() => $_has(2);
  @$pb.TagNumber(3)
  void clearPrice() => $_clearField(3);

  @$pb.TagNumber(4)
  PromotionCodeQuote_Refusal get refusal => $_getN(3);
  @$pb.TagNumber(4)
  set refusal(PromotionCodeQuote_Refusal value) => $_setField(4, value);
  @$pb.TagNumber(4)
  $core.bool hasRefusal() => $_has(3);
  @$pb.TagNumber(4)
  void clearRefusal() => $_clearField(4);

  /// With PreviewPromotionCodeRequest.store, the store product `price` is sold
  /// as, such as `episode_200`: that of the discounted price on a quote, which
  /// StartStorePurchase opens the intent at with the code, and that of the
  /// price without the code with REFUSAL_NOT_APPLICABLE and
  /// REFUSAL_NO_STORE_PRODUCT. The app asks the store what it charges for this
  /// product to quote the sale at the store's price. Empty without `store`, and
  /// wherever `price` is 0, since the store then sells nothing.
  @$pb.TagNumber(5)
  $core.String get storeProductId => $_getSZ(4);
  @$pb.TagNumber(5)
  set storeProductId($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasStoreProductId() => $_has(4);
  @$pb.TagNumber(5)
  void clearStoreProductId() => $_clearField(5);
}

/// Starts a provider checkout of a tip to the Authors of an episode, at one of
/// the tenant's tip amounts (GetEpisodeDetailResponse.tip_amounts), and answers
/// the URL of the provider's checkout page. The tip is recorded by the
/// provider's webhook alone, as a purchase of kind PURCHASE_KIND_TIP that opens
/// nothing; a royalty statement splits it among the episode's credited Authors
/// by their shares, on lines of their own.
///
/// A guest is unauthenticated. An amount that is not one of the tenant's is
/// invalid_argument with a field violation on `amount`, a tenant that takes no
/// tips is failed_precondition, and an episode the calling surface does not
/// list as published is not_found. A reader whose account is linked to
/// an Author the episode credits is permission_denied with the ErrorInfo reason
/// READER_CREDITED_ON_EPISODE. The app surface is refused as StartEpisodeCheckout
/// refuses it while the app sells through the stores, where a tip is
/// StartStoreTip instead. A reader may tip the same episode again and again,
/// and a tip is not refused for any purchase the reader holds or lacks.
///
/// The storefront is returned to the episode page with `tip` in the query,
/// `success` or `cancelled`; the app to `/{locale}/checkout/return` with
/// `episode`, `tip`, and `status`.
class StartTipCheckoutRequest extends $pb.GeneratedMessage {
  factory StartTipCheckoutRequest({
    $0.TenantContext? tenant,
    $core.String? episodeId,
    $core.int? amount,
    @$core.Deprecated('This field is deprecated.')
    StartEpisodeCheckoutRequest_Client? client,
    $core.String? locale,
    $core.String? provider,
    $0.ClientSurface? surface,
  }) {
    final result = StartTipCheckoutRequest._();
    if (tenant != null) result.tenant = tenant;
    if (episodeId != null) result.episodeId = episodeId;
    if (amount != null) result.amount = amount;
    if (client != null) result.client = client;
    if (locale != null) result.locale = locale;
    if (provider != null) result.provider = provider;
    if (surface != null) result.surface = surface;
    return result;
  }

  StartTipCheckoutRequest._();

  factory StartTipCheckoutRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartTipCheckoutRequest()..mergeFromBuffer(data, registry);
  factory StartTipCheckoutRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartTipCheckoutRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartTipCheckoutRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartTipCheckoutRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'episodeId')
    ..aI(3, _omitFieldNames ? '' : 'amount')
    ..aE<StartEpisodeCheckoutRequest_Client>(4, _omitFieldNames ? '' : 'client',
        enumValues: StartEpisodeCheckoutRequest_Client.values)
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..aOS(6, _omitFieldNames ? '' : 'provider')
    ..aE<$0.ClientSurface>(7, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartTipCheckoutRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartTipCheckoutRequest copyWith(
          void Function(StartTipCheckoutRequest) updates) =>
      super.copyWith((message) => updates(message as StartTipCheckoutRequest))
          as StartTipCheckoutRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartTipCheckoutRequest() / StartTipCheckoutRequest.new instead')
  static StartTipCheckoutRequest create() => StartTipCheckoutRequest._();
  static $pb.GeneratedMessage $_createMessage() => StartTipCheckoutRequest._();
  @$core.override
  StartTipCheckoutRequest createEmptyInstance() => StartTipCheckoutRequest._();
  @$core.pragma('dart2js:noInline')
  static StartTipCheckoutRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartTipCheckoutRequest>(
          StartTipCheckoutRequest.$_createMessage);
  static StartTipCheckoutRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get episodeId => $_getSZ(1);
  @$pb.TagNumber(2)
  set episodeId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisodeId() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisodeId() => $_clearField(2);

  /// The amount to give, in the minor unit of the tenant's currency.
  @$pb.TagNumber(3)
  $core.int get amount => $_getIZ(2);
  @$pb.TagNumber(3)
  set amount($core.int value) => $_setSignedInt32(2, value);
  @$pb.TagNumber(3)
  $core.bool hasAmount() => $_has(2);
  @$pb.TagNumber(3)
  void clearAmount() => $_clearField(3);

  /// Deprecated: Use `surface`. CLIENT_MOBILE is the app; every other value is
  /// the storefront.
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  StartEpisodeCheckoutRequest_Client get client => $_getN(3);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  set client(StartEpisodeCheckoutRequest_Client value) => $_setField(4, value);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  $core.bool hasClient() => $_has(3);
  @$core.Deprecated('This field is deprecated.')
  @$pb.TagNumber(4)
  void clearClient() => $_clearField(4);

  /// The reader's locale. The episode title on the checkout page is that of the
  /// translation in this locale, else the tenant's default locale's, else the
  /// oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);

  /// The payment provider to pay through (Tenant.payment_providers). Empty is
  /// the one provider the tenant can sell this through, and invalid_argument
  /// while it can through more than one. A provider the tenant does not hold,
  /// or has retired, is invalid_argument, and one it holds that is not ready is
  /// failed_precondition.
  @$pb.TagNumber(6)
  $core.String get provider => $_getSZ(5);
  @$pb.TagNumber(6)
  set provider($core.String value) => $_setString(5, value);
  @$pb.TagNumber(6)
  $core.bool hasProvider() => $_has(5);
  @$pb.TagNumber(6)
  void clearProvider() => $_clearField(6);

  /// The surface the checkout is started from. When set, takes precedence over
  /// the deprecated `client` field.
  @$pb.TagNumber(7)
  $0.ClientSurface get surface => $_getN(6);
  @$pb.TagNumber(7)
  set surface($0.ClientSurface value) => $_setField(7, value);
  @$pb.TagNumber(7)
  $core.bool hasSurface() => $_has(6);
  @$pb.TagNumber(7)
  void clearSurface() => $_clearField(7);
}

class StartTipCheckoutResponse extends $pb.GeneratedMessage {
  factory StartTipCheckoutResponse({
    $core.String? checkoutUrl,
  }) {
    final result = StartTipCheckoutResponse._();
    if (checkoutUrl != null) result.checkoutUrl = checkoutUrl;
    return result;
  }

  StartTipCheckoutResponse._();

  factory StartTipCheckoutResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartTipCheckoutResponse()..mergeFromBuffer(data, registry);
  factory StartTipCheckoutResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartTipCheckoutResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartTipCheckoutResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartTipCheckoutResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'checkoutUrl')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartTipCheckoutResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartTipCheckoutResponse copyWith(
          void Function(StartTipCheckoutResponse) updates) =>
      super.copyWith((message) => updates(message as StartTipCheckoutResponse))
          as StartTipCheckoutResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartTipCheckoutResponse() / StartTipCheckoutResponse.new instead')
  static StartTipCheckoutResponse create() => StartTipCheckoutResponse._();
  static $pb.GeneratedMessage $_createMessage() => StartTipCheckoutResponse._();
  @$core.override
  StartTipCheckoutResponse createEmptyInstance() =>
      StartTipCheckoutResponse._();
  @$core.pragma('dart2js:noInline')
  static StartTipCheckoutResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartTipCheckoutResponse>(
          StartTipCheckoutResponse.$_createMessage);
  static StartTipCheckoutResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get checkoutUrl => $_getSZ(0);
  @$pb.TagNumber(1)
  set checkoutUrl($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasCheckoutUrl() => $_has(0);
  @$pb.TagNumber(1)
  void clearCheckoutUrl() => $_clearField(1);
}

/// Opens the reader's intent to tip the Authors of an episode through the store
/// the app sells through, as StartStorePurchase opens one to buy an episode,
/// and answers it with the store product the amount is sold as. The app buys
/// that product as a consumable with the intent as the transaction's account
/// token, and hands the transaction to ConfirmStorePurchase, which records the
/// tip.
///
/// It is refused as StartTipCheckout refuses a tip, and as StartStorePurchase
/// refuses a store the app does not sell through. Asking again for the same
/// episode and amount answers the same intent until a confirmation consumes
/// it.
class StartStoreTipRequest extends $pb.GeneratedMessage {
  factory StartStoreTipRequest({
    $0.TenantContext? tenant,
    InAppPurchaseStore? store,
    $core.String? episodeId,
    $core.int? amount,
  }) {
    final result = StartStoreTipRequest._();
    if (tenant != null) result.tenant = tenant;
    if (store != null) result.store = store;
    if (episodeId != null) result.episodeId = episodeId;
    if (amount != null) result.amount = amount;
    return result;
  }

  StartStoreTipRequest._();

  factory StartStoreTipRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreTipRequest()..mergeFromBuffer(data, registry);
  factory StartStoreTipRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreTipRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStoreTipRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStoreTipRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<InAppPurchaseStore>(2, _omitFieldNames ? '' : 'store',
        enumValues: InAppPurchaseStore.values)
    ..aOS(3, _omitFieldNames ? '' : 'episodeId')
    ..aI(4, _omitFieldNames ? '' : 'amount')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreTipRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreTipRequest copyWith(void Function(StartStoreTipRequest) updates) =>
      super.copyWith((message) => updates(message as StartStoreTipRequest))
          as StartStoreTipRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStoreTipRequest() / StartStoreTipRequest.new instead')
  static StartStoreTipRequest create() => StartStoreTipRequest._();
  static $pb.GeneratedMessage $_createMessage() => StartStoreTipRequest._();
  @$core.override
  StartStoreTipRequest createEmptyInstance() => StartStoreTipRequest._();
  @$core.pragma('dart2js:noInline')
  static StartStoreTipRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStoreTipRequest>(
          StartStoreTipRequest.$_createMessage);
  static StartStoreTipRequest? _defaultInstance;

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

  /// The store the app is about to charge through. Required.
  @$pb.TagNumber(2)
  InAppPurchaseStore get store => $_getN(1);
  @$pb.TagNumber(2)
  set store(InAppPurchaseStore value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasStore() => $_has(1);
  @$pb.TagNumber(2)
  void clearStore() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.String get episodeId => $_getSZ(2);
  @$pb.TagNumber(3)
  set episodeId($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasEpisodeId() => $_has(2);
  @$pb.TagNumber(3)
  void clearEpisodeId() => $_clearField(3);

  /// The amount to give, in the minor unit of the tenant's currency.
  @$pb.TagNumber(4)
  $core.int get amount => $_getIZ(3);
  @$pb.TagNumber(4)
  set amount($core.int value) => $_setSignedInt32(3, value);
  @$pb.TagNumber(4)
  $core.bool hasAmount() => $_has(3);
  @$pb.TagNumber(4)
  void clearAmount() => $_clearField(4);
}

class StartStoreTipResponse extends $pb.GeneratedMessage {
  factory StartStoreTipResponse({
    $core.String? intentId,
    $core.String? productId,
  }) {
    final result = StartStoreTipResponse._();
    if (intentId != null) result.intentId = intentId;
    if (productId != null) result.productId = productId;
    return result;
  }

  StartStoreTipResponse._();

  factory StartStoreTipResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreTipResponse()..mergeFromBuffer(data, registry);
  factory StartStoreTipResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      StartStoreTipResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'StartStoreTipResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: StartStoreTipResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'intentId')
    ..aOS(2, _omitFieldNames ? '' : 'productId')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreTipResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  StartStoreTipResponse copyWith(
          void Function(StartStoreTipResponse) updates) =>
      super.copyWith((message) => updates(message as StartStoreTipResponse))
          as StartStoreTipResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use StartStoreTipResponse() / StartStoreTipResponse.new instead')
  static StartStoreTipResponse create() => StartStoreTipResponse._();
  static $pb.GeneratedMessage $_createMessage() => StartStoreTipResponse._();
  @$core.override
  StartStoreTipResponse createEmptyInstance() => StartStoreTipResponse._();
  @$core.pragma('dart2js:noInline')
  static StartStoreTipResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<StartStoreTipResponse>(
          StartStoreTipResponse.$_createMessage);
  static StartStoreTipResponse? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get intentId => $_getSZ(0);
  @$pb.TagNumber(1)
  set intentId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasIntentId() => $_has(0);
  @$pb.TagNumber(1)
  void clearIntentId() => $_clearField(1);

  /// The store product the amount is sold as: `tip_` followed by the amount,
  /// such as `tip_300`.
  @$pb.TagNumber(2)
  $core.String get productId => $_getSZ(1);
  @$pb.TagNumber(2)
  set productId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasProductId() => $_has(1);
  @$pb.TagNumber(2)
  void clearProductId() => $_clearField(2);
}

/// Hands a transaction the store charged to the server, which verifies it with
/// the store and records it as a purchase, or as a tip when the intent it names
/// was opened by StartStoreTip.
///
/// The transaction's account token has to name an open intent the caller
/// opened, for the product the transaction bought, in the tenant's own app:
/// anything else is invalid_argument, or permission_denied for another reader's
/// intent, and creates nothing. A transaction the store has not settled (Ask to
/// Buy, a Play pending purchase) is failed_precondition, and a store the server
/// cannot reach is unavailable; the app confirms again later either way.
/// Confirming a recorded transaction again answers the same purchase. Each
/// call spends the reader's allowance for store confirmations, and a reader past
/// it is resource_exhausted before the store is asked.
class ConfirmStorePurchaseRequest extends $pb.GeneratedMessage {
  factory ConfirmStorePurchaseRequest({
    $0.TenantContext? tenant,
    InAppPurchaseStore? store,
    $core.String? transaction,
    $core.String? productId,
    $core.String? locale,
  }) {
    final result = ConfirmStorePurchaseRequest._();
    if (tenant != null) result.tenant = tenant;
    if (store != null) result.store = store;
    if (transaction != null) result.transaction = transaction;
    if (productId != null) result.productId = productId;
    if (locale != null) result.locale = locale;
    return result;
  }

  ConfirmStorePurchaseRequest._();

  factory ConfirmStorePurchaseRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStorePurchaseRequest()..mergeFromBuffer(data, registry);
  factory ConfirmStorePurchaseRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStorePurchaseRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ConfirmStorePurchaseRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ConfirmStorePurchaseRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aE<InAppPurchaseStore>(2, _omitFieldNames ? '' : 'store',
        enumValues: InAppPurchaseStore.values)
    ..aOS(3, _omitFieldNames ? '' : 'transaction')
    ..aOS(4, _omitFieldNames ? '' : 'productId')
    ..aOS(5, _omitFieldNames ? '' : 'locale')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStorePurchaseRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStorePurchaseRequest copyWith(
          void Function(ConfirmStorePurchaseRequest) updates) =>
      super.copyWith(
              (message) => updates(message as ConfirmStorePurchaseRequest))
          as ConfirmStorePurchaseRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ConfirmStorePurchaseRequest() / ConfirmStorePurchaseRequest.new instead')
  static ConfirmStorePurchaseRequest create() =>
      ConfirmStorePurchaseRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ConfirmStorePurchaseRequest._();
  @$core.override
  ConfirmStorePurchaseRequest createEmptyInstance() =>
      ConfirmStorePurchaseRequest._();
  @$core.pragma('dart2js:noInline')
  static ConfirmStorePurchaseRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ConfirmStorePurchaseRequest>(
          ConfirmStorePurchaseRequest.$_createMessage);
  static ConfirmStorePurchaseRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  InAppPurchaseStore get store => $_getN(1);
  @$pb.TagNumber(2)
  set store(InAppPurchaseStore value) => $_setField(2, value);
  @$pb.TagNumber(2)
  $core.bool hasStore() => $_has(1);
  @$pb.TagNumber(2)
  void clearStore() => $_clearField(2);

  /// IN_APP_PURCHASE_STORE_APP_STORE: the JWS signed transaction StoreKit 2
  /// reports. IN_APP_PURCHASE_STORE_GOOGLE_PLAY: the purchase token.
  @$pb.TagNumber(3)
  $core.String get transaction => $_getSZ(2);
  @$pb.TagNumber(3)
  set transaction($core.String value) => $_setString(2, value);
  @$pb.TagNumber(3)
  $core.bool hasTransaction() => $_has(2);
  @$pb.TagNumber(3)
  void clearTransaction() => $_clearField(3);

  /// IN_APP_PURCHASE_STORE_GOOGLE_PLAY: the product the token was bought as.
  /// The purchase is looked up by the token alone and refused when Google Play
  /// says the token bought another product. Unused for the App Store, whose
  /// signed transaction names its product.
  @$pb.TagNumber(4)
  $core.String get productId => $_getSZ(3);
  @$pb.TagNumber(4)
  set productId($core.String value) => $_setString(3, value);
  @$pb.TagNumber(4)
  $core.bool hasProductId() => $_has(3);
  @$pb.TagNumber(4)
  void clearProductId() => $_clearField(4);

  /// The reader's locale. Every series and episode title and synopsis in the
  /// answer is that of the translation in this locale, else the tenant's default
  /// locale's, else the oldest one. Empty means the tenant's default locale.
  @$pb.TagNumber(5)
  $core.String get locale => $_getSZ(4);
  @$pb.TagNumber(5)
  set locale($core.String value) => $_setString(4, value);
  @$pb.TagNumber(5)
  $core.bool hasLocale() => $_has(4);
  @$pb.TagNumber(5)
  void clearLocale() => $_clearField(5);
}

class ConfirmStorePurchaseResponse extends $pb.GeneratedMessage {
  factory ConfirmStorePurchaseResponse({
    MyPurchase? purchase,
  }) {
    final result = ConfirmStorePurchaseResponse._();
    if (purchase != null) result.purchase = purchase;
    return result;
  }

  ConfirmStorePurchaseResponse._();

  factory ConfirmStorePurchaseResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStorePurchaseResponse()..mergeFromBuffer(data, registry);
  factory ConfirmStorePurchaseResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ConfirmStorePurchaseResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ConfirmStorePurchaseResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ConfirmStorePurchaseResponse.$_createMessage)
    ..aOM<MyPurchase>(1, _omitFieldNames ? '' : 'purchase',
        subBuilder: MyPurchase.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStorePurchaseResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ConfirmStorePurchaseResponse copyWith(
          void Function(ConfirmStorePurchaseResponse) updates) =>
      super.copyWith(
              (message) => updates(message as ConfirmStorePurchaseResponse))
          as ConfirmStorePurchaseResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ConfirmStorePurchaseResponse() / ConfirmStorePurchaseResponse.new instead')
  static ConfirmStorePurchaseResponse create() =>
      ConfirmStorePurchaseResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ConfirmStorePurchaseResponse._();
  @$core.override
  ConfirmStorePurchaseResponse createEmptyInstance() =>
      ConfirmStorePurchaseResponse._();
  @$core.pragma('dart2js:noInline')
  static ConfirmStorePurchaseResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ConfirmStorePurchaseResponse>(
          ConfirmStorePurchaseResponse.$_createMessage);
  static ConfirmStorePurchaseResponse? _defaultInstance;

  @$pb.TagNumber(1)
  MyPurchase get purchase => $_getN(0);
  @$pb.TagNumber(1)
  set purchase(MyPurchase value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasPurchase() => $_has(0);
  @$pb.TagNumber(1)
  void clearPurchase() => $_clearField(1);
  @$pb.TagNumber(1)
  MyPurchase ensurePurchase() => $_ensure(0);
}

/// `web-storefront` forwards the raw body of an App Store Server Notifications
/// V2 request to this RPC. The signed payload is verified against Apple's root
/// certificate here, and it has to name the tenant's own iOS app.
///
/// A notification about an auto-renewable subscription, of whatever type, is
/// read as word that the subscription changed: the server asks the App Store
/// for the subscription as it stands now and records that, so a delivery
/// repeated or out of order writes nothing older than what is recorded. One the
/// app has not confirmed yet is recorded for the reader whose intent it
/// carries, and is acknowledged and left unrecorded when it carries none.
///
/// For any other product, REFUND and REVOKE take back the purchase of the
/// transaction they carry, holding the refund until the purchase is recorded
/// when the app has not confirmed it yet; every other type is acknowledged and
/// changes nothing. A payload that does not verify is unauthenticated, one
/// that cannot be read or names another app is invalid_argument, and a tenant
/// with no iOS app, or whose App Store is not ready to be asked, is
/// failed_precondition.
class ProcessAppStoreNotificationRequest extends $pb.GeneratedMessage {
  factory ProcessAppStoreNotificationRequest({
    $0.TenantContext? tenant,
    $core.List<$core.int>? payload,
  }) {
    final result = ProcessAppStoreNotificationRequest._();
    if (tenant != null) result.tenant = tenant;
    if (payload != null) result.payload = payload;
    return result;
  }

  ProcessAppStoreNotificationRequest._();

  factory ProcessAppStoreNotificationRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessAppStoreNotificationRequest()..mergeFromBuffer(data, registry);
  factory ProcessAppStoreNotificationRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessAppStoreNotificationRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessAppStoreNotificationRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ProcessAppStoreNotificationRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..a<$core.List<$core.int>>(
        2, _omitFieldNames ? '' : 'payload', $pb.PbFieldType.OY)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessAppStoreNotificationRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessAppStoreNotificationRequest copyWith(
          void Function(ProcessAppStoreNotificationRequest) updates) =>
      super.copyWith((message) =>
              updates(message as ProcessAppStoreNotificationRequest))
          as ProcessAppStoreNotificationRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessAppStoreNotificationRequest() / ProcessAppStoreNotificationRequest.new instead')
  static ProcessAppStoreNotificationRequest create() =>
      ProcessAppStoreNotificationRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessAppStoreNotificationRequest._();
  @$core.override
  ProcessAppStoreNotificationRequest createEmptyInstance() =>
      ProcessAppStoreNotificationRequest._();
  @$core.pragma('dart2js:noInline')
  static ProcessAppStoreNotificationRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<ProcessAppStoreNotificationRequest>(
          ProcessAppStoreNotificationRequest.$_createMessage);
  static ProcessAppStoreNotificationRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.List<$core.int> get payload => $_getN(1);
  @$pb.TagNumber(2)
  set payload($core.List<$core.int> value) => $_setBytes(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPayload() => $_has(1);
  @$pb.TagNumber(2)
  void clearPayload() => $_clearField(2);
}

class ProcessAppStoreNotificationResponse extends $pb.GeneratedMessage {
  factory ProcessAppStoreNotificationResponse() =>
      ProcessAppStoreNotificationResponse._();

  ProcessAppStoreNotificationResponse._();

  factory ProcessAppStoreNotificationResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessAppStoreNotificationResponse()..mergeFromBuffer(data, registry);
  factory ProcessAppStoreNotificationResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessAppStoreNotificationResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessAppStoreNotificationResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ProcessAppStoreNotificationResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessAppStoreNotificationResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessAppStoreNotificationResponse copyWith(
          void Function(ProcessAppStoreNotificationResponse) updates) =>
      super.copyWith((message) =>
              updates(message as ProcessAppStoreNotificationResponse))
          as ProcessAppStoreNotificationResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessAppStoreNotificationResponse() / ProcessAppStoreNotificationResponse.new instead')
  static ProcessAppStoreNotificationResponse create() =>
      ProcessAppStoreNotificationResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessAppStoreNotificationResponse._();
  @$core.override
  ProcessAppStoreNotificationResponse createEmptyInstance() =>
      ProcessAppStoreNotificationResponse._();
  @$core.pragma('dart2js:noInline')
  static ProcessAppStoreNotificationResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              ProcessAppStoreNotificationResponse>(
          ProcessAppStoreNotificationResponse.$_createMessage);
  static ProcessAppStoreNotificationResponse? _defaultInstance;
}

/// `web-storefront` forwards the raw body and the headers of a Google Play
/// real-time developer notification, which Cloud Pub/Sub pushes to the tenant's
/// site, to this RPC. The push has to carry, in its Authorization header, an
/// OIDC token Google signed for the service account saved under Google Play,
/// whose audience is the URL it was pushed to; the notification has to name the
/// tenant's own Android app.
///
/// A subscription notification, of whatever type, is read as word that the
/// subscription changed: the server asks Google Play for it as it stands now
/// and records that, as ProcessAppStoreNotification does for the App Store. A
/// voided purchase of a one-time product takes the purchase back, holding the
/// refund until the purchase is recorded; one of a subscription is read again
/// as the subscription. A test notification, and anything else, is
/// acknowledged and changes nothing.
///
/// A token that does not verify, or names another audience or another service
/// account, is unauthenticated; a notification that names another app is
/// invalid_argument; a tenant with no Android app or no service account, or
/// whose Google Play is not ready to be asked, is failed_precondition.
class ProcessGooglePlayNotificationRequest extends $pb.GeneratedMessage {
  factory ProcessGooglePlayNotificationRequest({
    $0.TenantContext? tenant,
    $core.List<$core.int>? payload,
    $core.Iterable<$core.MapEntry<$core.String, $core.String>>? headers,
  }) {
    final result = ProcessGooglePlayNotificationRequest._();
    if (tenant != null) result.tenant = tenant;
    if (payload != null) result.payload = payload;
    if (headers != null) result.headers.addEntries(headers);
    return result;
  }

  ProcessGooglePlayNotificationRequest._();

  factory ProcessGooglePlayNotificationRequest.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessGooglePlayNotificationRequest()..mergeFromBuffer(data, registry);
  factory ProcessGooglePlayNotificationRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessGooglePlayNotificationRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessGooglePlayNotificationRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: ProcessGooglePlayNotificationRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..a<$core.List<$core.int>>(
        2, _omitFieldNames ? '' : 'payload', $pb.PbFieldType.OY)
    ..m<$core.String, $core.String>(3, _omitFieldNames ? '' : 'headers',
        entryClassName: 'ProcessGooglePlayNotificationRequest.HeadersEntry',
        keyFieldType: $pb.PbFieldType.OS,
        valueFieldType: $pb.PbFieldType.OS,
        packageName: const $pb.PackageName('publira.v1'))
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessGooglePlayNotificationRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessGooglePlayNotificationRequest copyWith(
          void Function(ProcessGooglePlayNotificationRequest) updates) =>
      super.copyWith((message) =>
              updates(message as ProcessGooglePlayNotificationRequest))
          as ProcessGooglePlayNotificationRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessGooglePlayNotificationRequest() / ProcessGooglePlayNotificationRequest.new instead')
  static ProcessGooglePlayNotificationRequest create() =>
      ProcessGooglePlayNotificationRequest._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessGooglePlayNotificationRequest._();
  @$core.override
  ProcessGooglePlayNotificationRequest createEmptyInstance() =>
      ProcessGooglePlayNotificationRequest._();
  @$core.pragma('dart2js:noInline')
  static ProcessGooglePlayNotificationRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              ProcessGooglePlayNotificationRequest>(
          ProcessGooglePlayNotificationRequest.$_createMessage);
  static ProcessGooglePlayNotificationRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.List<$core.int> get payload => $_getN(1);
  @$pb.TagNumber(2)
  set payload($core.List<$core.int> value) => $_setBytes(1, value);
  @$pb.TagNumber(2)
  $core.bool hasPayload() => $_has(1);
  @$pb.TagNumber(2)
  void clearPayload() => $_clearField(2);

  /// The request headers, keyed by name. Names are matched case-insensitively.
  @$pb.TagNumber(3)
  $pb.PbMap<$core.String, $core.String> get headers => $_getMap(2);
}

class ProcessGooglePlayNotificationResponse extends $pb.GeneratedMessage {
  factory ProcessGooglePlayNotificationResponse() =>
      ProcessGooglePlayNotificationResponse._();

  ProcessGooglePlayNotificationResponse._();

  factory ProcessGooglePlayNotificationResponse.fromBuffer(
          $core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessGooglePlayNotificationResponse()..mergeFromBuffer(data, registry);
  factory ProcessGooglePlayNotificationResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      ProcessGooglePlayNotificationResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'ProcessGooglePlayNotificationResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance:
          ProcessGooglePlayNotificationResponse.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessGooglePlayNotificationResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  ProcessGooglePlayNotificationResponse copyWith(
          void Function(ProcessGooglePlayNotificationResponse) updates) =>
      super.copyWith((message) =>
              updates(message as ProcessGooglePlayNotificationResponse))
          as ProcessGooglePlayNotificationResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use ProcessGooglePlayNotificationResponse() / ProcessGooglePlayNotificationResponse.new instead')
  static ProcessGooglePlayNotificationResponse create() =>
      ProcessGooglePlayNotificationResponse._();
  static $pb.GeneratedMessage $_createMessage() =>
      ProcessGooglePlayNotificationResponse._();
  @$core.override
  ProcessGooglePlayNotificationResponse createEmptyInstance() =>
      ProcessGooglePlayNotificationResponse._();
  @$core.pragma('dart2js:noInline')
  static ProcessGooglePlayNotificationResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<
              ProcessGooglePlayNotificationResponse>(
          ProcessGooglePlayNotificationResponse.$_createMessage);
  static ProcessGooglePlayNotificationResponse? _defaultInstance;
}

class GetMyTicketStateRequest extends $pb.GeneratedMessage {
  factory GetMyTicketStateRequest({
    $0.TenantContext? tenant,
    $core.String? seriesId,
    $0.ClientSurface? surface,
  }) {
    final result = GetMyTicketStateRequest._();
    if (tenant != null) result.tenant = tenant;
    if (seriesId != null) result.seriesId = seriesId;
    if (surface != null) result.surface = surface;
    return result;
  }

  GetMyTicketStateRequest._();

  factory GetMyTicketStateRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyTicketStateRequest()..mergeFromBuffer(data, registry);
  factory GetMyTicketStateRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyTicketStateRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyTicketStateRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyTicketStateRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'seriesId')
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyTicketStateRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyTicketStateRequest copyWith(
          void Function(GetMyTicketStateRequest) updates) =>
      super.copyWith((message) => updates(message as GetMyTicketStateRequest))
          as GetMyTicketStateRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyTicketStateRequest() / GetMyTicketStateRequest.new instead')
  static GetMyTicketStateRequest create() => GetMyTicketStateRequest._();
  static $pb.GeneratedMessage $_createMessage() => GetMyTicketStateRequest._();
  @$core.override
  GetMyTicketStateRequest createEmptyInstance() => GetMyTicketStateRequest._();
  @$core.pragma('dart2js:noInline')
  static GetMyTicketStateRequest getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyTicketStateRequest>(
          GetMyTicketStateRequest.$_createMessage);
  static GetMyTicketStateRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get seriesId => $_getSZ(1);
  @$pb.TagNumber(2)
  set seriesId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasSeriesId() => $_has(1);
  @$pb.TagNumber(2)
  void clearSeriesId() => $_clearField(2);

  /// The client making the read. Unspecified is answered as the web storefront.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

/// An episode a wait-for-free ticket opened and that is still open.
class WaitFreeTicket extends $pb.GeneratedMessage {
  factory WaitFreeTicket({
    $core.String? episodeId,
    $core.String? expiresAt,
  }) {
    final result = WaitFreeTicket._();
    if (episodeId != null) result.episodeId = episodeId;
    if (expiresAt != null) result.expiresAt = expiresAt;
    return result;
  }

  WaitFreeTicket._();

  factory WaitFreeTicket.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      WaitFreeTicket()..mergeFromBuffer(data, registry);
  factory WaitFreeTicket.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      WaitFreeTicket()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'WaitFreeTicket',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: WaitFreeTicket.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'episodeId')
    ..aOS(2, _omitFieldNames ? '' : 'expiresAt')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  WaitFreeTicket clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  WaitFreeTicket copyWith(void Function(WaitFreeTicket) updates) =>
      super.copyWith((message) => updates(message as WaitFreeTicket))
          as WaitFreeTicket;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use WaitFreeTicket() / WaitFreeTicket.new instead')
  static WaitFreeTicket create() => WaitFreeTicket._();
  static $pb.GeneratedMessage $_createMessage() => WaitFreeTicket._();
  @$core.override
  WaitFreeTicket createEmptyInstance() => WaitFreeTicket._();
  @$core.pragma('dart2js:noInline')
  static WaitFreeTicket getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<WaitFreeTicket>(
          WaitFreeTicket.$_createMessage);
  static WaitFreeTicket? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get episodeId => $_getSZ(0);
  @$pb.TagNumber(1)
  set episodeId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasEpisodeId() => $_has(0);
  @$pb.TagNumber(1)
  void clearEpisodeId() => $_clearField(1);

  /// RFC 3339 instant the episode locks again.
  @$pb.TagNumber(2)
  $core.String get expiresAt => $_getSZ(1);
  @$pb.TagNumber(2)
  set expiresAt($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasExpiresAt() => $_has(1);
  @$pb.TagNumber(2)
  void clearExpiresAt() => $_clearField(2);
}

class GetMyTicketStateResponse extends $pb.GeneratedMessage {
  factory GetMyTicketStateResponse({
    $core.String? nextAvailableAt,
    $core.Iterable<WaitFreeTicket>? openTickets,
  }) {
    final result = GetMyTicketStateResponse._();
    if (nextAvailableAt != null) result.nextAvailableAt = nextAvailableAt;
    if (openTickets != null) result.openTickets.addAll(openTickets);
    return result;
  }

  GetMyTicketStateResponse._();

  factory GetMyTicketStateResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyTicketStateResponse()..mergeFromBuffer(data, registry);
  factory GetMyTicketStateResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      GetMyTicketStateResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'GetMyTicketStateResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: GetMyTicketStateResponse.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'nextAvailableAt')
    ..pPM<WaitFreeTicket>(2, _omitFieldNames ? '' : 'openTickets',
        subBuilder: WaitFreeTicket.$_createMessage)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyTicketStateResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  GetMyTicketStateResponse copyWith(
          void Function(GetMyTicketStateResponse) updates) =>
      super.copyWith((message) => updates(message as GetMyTicketStateResponse))
          as GetMyTicketStateResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated(
      'Use GetMyTicketStateResponse() / GetMyTicketStateResponse.new instead')
  static GetMyTicketStateResponse create() => GetMyTicketStateResponse._();
  static $pb.GeneratedMessage $_createMessage() => GetMyTicketStateResponse._();
  @$core.override
  GetMyTicketStateResponse createEmptyInstance() =>
      GetMyTicketStateResponse._();
  @$core.pragma('dart2js:noInline')
  static GetMyTicketStateResponse getDefault() => _defaultInstance ??=
      $pb.GeneratedMessage.$_defaultFor<GetMyTicketStateResponse>(
          GetMyTicketStateResponse.$_createMessage);
  static GetMyTicketStateResponse? _defaultInstance;

  /// RFC 3339 instant the reader's next ticket on the series is ready, and empty
  /// when one is ready now.
  @$pb.TagNumber(1)
  $core.String get nextAvailableAt => $_getSZ(0);
  @$pb.TagNumber(1)
  set nextAvailableAt($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasNextAvailableAt() => $_has(0);
  @$pb.TagNumber(1)
  void clearNextAvailableAt() => $_clearField(1);

  /// The reader's tickets on this series that still open their episode,
  /// soonest to close first.
  @$pb.TagNumber(2)
  $pb.PbList<WaitFreeTicket> get openTickets => $_getList(1);
}

class UseTicketRequest extends $pb.GeneratedMessage {
  factory UseTicketRequest({
    $0.TenantContext? tenant,
    $core.String? episodeId,
    $0.ClientSurface? surface,
  }) {
    final result = UseTicketRequest._();
    if (tenant != null) result.tenant = tenant;
    if (episodeId != null) result.episodeId = episodeId;
    if (surface != null) result.surface = surface;
    return result;
  }

  UseTicketRequest._();

  factory UseTicketRequest.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UseTicketRequest()..mergeFromBuffer(data, registry);
  factory UseTicketRequest.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UseTicketRequest()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'UseTicketRequest',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: UseTicketRequest.$_createMessage)
    ..aOM<$0.TenantContext>(1, _omitFieldNames ? '' : 'tenant',
        subBuilder: $0.TenantContext.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'episodeId')
    ..aE<$0.ClientSurface>(3, _omitFieldNames ? '' : 'surface',
        enumValues: $0.ClientSurface.values)
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UseTicketRequest clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UseTicketRequest copyWith(void Function(UseTicketRequest) updates) =>
      super.copyWith((message) => updates(message as UseTicketRequest))
          as UseTicketRequest;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use UseTicketRequest() / UseTicketRequest.new instead')
  static UseTicketRequest create() => UseTicketRequest._();
  static $pb.GeneratedMessage $_createMessage() => UseTicketRequest._();
  @$core.override
  UseTicketRequest createEmptyInstance() => UseTicketRequest._();
  @$core.pragma('dart2js:noInline')
  static UseTicketRequest getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<UseTicketRequest>(
          UseTicketRequest.$_createMessage);
  static UseTicketRequest? _defaultInstance;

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

  @$pb.TagNumber(2)
  $core.String get episodeId => $_getSZ(1);
  @$pb.TagNumber(2)
  set episodeId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasEpisodeId() => $_has(1);
  @$pb.TagNumber(2)
  void clearEpisodeId() => $_clearField(2);

  /// The client making the request. Unspecified is answered as the web
  /// storefront. It decides which episodes count as the latest ones, as it
  /// decides which episodes GetSeriesDetail lists.
  @$pb.TagNumber(3)
  $0.ClientSurface get surface => $_getN(2);
  @$pb.TagNumber(3)
  set surface($0.ClientSurface value) => $_setField(3, value);
  @$pb.TagNumber(3)
  $core.bool hasSurface() => $_has(2);
  @$pb.TagNumber(3)
  void clearSurface() => $_clearField(3);
}

class UseTicketResponse extends $pb.GeneratedMessage {
  factory UseTicketResponse({
    WaitFreeTicket? ticket,
    $core.String? nextAvailableAt,
  }) {
    final result = UseTicketResponse._();
    if (ticket != null) result.ticket = ticket;
    if (nextAvailableAt != null) result.nextAvailableAt = nextAvailableAt;
    return result;
  }

  UseTicketResponse._();

  factory UseTicketResponse.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UseTicketResponse()..mergeFromBuffer(data, registry);
  factory UseTicketResponse.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      UseTicketResponse()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'UseTicketResponse',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'publira.v1'),
      createEmptyInstance: UseTicketResponse.$_createMessage)
    ..aOM<WaitFreeTicket>(1, _omitFieldNames ? '' : 'ticket',
        subBuilder: WaitFreeTicket.$_createMessage)
    ..aOS(2, _omitFieldNames ? '' : 'nextAvailableAt')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UseTicketResponse clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  UseTicketResponse copyWith(void Function(UseTicketResponse) updates) =>
      super.copyWith((message) => updates(message as UseTicketResponse))
          as UseTicketResponse;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use UseTicketResponse() / UseTicketResponse.new instead')
  static UseTicketResponse create() => UseTicketResponse._();
  static $pb.GeneratedMessage $_createMessage() => UseTicketResponse._();
  @$core.override
  UseTicketResponse createEmptyInstance() => UseTicketResponse._();
  @$core.pragma('dart2js:noInline')
  static UseTicketResponse getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<UseTicketResponse>(
          UseTicketResponse.$_createMessage);
  static UseTicketResponse? _defaultInstance;

  @$pb.TagNumber(1)
  WaitFreeTicket get ticket => $_getN(0);
  @$pb.TagNumber(1)
  set ticket(WaitFreeTicket value) => $_setField(1, value);
  @$pb.TagNumber(1)
  $core.bool hasTicket() => $_has(0);
  @$pb.TagNumber(1)
  void clearTicket() => $_clearField(1);
  @$pb.TagNumber(1)
  WaitFreeTicket ensureTicket() => $_ensure(0);

  /// RFC 3339 instant the reader's next ticket on the series is ready.
  @$pb.TagNumber(2)
  $core.String get nextAvailableAt => $_getSZ(1);
  @$pb.TagNumber(2)
  set nextAvailableAt($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasNextAvailableAt() => $_has(1);
  @$pb.TagNumber(2)
  void clearNextAvailableAt() => $_clearField(2);
}

class CatalogServiceApi {
  final $pb.RpcClient _client;

  CatalogServiceApi(this._client);

  /// Every label of the tenant, including one with no published series, so a
  /// label's URL keeps working after its last series is taken down. A label
  /// whose published series are all kept off the calling surface is left out.
  /// Authentication: none.
  $async.Future<ListPublishedLabelsResponse> listPublishedLabels(
          $pb.ClientContext? ctx, ListPublishedLabelsRequest request) =>
      _client.invoke<ListPublishedLabelsResponse>(ctx, 'CatalogService',
          'ListPublishedLabels', request, ListPublishedLabelsResponse());

  /// Authentication: none.
  $async.Future<ListPublishedSeriesResponse> listPublishedSeries(
          $pb.ClientContext? ctx, ListPublishedSeriesRequest request) =>
      _client.invoke<ListPublishedSeriesResponse>(ctx, 'CatalogService',
          'ListPublishedSeries', request, ListPublishedSeriesResponse());

  /// The published episodes of the whole catalogue, most recently published
  /// first, whichever series they belong to. An episode whose series is
  /// unpublished, or that the calling surface may not show, is left out. The
  /// answer is the same for every reader; GetSeriesEpisodeAccess says what one
  /// reader may open.
  /// Authentication: none.
  $async.Future<ListPublishedEpisodesResponse> listPublishedEpisodes(
          $pb.ClientContext? ctx, ListPublishedEpisodesRequest request) =>
      _client.invoke<ListPublishedEpisodesResponse>(ctx, 'CatalogService',
          'ListPublishedEpisodes', request, ListPublishedEpisodesResponse());

  /// Returns only a currently published series, unless the request carries a
  /// preview_grant for it. An unpublished, cross-tenant, or missing series, and
  /// one the calling surface may not show, are all surfaced as not_found.
  /// Authentication: none.
  $async.Future<GetSeriesDetailResponse> getSeriesDetail(
          $pb.ClientContext? ctx, GetSeriesDetailRequest request) =>
      _client.invoke<GetSeriesDetailResponse>(ctx, 'CatalogService',
          'GetSeriesDetail', request, GetSeriesDetailResponse());

  /// The access state GetEpisodeDetail would answer for each published episode
  /// of one series, for the caller. It is separate from GetSeriesDetail so that
  /// read stays the same for every reader. A caller whose bearer this server
  /// cannot verify is answered as a guest. Unpublished, cross-tenant, and
  /// missing series, and a series the calling surface may not show, are all
  /// surfaced as not_found. A preview_grant answers the series it names before
  /// it is published.
  /// Authentication: optional.
  $async.Future<GetSeriesEpisodeAccessResponse> getSeriesEpisodeAccess(
          $pb.ClientContext? ctx, GetSeriesEpisodeAccessRequest request) =>
      _client.invoke<GetSeriesEpisodeAccessResponse>(ctx, 'CatalogService',
          'GetSeriesEpisodeAccess', request, GetSeriesEpisodeAccessResponse());

  /// Returns only currently published episodes in the requested tenant.
  /// Unpublished, cross-tenant, and missing episodes, and an episode the calling
  /// surface may not show, are all surfaced as not_found to prevent content
  /// existence leakage. A preview_grant answers the episodes of the series it
  /// names before they are published.
  /// Authentication: optional.
  $async.Future<GetEpisodeDetailResponse> getEpisodeDetail(
          $pb.ClientContext? ctx, GetEpisodeDetailRequest request) =>
      _client.invoke<GetEpisodeDetailResponse>(ctx, 'CatalogService',
          'GetEpisodeDetail', request, GetEpisodeDetailResponse());

  /// Authentication: none.
  $async.Future<ListPublishedCreatorsResponse> listPublishedCreators(
          $pb.ClientContext? ctx, ListPublishedCreatorsRequest request) =>
      _client.invoke<ListPublishedCreatorsResponse>(ctx, 'CatalogService',
          'ListPublishedCreators', request, ListPublishedCreatorsResponse());

  /// Returns a creator only when they have at least one currently published
  /// series in the requested tenant that the calling surface may show. Cross-tenant, unpublished, and missing
  /// creators are all surfaced as not_found so an unpublished creator cannot be
  /// distinguished from one that does not exist.
  /// Authentication: none.
  $async.Future<GetPublishedCreatorDetailResponse> getPublishedCreatorDetail(
          $pb.ClientContext? ctx, GetPublishedCreatorDetailRequest request) =>
      _client.invoke<GetPublishedCreatorDetailResponse>(
          ctx,
          'CatalogService',
          'GetPublishedCreatorDetail',
          request,
          GetPublishedCreatorDetailResponse());

  /// Returns a label that belongs to the requested tenant. Cross-tenant and
  /// missing labels are surfaced as not_found so a foreign label cannot be
  /// distinguished from one that does not exist. A label ListPublishedLabels
  /// leaves out for the calling surface is not_found there too.
  /// Authentication: none.
  $async.Future<GetPublishedLabelDetailResponse> getPublishedLabelDetail(
          $pb.ClientContext? ctx, GetPublishedLabelDetailRequest request) =>
      _client.invoke<GetPublishedLabelDetailResponse>(
          ctx,
          'CatalogService',
          'GetPublishedLabelDetail',
          request,
          GetPublishedLabelDetailResponse());

  /// The tenant's genres, in the order the console put them in, each with how
  /// many of its series are published right now.
  /// Authentication: none.
  $async.Future<ListPublishedGenresResponse> listPublishedGenres(
          $pb.ClientContext? ctx, ListPublishedGenresRequest request) =>
      _client.invoke<ListPublishedGenresResponse>(ctx, 'CatalogService',
          'ListPublishedGenres', request, ListPublishedGenresResponse());

  /// The tags at least one published series carries, the most-carried first.
  /// Authentication: none.
  $async.Future<ListPublishedTagsResponse> listPublishedTags(
          $pb.ClientContext? ctx, ListPublishedTagsRequest request) =>
      _client.invoke<ListPublishedTagsResponse>(ctx, 'CatalogService',
          'ListPublishedTags', request, ListPublishedTagsResponse());

  /// Keyword search over published series titles, synopses, and the names of
  /// the creators they credit, narrowed and sorted by the fields
  /// ListPublishedSeries takes. An empty query is invalid_argument. A token
  /// carries the Unicode-lowercased query it was built for; sending it with a
  /// query that lowers to a different string is invalid_argument.
  /// Authentication: none.
  $async.Future<SearchPublishedSeriesResponse> searchPublishedSeries(
          $pb.ClientContext? ctx, SearchPublishedSeriesRequest request) =>
      _client.invoke<SearchPublishedSeriesResponse>(ctx, 'CatalogService',
          'SearchPublishedSeries', request, SearchPublishedSeriesResponse());

  /// Keyword search over the names of creators who hold at least one currently
  /// published series. An empty query is invalid_argument, and the token rule
  /// is the one SearchPublishedSeries states.
  /// Authentication: none.
  $async.Future<SearchPublishedCreatorsResponse> searchPublishedCreators(
          $pb.ClientContext? ctx, SearchPublishedCreatorsRequest request) =>
      _client.invoke<SearchPublishedCreatorsResponse>(
          ctx,
          'CatalogService',
          'SearchPublishedCreators',
          request,
          SearchPublishedCreatorsResponse());

  /// Keyword search over the names of labels that hold at least one currently
  /// published series. An empty query is invalid_argument, and the token rule
  /// is the one SearchPublishedSeries states.
  /// Authentication: none.
  $async.Future<SearchPublishedLabelsResponse> searchPublishedLabels(
          $pb.ClientContext? ctx, SearchPublishedLabelsRequest request) =>
      _client.invoke<SearchPublishedLabelsResponse>(ctx, 'CatalogService',
          'SearchPublishedLabels', request, SearchPublishedLabelsResponse());

  /// Every published series, ordered by the latest ranking snapshot of
  /// behavioural signals and then by publication date, so a storefront slot can
  /// take the first page and a "see more" view can keep paging into the rest.
  /// A tenant whose signals have not produced a snapshot yet gets the new
  /// arrivals alone.
  /// A ranking rebuilt between two pages moves the boundary the same way an
  /// unpublished series does; the token names a position, not a snapshot.
  /// Authentication: none.
  $async.Future<ListRecommendedSeriesResponse> listRecommendedSeries(
          $pb.ClientContext? ctx, ListRecommendedSeriesRequest request) =>
      _client.invoke<ListRecommendedSeriesResponse>(ctx, 'CatalogService',
          'ListRecommendedSeries', request, ListRecommendedSeriesResponse());

  /// Every published series, ordered for the authenticated member from the
  /// features the daily batch computes out of their own last 28 days.
  ///
  /// Each series the member engaged with in that window is worth what they did
  /// with it: 100 per purchase, 50 per comment, 40 per favourite, 8 per point of
  /// each rating they gave, and 5 per view of the series or one of its episodes.
  /// Another series scores that worth times what it shares with the engaged
  /// one — 3 per creator, 2 for the label, 1 per genre and 1 per tag, the rule
  /// ListRelatedSeries scores by — summed over every series the member engaged
  /// with. A series the member has engaged with at all since that window
  /// began — counted from their own activity rather than from the features,
  /// which keep only the ten series they engaged with most — goes behind every
  /// series they have not, since a recommendation is for something they have
  /// yet to find, and is ordered among the others by the same score.
  ///
  /// Ties go to the series the tenant's readers as a whole engaged with most in
  /// the same window, weighted alike plus 10 for each day a distinct reader
  /// viewed it, and then to the newer series.
  ///
  /// A member the batch has no features for — a new account, a tenant the batch
  /// has not run for yet, or features an older build of the batch wrote — gets
  /// exactly what ListRecommendedSeries answers. The response is private to the
  /// member either way and is never shared between readers; a guest calls
  /// ListRecommendedSeries instead, whose answer is cached and shared.
  /// Authentication: required.
  $async.Future<ListMyRecommendedSeriesResponse> listMyRecommendedSeries(
          $pb.ClientContext? ctx, ListMyRecommendedSeriesRequest request) =>
      _client.invoke<ListMyRecommendedSeriesResponse>(
          ctx,
          'CatalogService',
          'ListMyRecommendedSeries',
          request,
          ListMyRecommendedSeriesResponse());

  /// One page of the latest ranking snapshot for a period, an age rating, and
  /// optionally a genre, in the positions that snapshot recorded. A tenant or
  /// a genre the batch has not ranked yet gets an empty list rather than an
  /// error: nothing has been computed, which is not a failure. A series
  /// unpublished — or taken out of the genre — since the snapshot was written
  /// drops out and leaves a gap in the positions, because a snapshot describes
  /// a past window rather than the catalogue as it stands now.
  /// Authentication: optional.
  $async.Future<ListRankedSeriesResponse> listRankedSeries(
          $pb.ClientContext? ctx, ListRankedSeriesRequest request) =>
      _client.invoke<ListRankedSeriesResponse>(ctx, 'CatalogService',
          'ListRankedSeries', request, ListRankedSeriesResponse());

  /// The tenant's other published series, ordered by how much they share with
  /// one series: each creator they have in common counts 3, the same label 2,
  /// and each genre and each tag 1. Ties go to the better position in the
  /// latest weekly ranking, and then to the newer series.
  ///
  /// The list is never cut off at the related ones. A catalogue with more than
  /// one series always has a page to show, because a series sharing nothing
  /// still scores 0 and takes its place among the unrelated by ranking — so the
  /// section under a brand new series is the storefront ranking rather than an
  /// empty strip.
  ///
  /// Nothing here depends on who is reading, so a response can be cached and
  /// shared between readers.
  /// Authentication: none.
  $async.Future<ListRelatedSeriesResponse> listRelatedSeries(
          $pb.ClientContext? ctx, ListRelatedSeriesRequest request) =>
      _client.invoke<ListRelatedSeriesResponse>(ctx, 'CatalogService',
          'ListRelatedSeries', request, ListRelatedSeriesResponse());

  /// Every page the web storefront publishes for the tenant, with the time each
  /// last changed, for the storefront's sitemap. It reads nothing about the
  /// caller, so a response can be cached and shared.
  /// Authentication: none.
  $async.Future<ListSitemapEntriesResponse> listSitemapEntries(
          $pb.ClientContext? ctx, ListSitemapEntriesRequest request) =>
      _client.invoke<ListSitemapEntriesResponse>(ctx, 'CatalogService',
          'ListSitemapEntries', request, ListSitemapEntriesResponse());

  /// Where each file of the tenant's sitemap starts in ListSitemapEntries'
  /// list, for files of a fixed number of entries, so a file is read from its
  /// own start rather than after every file before it. A list that would need
  /// more files than a sitemap index may name, 50000, is failed_precondition.
  /// It reads nothing about the caller, so a response can be cached and shared.
  /// Authentication: none.
  $async.Future<ListSitemapFileStartsResponse> listSitemapFileStarts(
          $pb.ClientContext? ctx, ListSitemapFileStartsRequest request) =>
      _client.invoke<ListSitemapFileStartsResponse>(ctx, 'CatalogService',
          'ListSitemapFileStarts', request, ListSitemapFileStartsResponse());

  /// The banners whose display window is open at the moment of the read:
  /// published, and with the read inside the half-open window. The window is a
  /// pair of instants the console entered in the tenant's own time zone, so the
  /// answer turns over at the same moment for every reader wherever they are.
  /// It reads nothing about the caller, so a response can be cached and shared
  /// until the next boundary.
  /// Authentication: none.
  $async.Future<ListCampaignBannersResponse> listCampaignBanners(
          $pb.ClientContext? ctx, ListCampaignBannersRequest request) =>
      _client.invoke<ListCampaignBannersResponse>(ctx, 'CatalogService',
          'ListCampaignBanners', request, ListCampaignBannersResponse());
}

class EpisodeReadServiceApi {
  final $pb.RpcClient _client;

  EpisodeReadServiceApi(this._client);

  /// Idempotently records that the authenticated member finished a currently
  /// published episode they may read. Unpublished, foreign, missing, and
  /// inaccessible episodes are all surfaced as not_found. resource_exhausted once
  /// the reader has spent the allowance PlatformPolicy.reading_progress sets,
  /// which SaveReadingPosition, DeleteMyReadingHistoryEntry and
  /// ClearMyReadingHistory spend as well.
  /// Authentication: required.
  $async.Future<MarkEpisodeAsReadResponse> markEpisodeAsRead(
          $pb.ClientContext? ctx, MarkEpisodeAsReadRequest request) =>
      _client.invoke<MarkEpisodeAsReadResponse>(ctx, 'EpisodeReadService',
          'MarkEpisodeAsRead', request, MarkEpisodeAsReadResponse());

  /// Stores where the authenticated member stopped in an episode they may read.
  /// Saving the same page again changes nothing, and a page they went back to
  /// is accepted like any other. Unpublished, foreign, missing, and
  /// inaccessible episodes are all surfaced as not_found. resource_exhausted once
  /// the reader has spent the allowance MarkEpisodeAsRead spends.
  /// Authentication: required.
  $async.Future<SaveReadingPositionResponse> saveReadingPosition(
          $pb.ClientContext? ctx, SaveReadingPositionRequest request) =>
      _client.invoke<SaveReadingPositionResponse>(ctx, 'EpisodeReadService',
          'SaveReadingPosition', request, SaveReadingPositionResponse());

  /// Returns where the authenticated member stopped in an episode. An episode
  /// they may no longer read has no position, the same answer as one they never
  /// opened.
  /// Authentication: required.
  $async.Future<GetMyReadingPositionResponse> getMyReadingPosition(
          $pb.ClientContext? ctx, GetMyReadingPositionRequest request) =>
      _client.invoke<GetMyReadingPositionResponse>(ctx, 'EpisodeReadService',
          'GetMyReadingPosition', request, GetMyReadingPositionResponse());

  /// Returns the authenticated member's standing in one published series. It is
  /// separate from CatalogService.GetSeriesDetail so the series detail stays
  /// shared-cacheable while this read stays private.
  /// Authentication: required.
  $async.Future<GetMySeriesProgressResponse> getMySeriesProgress(
          $pb.ClientContext? ctx, GetMySeriesProgressRequest request) =>
      _client.invoke<GetMySeriesProgressResponse>(ctx, 'EpisodeReadService',
          'GetMySeriesProgress', request, GetMySeriesProgressResponse());

  /// The series the authenticated member was in the middle of, newest activity
  /// first, each with the episode to continue from. A series whose published
  /// episodes the member has all finished is not in the middle of anything and
  /// drops out until another episode is published. A series that is no longer
  /// published is skipped like one the member never read, so the list never
  /// names something the storefront has taken down.
  /// Authentication: required.
  $async.Future<ListMyRecentSeriesResponse> listMyRecentSeries(
          $pb.ClientContext? ctx, ListMyRecentSeriesRequest request) =>
      _client.invoke<ListMyRecentSeriesResponse>(ctx, 'EpisodeReadService',
          'ListMyRecentSeries', request, ListMyRecentSeriesResponse());

  /// The episodes the authenticated member has finished, most recent first. An
  /// episode whose series or listing is no longer published is skipped, the way
  /// ListMyRecentSeries skips one, so the history never names something the
  /// storefront has taken down. Body access is not re-checked: the member did
  /// read the episode, and an expired rental is still part of what they read.
  /// Authentication: required.
  $async.Future<ListMyEpisodeReadsResponse> listMyEpisodeReads(
          $pb.ClientContext? ctx, ListMyEpisodeReadsRequest request) =>
      _client.invoke<ListMyEpisodeReadsResponse>(ctx, 'EpisodeReadService',
          'ListMyEpisodeReads', request, ListMyEpisodeReadsResponse());

  /// Takes one episode out of the authenticated member's reading history: their
  /// finished read of it and their saved position in it are deleted, and every
  /// RPC of this service answers as if they had never opened it. Reading it
  /// again records it again. Purchases, access, reactions, and comments stay.
  ///
  /// It succeeds whether or not there was anything to delete, and whether or
  /// not the episode exists or is still published. That the member
  /// finished the episode is kept for the tenant's statistics, where each member
  /// counts once for each episode, and for the share of a subscription payment,
  /// and is listed in the member's data export.
  /// resource_exhausted once the reader has spent the allowance
  /// MarkEpisodeAsRead spends.
  /// Authentication: required.
  $async.Future<DeleteMyReadingHistoryEntryResponse>
      deleteMyReadingHistoryEntry($pb.ClientContext? ctx,
              DeleteMyReadingHistoryEntryRequest request) =>
          _client.invoke<DeleteMyReadingHistoryEntryResponse>(
              ctx,
              'EpisodeReadService',
              'DeleteMyReadingHistoryEntry',
              request,
              DeleteMyReadingHistoryEntryResponse());

  /// Does what DeleteMyReadingHistoryEntry does, for every episode at once.
  /// Authentication: required.
  $async.Future<ClearMyReadingHistoryResponse> clearMyReadingHistory(
          $pb.ClientContext? ctx, ClearMyReadingHistoryRequest request) =>
      _client.invoke<ClearMyReadingHistoryResponse>(ctx, 'EpisodeReadService',
          'ClearMyReadingHistory', request, ClearMyReadingHistoryResponse());
}

class FollowServiceApi {
  final $pb.RpcClient _client;

  FollowServiceApi(this._client);

  /// Returns the authenticated member's relation to a currently public target.
  /// Authentication: required.
  $async.Future<GetMyFollowStatusResponse> getMyFollowStatus(
          $pb.ClientContext? ctx, GetMyFollowStatusRequest request) =>
      _client.invoke<GetMyFollowStatusResponse>(ctx, 'FollowService',
          'GetMyFollowStatus', request, GetMyFollowStatusResponse());

  /// Idempotently follows a currently public target. resource_exhausted once
  /// the reader has spent the allowance PlatformPolicy.follow sets, which
  /// Unfollow spends as well.
  /// Authentication: required.
  $async.Future<FollowResponse> follow(
          $pb.ClientContext? ctx, FollowRequest request) =>
      _client.invoke<FollowResponse>(
          ctx, 'FollowService', 'Follow', request, FollowResponse());

  /// Idempotently removes the follow for a currently public target.
  /// resource_exhausted once the reader has spent the allowance Follow spends.
  /// Authentication: required.
  $async.Future<UnfollowResponse> unfollow(
          $pb.ClientContext? ctx, UnfollowRequest request) =>
      _client.invoke<UnfollowResponse>(
          ctx, 'FollowService', 'Unfollow', request, UnfollowResponse());

  /// Lists only the authenticated member's follows whose targets remain public,
  /// newest follow first.
  /// Authentication: required.
  $async.Future<ListMyFollowsResponse> listMyFollows(
          $pb.ClientContext? ctx, ListMyFollowsRequest request) =>
      _client.invoke<ListMyFollowsResponse>(ctx, 'FollowService',
          'ListMyFollows', request, ListMyFollowsResponse());

  /// The episodes that have arrived in what the authenticated member follows,
  /// most recently published first: the published episodes of a series they
  /// follow, and the published episodes credited to a creator they follow. A
  /// member who follows both a series and one of its creators gets one row per
  /// episode, the way ListEpisodeFollowerIDs makes them one recipient.
  ///
  /// A follow on a single episode is not one of these. It names an episode that
  /// is already there rather than one that arrives.
  ///
  /// An episode whose series or listing is no longer published is skipped, the
  /// way ListMyEpisodeReads skips one, so the list never names something the
  /// storefront has taken down.
  /// Authentication: required.
  $async.Future<ListMyFollowUpdatesResponse> listMyFollowUpdates(
          $pb.ClientContext? ctx, ListMyFollowUpdatesRequest request) =>
      _client.invoke<ListMyFollowUpdatesResponse>(ctx, 'FollowService',
          'ListMyFollowUpdates', request, ListMyFollowUpdatesResponse());
}

class RatingServiceApi {
  final $pb.RpcClient _client;

  RatingServiceApi(this._client);

  /// Rates an episode the authenticated reader may read, or raises the rating
  /// they already gave. The score is capped at 5, so a reader who is already
  /// there presses to no effect.
  ///
  /// What a press is worth is settled by the mode of the episode's series, which
  /// the server reads rather than taking from the request.
  ///
  /// Body access is required here and not on GetMyEpisodeRating, because a
  /// rating is given to something read. A locked episode is not_found rather than
  /// permission_denied, matching MarkEpisodeAsRead: publication, tenant, and
  /// entitlement failures share one answer so this RPC cannot be used to probe
  /// for content the reader may not have. A reader the tenant's age rule stops
  /// from opening the body, which GetEpisodeDetail reports as
  /// EPISODE_ACCESS_AGE_RESTRICTED, is permission_denied with the ErrorInfo
  /// reason AGE_RESTRICTED instead, on a free episode or a bought one alike.
  ///
  /// An episode that credits a creator the reader's account is linked to is
  /// permission_denied with the ErrorInfo reason READER_CREDITED_ON_EPISODE,
  /// free or not: the credit opens the body but not the rating. A reader whose
  /// account holds a staff role in the tenant is refused the same way, with the
  /// reason READER_IS_TENANT_STAFF: the role opens every episode, and a rating
  /// from the tenant's own staff is not a reader's opinion either.
  /// Authentication: required.
  $async.Future<RateEpisodeResponse> rateEpisode(
          $pb.ClientContext? ctx, RateEpisodeRequest request) =>
      _client.invoke<RateEpisodeResponse>(
          ctx, 'RatingService', 'RateEpisode', request, RateEpisodeResponse());

  /// Returns the authenticated reader's rating of a currently published episode,
  /// how many readers have rated it, and which press mode governs it.
  ///
  /// It asks only that the episode be published, not that this reader may open
  /// its body: the answer is about a rating they already gave, and a rental that
  /// has run out does not take it back.
  ///
  /// It also says whether the reader is credited on the episode, or holds a
  /// staff role in the tenant, which are what RateEpisode refuses by and what
  /// GetEpisodeDetail reports only beside EPISODE_ACCESS_ENTITLED.
  /// Authentication: required.
  $async.Future<GetMyEpisodeRatingResponse> getMyEpisodeRating(
          $pb.ClientContext? ctx, GetMyEpisodeRatingRequest request) =>
      _client.invoke<GetMyEpisodeRatingResponse>(ctx, 'RatingService',
          'GetMyEpisodeRating', request, GetMyEpisodeRatingResponse());

  /// Returns what the authenticated reader's own reactions say about a currently
  /// published series: the mean of the scores they gave its episodes.
  ///
  /// There is no RPC to rate a series, and there will not be one. A series is
  /// rated by reacting to the episodes it is made of, which is also why this
  /// answer covers only the episodes this reader reacted to rather than every
  /// episode of the series.
  /// Authentication: required.
  $async.Future<GetMySeriesRatingResponse> getMySeriesRating(
          $pb.ClientContext? ctx, GetMySeriesRatingRequest request) =>
      _client.invoke<GetMySeriesRatingResponse>(ctx, 'RatingService',
          'GetMySeriesRating', request, GetMySeriesRatingResponse());
}

class ContentViewServiceApi {
  final $pb.RpcClient _client;

  ContentViewServiceApi(this._client);

  /// Records one soft page view for a currently public series or episode.
  ///
  /// A view is recorded here rather than as a side effect of GetSeriesDetail /
  /// GetEpisodeDetail, because those reads are cached by their callers: a cache
  /// fill carries no reader and would otherwise mint an actor of its own, and a
  /// cache hit never reaches this server at all. This RPC is called once per
  /// page a reader actually opened.
  ///
  /// A signed-in reader is attributed to their account and everyone else to the
  /// publira_aid cookie, which is minted and returned in Set-Cookie when the
  /// request carries none. The cookie's value is opaque to the caller and
  /// signed by this server; one it did not sign is treated as absent and
  /// replaced, so a caller cannot make up a new viewer per request. A bearer
  /// this server cannot verify does not fail the call: the view falls back to
  /// the cookie, and is recorded only if one came with it, because minting an
  /// identifier for a caller that presented a session of its own would open a
  /// new actor per request.
  ///
  /// Every call spends the calling client's allowance, PlatformPolicy's
  /// content_view_per_client, signed in or not, and one past it is refused with
  /// resource_exhausted and records nothing.
  ///
  /// Cross-tenant, unpublished, and missing targets are all surfaced as
  /// not_found, matching FollowService and RatingService, so a view cannot be
  /// used to probe for hidden content.
  /// Authentication: optional.
  $async.Future<RecordContentViewResponse> recordContentView(
          $pb.ClientContext? ctx, RecordContentViewRequest request) =>
      _client.invoke<RecordContentViewResponse>(ctx, 'ContentViewService',
          'RecordContentView', request, RecordContentViewResponse());
}

class PurchaseServiceApi {
  final $pb.RpcClient _client;

  PurchaseServiceApi(this._client);

  /// Authentication: required.
  $async.Future<StartEpisodeCheckoutResponse> startEpisodeCheckout(
          $pb.ClientContext? ctx, StartEpisodeCheckoutRequest request) =>
      _client.invoke<StartEpisodeCheckoutResponse>(ctx, 'PurchaseService',
          'StartEpisodeCheckout', request, StartEpisodeCheckoutResponse());

  /// Authentication: required.
  $async.Future<StartVolumeCheckoutResponse> startVolumeCheckout(
          $pb.ClientContext? ctx, StartVolumeCheckoutRequest request) =>
      _client.invoke<StartVolumeCheckoutResponse>(ctx, 'PurchaseService',
          'StartVolumeCheckout', request, StartVolumeCheckoutResponse());

  /// Authentication: required.
  $async.Future<StartSeriesRemainderCheckoutResponse>
      startSeriesRemainderCheckout($pb.ClientContext? ctx,
              StartSeriesRemainderCheckoutRequest request) =>
          _client.invoke<StartSeriesRemainderCheckoutResponse>(
              ctx,
              'PurchaseService',
              'StartSeriesRemainderCheckout',
              request,
              StartSeriesRemainderCheckoutResponse());

  /// Lists only the authenticated reader's purchases in the requested tenant.
  /// Authentication: required.
  $async.Future<ListMyPurchasesResponse> listMyPurchases(
          $pb.ClientContext? ctx, ListMyPurchasesRequest request) =>
      _client.invoke<ListMyPurchasesResponse>(ctx, 'PurchaseService',
          'ListMyPurchases', request, ListMyPurchasesResponse());

  /// Authentication: none.
  $async.Future<ProcessPaymentWebhookResponse> processPaymentWebhook(
          $pb.ClientContext? ctx, ProcessPaymentWebhookRequest request) =>
      _client.invoke<ProcessPaymentWebhookResponse>(ctx, 'PurchaseService',
          'ProcessPaymentWebhook', request, ProcessPaymentWebhookResponse());

  /// Authentication: none.
  $async.Future<GetBrowserCheckoutResponse> getBrowserCheckout(
          $pb.ClientContext? ctx, GetBrowserCheckoutRequest request) =>
      _client.invoke<GetBrowserCheckoutResponse>(ctx, 'PurchaseService',
          'GetBrowserCheckout', request, GetBrowserCheckoutResponse());

  /// Authentication: none.
  $async.Future<CompleteBrowserCheckoutResponse> completeBrowserCheckout(
          $pb.ClientContext? ctx, CompleteBrowserCheckoutRequest request) =>
      _client.invoke<CompleteBrowserCheckoutResponse>(
          ctx,
          'PurchaseService',
          'CompleteBrowserCheckout',
          request,
          CompleteBrowserCheckoutResponse());

  /// Authentication: required.
  $async.Future<StartStorePurchaseResponse> startStorePurchase(
          $pb.ClientContext? ctx, StartStorePurchaseRequest request) =>
      _client.invoke<StartStorePurchaseResponse>(ctx, 'PurchaseService',
          'StartStorePurchase', request, StartStorePurchaseResponse());

  /// Authentication: required.
  $async.Future<PreviewPromotionCodeResponse> previewPromotionCode(
          $pb.ClientContext? ctx, PreviewPromotionCodeRequest request) =>
      _client.invoke<PreviewPromotionCodeResponse>(ctx, 'PurchaseService',
          'PreviewPromotionCode', request, PreviewPromotionCodeResponse());

  /// Authentication: required.
  $async.Future<ConfirmStorePurchaseResponse> confirmStorePurchase(
          $pb.ClientContext? ctx, ConfirmStorePurchaseRequest request) =>
      _client.invoke<ConfirmStorePurchaseResponse>(ctx, 'PurchaseService',
          'ConfirmStorePurchase', request, ConfirmStorePurchaseResponse());

  /// Authentication: none.
  $async.Future<ProcessAppStoreNotificationResponse>
      processAppStoreNotification($pb.ClientContext? ctx,
              ProcessAppStoreNotificationRequest request) =>
          _client.invoke<ProcessAppStoreNotificationResponse>(
              ctx,
              'PurchaseService',
              'ProcessAppStoreNotification',
              request,
              ProcessAppStoreNotificationResponse());

  /// Authentication: none.
  $async.Future<ProcessGooglePlayNotificationResponse>
      processGooglePlayNotification($pb.ClientContext? ctx,
              ProcessGooglePlayNotificationRequest request) =>
          _client.invoke<ProcessGooglePlayNotificationResponse>(
              ctx,
              'PurchaseService',
              'ProcessGooglePlayNotification',
              request,
              ProcessGooglePlayNotificationResponse());

  /// Authentication: required.
  $async.Future<StartTipCheckoutResponse> startTipCheckout(
          $pb.ClientContext? ctx, StartTipCheckoutRequest request) =>
      _client.invoke<StartTipCheckoutResponse>(ctx, 'PurchaseService',
          'StartTipCheckout', request, StartTipCheckoutResponse());

  /// Authentication: required.
  $async.Future<StartStoreTipResponse> startStoreTip(
          $pb.ClientContext? ctx, StartStoreTipRequest request) =>
      _client.invoke<StartStoreTipResponse>(ctx, 'PurchaseService',
          'StartStoreTip', request, StartStoreTipResponse());
}

/// Wait-for-free: the reader's own tickets on a series that offers the rule
/// GetSeriesDetailResponse.wait_free describes. Both RPCs answer not_found for
/// a series or episode the calling surface does not show and
/// failed_precondition with ErrorInfo reason WAIT_FREE_NOT_OFFERED for a series
/// whose rule is off.
class WaitFreeServiceApi {
  final $pb.RpcClient _client;

  WaitFreeServiceApi(this._client);

  /// Authentication: required.
  $async.Future<GetMyTicketStateResponse> getMyTicketState(
          $pb.ClientContext? ctx, GetMyTicketStateRequest request) =>
      _client.invoke<GetMyTicketStateResponse>(ctx, 'WaitFreeService',
          'GetMyTicketState', request, GetMyTicketStateResponse());

  /// Spends the reader's ticket on the episode's series and opens the episode
  /// for the series' access period, through an access ticket the episode's
  /// access then reports as EPISODE_ENTITLEMENT_SOURCE_ACCESS_TICKET.
  ///
  /// Refused, without spending the ticket, with:
  /// - already_exists when the reader can already open the episode: bought, an
  ///   access ticket that has not expired (a repeated call included), or a
  ///   credit on it.
  /// - failed_precondition with ErrorInfo reason WAIT_FREE_EPISODE_FREE when the
  ///   episode is free to everyone right now.
  /// - failed_precondition with ErrorInfo reason WAIT_FREE_EPISODE_EXCLUDED for
  ///   one of WaitFreeRule.excluded_episode_ids.
  /// - failed_precondition with ErrorInfo reason WAIT_FREE_NOT_RECHARGED while
  ///   the next ticket is not ready; its metadata next_available_at is the
  ///   RFC 3339 instant it will be.
  /// - permission_denied with ErrorInfo reason AGE_RESTRICTED when the
  ///   tenant's age rule stops this reader from opening the series.
  ///
  /// Every request, refused or not, spends the reader's allowance in the
  /// platform policy's wait_free_ticket_use first, and one past it is
  /// resource_exhausted with Retry-After.
  /// Authentication: required.
  $async.Future<UseTicketResponse> useTicket(
          $pb.ClientContext? ctx, UseTicketRequest request) =>
      _client.invoke<UseTicketResponse>(
          ctx, 'WaitFreeService', 'UseTicket', request, UseTicketResponse());
}

const $core.bool _omitFieldNames =
    $core.bool.fromEnvironment('protobuf.omit_field_names');
const $core.bool _omitMessageNames =
    $core.bool.fromEnvironment('protobuf.omit_message_names');
