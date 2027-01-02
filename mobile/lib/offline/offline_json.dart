import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/tenant/tenant_brand.dart';

/// Layout of what the library writes. A file written under another number is
/// dropped rather than read, so a shape change costs the saved episodes and
/// never a failed launch. It also covers the shape of the files themselves,
/// such as how they are sealed.
const offlineIndexVersion = 5;

/// The whole of one device's saved index: the catalog snapshot, the series
/// screens behind it, and the episodes whose pages are on disk.
///
/// It is one document because it is small — the byte limit keeps the device to
/// a few dozen episodes — and because eviction has to see every episode at
/// once to decide which to drop.
class OfflineIndex {
  OfflineIndex({
    this.tenantHost = '',
    this.tenant,
    this.series,
    this.seriesNextToken = '',
    Map<String, SeriesDetail>? details,
    Map<String, SavedEpisode>? episodes,
    Map<String, SavedReadingPosition>? positions,
    Map<String, UnsentProgress>? unsent,
  }) : details = details ?? <String, SeriesDetail>{},
       episodes = episodes ?? <String, SavedEpisode>{},
       positions = positions ?? <String, SavedReadingPosition>{},
       unsent = unsent ?? <String, UnsentProgress>{};

  /// The tenant host everything here was saved for.
  String tenantHost;

  /// The tenant's brand as it last loaded, or `null` when it never has.
  TenantBrand? tenant;

  /// Catalog list as it last loaded, or `null` when it never has.
  List<SeriesItem>? series;

  /// What the API called the page under [series] when it answered it. Empty
  /// when the catalog ended there, and on an index written before the list
  /// paged at all.
  String seriesNextToken;

  /// Series screens, keyed by public id.
  final Map<String, SeriesDetail> details;

  /// Saved episodes, keyed by [savedEpisodeKey].
  final Map<String, SavedEpisode> episodes;

  /// Where the reader stopped, keyed by [savedEpisodeKey] like the episodes
  /// the positions point into.
  final Map<String, SavedReadingPosition> positions;

  /// Progress the API has not accepted yet, keyed by [UnsentProgress.key] in
  /// the order it was first queued.
  final Map<String, UnsentProgress> unsent;

  Map<String, Object?> toJson() => {
    'version': offlineIndexVersion,
    'tenantHost': tenantHost,
    if (tenant != null) 'tenant': _tenantToJson(tenant!),
    if (series != null)
      'series': [for (final item in series!) _seriesToJson(item)],
    if (seriesNextToken.isNotEmpty) 'seriesNextToken': seriesNextToken,
    'details': {
      for (final entry in details.entries)
        entry.key: _seriesDetailToJson(entry.value),
    },
    'episodes': {
      for (final entry in episodes.entries)
        entry.key: _savedEpisodeToJson(entry.value),
    },
    'unsent': [for (final progress in unsent.values) _unsentToJson(progress)],
  };

  /// Reads an index written by [toJson], or `null` for anything this build
  /// cannot read.
  static OfflineIndex? fromJson(Object? decoded) {
    if (decoded is! Map || decoded['version'] != offlineIndexVersion) {
      return null;
    }
    final rawSeries = decoded['series'];
    final rawDetails = decoded['details'];
    final rawEpisodes = decoded['episodes'];
    final rawUnsent = decoded['unsent'];
    return OfflineIndex(
      tenantHost: _string(decoded['tenantHost']),
      tenant: _tenantFromJson(decoded['tenant']),
      unsent: rawUnsent is! List
          ? null
          : {
              for (final progress in [
                for (final item in rawUnsent) ?_unsentFromJson(item),
              ])
                progress.key: progress,
            },
      series: rawSeries is List
          ? [for (final item in rawSeries) ?_seriesFromJson(item)]
          : null,
      seriesNextToken: _string(decoded['seriesNextToken']),
      details: rawDetails is! Map
          ? null
          : {
              for (final entry in rawDetails.entries)
                entry.key.toString(): ?_seriesDetailFromJson(entry.value),
            },
      episodes: rawEpisodes is! Map
          ? null
          : {
              for (final entry in rawEpisodes.entries)
                entry.key.toString(): ?_savedEpisodeFromJson(entry.value),
            },
    );
  }
}

