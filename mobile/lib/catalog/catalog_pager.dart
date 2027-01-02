/// @docImport 'package:flutter/widgets.dart';
library;

import 'dart:async';

import 'package:flutter/foundation.dart';

/// The most rows the API answers one page with. It takes a higher limit for its
/// own default instead.
const maxPageLimit = 100;

/// One cursor page as a [CatalogPager] reads it.
class CatalogPageRead<T, H> {
  const CatalogPageRead({
    required this.items,
    this.nextToken = '',
    this.header,
  });

  final List<T> items;

  /// What the API calls the page after this one. Empty at the end of it.
  final String nextToken;

  /// What the response says about the list itself, such as the author a list
  /// of series is credited to. Only the first page's is kept.
  final H? header;
}

/// Reads the page [token] names, empty for the first. `null` is the API
/// answering that what the list belongs to does not exist.
typedef CatalogPageReader<T, H> =
    Future<CatalogPageRead<T, H>?> Function(String token);

/// Every page of one cursor-paged list read so far, as one list that grows as
/// the reader nears the end of it.
///
/// A screen builds from it inside a [ListenableBuilder]. [readMore] is called
/// from the row builder and changes nothing a build reads until its page
/// arrives, which is what lets the list ask for a page while it builds.
///
/// [F] is what the repository behind the reader throws when a read fails.
/// Anything else it throws is a bug rather than an answer, and is not caught.
class CatalogPager<T, H, F extends Object> extends ChangeNotifier {
  CatalogPager(this._reader);

  CatalogPageReader<T, H> _reader;

  /// Every row read so far, and `null` while the first page is in flight or
  /// nothing has been asked for.
  List<T>? get items => _items;
  List<T>? _items;

  /// The first page's [CatalogPageRead.header].
  H? get header => _header;
  H? _header;

  /// Whether the API answered that what the list belongs to does not exist.
  ///
  /// A later page says so as well when, for one, an author is made private
  /// while the reader scrolls. A screen then shows it in place of [items] and
  /// not as a footer under them: the rows were listed for something the reader
  /// can no longer open, and a retry would be answered the same.
  bool get notFound => _notFound;
  var _notFound = false;

  /// What the API calls the page under [items]. Empty at the end of the list.
  String get nextToken => _nextToken;
  var _nextToken = '';

  /// The first page's failure, which is the whole list.
  F? get failure => _failure;
  F? _failure;

  /// A later page's failure, which is the footer under the rows already read.
  F? get moreFailure => _moreFailure;
  F? _moreFailure;

  /// Whether a footer stands under [items]: a page left to read, or the last
  /// attempt at one having failed.
  bool get hasFooter => _nextToken.isNotEmpty || _moreFailure != null;

  /// Whether a page is in flight. [readMore] turns it on without telling the
  /// listeners, since it is called while they build.
  bool get isReading => _reading;
  var _reading = false;

  /// The token of the page [_read] was last asked for, which is the one in
  /// flight while [_reading] is on.
  var _readingToken = '';

  /// Counts the reads started, so an answer to one this pager has stopped
  /// waiting for — a changed keyword, a swapped repository — cannot land.
  var _reads = 0;

  var _disposed = false;

  /// Completed once the first page [restart] asked for has answered, or once
  /// nothing waits for it any more.
  Completer<void>? _firstPage;

  /// How many rows the page [token] names is asked for, in a list that reads
  /// [pageSize] at a time.
  ///
  /// The first page of a [reread] asks for every row on screen, so that the
  /// page taking their place leaves the reader where they were, up to
  /// [maxPageLimit].
  int limitFor(String token, {required int pageSize}) => token.isEmpty
      ? (_items?.length ?? 0).clamp(pageSize, maxPageLimit)
      : pageSize;

  /// Reads the first page again, through [reader] when one is given, and drops
  /// every row read before.
  void restart([CatalogPageReader<T, H>? reader]) {
    if (reader != null) {
      _reader = reader;
    }
    _reset();
    _settleFirstPage();
    _firstPage = Completer<void>();
    unawaited(_read(''));
    notifyListeners();
  }

