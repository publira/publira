import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/notification_settings.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/push/push_controller.dart';
import 'package:publira/push/push_scope.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Which notifications the account takes: a section per category with a
/// switch per channel the server delivers, and this device's own push switch.
/// The account holds the switches rather than the device, so the storefront's
/// notification settings read and write the same settings.
///
/// Each change is saved as soon as it is made, in one request however many
/// switches it moves.
///
/// Keyed by the reader, so another account signing in reads its own settings
/// rather than showing the last one's.
class AccountNotificationSettingsSection extends StatefulWidget {
  const AccountNotificationSettingsSection({super.key});

  @override
  State<AccountNotificationSettingsSection> createState() =>
      _AccountNotificationSettingsSectionState();
}

class _AccountNotificationSettingsSectionState
    extends State<AccountNotificationSettingsSection> {
  late Future<NotificationSettings> _future;
  var _started = false;

  /// The settings the switches show once they have been read, which a change
  /// the reader makes moves at once and a refused one moves back.
  NotificationSettings? _settings;
  var _saving = false;

  /// Why the last change failed, and the [NotificationCategory] or
  /// [NotificationChannel] it is worded under.
  ({Object at, String message})? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    _future = AuthScope.of(context).readNotificationSettings();
  }

  void _reload() {
    setState(() {
      _settings = null;
      _future = AuthScope.of(context).readNotificationSettings();
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return OneOffReadBuilder<NotificationSettings>(
      future: _future,
      builder: (context, read) {
        switch (read) {
          case OneOffReadLoading():
            return _section([
              ListTile(
                key: const ValueKey('account-notification-settings-loading'),
                title: AutospacedText(messages.accountNotificationPreferences),
                trailing: const SizedBox.square(
                  dimension: 24,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              ),
              const Divider(height: 1),
              // The device's own switch reads nothing from the account, so a
              // read still in flight does not hold back turning it off.
              const _NotificationSwitch(),
            ]);
          case OneOffReadNotFound() || OneOffReadFailed():
            return _section([
              ListTile(
                key: const ValueKey('account-notification-settings-error'),
                title: AutospacedText(messages.accountNotificationPreferences),
                subtitle: AutospacedText(
                  messages.accountNotificationSettingsLoadFailed,
                ),
                trailing: TextButton(
                  key: const ValueKey('account-notification-settings-retry'),
                  onPressed: _reload,
                  child: AutospacedText(messages.commonRetry),
                ),
              ),
              const Divider(height: 1),
              // Nor does a read that failed, which leaves the device's way out
              // of push notifications open while the API is unreachable.
              const _NotificationSwitch(),
            ]);
          case OneOffReadLoaded(:final value):
            final settings = _settings ?? value;
            return _section([
              ListTile(
                title: AutospacedText(messages.accountNotificationPreferences),
                subtitle: AutospacedText(
                  messages.accountNotificationPreferencesDescription,
                ),
              ),
              _channelRow(context, settings),
              ..._failureAt(NotificationChannel.values),
              const Divider(height: 1),
              for (final category in NotificationCategory.values) ...[
                ..._categorySection(context, settings, category),
                const Divider(height: 1),
              ],
              // Beside the Mobile app switches it feeds, which reach this
              // device only while it is on.
              const _NotificationSwitch(),
            ]);
        }
      },
    );
  }

  /// The heading of every channel, each of which turns that channel on or
  /// off in every section at once.
  Widget _channelRow(BuildContext context, NotificationSettings settings) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 0, 16, 8),
      child: Wrap(
        spacing: 4,
        children: [
          for (final channel in NotificationChannel.values)
            _GroupToggle(
              key: ValueKey(('account-notification-channel', channel.name)),
              label: _channelLabel(AppMessages.of(context), channel),
              value: settings.stateOf(cellsOfChannel(channel)),
              onPressed: _saving
                  ? null
                  : () => unawaited(
                      _change(
                        settings,
                        at: channel,
                        cells: settings.toggle(cellsOfChannel(channel)),
                      ),
                    ),
            ),
        ],
      ),
    );
  }

  /// The title of [category], which turns every switch of it on or off at
  /// once, above a switch per channel the server delivers it on.
  List<Widget> _categorySection(
    BuildContext context,
    NotificationSettings settings,
    NotificationCategory category,
  ) {
    final messages = AppMessages.of(context);
    final cells = cellsOfCategory(category);
    return [
      CheckboxListTile(
        key: ValueKey(('account-notification-category', category.name)),
        tristate: true,
        title: AutospacedText(
          _categoryLabel(messages, category),
          style: Theme.of(context).textTheme.titleMedium,
        ),
        value: settings.stateOf(cells),
        onChanged: _saving
            ? null
            : (_) => unawaited(
                _change(settings, at: category, cells: settings.toggle(cells)),
              ),
      ),
      for (final cell in cells)
        SwitchListTile(
          key: ValueKey(('account-notification', category.name, cell.$2.name)),
          contentPadding: const EdgeInsetsDirectional.only(start: 32, end: 24),
          title: AutospacedText(_channelLabel(messages, cell.$2)),
          value: settings.isEnabled(cell),
          onChanged: _saving
              ? null
              : (value) => unawaited(
                  _change(settings, at: category, cells: {cell: value}),
                ),
        ),
      ..._failureAt([category]),
    ];
  }

  /// The failure of the last change, when it is worded under one of [at].
  List<Widget> _failureAt(List<Object> at) {
    final failure = _failure;
    if (failure == null || !at.contains(failure.at)) {
      return const [];
    }
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: AutospacedText(
          failure.message,
          key: const ValueKey('account-notification-preferences-failure'),
          style: TextStyle(color: Theme.of(context).colorScheme.error),
        ),
      ),
    ];
  }

  Widget _section(List<Widget> children) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    );
  }

  /// Writes [cells] over [settings] at once, and saves them.
  Future<void> _change(
    NotificationSettings settings, {
    required Object at,
    required Map<NotificationCell, bool> cells,
  }) async {
    final messages = AppMessages.of(context);
    final auth = AuthScope.of(context);
    final next = settings.copyWith(cells: cells);
    setState(() {
      _settings = next;
      _saving = true;
      _failure = null;
    });
    try {
      final stored = await auth.updateNotificationSettings(
        current: settings,
        cells: cells,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _settings = stored;
        _saving = false;
      });
    } on AuthFailure catch (failure) {
      if (!mounted) {
        return;
      }
      // The switches go back to what the account still holds, so trying
      // again is the same tap as the first one.
      setState(() {
        _settings = settings;
        _saving = false;
        _failure = (
          at: at,
          message: authFailureCopy(
            messages,
            failure.kind,
            messages.accountNotificationPreferencesUpdateFailed,
          ),
        );
      });
    }
  }
}

