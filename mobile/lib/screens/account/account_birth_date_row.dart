import 'dart:async';
import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/reader_age.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/contact/contact_repository.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The birth date the account carries, which is written once: a stored date
/// is shown back, and the way to give one appears only where the tenant checks
/// ages and the reader has given none.
class AccountBirthDateRow extends StatefulWidget {
  const AccountBirthDateRow({super.key});

  @override
  State<AccountBirthDateRow> createState() => _AccountBirthDateRowState();
}

class _AccountBirthDateRowState extends State<AccountBirthDateRow> {
  late Future<ReaderAge> _future;
  var _started = false;
  var _saving = false;
  String? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    _future = AuthScope.of(context).readReaderAge();
  }

  void _reload() {
    setState(() {
      _future = AuthScope.of(context).readReaderAge();
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return OneOffReadBuilder<ReaderAge>(
      future: _future,
      builder: (context, read) {
        switch (read) {
          case OneOffReadLoading():
            return _section(
              ListTile(
                key: const ValueKey('account-birth-date-loading'),
                title: AutospacedText(messages.accountBirthDate),
                trailing: const SizedBox.square(
                  dimension: 24,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              ),
            );
          case OneOffReadNotFound() || OneOffReadFailed():
            return _section(
              ListTile(
                key: const ValueKey('account-birth-date-error'),
                title: AutospacedText(messages.accountBirthDate),
                subtitle: AutospacedText(messages.accountBirthDateLoadFailed),
                trailing: TextButton(
                  onPressed: _reload,
                  child: AutospacedText(messages.commonRetry),
                ),
              ),
            );
          case OneOffReadLoaded(value: final age):
            final stored = parseBirthDate(age.birthDate);
            if (stored != null) {
              // The copy asks a reader with a wrong date to get in touch, so
              // the row leads to where they can.
              final canContact = ContactScope.maybeOf(context) != null;
              return _section(
                ListTile(
                  key: const ValueKey('account-birth-date'),
                  title: AutospacedText(messages.accountBirthDate),
                  subtitle: AutospacedText(
                    '${messages.formatCalendarDate(stored)}\n'
                    '${messages.accountBirthDateSetHelp}',
                  ),
                  isThreeLine: true,
                  trailing: canContact ? const Icon(Icons.chevron_right) : null,
                  onTap: canContact
                      ? () => context.pushInTab(AppRoutes.accountContact)
                      : null,
                ),
              );
            }
            if (age.verification == AgeVerification.none) {
              return const SizedBox.shrink();
            }
            return _section(
              ListTile(
                key: const ValueKey('account-birth-date-add'),
                title: AutospacedText(messages.accountBirthDate),
                subtitle: AutospacedText(messages.accountBirthDateHelp),
                trailing: _saving
                    ? const SizedBox.square(
                        dimension: 24,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.chevron_right),
                onTap: _saving ? null : () => unawaited(_record(age)),
              ),
              failure: _failure,
            );
        }
      },
    );
  }

  Widget _section(Widget row, {String? failure}) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        row,
        if (failure != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: AutospacedText(
              failure,
              key: const ValueKey('account-birth-date-failure'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        const Divider(height: 1),
      ],
    );
  }

  /// Asks for the date, then for a second look at it, because the account
  /// keeps whatever is saved here for good.
  Future<void> _record(ReaderAge age) async {
    final messages = AppMessages.of(context);
    final now = clock.now();
    final picked = await showDatePicker(
      context: context,
      initialEntryMode: DatePickerEntryMode.input,
      initialDatePickerMode: DatePickerMode.year,
      firstDate: DateTime(now.year - 130),
      lastDate: now,
      helpText: messages.accountBirthDate,
    );
    if (picked == null || !mounted) {
      return;
    }
    final birthDate = DateTime.utc(picked.year, picked.month, picked.day);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        key: const ValueKey('account-birth-date-confirm'),
        title: AutospacedText(
          messages.accountBirthDateConfirmTitle(
            date: messages.formatCalendarDate(birthDate),
          ),
        ),
        content: AutospacedText(messages.accountBirthDateConfirmDescription),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: AutospacedText(messages.commonCancel),
          ),
          FilledButton(
            key: const ValueKey('account-birth-date-save'),
            onPressed: () => Navigator.of(context).pop(true),
            child: AutospacedText(messages.accountBirthDateSave),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) {
      return;
    }
    setState(() {
      _saving = true;
      _failure = null;
    });
    final auth = AuthScope.of(context);
    try {
      final stored = await auth.recordBirthDate(birthDate);
      if (!mounted) {
        return;
      }
      setState(() {
        _saving = false;
        _future = Future.value(
          ReaderAge(
            birthDate: stored,
            timeZone: age.timeZone,
            verification: age.verification,
          ),
        );
      });
    } on AuthFailure catch (failure) {
      if (!mounted) {
        return;
      }
      if (failure.kind == AuthFailureKind.birthDateAlreadySet) {
        // Another device got there first; what the account holds is the answer.
        _saving = false;
        _reload();
        return;
      }
      setState(() {
        _saving = false;
        _failure = switch (failure.kind) {
          AuthFailureKind.birthDateInvalid =>
            messages.accountErrorsBirthDateInvalid,
          _ => authFailureCopy(
            messages,
            failure.kind,
            messages.accountBirthDateSaveFailed,
          ),
        };
      });
    }
  }
}