/// Encodes positions separately from the larger offline index.
Map<String, Object?> readingPositionsToJson(
  Map<String, SavedReadingPosition> positions,
) => {
  'version': offlineIndexVersion,
  'positions': {
    for (final entry in positions.entries)
      entry.key: _positionToJson(entry.value),
  },
};

/// Reads a separate positions file, dropping an unsupported or invalid shape.
Map<String, SavedReadingPosition> readingPositionsFromJson(Object? decoded) {
  if (decoded is! Map || decoded['version'] != offlineIndexVersion) {
    return {};
  }
  final rawPositions = decoded['positions'];
  if (rawPositions is! Map) {
    return {};
  }
  return {
    for (final entry in rawPositions.entries)
      entry.key.toString(): ?_positionFromJson(entry.value),
  };
}

Map<String, Object?> _tenantToJson(TenantBrand brand) => {
  'name': brand.name,
  'theme': brand.palette.toWire(),
  if (brand.darkPalette case final palette?) 'darkTheme': palette.toWire(),
  if (brand.logo case final logo?) 'logo': _tenantImageToJson(logo),
  if (brand.signInImage case final image?)
    'signInImage': _tenantImageToJson(image),
};

Map<String, Object?> _tenantImageToJson(TenantImage image) => {
  'url': image.url.toString(),
  'width': image.width,
  'height': image.height,
};

TenantBrand? _tenantFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  return TenantBrand(
    name: _string(decoded['name']),
    palette: TenantPalette.fromWire(decoded['theme']),
    darkPalette: TenantPalette.darkFromWire(decoded['darkTheme']),
    logo: _tenantImageFromJson(decoded['logo']),
    signInImage: _tenantImageFromJson(decoded['signInImage']),
  );
}

TenantImage? _tenantImageFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final url = Uri.tryParse(_string(decoded['url']));
  final width = _int(decoded['width']);
  final height = _int(decoded['height']);
  // Written down already resolved, like a cover; anything else is an image
  // this build cannot address or lay out.
  if (url == null || !url.isAbsolute || width <= 0 || height <= 0) {
    return null;
  }
  return TenantImage(url: url, width: width, height: height);
}

// The request headers are left out the way a body page's are: they name the
// tenant this build was pointed at rather than anything the API said, and the
// screen that reads a saved series has the live ones in hand.
Map<String, Object?> _seriesToJson(SeriesItem series) => {
  'id': series.id,
  'internalId': series.internalId,
  'title': series.title,
  'description': series.description,
  'locale': series.locale,
  'episodeCount': series.episodeCount,
  'labelId': series.labelId,
  'labelName': series.labelName,
  'creators': [for (final creator in series.creators) _creatorToJson(creator)],
  'eyeCatchVariants': [
    for (final variant in series.eyeCatchVariants) _variantToJson(variant),
  ],
  if (series.status != null) 'status': series.status!.name,
  'scheduleWeekdays': series.scheduleWeekdays,
  if (series.ageRating != null) 'ageRating': series.ageRating!.name,
  'genres': [for (final genre in series.genres) _genreToJson(genre)],
  'tags': [for (final tag in series.tags) _tagToJson(tag)],
};

