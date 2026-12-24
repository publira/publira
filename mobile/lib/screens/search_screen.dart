import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/creator_tile.dart';
import 'package:publira/catalog/label_tile.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/catalog/series_tile.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/published_creator.dart';
import 'package:publira/models/published_label.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// How long the field stays still before the keyword in it is searched for.
///
/// A reader types faster than this between two letters of one word, so a word
/// costs one request per group rather than one per letter; a reader who has
/// stopped waits about as long as one frame of a page transition.
const _debounce = Duration(milliseconds: 300);

/// How many rows of each group the overview shows before offering the rest,
/// the number the site's overview shows.
const _overviewRows = 5;

/// The groups one keyword answers with, each a list of its own.
enum _SearchGroup { series, creators, labels }

/// Search: a keyword, and the published series, authors, and labels that
/// match it, which `SearchPublishedSeries`, `SearchPublishedCreators`, and
/// `SearchPublishedLabels` answer.
///
/// The field is the app bar, and it is the whole of the screen's input: the
/// results under it answer whatever is in it, and emptying it takes them away
/// rather than searching for nothing. It is focused whenever the search tab
/// comes on screen with nothing typed in it, and left alone when there is a
/// keyword, so a reader returning to their results is not handed a keyboard
/// over them. What is in it is searched for once it has stood still for a
/// moment, so a word typed letter by letter costs one request per group, and
/// it holds no more than the [searchQueryMaxRunes] code points the API
/// accepts.
///
/// Every group is read on its own, so an author a keyword names arrives
/// whether or not a series matched, one group the API could not answer
/// offers its retry without taking the others down, and a group with nothing
/// for the keyword says so in its own place. The overview shows the first
/// five rows of all three, and offers the rest of a group only when there is
/// more of it; a group opened on its own from the chips under the field is
/// its whole list, one cursor page at a time, the next asked for as the
/// reader nears the end of the rows already there, and keeps what the
/// overview already read. A series row opens its series, an author row the
/// author, and a label row the label.
class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  final _field = TextEditingController();
  final _focus = FocusNode();

  /// Whether the tab was on screen the last time this screen looked.
  var _active = false;

  /// The keyword the rows on screen answer. Empty is the prompt: a reader who
  /// has typed nothing is asked for a keyword rather than told there are no
  /// results.
  var _query = '';

  /// The group shown on its own, and `null` for the overview of all three.
  _SearchGroup? _group;

  Timer? _pending;

  final _series = CatalogPager<SeriesItem, Null, CatalogFailure>(_nothingAsked);
  final _creators = CatalogPager<PublishedCreator, Null, CatalogFailure>(
    _nothingAsked,
  );
  final _labels = CatalogPager<PublishedLabel, Null, CatalogFailure>(
    _nothingAsked,
  );

  CatalogRepository? _catalog;

  /// The app's locale the series are searched in, as a BCP 47 tag.
  String? _locale;

  /// Asks the keyword again whenever the repository or the locale changes, the
  /// way the catalog list does: the rows on screen and the tokens under them
  /// were answered by the repository that has just been replaced, or in the
  /// language the app no longer shows, so keeping them would show one
  /// catalog's results and then page them out of another.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final active = AppTabScope.isActive(context);
    if (active && !_active && _field.text.isEmpty) {
      // After this frame, which is when the tab stops excluding focus.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && (ModalRoute.of(context)?.isCurrent ?? true)) {
          _focus.requestFocus();
        }
      });
    }
    _active = active;
    final catalog = CatalogScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (identical(catalog, _catalog) && locale == _locale) {
      return;
    }
    final swapped = _catalog != null;
    _catalog = catalog;
    _locale = locale;
    if (swapped && _query.isNotEmpty) {
      _readFirstPages(_query);
    }
  }

  @override
  void dispose() {
    _pending?.cancel();
    _field.dispose();
    _focus.dispose();
    _series.dispose();
    _creators.dispose();
    _labels.dispose();
    super.dispose();
  }

  /// Waits for the field to stand still before searching for what is in it.
  ///
  /// A keyword that has not changed is left alone, so returning to the same
  /// text — a letter typed and deleted again — keeps the rows that are already
  /// answering it.
  void _onChanged(String value) {
    _pending?.cancel();
    _pending = Timer(_debounce, () => _search(value));
  }

  /// Searches for [value] now, which is what the keyboard's search key does.
  void _submit(String value) {
    _pending?.cancel();
    _search(value);
  }

  void _search(String value) {
    final query = value.trim();
    if (query == _query) {
      return;
    }
    _readFirstPages(query);
  }

  /// Reads the first page of every group for [query].
  ///
  /// A token belongs to the keyword it was built for, so each group's reader
  /// holds the keyword it was started with rather than whatever the field says
  /// by the time a later page is asked for.
  void _readFirstPages(String query) {
    setState(() {
      _query = query;
    });
    if (query.isEmpty) {
      // Nothing to ask the API for: the screen is back to its prompt, and an
      // answer to the keyword before this one must not arrive under it.
      _series.clear();
      _creators.clear();
      _labels.clear();
      return;
    }
    final catalog = _catalog!;
    final locale = _locale!;
    _series.restart((token) async {
      final page = await catalog.searchSeries(
        query: query,
        locale: locale,
        token: token,
      );
      return CatalogPageRead(items: page.series, nextToken: page.nextToken);
    });
    _creators.restart((token) async {
      final page = await catalog.searchCreators(query: query, token: token);
      return CatalogPageRead(items: page.creators, nextToken: page.nextToken);
    });
    _labels.restart((token) async {
      final page = await catalog.searchLabels(query: query, token: token);
      return CatalogPageRead(items: page.labels, nextToken: page.nextToken);
    });
  }

  void _show(_SearchGroup? group) {
    setState(() {
      _group = group;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return Scaffold(
      appBar: AppBar(
        title: TextField(
          key: const ValueKey('search-field'),
          focusNode: _focus,
          controller: _field,
          textInputAction: TextInputAction.search,
          inputFormatters: const [_RuneLimitingFormatter(searchQueryMaxRunes)],
          decoration: InputDecoration(
            border: InputBorder.none,
            hint: AutospacedText(messages.searchLabel),
          ),
          onChanged: _onChanged,
          onSubmitted: _submit,
        ),
        actions: [
          // An empty field has nothing to clear, so the button is there
          // exactly while there is a keyword to take away.
          ListenableBuilder(
            listenable: _field,
            builder: (context, child) => _field.text.isEmpty
                ? const SizedBox.shrink()
                : AutospacedTooltip(
                    message: messages.searchClear,
                    child: IconButton(
                      key: const ValueKey('search-clear'),
                      icon: const Icon(Icons.clear),
                      onPressed: () {
                        _field.clear();
                        _submit('');
                      },
                    ),
                  ),
          ),
        ],
        bottom: _query.isEmpty
            ? null
            : _GroupChoice(group: _group, onSelected: _show),
      ),
      body: _results(messages),
    );
  }

  Widget _results(AppMessages messages) {
    if (_query.isEmpty) {
      return CatalogMessage(
        key: const ValueKey('search-prompt'),
        message: messages.searchPrompt,
      );
    }
    return switch (_group) {
      null => ListView(
        key: const ValueKey('search-overview'),
        padding: const EdgeInsets.only(bottom: 16),
        children: [
          _OverviewSection(
            pager: _series,
            name: 'series',
            heading: messages.searchSeriesHeading,
            emptyMessage: messages.searchSeriesNoResults(query: _query),
            failedMessage: messages.searchSeriesFailed,
            showAllLabel: messages.searchSeriesShowAll,
            onShowAll: () => _show(_SearchGroup.series),
            itemBuilder: (series) => SeriesTile(series: series),
            ageRatingOf: (series) => series.ageRating,
          ),
          _OverviewSection(
            pager: _creators,
            name: 'creators',
            heading: messages.searchCreatorsHeading,
            emptyMessage: messages.searchCreatorsNoResults(query: _query),
            failedMessage: messages.searchCreatorsFailed,
            showAllLabel: messages.searchCreatorsShowAll,
            onShowAll: () => _show(_SearchGroup.creators),
            itemBuilder: (creator) => CreatorTile(creator: creator),
          ),
          _OverviewSection(
            pager: _labels,
            name: 'labels',
            heading: messages.searchLabelsHeading,
            emptyMessage: messages.searchLabelsNoResults(query: _query),
            failedMessage: messages.searchLabelsFailed,
            showAllLabel: messages.searchLabelsShowAll,
            onShowAll: () => _show(_SearchGroup.labels),
            itemBuilder: (label) => LabelTile(label: label),
          ),
        ],
      ),
      _SearchGroup.series => PagedList(
        pager: _series,
        sectionKey: 'search-series',
        emptyMessage: messages.searchSeriesNoResults(query: _query),
        failureCopy: (failure) =>
            catalogFailureCopy(messages, failure, messages.searchSeriesFailed),
        itemBuilder: (series) => SeriesTile(series: series),
        ageRatingOf: (series) => series.ageRating,
        noticesAgeRatedHidden: true,
      ),
      _SearchGroup.creators => PagedList(
        pager: _creators,
        sectionKey: 'search-creators',
        emptyMessage: messages.searchCreatorsNoResults(query: _query),
        failureCopy: (failure) => catalogFailureCopy(
          messages,
          failure,
          messages.searchCreatorsFailed,
        ),
        itemBuilder: (creator) => CreatorTile(creator: creator),
      ),
      _SearchGroup.labels => PagedList(
        pager: _labels,
        sectionKey: 'search-labels',
        emptyMessage: messages.searchLabelsNoResults(query: _query),
        failureCopy: (failure) =>
            catalogFailureCopy(messages, failure, messages.searchLabelsFailed),
        itemBuilder: (label) => LabelTile(label: label),
      ),
    };
  }
}

/// The reader a group holds before any keyword has been typed, which is never
/// called: a pager reads only once it is restarted with a keyword's reader.
Future<CatalogPageRead<T, Null>?> _nothingAsked<T>(String token) async => null;

/// Which of the groups the screen shows: all of them, or one on its own.
class _GroupChoice extends StatelessWidget implements PreferredSizeWidget {
  const _GroupChoice({required this.group, required this.onSelected});

  final _SearchGroup? group;
  final ValueChanged<_SearchGroup?> onSelected;

  static const _height = 48.0;

  @override
  Size get preferredSize => const Size.fromHeight(_height);

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return SizedBox(
      height: _height,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        children: [
          ChoiceChip(
            key: const ValueKey('search-show-overview'),
            label: AutospacedText(messages.searchAll),
            selected: group == null,
            onSelected: (_) => onSelected(null),
          ),
          const SizedBox(width: 8),
          ChoiceChip(
            key: const ValueKey('search-show-series'),
            label: AutospacedText(messages.searchSeriesHeading),
            selected: group == _SearchGroup.series,
            onSelected: (_) => onSelected(_SearchGroup.series),
          ),
          const SizedBox(width: 8),
          ChoiceChip(
            key: const ValueKey('search-show-creators'),
            label: AutospacedText(messages.searchCreatorsHeading),
            selected: group == _SearchGroup.creators,
            onSelected: (_) => onSelected(_SearchGroup.creators),
          ),
          const SizedBox(width: 8),
          ChoiceChip(
            key: const ValueKey('search-show-labels'),
            label: AutospacedText(messages.searchLabelsHeading),
            selected: group == _SearchGroup.labels,
            onSelected: (_) => onSelected(_SearchGroup.labels),
          ),
        ],
      ),
    );
  }
}

