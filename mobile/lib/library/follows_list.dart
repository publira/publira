import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/follow/follow_control.dart';
import 'package:publira/follow/follow_failure.dart';
import 'package:publira/follow/follow_repository.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/follow.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The series and authors the reader follows, newest follow first, as the
/// library shows them.
///
/// It is read from `ListMyFollows` one cursor page at a time, the next asked
/// for as the reader nears the end of the rows already there, and a guest is
/// offered the way to sign in instead.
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
  late final _pager = CatalogPager<MyFollow, Null, FollowFailure>(_readPage);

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

  Future<CatalogPageRead<MyFollow, Null>?> _readPage(String token) async {
    final follows = FollowScope.maybeOf(context);
    if (follows == null) {
      return null;
    }
    final page = await follows.listMyFollows(locale: _locale, token: token);
    return CatalogPageRead(items: page.follows, nextToken: page.nextToken);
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
      itemBuilder: (follow) => _FollowRow(follow: follow),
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

class _FollowRow extends StatelessWidget {
  const _FollowRow({required this.follow});

  final MyFollow follow;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    // A server that predates the name leaves it empty, and the row still has to
    // say what its control unfollows.
    final name = follow.name.isEmpty ? follow.targetId : follow.name;
    final isSeries = follow.kind == FollowTargetKind.series;
    final details = <String>[
      isSeries ? messages.followsKindSeries : messages.followsKindCreator,
      if (follow.followedAt case final followedAt?)
        messages.followsFollowedAt(date: messages.formatDateTime(followedAt)),
    ];
    return ListTile(
      key: ValueKey('follow-row-${follow.targetId}'),
      title: AutospacedText(name, locale: follow.nameTextLocale),
      subtitle: AutospacedText(messages.formatDetails(details)),
      trailing: FollowControl(
        kind: follow.kind,
        targetId: follow.targetInternalId,
        targetName: name,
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