SeriesItem? _seriesFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final id = _string(decoded['id']);
  if (id.isEmpty) {
    return null;
  }
  final rawVariants = decoded['eyeCatchVariants'];
  final rawCreators = decoded['creators'];
  final rawGenres = decoded['genres'];
  final rawTags = decoded['tags'];
  final rawWeekdays = decoded['scheduleWeekdays'];
  return SeriesItem(
    id: id,
    internalId: _string(decoded['internalId']),
    title: _string(decoded['title']),
    description: _string(decoded['description']),
    locale: _string(decoded['locale']),
    episodeCount: _int(decoded['episodeCount']),
    labelId: _string(decoded['labelId']),
    labelName: _string(decoded['labelName']),
    // A file written before credits were saved holds none, and is read as a
    // series credited to nobody rather than dropped.
    creators: [
      for (final item in rawCreators is List ? rawCreators : const [])
        ?_creatorFromJson(item),
    ],
    eyeCatchVariants: [
      for (final item in rawVariants is List ? rawVariants : const [])
        ?_variantFromJson(item),
    ],
    status: _statusFromJson(decoded['status']),
    scheduleWeekdays: [
      for (final item in rawWeekdays is List ? rawWeekdays : const [])
        if (item is int && item >= 0 && item <= 6) item,
    ],
    ageRating: _ageRatingFromJson(decoded['ageRating']),
    genres: [
      for (final item in rawGenres is List ? rawGenres : const [])
        ?_genreFromJson(item),
    ],
    // A file written before tags were saved holds none.
    tags: [
      for (final item in rawTags is List ? rawTags : const [])
        ?_tagFromJson(item),
    ],
  );
}

Map<String, Object?> _genreToJson(SeriesGenre genre) => {
  'id': genre.id,
  'name': genre.name,
  'locale': genre.locale,
};

SeriesGenre? _genreFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final id = _string(decoded['id']);
  final name = _string(decoded['name']);
  if (id.isEmpty || name.isEmpty) {
    return null;
  }
  // A file written before a genre's locale was saved holds none.
  return SeriesGenre(id: id, name: name, locale: _string(decoded['locale']));
}

Map<String, Object?> _tagToJson(SeriesTag tag) => {
  'slug': tag.slug,
  'name': tag.name,
};

SeriesTag? _tagFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final slug = _string(decoded['slug']);
  final name = _string(decoded['name']);
  if (slug.isEmpty || name.isEmpty) {
    return null;
  }
  return SeriesTag(slug: slug, name: name);
}

SeriesStatus? _statusFromJson(Object? raw) {
  return switch (raw) {
    'ongoing' => SeriesStatus.ongoing,
    'completed' => SeriesStatus.completed,
    'hiatus' => SeriesStatus.hiatus,
    _ => null,
  };
}

SeriesAgeRating? _ageRatingFromJson(Object? raw) {
  return switch (raw) {
    null => null,
    'all' => SeriesAgeRating.all,
    'r15' => SeriesAgeRating.r15,
    'r18' => SeriesAgeRating.r18,
    'unknown' => SeriesAgeRating.unknown,
    _ => SeriesAgeRating.unknown,
  };
}

Map<String, Object?> _creatorToJson(SeriesCreator creator) => {
  'id': creator.id,
  'internalId': creator.internalId,
  'name': creator.name,
  'roleName': creator.roleName,
};

SeriesCreator? _creatorFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final name = _string(decoded['name']);
  // A credit with no name is a line with nothing on it.
  if (name.isEmpty) {
    return null;
  }
  // A file written before roles were saved holds none, and reads as credits
  // named without their roles.
  return SeriesCreator(
    id: _string(decoded['id']),
    internalId: _string(decoded['internalId']),
    name: name,
    roleName: _string(decoded['roleName']),
  );
}

Map<String, Object?> _variantToJson(EyeCatchVariant variant) => {
  'variantType': variant.variantType,
  'url': variant.url.toString(),
  'width': variant.width,
  'height': variant.height,
};

EyeCatchVariant? _variantFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final rawUrl = _string(decoded['url']);
  final url = rawUrl.isEmpty ? null : Uri.tryParse(rawUrl);
  // A cover is written down already resolved against the image base, so a
  // relative reference is a record this build cannot address; keeping it would
  // spend a failed request to arrive at the placeholder it starts as.
  if (url == null || !url.isAbsolute) {
    return null;
  }
  return EyeCatchVariant(
    variantType: _string(decoded['variantType']),
    url: url,
    width: _int(decoded['width']),
    height: _int(decoded['height']),
  );
}

