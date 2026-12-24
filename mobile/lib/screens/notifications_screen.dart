import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/inbox_notification.dart';
import 'package:publira/models/read_marks.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/notifications/notification_copy.dart';
import 'package:publira/notifications/notification_failure.dart';
import 'package:publira/notifications/notification_inbox.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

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
  late final _pager =
      CatalogPager<InboxNotification, Null, NotificationFailure>(_readPage);

  /// What this reader marked read here, laid over every row.
  final _marks = ReadMarks<InboxNotification>();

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
    _markingAll = false;
    if (accessToken.isEmpty) {
      _pager.clear();
      return;
    }
    _pager.restart();
    _readBadge();
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  Future<void> _refresh() {
    setState(() => _markingAll = false);
    final refreshed = _pager.refresh();
    _readBadge();
    return refreshed;
  }

  /// Reads the badge with the list, so the two agree once it is on screen.
  void _readBadge() => unawaited(NotificationScope.maybeOf(context)?.refresh());

  Future<CatalogPageRead<InboxNotification, Null>?> _readPage(
    String token,
  ) async {
    final inbox = NotificationScope.maybeOf(context);
    if (inbox == null) {
      return null;
    }
    final page = await inbox.list(token: token);
    return CatalogPageRead(
      items: page.notifications,
      nextToken: page.nextToken,
    );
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
    setState(() => _marks.markOne(notification.id));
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
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) => _screen(context, messages),
    );
  }

  Widget _screen(BuildContext context, AppMessages messages) {
    final inbox = NotificationScope.maybeOf(context);
    final hasUnread =
        (inbox?.unreadCount ?? 0) > 0 ||
        (_pager.items?.any((row) => !_marks.over(row).isRead) ?? false);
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
    // The inbox is the tab's root, so the way back from signing in lands on
    // it.
    return PagedList(
      pager: _pager,
      sectionKey: 'notifications',
      listKey: const ValueKey('notifications-list'),
      emptyMessage: messages.notificationsEmpty,
      failureCopy: (failure) =>
          _failureCopy(messages, failure, messages.notificationsFailed),
      readable: true,
      signInPrompt: messages.notificationsSignInPrompt,
      onRefresh: _refresh,
      itemBuilder: (row) {
        final notification = _marks.over(row);
        return _NotificationRow(
          notification: notification,
          onOpen: () => _open(notification),
          onMarkRead: () => unawaited(_markRead(notification)),
        );
      },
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
