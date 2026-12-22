import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/inbox_notification.dart';
import 'package:publira/models/read_marks.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/notifications/notification_copy.dart';
import 'package:publira/notifications/notification_failure.dart';
import 'package:publira/notifications/notification_inbox.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// How many rows before the end of the list the page under it is asked for,
/// the same read-ahead the other paged lists use.
const _readAheadRows = 5;

/// The signed-in reader's notifications, newest first.
///
/// This is the record of what the reader was told, whether or not a push ever
/// reached the device: a row is read here, marked read here, and opens what it
/// is about. It is the screen at `/notifications`, read from
/// `NotificationService` and online only: nothing of it is written to the
/// device.
///
/// The next page is asked for as the reader nears the end of the rows already
/// there. Opening an unread row marks it read on the way, each unread row
/// carries its own mark, and the app bar marks every notification read.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  /// Every page read so far as one list, and `null` while the first is still
  /// in flight.
  List<InboxNotification>? _notifications;

  /// What the API calls the page under [_notifications]. Empty at the end of
  /// the list, which is what takes the footer away.
  var _nextToken = '';

  /// The first page's failure, which is the whole screen, and a later page's,
  /// which is the footer under the rows already on screen.
  NotificationFailure? _failure;
  NotificationFailure? _moreFailure;

  /// Whether a page is in flight. The screen is not built from it, so it is
  /// set without [setState], which is what lets the list ask for a page while
  /// it builds.
  var _reading = false;

  /// The token of the page in flight, so a page asked for before a mark-all
  /// landed can be asked for again.
  var _readingToken = '';

  /// What this reader marked read here, laid over every page that arrives.
  final _marks = ReadMarks<InboxNotification>();

  /// Counts the reads this screen has started, so an answer meant for the
  /// reader before this one cannot land on the list.
  var _reads = 0;

  /// Completes the pull to refresh once the first page is back.
  Completer<void>? _refreshing;

  var _markingAll = false;
  var _accessToken = '';
  var _started = false;

  /// Reads the list again whenever the reader changes: the inbox belongs to
  /// whoever holds the session.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final accessToken = AuthScope.of(context).accessToken;
    if (_started && accessToken == _accessToken) {
      return;
    }
    _started = true;
    _accessToken = accessToken;
    _marks.clear();
    _readFirstPage();
  }

  @override
  void dispose() {
    _refreshing?.complete();
    super.dispose();
  }

  void _readFirstPage() {
    setState(() {
      _markingAll = false;
      _notifications = null;
      _nextToken = '';
      _failure = null;
      _moreFailure = null;
      _reading = _accessToken.isNotEmpty;
      _readingToken = '';
    });
    _reads++;
    if (_accessToken.isEmpty) {
      return;
    }
    unawaited(_read(_reads, ''));
    // The badge is read with the list, so the two agree once it is on screen.
    unawaited(NotificationScope.maybeOf(context)?.refresh());
  }

  Future<void> _refresh() {
    final pending = Completer<void>();
    _refreshing?.complete();
    _refreshing = pending;
    _readFirstPage();
    return pending.future;
  }

  /// Asks for the page under the last one, unless it is already on its way,
  /// the list ended, or the last attempt at it failed and is waiting on the
  /// footer's retry.
  void _readMore() {
    if (_reading || _nextToken.isEmpty || _moreFailure != null) {
      return;
    }
    _reading = true;
    _readingToken = _nextToken;
    unawaited(_read(++_reads, _nextToken));
  }

  Future<void> _read(int read, String token) async {
    final inbox = NotificationScope.maybeOf(context);
    if (inbox == null) {
      return;
    }
    final isFirstPage = token.isEmpty;
    InboxNotificationPage? page;
    NotificationFailure? failure;
    try {
      page = await inbox.list(token: token);
    } on NotificationFailure catch (error) {
      failure = error;
    }
    if (!mounted || read != _reads) {
      return;
    }
    if (isFirstPage) {
      _refreshing?.complete();
      _refreshing = null;
    }
    setState(() {
      _reading = false;
      if (page == null) {
        if (isFirstPage) {
          _failure = failure;
        } else {
          _moreFailure = failure;
        }
        return;
      }
      _notifications = [
        if (!isFirstPage) ...?_notifications,
        ..._marks.over(page.notifications),
      ];
      _nextToken = page.nextToken;
    });
  }

  /// Marks [notification] read on the API, and on the row once it has been.
  ///
  /// The answer is dropped when another reader holds the session by then:
  /// it was about the rows of the reader who asked.
  Future<void> _markRead(InboxNotification notification) async {
    final inbox = NotificationScope.maybeOf(context);
    if (inbox == null) {
      return;
    }
    final auth = AuthScope.of(context);
    final accessToken = _accessToken;
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await inbox.markRead(notification.id);
    } on NotificationFailure catch (failure) {
      if (auth.accessToken != accessToken) {
        return;
      }
      messenger.showSnackBar(
        SnackBar(
          content: AutospacedText(
            _failureCopy(
              messages,
              failure,
              messages.notificationsMarkReadFailed,
            ),
          ),
        ),
      );
      return;
    }
    if (!mounted || accessToken != _accessToken) {
      return;
    }
    setState(() {
      _notifications = _marks.markOne(_notifications, notification.id);
    });
  }

  Future<void> _markAllRead() async {
    final inbox = NotificationScope.maybeOf(context);
    if (inbox == null) {
      return;
    }
    final accessToken = _accessToken;
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    setState(() {
      _markingAll = true;
    });
    NotificationFailure? failure;
    try {
      await inbox.markAllRead();
    } on NotificationFailure catch (error) {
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
        _notifications = _marks.markAll(_notifications);
      }
    });
    // A page asked for before the mark landed holds rows it does not cover,
    // unread as they were, so that page is asked for again.
    if (failure == null && _reading) {
      unawaited(_read(++_reads, _readingToken));
    }
    if (failure != null) {
      messenger.showSnackBar(
        SnackBar(
          content: AutospacedText(
            _failureCopy(
              messages,
              failure,
              messages.notificationsMarkAllReadFailed,
            ),
          ),
        ),
      );
    }
  }

  /// Opens what [notification] is about, and marks it read on the way.
  ///
  /// The read mark does not hold the reader back: the row is what they asked
  /// for, and a mark that fails says so over whatever screen they are on. A
  /// notification naming nothing the app can open lands on the catalog.
  void _open(InboxNotification notification) {
    if (!notification.isRead) {
      unawaited(_markRead(notification));
    }
    final location = notificationLocation(notification);
    if (location == null) {
      context.go(AppRoutes.catalog);
      return;
    }
    context.openInTab(location);
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final inbox = NotificationScope.maybeOf(context);
    final hasUnread =
        (inbox?.unreadCount ?? 0) > 0 ||
        (_notifications?.any((row) => !row.isRead) ?? false);
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(messages.notificationsTitle),
        actions: [
          if (inbox != null && AuthScope.of(context).isSignedIn)
            AutospacedTooltip(
              message: messages.notificationsMarkAllRead,
              child: IconButton(
                key: const ValueKey('notifications-mark-all-read'),
                icon: const Icon(Icons.done_all),
                onPressed: hasUnread && !_markingAll
                    ? () => unawaited(_markAllRead())
                    : null,
              ),
            ),
        ],
      ),
      body: SafeArea(child: _body(messages, inbox)),
    );
  }

  Widget _body(AppMessages messages, NotificationInbox? inbox) {
    if (inbox == null) {
      return const SizedBox.shrink();
    }
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('notifications-signed-out'),
        message: messages.notificationsSignInPrompt,
        actionKey: const ValueKey('notifications-sign-in'),
        actionLabel: messages.commonSignIn,
        // The inbox is the tab's root, so the way back from signing in lands
        // on it.
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    final failure = _failure;
    if (failure != null) {
      return CatalogMessage(
        key: const ValueKey('notifications-error'),
        message: _failureCopy(messages, failure, messages.notificationsFailed),
        failure: failure,
        actionKey: const ValueKey('notifications-retry'),
        actionLabel: messages.commonRetry,
        onAction: _readFirstPage,
      );
    }
    final notifications = _notifications;
    if (notifications == null) {
      return const Padding(
        key: ValueKey('notifications-loading'),
        padding: EdgeInsets.all(24),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    final hasFooter = _nextToken.isNotEmpty || _moreFailure != null;
    return RefreshIndicator(
      onRefresh: _refresh,
      child: notifications.isEmpty && !hasFooter
          // Scrollable so the pull that reads the inbox again still starts.
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                CatalogMessage(
                  key: const ValueKey('notifications-empty'),
                  message: messages.notificationsEmpty,
                ),
              ],
            )
          : ReadableScrollPadding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              builder: (context, padding) => ListView.separated(
                key: const ValueKey('notifications-list'),
                physics: const AlwaysScrollableScrollPhysics(),
                padding: padding,
                itemCount: notifications.length + (hasFooter ? 1 : 0),
                separatorBuilder: (context, index) => const Divider(height: 1),
                itemBuilder: (context, index) {
                  if (index >= notifications.length - _readAheadRows) {
                    _readMore();
                  }
                  if (index == notifications.length) {
                    final moreFailure = _moreFailure;
                    return PageFooter(
                      sectionKey: 'notifications-more',
                      message: moreFailure == null
                          ? null
                          : _failureCopy(
                              messages,
                              moreFailure,
                              messages.notificationsFailed,
                            ),
                      failure: moreFailure,
                      onRetry: () {
                        setState(() {
                          _moreFailure = null;
                        });
                        _readMore();
                      },
                    );
                  }
                  final notification = notifications[index];
                  return _NotificationRow(
                    notification: notification,
                    onOpen: () => _open(notification),
                    onMarkRead: () => unawaited(_markRead(notification)),
                  );
                },
              ),
            ),
    );
  }

  String _failureCopy(
    AppMessages messages,
    NotificationFailure failure,
    String fallback,
  ) {
    return switch (failure.kind) {
      NotificationFailureKind.network => messages.errorsRpcUnavailable,
      NotificationFailureKind.sessionExpired =>
        messages.errorsRpcUnauthenticated,
      NotificationFailureKind.rateLimited => messages.errorsRpcRateLimited,
      NotificationFailureKind.unexpected => fallback,
    };
  }
}