Map<String, Object?> _episodeToJson(EpisodeItem episode) => {
  'id': episode.id,
  'internalId': episode.internalId,
  'title': episode.title,
  'locale': episode.locale,
  'orderIndex': episode.orderIndex,
  'price': episode.price,
  if (episode.isRented) ...{
    'rentalPrice': episode.rentalPrice,
    'rentalPeriodHours': episode.rentalPeriodHours,
  },
  'purchaseAvailability': episode.purchaseSurface.wireName,
  if (episode.freeUntil case final freeUntil?)
    'freeUntil': freeUntil.toUtc().toIso8601String(),
  'eyeCatchVariants': [
    for (final variant in episode.eyeCatchVariants) _variantToJson(variant),
  ],
};

EpisodeItem? _episodeFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final id = _string(decoded['id']);
  if (id.isEmpty) {
    return null;
  }
  final rawVariants = decoded['eyeCatchVariants'];
  return EpisodeItem(
    id: id,
    internalId: _string(decoded['internalId']),
    title: _string(decoded['title']),
    locale: _string(decoded['locale']),
    orderIndex: _int(decoded['orderIndex']),
    price: _int(decoded['price']),
    rentalPrice: _int(decoded['rentalPrice']),
    rentalPeriodHours: _int(decoded['rentalPeriodHours']),
    purchaseSurface: EpisodePurchaseSurface.fromWire(
      decoded['purchaseAvailability'],
    ),
    freeUntil: DateTime.tryParse(_string(decoded['freeUntil']))?.toLocal(),
    // A file written before the episode's eye-catch was saved holds none, and
    // the row draws its series' cover as it did then.
    eyeCatchVariants: [
      for (final item in rawVariants is List ? rawVariants : const [])
        ?_variantFromJson(item),
    ],
  );
}

Map<String, Object?> _neighborToJson(EpisodeNeighbor neighbor) => {
  'id': neighbor.id,
  'title': neighbor.title,
  'locale': neighbor.locale,
  'orderIndex': neighbor.orderIndex,
  'price': neighbor.price,
  'isFree': neighbor.isFree,
  'purchaseAvailability': neighbor.purchaseSurface.wireName,
};

EpisodeNeighbor? _neighborFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final id = _string(decoded['id']);
  // A neighbour naming no episode is nothing the end of the body can offer.
  if (id.isEmpty) {
    return null;
  }
  return EpisodeNeighbor(
    id: id,
    title: _string(decoded['title']),
    locale: _string(decoded['locale']),
    orderIndex: _int(decoded['orderIndex']),
    price: _int(decoded['price']),
    isFree: decoded['isFree'] == true,
    purchaseSurface: EpisodePurchaseSurface.fromWire(
      decoded['purchaseAvailability'],
    ),
  );
}

Map<String, Object?> _seriesDetailToJson(SeriesDetail detail) => {
  'series': _seriesToJson(detail.series),
  'episodes': [for (final episode in detail.episodes) _episodeToJson(episode)],
};

SeriesDetail? _seriesDetailFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final series = _seriesFromJson(decoded['series']);
  if (series == null) {
    return null;
  }
  final rawEpisodes = decoded['episodes'];
  return SeriesDetail(
    series: series,
    episodes: rawEpisodes is! List
        ? const []
        : [for (final item in rawEpisodes) ?_episodeFromJson(item)],
  );
}

Map<String, Object?> _imageToJson(EpisodeImageItem image) => {
  'id': image.id,
  'url': image.url.toString(),
  'displayOrder': image.displayOrder,
  'width': image.width,
  'height': image.height,
};