String _categoryLabel(AppMessages messages, NotificationCategory category) =>
    switch (category) {
      NotificationCategory.followedEpisodes =>
        messages.accountNotificationCategoryFollowedEpisodes,
      NotificationCategory.followedCreators =>
        messages.accountNotificationCategoryFollowedCreators,
      NotificationCategory.comments =>
        messages.accountNotificationCategoryComments,
      NotificationCategory.announcements =>
        messages.accountNotificationCategoryAnnouncements,
    };

String _channelLabel(AppMessages messages, NotificationChannel channel) =>
    switch (channel) {
      NotificationChannel.inbox => messages.accountNotificationChannelInbox,
      NotificationChannel.webPush => messages.accountNotificationChannelWebPush,
      NotificationChannel.mobilePush =>
        messages.accountNotificationChannelMobilePush,
      NotificationChannel.email => messages.accountNotificationChannelEmail,
    };

/// A tristate checkbox and its [label], which turns a group of switches on,
/// or off again when [value] says they are all on already.
class _GroupToggle extends StatelessWidget {
  const _GroupToggle({
    super.key,
    required this.label,
    required this.value,
    required this.onPressed,
  });

  final String label;

  /// `true` when every switch of the group is on, `false` when every one is
  /// off, and `null` when they are mixed.
  final bool? value;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final onPressed = this.onPressed;
    return MergeSemantics(
      child: InkWell(
        onTap: onPressed,
        borderRadius: BorderRadius.circular(4),
        child: Padding(
          padding: const EdgeInsetsDirectional.only(end: 12),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Checkbox(
                tristate: true,
                value: value,
                onChanged: onPressed == null ? null : (_) => onPressed(),
              ),
              Flexible(child: AutospacedText(label)),
            ],
          ),
        ),
      ),
    );
  }
}

/// Whether this device receives push notifications at all, and the only place
/// the OS is ever asked for permission. Which kinds of notification are pushed
/// to it is the Mobile app channel of the notification preferences.
///
/// A build carrying no Firebase project has nothing to offer, so the row is
/// left out rather than shown as a switch that cannot move.
class _NotificationSwitch extends StatelessWidget {
  const _NotificationSwitch();

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final push = PushScope.maybeOf(context);
    if (push == null || !push.supported) {
      return const SizedBox.shrink();
    }
    final failure = switch (push.failure) {
      PushFailure.denied => messages.accountErrorsNotificationsDenied,
      PushFailure.unavailable => messages.accountNotificationsUnavailable,
      null => null,
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwitchListTile(
          key: const ValueKey('account-notifications'),
          title: AutospacedText(messages.accountNotifications),
          subtitle: AutospacedText(messages.accountNotificationsDescription),
          value: push.enabled,
          onChanged: push.updating
              ? null
              : (value) => unawaited(push.setEnabled(value)),
        ),
        if (failure != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: AutospacedText(
              failure,
              key: const ValueKey('account-notifications-failure'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        const Divider(height: 1),
      ],
    );
  }
}
