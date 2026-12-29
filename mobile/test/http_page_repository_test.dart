import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/page.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/pages/http_page_repository.dart';
import 'package:publira/pages/page_failure.dart';
import 'package:publira/pages/published_page.dart';

import 'support/connect_fixture_server.dart';
import 'support/rate_limit.dart';

void main() {
  late ConnectFixtureServer server;

  HttpPageRepository repository() {
    final client = ConnectClient(baseUrl: server.baseUrl);
    return HttpPageRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
  }

  setUp(() async {
    server = ConnectFixtureServer(
      publishedPages: {
        '/legal/terms': (
          title: 'Terms of service',
          contentMarkdown: '## Terms',
          locale: 'en',
        ),
        '/blank': (title: 'Blank', contentMarkdown: '', locale: 'en'),
        '/legal/privacy': (
          title: 'Privacy policy',
          contentMarkdown: 'How we keep your data.',
          locale: 'ja',
        ),
      },
    );
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  test('get reads the page published at a slug in a locale', () async {
    final page = await repository().get('/legal/terms', locale: 'en');

    expect(page.slug, '/legal/terms');
    expect(page.title, 'Terms of service');
    expect(page.contentMarkdown, '## Terms');
    expect(page.locale, 'en');
    expect(
      server.requestsOf(pb.GetPublishedPageRequest.new).single,
      pb.GetPublishedPageRequest(
        tenant: pb.TenantContext(
          tenantId: ConnectFixtureServer.defaultTenantId,
        ),
        slug: '/legal/terms',
        locale: 'en',
      ),
    );
  });

  test('get reads the locale of the translation served', () async {
    final page = await repository().get('/legal/privacy', locale: 'en');

    expect(page.locale, 'ja');
  });

  test('get reads a page published with nothing written as empty', () async {
    expect(
      (await repository().get('/blank', locale: 'en')).contentMarkdown,
      isEmpty,
    );
  });

  test('get maps a slug with no page to notFound', () async {
    await expectLater(
      repository().get('/gone', locale: 'en'),
      throwsA(
        isA<PageFailure>().having(
          (failure) => failure.kind,
          'kind',
          PageFailureKind.notFound,
        ),
      ),
    );
  });

  test('get refuses an answer without a page', () async {
    server.pageResponse = pb.GetPublishedPageResponse(
      version: pb.PageVersion(contentMarkdown: '## Terms'),
    );

    await expectLater(
      repository().get('/legal/terms', locale: 'en'),
      throwsA(
        isA<PageFailure>().having(
          (failure) => failure.kind,
          'kind',
          PageFailureKind.unexpected,
        ),
      ),
    );
  });

  test('get maps an unreachable API to network', () async {
    server.pageStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().get('/legal/terms', locale: 'en'),
      throwsA(
        isA<PageFailure>().having(
          (failure) => failure.kind,
          'kind',
          PageFailureKind.network,
        ),
      ),
    );
  });

  test(
    'list asks for the footer pages in a locale and keeps their order',
    () async {
      expect(await repository().list(locale: 'ja'), const [
        PublishedPageLink(slug: '/legal/terms', title: 'Terms of service'),
        PublishedPageLink(slug: '/blank', title: 'Blank'),
        PublishedPageLink(slug: '/legal/privacy', title: 'Privacy policy'),
      ]);
      expect(
        server.requestsOf(pb.ListPublishedPagesRequest.new).single,
        pb.ListPublishedPagesRequest(
          tenant: pb.TenantContext(
            tenantId: ConnectFixtureServer.defaultTenantId,
          ),
          locale: 'ja',
        ),
      );
    },
  );

  test('list drops a page with no slug to open or no title', () async {
    server.publishedPages = {
      ' ': (title: 'No slug', contentMarkdown: '', locale: 'en'),
      '/no-title': (title: ' ', contentMarkdown: '', locale: 'en'),
      '/legal/terms': (
        title: 'Terms of service',
        contentMarkdown: '## Terms',
        locale: 'en',
      ),
    };

    expect(await repository().list(locale: 'en'), const [
      PublishedPageLink(slug: '/legal/terms', title: 'Terms of service'),
    ]);
  });

  test('list maps an unreachable API to network', () async {
    server.pageStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().list(locale: 'en'),
      throwsA(
        isA<PageFailure>().having(
          (failure) => failure.kind,
          'kind',
          PageFailureKind.network,
        ),
      ),
    );
  });

  test('listSlugs reads every published slug in storage form', () async {
    expect(await repository().listSlugs(), {
      '/legal/terms',
      '/blank',
      '/legal/privacy',
    });
  });

  test('a session the API refuses is sessionExpired', () async {
    final client = refusingClient('unauthenticated', HttpStatus.unauthorized);
    final refused = HttpPageRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );

    await expectLater(
      refused.get('/legal/terms', locale: 'en'),
      throwsA(
        isA<PageFailure>().having(
          (failure) => failure.kind,
          'kind',
          PageFailureKind.sessionExpired,
        ),
      ),
    );
  });

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpPageRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
    final refused = failsRateLimited<PageFailure>(
      PageFailureKind.rateLimited,
      (failure) => failure.kind,
    );

    await expectLater(limited.get('/legal/terms', locale: 'en'), refused);
    await expectLater(limited.list(locale: 'en'), refused);
  });
}