  /// Reads the first page again and completes once it has answered, which is
  /// what a pull-to-refresh waits on.
  Future<void> refresh() {
    restart();
    return _firstPage!.future;
  }

  /// Reads the first page again with the rows on screen left standing, for a
  /// list that may have moved while the reader was elsewhere.
  ///
  /// The page takes the place of every row read before, unless [isUnchanged]
  /// says it still starts the way they do, which keeps the pages under it and
  /// the reader's place among them. A failure keeps them too. With no rows to
  /// keep, this is [refresh].
  Future<void> reread({
    bool Function(List<T> items, List<T> page)? isUnchanged,
  }) async {
    if (_items == null) {
      return refresh();
    }
    final read = ++_reads;
    _reading = true;
    CatalogPageRead<T, H>? page;
    try {
      page = await _reader('');
    } on F {
      // The rows on screen are a better answer than a notice in their place.
    }
    if (_disposed || read != _reads) {
      return;
    }
    _reading = false;
    // Against the rows standing now: one may have been removed since the page
    // was asked for.
    if (page != null && !(isUnchanged?.call(_items!, page.items) ?? false)) {
      _header = page.header;
      _items = page.items;
      _nextToken = page.nextToken;
      _moreFailure = null;
    }
    // Tells the list even when nothing changed: a page under the rows that
    // this read cut off is asked for again as they are built.
    notifyListeners();
  }

  /// Drops every row and stops waiting for the page in flight, which leaves
  /// the pager holding nothing until it is restarted.
  void clear() {
    _reset();
    _settleFirstPage();
    _reads++;
    notifyListeners();
  }

  /// Takes the rows [test] picks off the list, for what the reader has removed
  /// at the API. The pages under the ones read stay to be read.
  void removeWhere(bool Function(T item) test) {
    _items = _items?.where((item) => !test(item)).toList(growable: false);
    notifyListeners();
  }

  /// Leaves the list read to its end and holding nothing, for a list the
  /// reader has emptied at the API, and stops waiting for a page asked for
  /// before that.
  void empty() {
    _reset();
    _settleFirstPage();
    _reads++;
    _items = const [];
    notifyListeners();
  }

  /// Asks for the page under the last one, unless it is already on its way,
  /// the list ended, or the last attempt at it failed and waits on
  /// [retryMore].
  void readMore() {
    if (_reading || _nextToken.isEmpty || _moreFailure != null) {
      return;
    }
    unawaited(_read(_nextToken));
  }

  /// Asks for the page under the last one at the reader's press: again when
  /// its read failed, or for the first time in a list that waits to be asked.
  void retryMore() {
    _moreFailure = null;
    readMore();
    notifyListeners();
  }

  /// Asks again for the page in flight, whose answer was taken before
  /// something the reader has done since and would show the rows as they were.
  ///
  /// Does nothing while no page is in flight. A [reread] is not one to ask
  /// again for this way.
  void askAgain() {
    if (_reading) {
      unawaited(_read(_readingToken));
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _settleFirstPage();
    super.dispose();
  }

  void _reset() {
    _items = null;
    _header = null;
    _notFound = false;
    _nextToken = '';
    _failure = null;
    _moreFailure = null;
    _reading = false;
  }

  void _settleFirstPage() {
    _firstPage?.complete();
    _firstPage = null;
  }

  Future<void> _read(String token) async {
    final read = ++_reads;
    _reading = true;
    _readingToken = token;
    final isFirstPage = token.isEmpty;
    CatalogPageRead<T, H>? page;
    F? failure;
    try {
      page = await _reader(token);
    } on F catch (error) {
      failure = error;
    }
    if (_disposed || read != _reads) {
      return;
    }
    _reading = false;
    if (isFirstPage) {
      _settleFirstPage();
    }
    if (failure != null) {
      if (isFirstPage) {
        _failure = failure;
      } else {
        _moreFailure = failure;
      }
    } else if (page == null) {
      _notFound = true;
    } else {
      if (isFirstPage) {
        _header = page.header;
      }
      _items = [if (!isFirstPage) ...?_items, ...page.items];
      _nextToken = page.nextToken;
    }
    notifyListeners();
  }
}