EpisodeImageItem? _imageFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final id = _string(decoded['id']);
  final url = Uri.tryParse(_string(decoded['url']));
  if (id.isEmpty || url == null) {
    return null;
  }
  return EpisodeImageItem(
    id: id,
    url: url,
    displayOrder: _int(decoded['displayOrder']),
    width: _int(decoded['width']),
    height: _int(decoded['height']),
  );
}

Map<String, Object?> _savedEpisodeToJson(SavedEpisode saved) {
  final detail = saved.detail;
  return {
    'ownerId': saved.ownerId,
    'checkedAt': saved.checkedAt.toUtc().toIso8601String(),
    if (saved.expiresAt case final expiresAt?)
      'expiresAt': expiresAt.toUtc().toIso8601String(),
    'seriesId': detail.seriesId,
    'seriesTitle': detail.seriesTitle,
    'seriesLocale': detail.seriesLocale,
    'seriesEyeCatchVariants': [
      for (final variant in detail.seriesEyeCatchVariants)
        _variantToJson(variant),
    ],
    'access': detail.access.name,
    if (detail.entitlementSource != EpisodeEntitlementSource.unspecified)
      'entitlementSource': detail.entitlementSource.name,
    if (detail.ageRating != null) 'ageRating': detail.ageRating!.name,
    'episode': _episodeToJson(detail.episode),
    'readingDirection': detail.readingDirection.name,
    'spreadStartIndex': detail.spreadStartIndex,
    'creators': [
      for (final creator in detail.creators) _creatorToJson(creator),
    ],
    'images': [for (final image in detail.images) _imageToJson(image)],
    // The neighbours are saved with the body so the end of an episode read
    // without a network still offers the one after it, which is the same
    // offer the reader was made online.
    if (detail.previousEpisode case final previous?)
      'previousEpisode': _neighborToJson(previous),
    if (detail.nextEpisode case final next?)
      'nextEpisode': _neighborToJson(next),
  };
}

SavedEpisode? _savedEpisodeFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final seriesId = _string(decoded['seriesId']);
  final episode = _episodeFromJson(decoded['episode']);
  final checkedAt = DateTime.tryParse(_string(decoded['checkedAt']));
  if (seriesId.isEmpty || episode == null || checkedAt == null) {
    return null;
  }
  final access = _accessFromName(_string(decoded['access']));
  final ageRating = _ageRatingFromJson(decoded['ageRating']);
  final ownerId = _string(decoded['ownerId']);
  final expiresAt = DateTime.tryParse(_string(decoded['expiresAt']));
  // An empty owner is what marks a body anyone may read, and such a body opens
  // on a signed-out device. A record that needed a grant, or one of a series
  // behind an age rating, that names nobody is therefore not a record to read
  // leniently: dropping it costs one refetch, reading it hands the body to
  // whoever is holding the phone.
  if ((access != EpisodeAccess.free || isRestrictedAgeRating(ageRating)) &&
      ownerId.isEmpty) {
    return null;
  }
  final rawImages = decoded['images'];
  final rawCreators = decoded['creators'];
  final rawSeriesVariants = decoded['seriesEyeCatchVariants'];
  return SavedEpisode(
    ownerId: ownerId,
    checkedAt: checkedAt.toUtc(),
    expiresAt: expiresAt?.toUtc(),
    detail: EpisodeDetail(
      episode: episode,
      seriesId: seriesId,
      seriesTitle: _string(decoded['seriesTitle']),
      seriesLocale: _string(decoded['seriesLocale']),
      // A copy saved before the series' eye-catch was kept holds none, and an
      // episode of it without artwork of its own draws the placeholder.
      seriesEyeCatchVariants: [
        for (final item
            in rawSeriesVariants is List ? rawSeriesVariants : const [])
          ?_variantFromJson(item),
      ],
      access: access,
      entitlementSource: _entitlementSourceFromName(
        _string(decoded['entitlementSource']),
      ),
      entitlementEndsAt: access == EpisodeAccess.entitled
          ? expiresAt?.toLocal()
          : null,
      images: [
        for (final item in rawImages is List ? rawImages : const [])
          ?_imageFromJson(item),
      ],
      previousEpisode: _neighborFromJson(decoded['previousEpisode']),
      nextEpisode: _neighborFromJson(decoded['nextEpisode']),
      ageRating: ageRating,
      creators: [
        for (final item in rawCreators is List ? rawCreators : const [])
          ?_creatorFromJson(item),
      ],
      readingDirection: _readingDirectionFromJson(decoded['readingDirection']),
      spreadStartIndex: _spreadStartIndexFromJson(decoded['spreadStartIndex']),
    ),
  );
}