/// One group in the overview: its heading, its first rows, and the way to the
/// rest of it.
///
/// The offer of the rest is there only while there is more than the overview
/// shows, because one leading to the rows already on screen is a dead end.
class _OverviewSection<T> extends StatelessWidget {
  const _OverviewSection({
    required this.pager,
    required this.name,
    required this.heading,
    required this.emptyMessage,
    required this.failedMessage,
    required this.showAllLabel,
    required this.onShowAll,
    required this.itemBuilder,
    this.ageRatingOf,
  });

  final CatalogPager<T, Null, CatalogFailure> pager;

  /// Names the group on screen, as `search-<name>-…`.
  final String name;

  final String heading;
  final String emptyMessage;

  /// What the group calls a failure of its own.
  final String failedMessage;

  final String showAllLabel;
  final VoidCallback onShowAll;
  final Widget Function(T item) itemBuilder;

  /// The rating of the series a row shows, for the group that leaves out what
  /// this install has not confirmed and says that it did, as the series
  /// group's own list does. `null` keeps every row.
  final SeriesAgeRating? Function(T item)? ageRatingOf;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    return ListenableBuilder(
      listenable: pager,
      builder: (context, child) {
        final read = pager.items;
        final ageRatingOf = this.ageRatingOf;
        final items = read == null || ageRatingOf == null
            ? read
            : ageRatedVisible(context, read, ageRatingOf);
        final hidden = read != null && items!.length < read.length;
        final failure = pager.failure;
        final shown = items?.take(_overviewRows).toList() ?? const [];
        final columns = columnCount(context);
        return Column(
          key: ValueKey('search-$name'),
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              child: AutospacedText(
                heading,
                style: theme.textTheme.titleMedium,
              ),
            ),
            if (failure != null)
              RetryRow(
                sectionKey: 'search-$name',
                message: catalogFailureCopy(messages, failure, failedMessage),
                onRetry: pager.restart,
                failure: failure,
              )
            else if (items == null)
              Padding(
                key: ValueKey('search-$name-loading'),
                padding: const EdgeInsets.all(16),
                child: const Center(child: CircularProgressIndicator()),
              )
            // A keyword whose every match was left out has matched, so the
            // notice speaks for the group rather than the empty message.
            else if (items.isEmpty && pager.nextToken.isEmpty && !hidden)
              Padding(
                key: ValueKey('search-$name-empty'),
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: AutospacedText(emptyMessage),
              )
            else ...[
              if (hidden) AgeRatedHiddenNotice(sectionKey: 'search-$name'),
              for (var row = 0; row < rowCount(shown.length, columns); row++)
                ColumnRow(
                  row: row,
                  columns: columns,
                  itemCount: shown.length,
                  itemBuilder: (context, index) => itemBuilder(shown[index]),
                ),
              if (items.length > _overviewRows || pager.nextToken.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: TextButton(
                    key: ValueKey('search-$name-show-all'),
                    onPressed: onShowAll,
                    child: AutospacedText(showAllLabel),
                  ),
                ),
            ],
          ],
        );
      },
    );
  }
}

/// Keeps the field inside the code-point limit the API measures a keyword by.
///
/// [TextField.maxLength] counts grapheme clusters, of which one can be several
/// code points — 👍🏽 is one character and two — so a field limited by it still
/// holds keywords the search RPCs refuse. Text over the limit is cut rather
/// than refused, so pasting a long line leaves the reader with the part that
/// fits instead of with nothing.
class _RuneLimitingFormatter extends TextInputFormatter {
  const _RuneLimitingFormatter(this.maxRunes);

  final int maxRunes;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final runes = newValue.text.runes.toList();
    if (runes.length <= maxRunes) {
      return newValue;
    }
    final text = String.fromCharCodes(runes.take(maxRunes));
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}
