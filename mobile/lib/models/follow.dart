import 'package:flutter/widgets.dart';
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/l10n/locale_negotiation.dart';

/// The kinds of public catalog target a reader can follow, as
/// `publira.v1.FollowTargetType` names them.
///
/// The API also takes a follow on a single episode, which nothing in the app
/// offers: an episode follow names something that is already there rather than
/// something that arrives.
enum FollowTargetKind {
  series,
  creator;

  /// The kind [wire] names, or `null` for one this build cannot show: an
  /// episode follow, and whatever a later API adds, which the message reads
  /// as the zero value.
  static FollowTargetKind? fromWire(pb.FollowTargetType wire) {
    return switch (wire) {
      pb.FollowTargetType.FOLLOW_TARGET_TYPE_SERIES => FollowTargetKind.series,
      pb.FollowTargetType.FOLLOW_TARGET_TYPE_CREATOR =>
        FollowTargetKind.creator,
      _ => null,
    };
  }
}

/// One target the signed-in reader follows, as `publira.v1.MyFollow`
/// describes it.
class MyFollow {
  const MyFollow({
    required this.kind,
    required this.targetId,
    required this.targetInternalId,
    this.name = '',
    this.nameLocale = '',
    this.followedAt,
  });

  final FollowTargetKind kind;

  /// Public id of the followed series or creator.
  final String targetId;

  /// Internal id of the followed series or creator, which unfollowing takes.
  final String targetInternalId;

  /// The title of the followed series or the name of the followed creator.
  /// Empty when the server predates the name.
  final String name;

  /// The locale a series title was answered in, which differs from the one
  /// asked for when the series was not translated into it. Empty for a
  /// creator, whose name is not translated.
  final String nameLocale;

  /// [nameLocale] as a text widget takes it, or `null` for one no catalog
  /// carries, which leaves the app's own.
  Locale? get nameTextLocale => supportedLocaleForCode(nameLocale);

  /// When the reader followed it, and `null` when the API sent a timestamp
  /// this build could not read. A row without a date still renders: the target
  /// is what the reader came for.
  final DateTime? followedAt;
}

/// One page of what the reader follows, as `ListMyFollowsResponse` answers it.
///
/// [nextToken] is opaque: the list hands it back unchanged to ask for the page
/// under this one, and an empty one is the end. The response's
/// `previous_token` is left behind, because the list only ever walks forward —
/// what it read stays on screen above what it reads next.
class MyFollowPage {
  const MyFollowPage({required this.follows, this.nextToken = ''});

  /// A reader who follows nothing, which is also what a guest is answered.
  static const empty = MyFollowPage(follows: []);

  final List<MyFollow> follows;

  /// What the API calls the page after this one. Empty at the end of the list.
  final String nextToken;
}
