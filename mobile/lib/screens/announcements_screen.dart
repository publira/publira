import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/announcement_board.dart';
import 'package:publira/announcements/announcement_failure.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/announcement.dart';
import 'package:publira/models/read_marks.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/announcement_screen.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// The tenant's announcements, newest first, each in the app's language
/// where it was written in it.
///
/// It is the screen at `/announcements`, read from the announcement RPCs of
/// `AuthService`: the same list the site shows at its own `/announcements`.
///
/// A visitor reads every announcement addressed to everyone. What a session
/// adds is read state, the unread marks and the controls that set them, and
/// the announcements with conditions delivered to that reader, among the
/// others by when they went out.
class AnnouncementsScreen extends StatefulWidget {
  const AnnouncementsScreen({super.key});

  @override
  State<AnnouncementsScreen> createState() => _AnnouncementsScreenState();
}

class _AnnouncementsScreenState extends State<AnnouncementsScreen> {
  late final _pager = CatalogPager<Announcement, Null, AnnouncementFailure>(
    _readPage,
  );

  /// What this reader marked read here, laid over every row.
  final _marks = ReadMarks<Announcement>();

  var _markingAll = false;
  var _accessToken = '';
  var _locale = '';
  var _started = false;

  /// Reads the list again whenever the reader or the locale changes: read
  /// state and the announcements delivered to one reader belong to whoever
  /// holds the session, and the text to the language it is asked for in.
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
    _marks.clear();
    _markingAll = false;
    _pager.restart();
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  Future<void> _refresh() {
    setState(() => _markingAll = false);
    return _pager.refresh();
  }

  Future<CatalogPageRead<Announcement, Null>?> _readPage(String token) async {
    final board = AnnouncementScope.maybeOf(context);
    if (board == null) {
      return null;
    }
    final page = await board.list(token: token, locale: _locale);
    return CatalogPageRead(
      items: page.announcements,
      nextToken: page.nextToken,
    );
  }

  /// Marks [announcement] read on the API, and on the row once it has been.
  ///
  /// The answer is dropped when another reader holds the session by then:
  /// it was about the rows of the reader who asked.
  Future<void> _markRead(Announcement announcement) async {
    final board = AnnouncementScope.maybeOf(context);
    if (board == null) {
      return;
    }
    final auth = AuthScope.of(context);
    final accessToken = _accessToken;
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await board.markRead(announcement.id);
    } on AnnouncementFailure catch (failure) {
      if (auth.accessToken != accessToken) {
        return;
      }
      messenger.showSnackBar(
        SnackBar(
          content: AutospacedText(
            announcementFailureCopy(
              messages,
              failure,
              messages.announcementsMarkReadFailed,
            ),
          ),
        ),
      );
      return;
    }
    if (!mounted || accessToken != _accessToken) {
      return;
    }
    setState(() => _marks.markOne(announcement.id));
  }

  Future<void> _markAllRead() async {
    final board = AnnouncementScope.maybeOf(context);
    if (board == null) {
      return;
    }
    final accessToken = _accessToken;
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    setState(() {
      _markingAll = true;
    });
    AnnouncementFailure? failure;
    try {
      await board.markAllRead();
    } on AnnouncementFailure catch (error) {
      failure = error;
    }
    // Another reader's rows were read since, and the session change has
    // already put the button back.
    if (!mounted || accessToken != _accessToken) {
      return;
    }
    setState(() {
      _markingAll = false;
      if (failure == null) {
        _marks.markAll(_pager.items ?? const []);
      }
    });
    // A page asked for before the mark landed holds rows it does not cover,
    // unread as they were, so that page is asked for again.
    if (failure == null) {
      _pager.askAgain();
    }
    if (failure != null) {
      messenger.showSnackBar(
        SnackBar(
          content: AutospacedText(
            announcementFailureCopy(
              messages,
              failure,
              messages.announcementsMarkAllReadFailed,
            ),
          ),
        ),
      );
    }
  }

  /// Opens [announcement], and marks it read on the way for a signed-in
  /// reader: the row is what they asked for, and a mark that fails says so
  /// over whatever screen they are on.
  void _open(Announcement announcement) {
    if (_accessToken.isNotEmpty && !announcement.isRead) {
      unawaited(_markRead(announcement));
    }
    unawaited(context.pushInTab(AppRoutes.announcementPath(announcement.id)));
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) => _screen(messages, signedIn),
    );
  }

  Widget _screen(AppMessages messages, bool signedIn) {
    final announcements = _pager.items;
    // Only the rows read so far are counted: the API offers no total, the
    // same reason the site counts the page on screen.
    final unread =
        announcements?.where((row) => !_marks.over(row).isRead).length ?? 0;
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(messages.announcementsTitle),
        actions: [
          if (signedIn)
            AutospacedTooltip(
              message: messages.announcementsMarkAllRead,
              child: IconButton(
                key: const ValueKey('announcements-mark-all-read'),
                icon: const Icon(Icons.done_all),
                // Offered while any row is loaded rather than only while one on
                // screen is unread: an unread announcement can still be further
                // down than the rows read so far.
                onPressed: (announcements?.isNotEmpty ?? false) && !_markingAll
                    ? () => unawaited(_markAllRead())
                    : null,
              ),
            ),
        ],
      ),
      body: SafeArea(child: _body(messages, signedIn, unread)),
    );
  }

  Widget _body(AppMessages messages, bool signedIn, int unread) {
    if (AnnouncementScope.maybeOf(context) == null) {
      return const SizedBox.shrink();
    }
    return PagedList(
      pager: _pager,
      sectionKey: 'announcements',
      listKey: const ValueKey('announcements-list'),
      emptyMessage: messages.announcementsEmpty,
      failureCopy: (failure) => announcementFailureCopy(
        messages,
        failure,
        messages.announcementsFailed,
      ),
      readable: true,
      onRefresh: _refresh,
      header: signedIn
          ? Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: AutospacedText(
                messages.announcementsUnreadShown(
                  count: messages.formatInteger(unread),
                ),
                key: const ValueKey('announcements-unread-count'),
                style: Theme.of(context).textTheme.labelLarge,
              ),
            )
          : null,
      itemBuilder: (row) {
        final announcement = _marks.over(row);
        return _AnnouncementRow(
          announcement: announcement,
          showReadState: signedIn,
          onOpen: () => _open(announcement),
          onMarkRead: () => unawaited(_markRead(announcement)),
        );
      },
    );
  }
}

