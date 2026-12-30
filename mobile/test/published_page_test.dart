import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/pages/page_failure.dart';
import 'package:publira/pages/published_page.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_page_repository.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';

void main() {
  final seriesId = fixtureSeries.first.id;

  late GoRouter router;
  late FakePageRepository pages;
  late FakeExternalBrowser browser;

  setUp(() {
    pages = FakePageRepository(
      pages: [
        PublishedPage(
          slug: '/legal/terms',
          title: 'Terms of service',
          contentMarkdown: [
            '## Using the site',
            '',
            'Read the [privacy policy](https://shop.example/en/privacy), the',
            '[cookie policy](https://elsewhere.example/cookies), and the',
            '[series](/series/$seriesId) as often as you like.',
          ].join('\n'),
          locale: 'en',
        ),
        const PublishedPage(
          slug: '/privacy',
          title: 'Privacy policy',
          contentMarkdown: 'How we keep your data.',
          locale: 'en',
        ),
        const PublishedPage(
          slug: '/blank',
          title: 'Blank',
          contentMarkdown: '',
          locale: 'en',
        ),
      ],
    );
    browser = FakeExternalBrowser();
  });

  Future<void> openPage(
    WidgetTester tester,
    String slug, {
    PublicSite? site = const PublicSite(host: 'shop.example'),
  }) async {
    router = createAppRouter(
      initialLocation: AppRoutes.publishedPagePath(slug),
    );
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: fakeAuthController(),
        pages: pages,
        site: site,
        browser: browser,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// Taps the link in the body that reads [text].
  Future<void> tapLink(WidgetTester tester, String text) => tester.tapOnText(
    find.textRange.ofSubstring(
      text,
      descendentOf: find.byKey(const ValueKey('page-body')),
    ),
  );

  testWidgets('sets the page title and its Markdown body', (tester) async {
    await openPage(tester, '/legal/terms');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

    expect(pages.reads, ['/legal/terms']);
    expect(find.text('Terms of service'), findsOneWidget);
    expect(find.text('Using the site'), findsOneWidget);
  });

  group('in the app\'s language', () {
    testWidgets('reads the page in it', (tester) async {
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      expect(pages.readLocales, ['en']);
      expect(find.byKey(const ValueKey('page-fallback-notice')), findsNothing);
    });

    testWidgets('says which language a page without a translation in it '
        'is shown in', (tester) async {
      pages.pages = const [
        PublishedPage(
          slug: '/legal/terms',
          title: 'Terms of service',
          contentMarkdown: 'The terms you agree to.',
          locale: 'ja',
        ),
      ];
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      expect(
        find.text(
          'This page is not published in your language, so it is shown in '
          '日本語.',
        ),
        findsOneWidget,
      );
    });

    testWidgets('reads the page again when the device changes language', (
      tester,
    ) async {
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      tester.platformDispatcher.localesTestValue = const [Locale('ko')];
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(pages.readLocales, ['en', 'ko']);
      expect(
        find.byKey(const ValueKey('page-fallback-notice')),
        findsOneWidget,
      );
    });
  });

  testWidgets('says the page has no text yet when its body is empty', (
    tester,
  ) async {
    await openPage(tester, '/blank');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-body-empty')));

    expect(find.text('This page has no content yet.'), findsOneWidget);
  });

  testWidgets('says so when no page is published at the slug', (tester) async {
    await openPage(tester, '/gone');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-not-found')));

    expect(find.text('This page is no longer available.'), findsOneWidget);
  });

  testWidgets('holds the retry of a rate-limited page back', (tester) async {
    pages.getFailure = const PageFailure(
      PageFailureKind.rateLimited,
      retryAfter: rateLimitWait,
    );
    await openPage(tester, '/privacy');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-retry')));

    expect(find.text(rateLimitCopy), findsOneWidget);
    await expectHeldForRateLimit(
      tester,
      find.byKey(const ValueKey('page-retry')),
    );
  });

  testWidgets('says the session ended when the read is refused for it', (
    tester,
  ) async {
    pages.getFailure = const PageFailure(PageFailureKind.sessionExpired);
    await openPage(tester, '/privacy');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-retry')));

    expect(
      find.text('Your session is no longer valid. Please sign in again.'),
      findsOneWidget,
    );
  });

  testWidgets('offers a retry when the page could not be read', (tester) async {
    pages.getFailure = const PageFailure(PageFailureKind.network);
    await openPage(tester, '/privacy');
    await pumpUntilFound(tester, find.byKey(const ValueKey('page-retry')));

    pages.getFailure = null;
    await tester.tap(find.byKey(const ValueKey('page-retry')));
    await pumpUntilFound(tester, find.text('How we keep your data.'));
  });

  group('a link in the body', () {
    testWidgets('opens a screen of the app in the app', (tester) async {
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      await tapLink(tester, 'series');
      await tester.pump();

      expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
      expect(browser.opened, isEmpty);
    });

    testWidgets('opens another published page in the app', (tester) async {
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      await tapLink(tester, 'privacy policy');
      await pumpUntilFound(tester, find.text('How we keep your data.'));

      expect(router.state.uri.path, AppRoutes.publishedPagePath('/privacy'));
      expect(browser.opened, isEmpty);
    });

    testWidgets('hands another site to the browser', (tester) async {
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      await tapLink(tester, 'cookie policy');
      await tester.pump();

      expect(browser.opened, [Uri.parse('https://elsewhere.example/cookies')]);
    });

    testWidgets('goes nowhere when it names no page the app may open', (
      tester,
    ) async {
      const refused = {
        'script': 'javascript:alert(1)',
        'local': 'file:///etc/hosts',
        'protocol-relative': '//evil.example/path',
        'intent': 'intent://scan#Intent;end',
      };
      pages.pages = [
        PublishedPage(
          slug: '/links',
          title: 'Links',
          contentMarkdown: [
            for (final MapEntry(key: text, value: href) in refused.entries)
              '[$text]($href)',
          ].join('\n\n'),
          locale: 'en',
        ),
      ];
      await openPage(tester, '/links');
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));

      for (final text in refused.keys) {
        await tapLink(tester, text);
        await tester.pump();
      }

      expect(browser.opened, isEmpty);
      expect(router.state.uri.path, AppRoutes.publishedPagePath('/links'));
    });
  });

  group('an image in the body', () {
    /// Opens a page that embeds each of [images], keyed by its alt text.
    Future<void> openPageWithImages(
      WidgetTester tester,
      Map<String, String> images, {
      PublicSite? site = const PublicSite(host: 'shop.example'),
    }) async {
      pages.pages = [
        PublishedPage(
          slug: '/images',
          title: 'Images',
          contentMarkdown: [
            for (final MapEntry(key: alt, value: address) in images.entries)
              '![$alt]($address)',
          ].join('\n\n'),
          locale: 'en',
        ),
      ];
      await openPage(tester, '/images', site: site);
      await pumpUntilFound(tester, find.byKey(const ValueKey('page-body')));
    }

    /// The addresses the page fetches its images from, by alt text.
    Map<String?, String> fetched(WidgetTester tester) => {
      for (final image in tester.widgetList<Image>(find.byType(Image)))
        image.semanticLabel: (image.image as NetworkImage).url,
    };

    testWidgets('is fetched from an https address or a path on the site', (
      tester,
    ) async {
      await openPageWithImages(tester, {
        'absolute': 'https://cdn.example/a.png',
        'path': '/images/a.png',
      });

      expect(fetched(tester), {
        'absolute': 'https://cdn.example/a.png',
        'path': 'https://shop.example/images/a.png',
      });
    });

    testWidgets('is its alt text at any other address', (tester) async {
      const refused = {
        'local': 'file:///etc/hosts',
        'asset': 'resource:icon.png',
        'insecure': 'http://shop.example/a.png',
        'protocol-relative': '//evil.example/a.png',
      };
      await openPageWithImages(tester, refused);

      expect(find.byType(Image), findsNothing);
      for (final alt in refused.keys) {
        expect(find.text(alt), findsOneWidget);
      }
    });

    testWidgets('is its alt text at a path when the app has no site', (
      tester,
    ) async {
      await openPageWithImages(tester, {'path': '/images/a.png'}, site: null);

      expect(find.byType(Image), findsNothing);
      expect(find.text('path'), findsOneWidget);
    });
  });

  group('a Japanese page', () {
    const markdown = '利用規約はWeb版と[Summer Days](/series/SERIES)外伝に適用されます。';
    const text = '利用規約はWeb版とSummer Days外伝に適用されます。';
    final body = find.byWidgetPredicate(
      (widget) => widget is RichText && widget.text.toPlainText() == text,
    );

    Future<RenderParagraph> openJapanesePage(WidgetTester tester) async {
      tester.platformDispatcher.localesTestValue = const [Locale('ja')];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      pages.pages = [
        PublishedPage(
          slug: '/legal/terms',
          title: '利用規約',
          contentMarkdown: markdown.replaceFirst('SERIES', seriesId),
          locale: 'ja',
        ),
      ];
      await openPage(tester, '/legal/terms');
      await pumpUntilFound(tester, body);
      return tester.renderObject<RenderParagraph>(body);
    }

    testWidgets('spaces CJK text from a Latin word and a link', (tester) async {
      final paragraph = await openJapanesePage(tester);

      final spacing = _spacing(paragraph.text);
      final base = spacing.first.$2;
      final gap = paragraph.text.style!.fontSize! / 8;
      expect(
        [
          for (final (character, letterSpacing) in spacing)
            if (letterSpacing != base) (character, letterSpacing - base),
        ],
        [('は', gap), ('b', gap), ('と', gap), ('s', gap)],
      );
    });

    testWidgets('follows the link', (tester) async {
      final paragraph = await openJapanesePage(tester);

      final start = text.indexOf('Summer');
      final box = paragraph
          .getBoxesForSelection(
            TextSelection(baseOffset: start, extentOffset: start + 6),
          )
          .first;
      await tester.tapAt(paragraph.localToGlobal(box.toRect().center));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('series-detail-body')),
      );

      expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
    });

    testWidgets('copies the text the Markdown holds', (tester) async {
      String? copied;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copied =
                (call.arguments as Map<Object?, Object?>)['text'] as String?;
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      await openJapanesePage(tester);

      // The selection area's own focus, which takes the shortcuts.
      Focus.of(tester.element(body)).requestFocus();
      await tester.pump();
      await tester.sendKeyDownEvent(LogicalKeyboardKey.control);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyC);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.control);
      await tester.pump();

      expect(copied, text);
    });
  });
}

/// Every character of [span], with the letter spacing it is drawn with.
List<(String, double)> _spacing(InlineSpan span) {
  final characters = <(String, double)>[];
  void visit(InlineSpan span, double inherited) {
    if (span is! TextSpan) {
      return;
    }
    final letterSpacing = span.style?.letterSpacing ?? inherited;
    for (final character in (span.text ?? '').characters) {
      characters.add((character, letterSpacing));
    }
    for (final child in span.children ?? const <InlineSpan>[]) {
      visit(child, letterSpacing);
    }
  }

  visit(span, 0);
  return characters;
}
