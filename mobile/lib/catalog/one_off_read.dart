import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/l10n/gen/app_messages.dart';

/// Where a read a screen or a section makes once, as it opens, stands.
///
/// The state holds the read as a `Future<T?>`, replaces it to read again, and
/// draws it through a [OneOffReadBuilder]. A list read page by page is a
/// `CatalogPager` instead.
sealed class OneOffRead<T extends Object> {
  const OneOffRead();
}

/// The answer is still on its way.
final class OneOffReadLoading<T extends Object> extends OneOffRead<T> {
  const OneOffReadLoading();
}

/// The read completed with `null`: what it asked for does not exist.
final class OneOffReadNotFound<T extends Object> extends OneOffRead<T> {
  const OneOffReadNotFound();
}

/// The read threw [failure]: what its repository fails with, or an exception
/// nothing expected, which is drawn as a failure too rather than left loading.
final class OneOffReadFailed<T extends Object> extends OneOffRead<T> {
  const OneOffReadFailed(this.failure);

  final Object failure;
}

/// The read answered with [value].
final class OneOffReadLoaded<T extends Object> extends OneOffRead<T> {
  const OneOffReadLoaded(this.value);

  final T value;
}

/// Builds from where [future] stands. Once [future] is replaced, the answer to
/// the one before it is dropped.
class OneOffReadBuilder<T extends Object> extends StatelessWidget {
  const OneOffReadBuilder({
    super.key,
    required this.future,
    required this.builder,
    this.keepsValue = false,
  });

  /// `null` while nothing has been asked for, which builds as loading.
  final Future<T?>? future;

  final Widget Function(BuildContext context, OneOffRead<T> read) builder;

  /// Whether the value already read stays loaded while a [future] that
  /// replaced its own is in flight, rather than giving way to the loading
  /// state.
  final bool keepsValue;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<T?>(
      future: future,
      builder: (context, snapshot) => builder(context, _read(snapshot)),
    );
  }

  OneOffRead<T> _read(AsyncSnapshot<T?> snapshot) {
    final value = snapshot.data;
    if (snapshot.connectionState != ConnectionState.done) {
      return keepsValue && value != null
          ? OneOffReadLoaded(value)
          : const OneOffReadLoading();
    }
    if (snapshot.error case final failure?) {
      return OneOffReadFailed(failure);
    }
    return value == null ? const OneOffReadNotFound() : OneOffReadLoaded(value);
  }
}

/// Draws [read] where a screen's contents go: a spinner, [notFound], what went
/// wrong with the offer to ask again, or what [builder] makes of the value.
class OneOffReadBody<T extends Object> extends StatelessWidget {
  const OneOffReadBody({
    super.key,
    required this.read,
    required this.sectionKey,
    required this.failureCopy,
    required this.onRetry,
    required this.builder,
    this.notFound = const SizedBox.shrink(),
    this.retryKey,
    this.color,
    this.retryStyle,
  });

  final OneOffRead<T> read;

  /// Names the states on screen: the spinner is `<sectionKey>-loading`, and
  /// the failure is `<sectionKey>-error`.
  final String sectionKey;

  /// What the screen says about the failure the read ended with.
  final String Function(Object failure) failureCopy;

  final VoidCallback onRetry;

  final Widget Function(BuildContext context, T value) builder;

  /// What stands for a read that completed with `null`. A read that never does
  /// leaves it out.
  final Widget notFound;

  /// Names the retry on screen.
  final ValueKey<String>? retryKey;

  /// The colour of the spinner and of the failure where the theme's own does
  /// not read on what is behind them, with [retryStyle] for the retry.
  final Color? color;

  final ButtonStyle? retryStyle;

  @override
  Widget build(BuildContext context) {
    return switch (read) {
      OneOffReadLoading() => Center(
        key: ValueKey('$sectionKey-loading'),
        child: CircularProgressIndicator(color: color),
      ),
      OneOffReadNotFound() => notFound,
      OneOffReadFailed(:final failure) => CatalogMessage(
        key: ValueKey('$sectionKey-error'),
        message: failureCopy(failure),
        color: color,
        actionKey: retryKey,
        actionStyle: retryStyle,
        actionLabel: AppMessages.of(context).commonRetry,
        onAction: onRetry,
        failure: failure,
      ),
      OneOffReadLoaded(:final value) => builder(context, value),
    };
  }
}
