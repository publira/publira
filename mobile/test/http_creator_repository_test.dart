import 'dart:io';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:protobuf/protobuf.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/comment.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/creator.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/domain.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/config.dart';
import 'package:publira/creator/creator_failure.dart';
import 'package:publira/creator/http_creator_repository.dart';
import 'package:publira/models/my_creator.dart';

import 'support/proto_response.dart';
import 'support/rate_limit.dart';

/// The number of `MyCreatorStatementLine.source`.
const _lineSourceField = 13;

void main() {
  const tenantId = 'TENANT000001';
  const config = AppConfig(
    baseUrl: 'https://example.test',
    tenantHost: 'books.example.test',
  );

  /// The requests the API was sent, by method name, after the tenant lookup.
  late Map<String, List<http.Request>> requests;

  /// What each method answers, by name.
  late Map<String, http.Response Function()> answers;

  late String accessToken;

  HttpCreatorRepository repository() {
    final client = ConnectClient(
      baseUrl: config.baseUrl,
      accessToken: () => accessToken,
      httpClient: MockClient((request) async {
        final method = request.url.pathSegments.last;
        if (method == 'GetTenantByDomain') {
          return protoResponse(
            pb.GetTenantByDomainResponse(tenantId: tenantId),
          );
        }
        (requests[method] ??= []).add(request);
        return answers[method]!();
      }),
    );
    return HttpCreatorRepository(
      config: config,
      client: client,
      tenants: TenantResolver(client: client, tenantHost: config.tenantHost),
    );
  }

  T decoded<T extends GeneratedMessage>(String method, T message) =>
      message..mergeFromBuffer(requests[method]!.single.bodyBytes);

  http.Response refusal(String code, int status) =>
      http.Response('{"code":"$code","message":"$code"}', status);

  Matcher failsAs(CreatorFailureKind kind) => throwsA(
    isA<CreatorFailure>().having((error) => error.kind, 'kind', kind),
  );

  setUp(() {
    requests = {};
    answers = {};
    accessToken = 'member-token';
  });

  test('reads whether the tenant shows its Authors their pages', () async {
    answers['GetTenant'] = () =>
        protoResponse(pb.GetTenantResponse(creatorPagesEnabled: true));

    expect(await repository().pagesEnabled(), isTrue);
  });

  test('lists the linked Authors with their portraits', () async {
    answers['ListMyCreators'] = () => protoResponse(
      pb.ListMyCreatorsResponse(
        creators: [
          pb.MyCreator(
            id: 'creator-1',
            publicId: 'AUTHOR000001',
            name: 'Mina Harbor',
            iconImageUrl: '/images/creators/1',
          ),
          pb.MyCreator(id: 'creator-2', publicId: 'AUTHOR000002', name: 'Jun'),
        ],
        salesVisible: true,
      ),
    );

    final creators = await repository().listMyCreators();

    expect(
      decoded('ListMyCreators', pb.ListMyCreatorsRequest()),
      pb.ListMyCreatorsRequest(
        tenant: pb.TenantContext(tenantId: tenantId),
        surface: appClientSurface,
      ),
    );
    expect(creators.salesVisible, isTrue);
    expect(creators.creators.map((creator) => creator.id), [
      'creator-1',
      'creator-2',
    ]);
    expect(
      creators.creators.first.iconUrl,
      Uri.parse('https://example.test/images/creators/1'),
    );
    expect(creators.creators.first.imageRequestHeaders, {
      'x-forwarded-host': 'books.example.test',
    });
    expect(creators.creators.last.iconUrl, isNull);
  });

  test('leaves out an Author the API answered without an id', () async {
    answers['ListMyCreators'] = () => protoResponse(
      pb.ListMyCreatorsResponse(
        creators: [
          pb.MyCreator(publicId: 'AUTHOR000001', name: 'Mina Harbor'),
          pb.MyCreator(id: ' ', publicId: 'AUTHOR000002', name: 'Jun'),
          pb.MyCreator(id: 'creator-3', publicId: 'AUTHOR000003', name: 'Rin'),
        ],
      ),
    );

    final creators = await repository().listMyCreators();

    expect(creators.creators.map((creator) => creator.id), ['creator-3']);
  });

  test('reads the figures, telling hidden sales from none', () async {
    answers['GetMyCreatorStats'] = () => protoResponse(
      pb.GetMyCreatorStatsResponse(
        periodStart: '2026-10-04',
        periodEnd: '2026-10-31',
        timeZone: 'Asia/Tokyo',
        followerCount: Int64(1234),
        totalMemberViewCount: Int64(30),
        totalCompleteCount: Int64(9),
        currency: 'JPY',
        episodes: [
          pb.MyCreatorEpisodeStats(
            episodePublicId: 'EPISODE00001',
            memberViewCount: Int64(30),
            completeCount: Int64(9),
            purchaseCount: Int64.ZERO,
            netAmount: Int64.ZERO,
          ),
          pb.MyCreatorEpisodeStats(episodePublicId: 'EPISODE00002'),
        ],
        nextToken: 'next',
      ),
    );

    final stats = await repository().stats(
      creatorId: 'creator-1',
      locale: 'ja',
      token: 'page-2',
    );

    expect(
      decoded('GetMyCreatorStats', pb.GetMyCreatorStatsRequest()),
      pb.GetMyCreatorStatsRequest(
        tenant: pb.TenantContext(tenantId: tenantId),
        surface: appClientSurface,
        creatorId: 'creator-1',
        locale: 'ja',
        token: 'page-2',
      ),
    );
    expect(stats.periodStart, DateTime(2026, 10, 4));
    expect(stats.periodEnd, DateTime(2026, 10, 31));
    expect(stats.followerCount, 1234);
    expect(stats.nextToken, 'next');
    expect(stats.episodes.first.purchaseCount, 0);
    expect(stats.episodes.first.netAmount, 0);
    expect(stats.episodes.last.purchaseCount, isNull);
    expect(stats.episodes.last.netAmount, isNull);
  });

  test('reads a closed month and its lines', () async {
    answers['GetMyCreatorStatement'] = () => protoResponse(
      pb.GetMyCreatorStatementResponse(
        statement: pb.MyCreatorStatement(
          period: '2025-12',
          timeZone: 'UTC',
          closedAt: '2026-01-05T10:00:00Z',
          currency: 'JPY',
          saleCount: Int64(8),
          payoutAmount: Int64(1200),
        ),
        lines: [
          pb.MyCreatorStatementLine(
            lineNumber: 7,
            saleCount: -1,
            grossAmount: Int64(-500),
            payoutAmount: Int64(-150),
            shareBps: 3000,
            adjustedPeriod: '2025-11',
            source: pb
                .CreatorStatementLineSource
                .CREATOR_STATEMENT_LINE_SOURCE_SUBSCRIPTION,
          ),
          pb.MyCreatorStatementLine(
            lineNumber: 5,
            source:
                pb.CreatorStatementLineSource.CREATOR_STATEMENT_LINE_SOURCE_TIP,
          ),
          pb.MyCreatorStatementLine(
            lineNumber: 1,
            source: pb
                .CreatorStatementLineSource
                .CREATOR_STATEMENT_LINE_SOURCE_SALE,
          ),
        ],
      ),
    );

    final detail = await repository().statement(
      creatorId: 'creator-1',
      period: '2025-12',
      limit: 100,
    );

    expect(
      decoded('GetMyCreatorStatement', pb.GetMyCreatorStatementRequest()),
      pb.GetMyCreatorStatementRequest(
        tenant: pb.TenantContext(tenantId: tenantId),
        surface: appClientSurface,
        creatorId: 'creator-1',
        period: '2025-12',
        limit: 100,
      ),
    );
    expect(detail.statement.closedAt.toUtc(), DateTime.utc(2026, 1, 5, 10));
    expect(detail.statement.payoutAmount, 1200);
    final [line, tipLine, saleLine] = detail.lines;
    expect(line.isAdjustment, isTrue);
    expect(line.source, CreatorStatementLineSource.subscription);
    expect(line.grossAmount, -500);
    expect(tipLine.source, CreatorStatementLineSource.tip);
    expect(saleLine.source, CreatorStatementLineSource.sale);
  });

  for (final (name, line) in [
    ('no source', pb.MyCreatorStatementLine(lineNumber: 1)),
    (
      'a source this build does not know',
      pb.MyCreatorStatementLine(lineNumber: 1)
        ..unknownFields.mergeVarintField(_lineSourceField, Int64(999)),
    ),
  ]) {
    test('reads a line with $name as sales', () async {
      answers['GetMyCreatorStatement'] = () => protoResponse(
        pb.GetMyCreatorStatementResponse(
          statement: pb.MyCreatorStatement(closedAt: '2026-01-05T10:00:00Z'),
          lines: [line],
        ),
      );

      final detail = await repository().statement(
        creatorId: 'creator-1',
        period: '2025-12',
      );

      expect(detail.lines.single.source, CreatorStatementLineSource.sale);
    });
  }

  test('reads a page of the comments on the Author\'s episodes', () async {
    answers['ListMyCreatorEpisodeComments'] = () => protoResponse(
      pb.ListMyCreatorEpisodeCommentsResponse(
        comments: [
          pb.MyCreatorEpisodeComment(
            comment: pb.EpisodeComment(
              id: 'comment-2',
              body: 'Thank you for reading.',
              createdAt: '2026-10-05T10:00:00Z',
              authorPublicId: 'MEMBER000001',
              authorName: 'Sample Member',
              creator: pb.EpisodeCommentCreator(name: 'Mina Harbor'),
            ),
            seriesPublicId: 'SERIES000001',
            seriesTitle: 'Night Ferry',
            episodePublicId: 'EPISODE00002',
            episodeTitle: 'The Lighthouse',
          ),
          pb.MyCreatorEpisodeComment(
            comment: pb.EpisodeComment(
              id: 'comment-1',
              body: 'Loved the ending.',
              createdAt: '2026-10-04T09:00:00Z',
              authorPublicId: 'MEMBER000002',
              authorName: 'Another Member',
            ),
            seriesPublicId: 'SERIES000001',
            seriesTitle: 'Night Ferry',
            episodePublicId: 'EPISODE00001',
            episodeTitle: 'The Harbor',
          ),
        ],
        previousToken: 'newer',
        nextToken: 'older',
      ),
    );

    final page = await repository().listEpisodeComments(
      creatorId: 'creator-1',
      locale: 'ja',
      token: 'page-2',
    );

    expect(
      decoded(
        'ListMyCreatorEpisodeComments',
        pb.ListMyCreatorEpisodeCommentsRequest(),
      ),
      pb.ListMyCreatorEpisodeCommentsRequest(
        tenant: pb.TenantContext(tenantId: tenantId),
        surface: appClientSurface,
        creatorId: 'creator-1',
        locale: 'ja',
        token: 'page-2',
      ),
    );
    expect(page.previousToken, 'newer');
    expect(page.nextToken, 'older');
    expect(page.comments.map((row) => row.comment.id), [
      'comment-2',
      'comment-1',
    ]);
    final first = page.comments.first;
    expect(first.seriesPublicId, 'SERIES000001');
    expect(first.episodePublicId, 'EPISODE00002');
    expect(first.episodeTitle, 'The Lighthouse');
    expect(first.comment.creatorName, 'Mina Harbor');
    expect(first.comment.createdAt?.toUtc(), DateTime.utc(2026, 10, 5, 10));
    expect(page.comments.last.comment.creatorName, isEmpty);
  });

  for (final (name, method, answer, call) in [
    (
      'a window with an unreadable start',
      'GetMyCreatorStats',
      pb.GetMyCreatorStatsResponse(
        periodStart: '10/04/2026',
        periodEnd: '2026-10-31',
      ),
      (HttpCreatorRepository creators) =>
          creators.stats(creatorId: 'creator-1', locale: 'en'),
    ),
    (
      'a window with an unreadable end',
      'GetMyCreatorStats',
      pb.GetMyCreatorStatsResponse(
        periodStart: '2026-10-04',
        periodEnd: '10/31/2026',
      ),
      (HttpCreatorRepository creators) =>
          creators.stats(creatorId: 'creator-1', locale: 'en'),
    ),
    (
      'a listed month with an unreadable closing time',
      'ListMyCreatorStatements',
      pb.ListMyCreatorStatementsResponse(
        statements: [pb.MyCreatorStatement(closedAt: '01/05/2026')],
      ),
      (HttpCreatorRepository creators) =>
          creators.listStatements(creatorId: 'creator-1'),
    ),
    (
      'a month with an unreadable closing time',
      'GetMyCreatorStatement',
      pb.GetMyCreatorStatementResponse(
        statement: pb.MyCreatorStatement(closedAt: '01/05/2026'),
      ),
      (HttpCreatorRepository creators) =>
          creators.statement(creatorId: 'creator-1', period: '2025-12'),
    ),
  ]) {
    test('refuses $name', () async {
      answers[method] = () => protoResponse(answer);

      await expectLater(
        call(repository()),
        failsAs(CreatorFailureKind.unexpected),
      );
    });
  }

  for (final (method, answer, call) in [
    (
      'ListMyCreators',
      pb.ListMyCreatorsResponse(),
      (HttpCreatorRepository creators) => creators.listMyCreators(),
    ),
    (
      'GetMyCreatorStats',
      pb.GetMyCreatorStatsResponse(
        periodStart: '2026-10-04',
        periodEnd: '2026-10-31',
      ),
      (HttpCreatorRepository creators) =>
          creators.stats(creatorId: 'creator-1', locale: 'en'),
    ),
    (
      'ListMyCreatorStatements',
      pb.ListMyCreatorStatementsResponse(),
      (HttpCreatorRepository creators) =>
          creators.listStatements(creatorId: 'creator-1'),
    ),
    (
      'GetMyCreatorStatement',
      pb.GetMyCreatorStatementResponse(
        statement: pb.MyCreatorStatement(closedAt: '2026-01-05T10:00:00Z'),
      ),
      (HttpCreatorRepository creators) =>
          creators.statement(creatorId: 'creator-1', period: '2025-12'),
    ),
    (
      'ListMyCreatorEpisodeComments',
      pb.ListMyCreatorEpisodeCommentsResponse(),
      (HttpCreatorRepository creators) =>
          creators.listEpisodeComments(creatorId: 'creator-1', locale: 'en'),
    ),
  ]) {
    test('$method stays with the reader who asked for it', () async {
      answers[method] = () => protoResponse(answer);

      final read = call(repository());
      // Another reader signs in while the tenant lookup is still in flight.
      accessToken = 'next-token';
      await read;

      expect(
        requests[method]!.single.headers['authorization'],
        'Bearer member-token',
      );
    });

    test('$method sends nothing without a session', () async {
      accessToken = '';

      await expectLater(
        call(repository()),
        failsAs(CreatorFailureKind.sessionExpired),
      );

      expect(requests, isEmpty);
    });

    for (final (code, status, kind) in [
      (
        'failed_precondition',
        HttpStatus.badRequest,
        CreatorFailureKind.unavailable,
      ),
      ('not_found', HttpStatus.notFound, CreatorFailureKind.unavailable),
      (
        'permission_denied',
        HttpStatus.forbidden,
        CreatorFailureKind.unavailable,
      ),
      (
        'unauthenticated',
        HttpStatus.unauthorized,
        CreatorFailureKind.sessionExpired,
      ),
      (
        'unavailable',
        HttpStatus.serviceUnavailable,
        CreatorFailureKind.network,
      ),
      (
        'internal',
        HttpStatus.internalServerError,
        CreatorFailureKind.unexpected,
      ),
    ]) {
      test('$method reads $code as $kind', () async {
        answers[method] = () => refusal(code, status);

        await expectLater(call(repository()), failsAs(kind));
      });
    }
  }

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpCreatorRepository(
      config: config,
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
    final refused = failsRateLimited<CreatorFailure>(
      CreatorFailureKind.rateLimited,
      (failure) => failure.kind,
    );

    await expectLater(limited.listMyCreators(), refused);
  });
}
