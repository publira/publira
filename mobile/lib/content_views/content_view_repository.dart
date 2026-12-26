/// @docImport 'package:publira/api/connect_exception.dart';
library;

import 'package:flutter/widgets.dart';

/// The two kinds of page the storefront counts a view of.
enum ContentViewKind { series, episode }

/// Where the app reports that a reader opened a series or an episode, which
/// the tenant's rankings and content statistics are built from.
///
/// Opening a series screen or an episode records one view, so a reader of the
/// app counts toward them as a reader of the site does.
abstract class ContentViewRepository {
  /// Records one view of the [kind] whose internal id is [targetId].
  ///
  /// Throws the [ConnectException] of the call rather than a failure type of
  /// its own, because no screen tells one refusal from another: a view that
  /// could not be recorded is lost.
  Future<void> record(ContentViewKind kind, String targetId);
}

/// Looks up the [ContentViewRepository] installed by [ContentViewScope].
///
/// It is absent in a widget test that builds the app without one, so
/// [maybeOf] answers `null` rather than asserting: no view is then recorded.
class ContentViewScope extends InheritedWidget {
  const ContentViewScope({super.key, this.repository, required super.child});

  final ContentViewRepository? repository;

  static ContentViewRepository? maybeOf(BuildContext context) {
    final scope = context
        .dependOnInheritedWidgetOfExactType<ContentViewScope>();
    return scope?.repository;
  }

  @override
  bool updateShouldNotify(ContentViewScope oldWidget) =>
      repository != oldWidget.repository;
}
