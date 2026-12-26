import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/follow/follow_control.dart';
import 'package:publira/follow/follow_failure.dart';
import 'package:publira/follow/follow_repository.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/locale_negotiation.dart';
import 'package:publira/models/follow.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The series and authors the reader follows, newest follow first, as the
/// library shows them.
///
/// It is read from `ListMyFollows` one cursor page at a time, the next asked
/// for as the reader nears the end of the rows already there, and a guest is
/// offered the way to sign in instead. The API answers with public ids alone,
/// so each row's name is a read of its own, through
/// [CatalogRepository.getSeriesTitle] or [CatalogRepository.getCreator], and a
/// row whose name could not be read is named by its public id.
///
/// A row opens its series or its author. Every row carries a [FollowControl]
/// that already knows the target is followed, so it unfollows without asking
/// the API what it already knows.
class FollowsList extends StatefulWidget {
  const FollowsList({super.key});

  @override
  State<FollowsList> createState() => _FollowsListState();
}

class _FollowsListState extends State<FollowsList> {
  late final _pager = CatalogPager<_FollowedTarget, Null, FollowFailure>(
    _readPage,
  );

  var _accessToken = '';
  var _locale = '';
  var _started = false;

  /// Reads the list again whenever the reader or the locale changes: what is
  /// followed belongs to whoever holds the session, a sign-out leaves the
  /// screen with nothing of its own to show, and a series is named in the
  /// app's language.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final accessToken = AuthScope.of(context).accessToken;
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (_started && accessToken == _accessToken && locale == _locale) {
      return;
    }
    _started = true;
    _accessToken = accessToken;
    _locale = locale;
    if (accessToken.isEmpty) {
      _pager.clear();
    } else {
      _pager.restart();
    }
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  /// Reads the page [token] names, and resolves what its rows are called.
  Future<CatalogPageRead<_FollowedTarget, Null>?> _readPage(
    String token,
  ) async {
    final follows = FollowScope.maybeOf(context);
    final catalog = CatalogScope.of(context);
    final locale = _locale;
    if (follows == null) {
      return null;
    }
    final page = await follows.listMyFollows(token: token);
    return CatalogPageRead(
      items: await _resolveNames(catalog, locale, page.follows),
      nextToken: page.nextToken,
    );
  }

  /// What each row is called, read from the public catalog.
  ///
  /// `ListMyFollows` answers with public ids alone, so every row costs a
  /// catalog read of its own; they are asked for together rather than one
  /// after the next. The reads name the target without going through what the
  /// device keeps, because a reader who follows a series has not opened it. A
  /// read that failed leaves the row named by its public id, which is still a
  /// row the reader can unfollow.
  Future<List<_FollowedTarget>> _resolveNames(
    CatalogRepository catalog,
    String locale,
    List<MyFollow> follows,
  ) {
    return Future.wait(
      follows.map((follow) async {
        final (:name, :nameLocale) = await _name(catalog, locale, follow);
        return _FollowedTarget(
          follow: follow,
          name: name,
          nameLocale: nameLocale,
        );
      }),
    );
  }

  /// What [follow] is called, and the language a series title was served
  /// in. An author's name is a proper name with no language of its own.
  Future<({String name, Locale? nameLocale})> _name(
    CatalogRepository catalog,
    String locale,
    MyFollow follow,
  ) async {
    try {
      switch (follow.kind) {
        case FollowTargetKind.series:
          final series = await catalog.getSeriesTitle(
            follow.targetId,
            locale: locale,
          );
          if (series != null && series.title.isNotEmpty) {
            return (
              name: series.title,
              nameLocale: supportedLocaleForCode(series.locale),
            );
          }
        case FollowTargetKind.creator:
          final name = (await catalog.getCreator(follow.targetId))?.name;
          if (name != null && name.isNotEmpty) {
            return (name: name, nameLocale: null);
          }
      }
    } on CatalogFailure {
      // Named by its public id below, which is still a row to unfollow.
    }
    return (name: follow.targetId, nameLocale: null);
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    if (FollowScope.maybeOf(context) == null) {
      return const SizedBox.shrink();
    }
    return PagedList(
      pager: _pager,
      sectionKey: 'follows',
      listKey: const ValueKey('follows-list'),
      emptyMessage: messages.followsEmpty,
      failureCopy: (failure) => _failureCopy(messages, failure),
      signInPrompt: messages.followsSignInPrompt,
      itemBuilder: (target) => _FollowRow(target: target),
    );
  }

  String _failureCopy(AppMessages messages, FollowFailure failure) {
    return switch (failure.kind) {
      FollowFailureKind.network => messages.errorsRpcUnavailable,
      FollowFailureKind.sessionExpired => messages.errorsRpcUnauthenticated,
      FollowFailureKind.rateLimited => messages.errorsRpcRateLimited,
      FollowFailureKind.gone ||
      FollowFailureKind.unexpected => messages.followsFailed,
    };
  }
}

/// One followed target and what the catalog calls it.
class _FollowedTarget {
  const _FollowedTarget({
    required this.follow,
    required this.name,
    this.nameLocale,
  });

  final MyFollow follow;

  /// The series title or author name, and the public id when the catalog
  /// could not be asked.
  final String name;

  /// The language a series title was served in, `null` for anything else.
  final Locale? nameLocale;
}

class _FollowRow extends StatelessWidget {
  const _FollowRow({required this.target});

  final _FollowedTarget target;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final follow = target.follow;
    final isSeries = follow.kind == FollowTargetKind.series;
    final details = <String>[
      isSeries ? messages.followsKindSeries : messages.followsKindCreator,
      if (follow.followedAt case final followedAt?)
        messages.followsFollowedAt(date: messages.formatDateTime(followedAt)),
    ];
    return ListTile(
      key: ValueKey('follow-row-${follow.targetId}'),
      title: AutospacedText(target.name, locale: target.nameLocale),
      subtitle: AutospacedText(messages.formatDetails(details)),
      trailing: FollowControl(
        kind: follow.kind,
        targetId: follow.targetInternalId,
        targetName: target.name,
        // Every row of this list is followed, so the control has its state
        // without asking for it once per row.
        following: true,
      ),
      onTap: () => context.pushInTab(
        isSeries
            ? AppRoutes.seriesDetailPath(follow.targetId)
            : AppRoutes.creatorDetailPath(follow.targetId),
      ),
    );
  }
}