class _AnnouncementRow extends StatelessWidget {
  const _AnnouncementRow({
    required this.announcement,
    required this.showReadState,
    required this.onOpen,
    required this.onMarkRead,
  });

  final Announcement announcement;

  /// Whether the reader holds a session, which is what read state needs.
  final bool showReadState;
  final VoidCallback onOpen;
  final VoidCallback onMarkRead;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    final unread = showReadState && !announcement.isRead;
    final createdAt = announcement.createdAt;
    final textLocale = announcement.textLocale;
    final fallbackLanguage = announcement.fallbackLanguage(
      Localizations.localeOf(context),
    );
    return ListTile(
      key: ValueKey('announcement-row-${announcement.id}'),
      // A visitor has no read state, so their rows carry no gutter for one.
      leading: !showReadState
          ? null
          : SizedBox(
              width: 12,
              child: unread
                  ? Center(
                      child: Semantics(
                        label: messages.announcementsUnread,
                        child: Badge(
                          key: ValueKey(
                            'announcement-unread-${announcement.id}',
                          ),
                          smallSize: 10,
                          backgroundColor: theme.colorScheme.primary,
                        ),
                      ),
                    )
                  : null,
            ),
      minLeadingWidth: 12,
      title: AutospacedText(
        announcement.title,
        locale: textLocale,
        style: unread ? const TextStyle(fontWeight: FontWeight.bold) : null,
      ),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (fallbackLanguage != null)
            AutospacedText(
              messages.announcementsFallbackNotice(language: fallbackLanguage),
              key: ValueKey('announcement-fallback-notice-${announcement.id}'),
            ),
          AutospacedText(
            announcement.body,
            locale: textLocale,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          if (createdAt != null)
            AutospacedText(messages.formatDateTime(createdAt)),
        ],
      ),
      isThreeLine: createdAt != null || fallbackLanguage != null,
      trailing: unread
          ? AutospacedTooltip(
              message: messages.announcementsMarkRead,
              child: IconButton(
                key: ValueKey('announcement-mark-read-${announcement.id}'),
                icon: const Icon(Icons.mark_email_read_outlined),
                onPressed: onMarkRead,
              ),
            )
          : null,
      onTap: onOpen,
    );
  }
}