class _NotificationRow extends StatelessWidget {
  const _NotificationRow({
    required this.notification,
    required this.onOpen,
    required this.onMarkRead,
  });

  final InboxNotification notification;
  final VoidCallback onOpen;
  final VoidCallback onMarkRead;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    final unread = !notification.isRead;
    final description = messages.notificationDescription(notification);
    final createdAt = notification.createdAt;
    return ListTile(
      key: ValueKey('notification-${notification.id}'),
      leading: SizedBox(
        width: 12,
        child: unread
            ? Center(
                child: Semantics(
                  label: messages.notificationsUnread,
                  child: Badge(
                    key: ValueKey('notification-unread-${notification.id}'),
                    smallSize: 10,
                    backgroundColor: theme.colorScheme.primary,
                  ),
                ),
              )
            : null,
      ),
      minLeadingWidth: 12,
      title: AutospacedText(
        messages.notificationTitle(notification),
        style: unread ? const TextStyle(fontWeight: FontWeight.bold) : null,
      ),
      subtitle: AutospacedText(
        createdAt == null
            ? description
            : '$description\n${messages.formatDateTime(createdAt)}',
      ),
      isThreeLine: createdAt != null,
      trailing: unread
          ? AutospacedTooltip(
              message: messages.notificationsMarkRead,
              child: IconButton(
                key: ValueKey('notification-mark-read-${notification.id}'),
                icon: const Icon(Icons.mark_email_read_outlined),
                onPressed: onMarkRead,
              ),
            )
          : null,
      onTap: onOpen,
    );
  }
}
