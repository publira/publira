import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/comments/comment_failure.dart';
import 'package:publira/models/episode_comment.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_comment_repository.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';
import 'support/session_refusal.dart';

void main() {
  final seriesId = fixtureSeries.first.id;
  final episodeId = '$seriesId-ep-1';
  final commentsPath = AppRoutes.episodeCommentsPath(seriesId, episodeId);

  /// A comment somebody other than the signed-in reader wrote.
  EpisodeComment otherReader({
    String id = 'comment-other',
    String body = 'A stranger read this too.',
    int minute = 30,
  }) {
    return EpisodeComment(
      id: id,
      body: body,
      createdAt: DateTime.utc(2026, 9, 8, 10, minute),
      authorId: 'SeedMMBRBBB2',
      authorName: 'Another Member',
    );
  }

  /// A published comment of the reader the tests sign in as.
  EpisodeComment ownPublished({String id = 'comment-mine'}) {
    return EpisodeComment(
      id: id,
      body: 'I wrote this one.',
      createdAt: DateTime.utc(2026, 9, 8, 11),
      authorId: fakeSession.userPublicId,
      authorName: fakeSession.userName,
    );
  }

  /// A published comment by a member the episode credits as a creator.
  EpisodeComment creatorComment({String id = 'comment-creator'}) {
    return EpisodeComment(
      id: id,
      body: 'Thank you for reading.',
      createdAt: DateTime.utc(2026, 9, 8, 10, 45),
      authorId: 'SeedMMBRCCC3',
      authorName: 'Sample Member',
      creatorName: 'Sample Author',
    );
  }

  final submit = find.byKey(const ValueKey('comment-submit'));
  final creatorBadge = find.byKey(const ValueKey('comment-creator-badge'));
  final formMessage = find.byKey(const ValueKey('comment-form-message'));

  late FakeCatalogRepository catalog;
  late FakeCommentRepository comments;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    comments = FakeCommentRepository();
  });

  Future<void> pumpComments(
    WidgetTester tester, {
    AuthSession? session,
    AuthController? auth,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: commentsPath),
        catalog: catalog,
        auth: auth ?? fakeAuthController(session: session),
        comments: comments,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('the published comments of an episode are listed', (
    tester,
  ) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [otherReader()]),
    };
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('comment-tile-comment-other')),
    );
    expect(find.text('A stranger read this too.'), findsOneWidget);
    expect(find.text('Another Member'), findsOneWidget);
    // The route names the episode by its public id; the API is sent its id.
    expect(comments.episodeIds, [fixtureInternalId(episodeId)]);
  });

  /// The URL the icon circle in [tile] is drawn from, and `null` when it
  /// draws the fallback.
  String? iconUrlIn(WidgetTester tester, Finder tile) {
    final avatar = tester.widget<CircleAvatar>(
      find.descendant(of: tile, matching: find.byType(CircleAvatar)),
    );
    var image = avatar.foregroundImage;
    if (image is ResizeImage) {
      image = image.imageProvider;
    }
    return image is NetworkImage ? image.url : null;
  }

  testWidgets(
    'a reader with an icon is shown with it, and one without with the fallback',
    (tester) async {
      comments.pages = {
        '': EpisodeCommentPage(
          comments: [
            EpisodeComment(
              id: 'comment-with-icon',
              body: 'I have a face.',
              createdAt: DateTime.utc(2026, 9, 8, 10, 40),
              authorId: 'SeedMMBRCCC3',
              authorName: 'Sample Member',
              authorIconUrl: Uri.parse('http://127.0.0.1:8000/images/users/1'),
            ),
            otherReader(),
          ],
        ),
      };
      await pumpComments(tester);

      final withIcon = find.byKey(
        const ValueKey('comment-tile-comment-with-icon'),
      );
      final withoutIcon = find.byKey(
        const ValueKey('comment-tile-comment-other'),
      );
      await pumpUntilFound(tester, withIcon);
      expect(
        iconUrlIn(tester, withIcon),
        'http://127.0.0.1:8000/images/users/1',
      );
      expect(
        find.descendant(
          of: withIcon,
          matching: find.byKey(
            const ValueKey('comment-author-icon-comment-with-icon'),
          ),
        ),
        findsOneWidget,
      );
      expect(iconUrlIn(tester, withoutIcon), isNull);
      expect(
        find.descendant(
          of: withoutIcon,
          matching: find.byKey(
            const ValueKey('comment-author-icon-fallback-comment-other'),
          ),
        ),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    "the reader's own unpublished comment carries the icon of their session",
    (tester) async {
      comments
        ..mode = CommentMode.approvalRequired
        ..own = [
          EpisodeComment(
            id: 'comment-pending',
            body: 'Still waiting.',
            createdAt: DateTime.utc(2026, 9, 8, 12),
            awaitingApproval: true,
          ),
        ];
      await pumpComments(
        tester,
        session: fakeSession.withUser(
          userPublicId: fakeSession.userPublicId,
          userName: fakeSession.userName,
          userIconUrl: Uri.parse('http://127.0.0.1:8000/images/users/2'),
          userIconPresetId: null,
        ),
      );

      final tile = find.byKey(const ValueKey('comment-tile-comment-pending'));
      await pumpUntilFound(tester, tile);
      // A published comment of theirs that staff take down arrives through
      // this list instead, and it has to look the way it did before.
      expect(iconUrlIn(tester, tile), 'http://127.0.0.1:8000/images/users/2');
    },
  );

  testWidgets(
    "the reader's own comment takes the icon the launch reads after the list",
    (tester) async {
      comments
        ..mode = CommentMode.approvalRequired
        ..own = [
          EpisodeComment(
            id: 'comment-pending',
            body: 'Still waiting.',
            createdAt: DateTime.utc(2026, 9, 8, 12),
            awaitingApproval: true,
          ),
        ];
      // A session saved without the icon, which the launch reads again under
      // the same token once the list is already on screen.
      final repository = FakeAuthRepository(
        session: fakeSession.withUser(
          userPublicId: fakeSession.userPublicId,
          userName: fakeSession.userName,
          userIconUrl: Uri.parse('http://127.0.0.1:8000/images/users/3'),
          userIconPresetId: null,
        ),
      )..refreshGate = Completer<void>();
      await pumpComments(
        tester,
        auth: fakeAuthController(
          storedSession: fakeSession,
          repository: repository,
        ),
      );

      final tile = find.byKey(const ValueKey('comment-tile-comment-pending'));
      await pumpUntilFound(tester, tile);
      expect(iconUrlIn(tester, tile), isNull);

      repository.refreshGate!.complete();
      await pumpUntilTrue(
        tester,
        () => iconUrlIn(tester, tile) != null,
        description: 'the refreshed icon to reach the row',
      );
      expect(iconUrlIn(tester, tile), 'http://127.0.0.1:8000/images/users/3');
    },
  );

  testWidgets(
    "a creator's comment is marked and shown under the credited name",
    (tester) async {
      comments.pages = {
        '': EpisodeCommentPage(comments: [creatorComment(), otherReader()]),
      };
      await pumpComments(tester);

      final creatorTile = find.byKey(
        const ValueKey('comment-tile-comment-creator'),
      );
      final readerTile = find.byKey(
        const ValueKey('comment-tile-comment-other'),
      );
      await pumpUntilFound(tester, creatorTile);
      expect(
        find.descendant(of: creatorTile, matching: find.text('Sample Author')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: creatorTile, matching: find.text('Author')),
        findsOneWidget,
      );
      expect(find.text('Sample Member'), findsNothing);
      expect(
        find.descendant(of: readerTile, matching: find.text('Another Member')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: readerTile, matching: creatorBadge),
        findsNothing,
      );
    },
  );

  testWidgets(
    "the reader's own comment is marked when the episode credits them",
    (tester) async {
      comments
        ..mode = CommentMode.approvalRequired
        ..own = [
          EpisodeComment(
            id: 'comment-pending',
            body: 'Thank you for reading.',
            createdAt: DateTime.utc(2026, 9, 8, 12),
            creatorName: 'Sample Author',
            awaitingApproval: true,
          ),
        ];
      await pumpComments(tester, session: fakeSession);

      await pumpUntilFound(tester, creatorBadge);
      expect(find.text('Sample Author'), findsOneWidget);
      expect(find.text(fakeSession.userName), findsNothing);
      // Still the reader's own row, which they take down rather than report.
      expect(
        find.byKey(const ValueKey('comment-delete-comment-pending')),
        findsOneWidget,
      );
    },
  );

  testWidgets("a creator's comment is reported by the credited name", (
    tester,
  ) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [creatorComment()]),
    };
    await pumpComments(tester, session: fakeSession);

    final report = find.byKey(const ValueKey('comment-report-comment-creator'));
    await pumpUntilRouteSettled(tester, report);
    final label = tester
        .widget<AutospacedText>(
          find.descendant(of: report, matching: find.byType(AutospacedText)),
        )
        .semanticsLabel;
    expect(label, startsWith('Report the comment Sample Author posted on '));
  });

  // The word is the one each locale gives the person a work is credited to,
  // which is not the one it gives the writer of a comment.
  for (final (locale, word) in const [
    (Locale('ja'), '著者'),
    (Locale('en'), 'Author'),
    (Locale('ko'), '작가'),
    (Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'), '作者'),
    (Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'), '作者'),
  ]) {
    testWidgets('the badge reads ${locale.toLanguageTag()}', (tester) async {
      tester.platformDispatcher.localesTestValue = [locale];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      comments.pages = {
        '': EpisodeCommentPage(comments: [creatorComment()]),
      };
      await pumpComments(tester);

      await pumpUntilFound(tester, creatorBadge);
      expect(
        find.descendant(of: creatorBadge, matching: find.text(word)),
        findsOneWidget,
      );
    });
  }

  testWidgets('an episode nobody has commented on says so', (tester) async {
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-empty')),
    );
    expect(
      find.text('No comments yet. Be the first to post one.'),
      findsOneWidget,
    );
  });

  testWidgets('a reader who is signed out is offered the way in', (
    tester,
  ) async {
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-sign-in')),
    );
    expect(find.text('Sign in to leave a comment.'), findsOneWidget);
    expect(find.byKey(const ValueKey('comment-body')), findsNothing);
  });

  testWidgets('a reader whose session was refused reads on as a guest', (
    tester,
  ) async {
    comments
      ..ownFailure = const CommentFailure(CommentFailureKind.sessionExpired)
      ..pages = {
        '': EpisodeCommentPage(comments: [otherReader()]),
      };
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, find.text(otherReader().body));

    comments.ownFailure = null;
    await refuseHeldToken(tester, find.text(otherReader().body));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-sign-in')),
    );

    expect(find.byKey(const ValueKey('comment-body')), findsNothing);
    expect(find.text(otherReader().body), findsOneWidget);
    expect(find.byKey(const ValueKey('episode-comments-error')), findsNothing);
  });

  testWidgets('a signed-in reader posts a comment and reads it back', (
    tester,
  ) async {
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, submit);

    await tester.enterText(
      find.byKey(const ValueKey('comment-body')),
      'What an episode.',
    );
    await tester.tap(submit);
    await pumpUntilFound(tester, formMessage);

    expect(comments.posted, ['What an episode.']);
    expect(find.text('Your comment has been posted.'), findsOneWidget);
    await pumpUntilFound(tester, find.text('What an episode.'));
  });

  testWidgets('an empty comment is refused before it is sent', (tester) async {
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, submit);

    await tester.tap(submit);
    await pumpUntilFound(tester, formMessage);

    expect(find.text('Write something before posting.'), findsOneWidget);
    expect(comments.posted, isEmpty);
  });

  testWidgets('a repeated comment is told it is already posted', (
    tester,
  ) async {
    comments.postFailure = const CommentFailure(CommentFailureKind.duplicate);
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, submit);

    await tester.enterText(
      find.byKey(const ValueKey('comment-body')),
      'What an episode.',
    );
    await tester.tap(submit);
    await pumpUntilFound(tester, formMessage);

    expect(
      find.text(
        'You have just posted this comment. '
        'The same text can be posted again after a while.',
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'a comment written without a connection fails rather than waits',
    (tester) async {
      comments.postFailure = const CommentFailure(CommentFailureKind.network);
      await pumpComments(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, submit);

      await tester.enterText(
        find.byKey(const ValueKey('comment-body')),
        'Posted from a tunnel.',
      );
      await tester.tap(submit);
      await pumpUntilFound(tester, formMessage);

      expect(
        find.text('Could not connect to the server. Please try again later.'),
        findsOneWidget,
      );
      // Nothing is queued: the box still holds what the reader wrote, for them
      // to send again once they are back.
      expect(
        tester
            .widget<TextField>(find.byKey(const ValueKey('comment-body')))
            .controller
            ?.text,
        'Posted from a tunnel.',
      );
    },
  );

  for (final (kind, copy) in [
    (CommentFailureKind.rateLimited, rateLimitCopy),
    (
      CommentFailureKind.rejected,
      'The submitted values are invalid. Check them and try again.',
    ),
    (
      CommentFailureKind.notAllowed,
      'You do not have permission to perform this action. Go back or use an '
          'account that does.',
    ),
  ]) {
    testWidgets('a comment refused as ${kind.name} says why and is kept', (
      tester,
    ) async {
      comments.postFailure = CommentFailure(kind);
      await pumpComments(tester, session: fakeSession);
      await pumpUntilRouteSettled(tester, submit);

      final body = find.byKey(const ValueKey('comment-body'));
      await tester.enterText(body, 'What an episode.');
      await tester.tap(submit);
      await pumpUntilFound(
        tester,
        find.descendant(of: formMessage, matching: find.text(copy)),
      );

      expect(
        tester.widget<TextField>(body).controller?.text,
        'What an episode.',
      );
    });
  }

  testWidgets('a comment is measured in code points, up to the limit', (
    tester,
  ) async {
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, submit);

    final body = find.byKey(const ValueKey('comment-body'));
    await tester.enterText(body, '😀${'a' * 1000}');
    await tester.tap(submit);
    await pumpUntilFound(
      tester,
      find.descendant(
        of: formMessage,
        matching: find.text('A comment can be at most 1,000 characters.'),
      ),
    );

    expect(comments.posted, isEmpty);

    // 1000 code points, which UTF-16 counts as 1001.
    final longest = '😀${'a' * 999}';
    await tester.enterText(body, longest);
    await tester.tap(submit);
    await pumpUntilFound(tester, find.text('Your comment has been posted.'));

    expect(comments.posted, [longest]);
  });

  testWidgets('comments that cannot be reached offer a retry', (tester) async {
    comments.listFailure = const CommentFailure(CommentFailureKind.network);
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-error')),
    );
    expect(
      find.text('Could not connect to the server. Please try again later.'),
      findsOneWidget,
    );

    comments
      ..listFailure = null
      ..pages = {
        '': EpisodeCommentPage(comments: [otherReader()]),
      };
    await tester.tap(find.text('Retry'));
    await pumpUntilFound(tester, find.text('A stranger read this too.'));
  });

  testWidgets('holds the retry of a rate-limited list back', (tester) async {
    comments.listFailure = const CommentFailure(
      CommentFailureKind.rateLimited,
      retryAfter: rateLimitWait,
    );
    await pumpComments(tester);
    final retry = find.byKey(const ValueKey('episode-comments-error-retry'));
    await pumpUntilFound(tester, retry);

    expect(find.text(rateLimitCopy), findsOneWidget);
    await expectHeldForRateLimit(tester, retry);
  });

  testWidgets('an episode that is not saved reads as offline', (tester) async {
    catalog.episodeError = const CatalogFailure(CatalogFailureKind.notSaved);
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-error')),
    );
    expect(
      find.text('Could not connect to the server. Please try again later.'),
      findsOneWidget,
    );
  });

  testWidgets('holds the retry of a rate-limited episode read back', (
    tester,
  ) async {
    catalog.episodeError = const CatalogFailure(
      CatalogFailureKind.rateLimited,
      retryAfter: rateLimitWait,
    );
    await pumpComments(tester);
    final retry = find.byKey(const ValueKey('episode-comments-error-retry'));
    await pumpUntilFound(tester, retry);

    expect(find.text(rateLimitCopy), findsOneWidget);
    await expectHeldForRateLimit(tester, retry);
  });

  testWidgets('a tenant that approves comments says so, and marks the wait', (
    tester,
  ) async {
    comments
      ..mode = CommentMode.approvalRequired
      ..own = [
        EpisodeComment(
          id: 'comment-pending',
          body: 'Still waiting.',
          createdAt: DateTime.utc(2026, 9, 8, 12),
          awaitingApproval: true,
        ),
      ];
    await pumpComments(tester, session: fakeSession);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-approval-notice')),
    );
    expect(find.text('Awaiting approval'), findsOneWidget);
    expect(find.text('Still waiting.'), findsOneWidget);
    // The row is the reader's own, so it carries the name the API leaves out.
    expect(find.text(fakeSession.userName), findsOneWidget);
  });

  testWidgets('a comment posted under approval is said to await it', (
    tester,
  ) async {
    comments.mode = CommentMode.approvalRequired;
    await pumpComments(tester, session: fakeSession);
    await pumpUntilRouteSettled(tester, submit);

    await tester.enterText(
      find.byKey(const ValueKey('comment-body')),
      'What an episode.',
    );
    await tester.tap(submit);
    await pumpUntilFound(
      tester,
      find.descendant(
        of: formMessage,
        matching: find.text(
          'Your comment has been sent for approval. It appears here once a '
          'moderator approves it.',
        ),
      ),
    );

    expect(comments.posted, ['What an episode.']);
  });

  testWidgets('a reader takes their own comment down', (tester) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [ownPublished(), otherReader()]),
    };
    await pumpComments(tester, session: fakeSession);

    final delete = find.byKey(const ValueKey('comment-delete-comment-mine'));
    await pumpUntilRouteSettled(tester, delete);
    await tester.tap(delete);
    await pumpUntilTrue(
      tester,
      () => comments.withdrawn.isNotEmpty,
      description: 'the comment to be withdrawn',
    );

    expect(comments.withdrawn, ['comment-mine']);
    await pumpUntilTrue(
      tester,
      () => find.text('I wrote this one.').evaluate().isEmpty,
      description: 'the row to leave the list',
    );
  });

  /// Opens the report dialog of [otherReader]'s comment.
  Future<void> openReportDialog(WidgetTester tester) async {
    final report = find.byKey(const ValueKey('comment-report-comment-other'));
    await pumpUntilRouteSettled(tester, report);
    await tester.tap(report);
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('comment-report-dialog')),
    );
  }

  testWidgets('a reader reports somebody else with a reason', (tester) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [otherReader()]),
    };
    await pumpComments(tester, session: fakeSession);
    await openReportDialog(tester);

    await tester.tap(
      find.byKey(const ValueKey('comment-report-reason-spoiler')),
    );
    await tester.enterText(
      find.byKey(const ValueKey('comment-report-note')),
      'It gives the ending away.',
    );
    await tester.tap(find.byKey(const ValueKey('comment-report-confirm')));
    await pumpUntilFound(
      tester,
      find.text('Thank you. Your report has been sent to the moderators.'),
    );

    final sent = comments.reports.single;
    expect(sent.commentId, 'comment-other');
    expect(sent.reason, CommentReportReason.spoiler);
    expect(sent.note, 'It gives the ending away.');
  });

  for (final (kind, copy) in [
    (CommentFailureKind.rateLimited, rateLimitCopy),
    (
      CommentFailureKind.notAllowed,
      'You do not have permission to perform this action. Go back or use an '
          'account that does.',
    ),
    (
      CommentFailureKind.gone,
      'The requested item could not be found. Go back and open it from the '
          'list.',
    ),
    (
      CommentFailureKind.sessionExpired,
      'Your session is no longer valid. Please sign in again.',
    ),
  ]) {
    testWidgets('a report refused as ${kind.name} says why on the row', (
      tester,
    ) async {
      comments
        ..reportFailure = CommentFailure(kind)
        ..pages = {
          '': EpisodeCommentPage(
            comments: [
              otherReader(),
              otherReader(id: 'comment-older', body: 'An older one.'),
            ],
          ),
        };
      await pumpComments(tester, session: fakeSession);
      await openReportDialog(tester);

      await tester.tap(find.byKey(const ValueKey('comment-report-confirm')));
      await pumpUntilFound(
        tester,
        find.descendant(
          of: find.byKey(const ValueKey('comment-tile-comment-other')),
          matching: find.text(copy),
        ),
      );

      // On the reported row alone, which can be reported again.
      expect(find.text(copy), findsOneWidget);
      expect(
        tester
            .widget<TextButton>(
              find.byKey(const ValueKey('comment-report-comment-other')),
            )
            .onPressed,
        isNotNull,
      );
    });
  }

  testWidgets('a report note is measured in code points, up to the limit', (
    tester,
  ) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [otherReader()]),
    };
    await pumpComments(tester, session: fakeSession);
    await openReportDialog(tester);

    final note = find.byKey(const ValueKey('comment-report-note'));
    final confirm = find.byKey(const ValueKey('comment-report-confirm'));
    const tooLong = 'A note can be at most 1,000 characters.';

    await tester.enterText(note, '😀${'a' * 1000}');
    await tester.tap(confirm);
    await pumpUntilFound(tester, find.text(tooLong));

    expect(find.byKey(const ValueKey('comment-report-dialog')), findsOneWidget);
    expect(comments.reports, isEmpty);

    // 1000 code points, which UTF-16 counts as 1001.
    final longest = '😀${'a' * 999}';
    await tester.enterText(note, longest);
    await tester.tap(confirm);
    await pumpUntilTrue(
      tester,
      () => comments.reports.isNotEmpty,
      description: 'the report to be sent',
    );

    expect(comments.reports.single.note, longest);
  });

  testWidgets('a reader cannot report their own comment', (tester) async {
    comments.pages = {
      '': EpisodeCommentPage(comments: [ownPublished()]),
    };
    await pumpComments(tester, session: fakeSession);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('comment-delete-comment-mine')),
    );
    expect(
      find.byKey(const ValueKey('comment-report-comment-mine')),
      findsNothing,
    );
  });

  testWidgets('the older comments are asked for with the cursor the API gave', (
    tester,
  ) async {
    comments.pages = {
      '': EpisodeCommentPage(
        comments: [otherReader(body: 'The newest one.')],
        nextToken: 'older-token',
      ),
      'older-token': EpisodeCommentPage(
        comments: [
          otherReader(id: 'comment-older', body: 'An older one.', minute: 5),
        ],
        previousToken: 'newer-token',
      ),
    };
    await pumpComments(tester);

    final older = find.byKey(const ValueKey('comment-older-page'));
    await pumpUntilRouteSettled(tester, older);
    await tester.tap(older);
    await pumpUntilFound(tester, find.text('An older one.'));

    expect(comments.tokens, ['', 'older-token']);
  });

  testWidgets('a tenant that takes no comments shows none', (tester) async {
    comments
      ..mode = CommentMode.disabled
      ..pages = {
        '': EpisodeCommentPage(comments: [otherReader()]),
      };
    await pumpComments(tester);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-disabled')),
    );
    expect(find.text('A stranger read this too.'), findsNothing);
  });

  testWidgets('the reader keeps the list when their own comments fail', (
    tester,
  ) async {
    comments
      ..ownFailure = const CommentFailure(CommentFailureKind.unexpected)
      ..pages = {
        '': EpisodeCommentPage(comments: [otherReader()]),
      };
    await pumpComments(tester, session: fakeSession);

    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-comments-own-error')),
    );
    expect(find.text('A stranger read this too.'), findsOneWidget);
  });
}