Map<String, Object?> _positionToJson(SavedReadingPosition position) => {
  'readerId': position.readerId,
  'pageIndex': position.pageIndex,
};

SavedReadingPosition? _positionFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final readerId = _string(decoded['readerId']);
  final pageIndex = decoded['pageIndex'];
  // A position nobody is named in is one no reader can be answered with, and
  // a page before the first is not a page of the episode.
  if (readerId.isEmpty || pageIndex is! int || pageIndex < 0) {
    return null;
  }
  return SavedReadingPosition(readerId: readerId, pageIndex: pageIndex);
}

Map<String, Object?> _unsentToJson(UnsentProgress progress) => {
  'readerId': progress.readerId,
  'episodeId': progress.episodeId,
  'episodeInternalId': progress.episodeInternalId,
  if (progress.seriesId.isNotEmpty) 'seriesId': progress.seriesId,
  if (progress.pageIndex != null) 'pageIndex': progress.pageIndex,
  if (progress.finished) 'finished': true,
};

UnsentProgress? _unsentFromJson(Object? decoded) {
  if (decoded is! Map) {
    return null;
  }
  final pageIndex = decoded['pageIndex'];
  final progress = UnsentProgress(
    readerId: _string(decoded['readerId']),
    episodeId: _string(decoded['episodeId']),
    episodeInternalId: _string(decoded['episodeInternalId']),
    seriesId: _string(decoded['seriesId']),
    pageIndex: pageIndex is int && pageIndex >= 0 ? pageIndex : null,
    finished: decoded['finished'] == true,
  );
  // A page is sent under its series, so one without it could never be, and
  // nothing is sent for an episode the API cannot be told the id of.
  if (progress.readerId.isEmpty ||
      progress.episodeId.isEmpty ||
      progress.episodeInternalId.isEmpty ||
      (progress.pageIndex != null && progress.seriesId.isEmpty) ||
      progress.isEmpty) {
    return null;
  }
  return progress;
}

ReadingDirection _readingDirectionFromJson(Object? decoded) {
  return decoded == ReadingDirection.ltr.name
      ? ReadingDirection.ltr
      : ReadingDirection.rtl;
}

/// The page from which two pages share a screen.
///
/// A file written before layout was saved is the layout both viewers
/// hard-coded: cover standing alone. 0 is pairing from the first page, so an
/// omitted field is not read as a zero. A negative index is not a page of
/// the episode; it is read the same way as an omitted one rather than handed
/// to the reader as a screen before the first.
int _spreadStartIndexFromJson(Object? value) {
  if (value is! int || value < 0) {
    return 1;
  }
  return value;
}

EpisodeAccess _accessFromName(String name) {
  for (final access in EpisodeAccess.values) {
    if (access.name == name) {
      return access;
    }
  }
  return EpisodeAccess.unknown;
}

/// A file written before the source was saved names none, which is read as
/// [EpisodeEntitlementSource.unspecified]: the body opens as it did, and only
/// the author's note is missing until the episode is read online again.
EpisodeEntitlementSource _entitlementSourceFromName(String name) {
  for (final source in EpisodeEntitlementSource.values) {
    if (source.name == name) {
      return source;
    }
  }
  return EpisodeEntitlementSource.unspecified;
}

String _string(Object? value) => value is String ? value : '';

int _int(Object? value) => value is int ? value : 0;
