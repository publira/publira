import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/links/follow_tenant_link.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/pages/page_failure.dart';
import 'package:publira/pages/page_repository.dart';
import 'package:publira/pages/published_page.dart';
import 'package:publira/typography/autospaced_markdown.dart';
import 'package:publira/typography/autospaced_text.dart';

/// A page the tenant published — its terms of service, its privacy policy,
/// or anything else it writes — set in the app rather than in a browser, from
/// the Markdown `PublicPagesService/GetPublishedPage` answers with, in the
/// app's language where the page is translated into it. The page is online
/// only.
///
/// A link in the body goes where an announcement's link goes: a screen of the
/// app, another published page, or the browser for another site. Anything
/// else the text names, `javascript:` or a local file among them, is left
/// inert. An image in the page is fetched only from an `https` address.
class PublishedPageScreen extends StatefulWidget {
  const PublishedPageScreen({super.key, required this.slug});

  /// In storage form (`/privacy`).
  final String slug;

  @override
  State<PublishedPageScreen> createState() => _PublishedPageScreenState();
}

class _PublishedPageScreenState extends State<PublishedPageScreen> {
  /// The locale the page was last asked for, which a change of the device's
  /// language moves, reading the page again.
  Locale? _locale;
  late Future<PublishedPage?> _future;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final locale = Localizations.localeOf(context);
    if (locale == _locale) {
      return;
    }
    _locale = locale;
    _future = _load();
  }

  /// The page, or `null` when none is published at the slug.
  Future<PublishedPage?> _load() async {
    final repository = PageScope.maybeOf(context);
    final locale = Localizations.localeOf(context);
    if (repository == null) {
      throw const PageFailure(PageFailureKind.unexpected);
    }
    try {
      return await repository.get(widget.slug, locale: locale.toLanguageTag());
    } on PageFailure catch (failure) {
      if (failure.kind == PageFailureKind.notFound) {
        return null;
      }
      rethrow;
    }
  }

  void _reload() {
    setState(() {
      _future = _load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    // The page stays on screen while it is read again in another language.
    return OneOffReadBuilder<PublishedPage>(
      future: _future,
      keepsValue: true,
      builder: (context, read) => Scaffold(
        appBar: AppBar(
          title: AutospacedText(switch (read) {
            OneOffReadLoaded(:final value) => value.title,
            _ => '',
          }),
        ),
        body: SafeArea(
          child: OneOffReadBody(
            read: read,
            sectionKey: 'page',
            notFound: CatalogMessage(
              key: const ValueKey('page-not-found'),
              message: messages.pagesNotFound,
            ),
            failureCopy: (failure) => _failureCopy(messages, failure),
            retryKey: const ValueKey('page-retry'),
            onRetry: _reload,
            builder: (context, page) => _body(messages, page),
          ),
        ),
      ),
    );
  }

  String _failureCopy(AppMessages messages, Object failure) {
    if (failure is! PageFailure) {
      return messages.pagesLoadFailed;
    }
    return switch (failure.kind) {
      PageFailureKind.network => messages.errorsRpcUnavailable,
      PageFailureKind.rateLimited => messages.errorsRpcRateLimited,
      PageFailureKind.sessionExpired => messages.errorsRpcUnauthenticated,
      PageFailureKind.notFound ||
      PageFailureKind.unexpected => messages.pagesLoadFailed,
    };
  }

  Widget _body(AppMessages messages, PublishedPage page) {
    final theme = Theme.of(context);
    final fallbackLanguage = page.fallbackLanguage(
      Localizations.localeOf(context),
    );
    return ReadableScrollPadding(
      padding: const EdgeInsets.all(16),
      builder: (context, padding) => ListView(
        key: ValueKey('page-${page.slug}'),
        padding: padding,
        children: [
          if (fallbackLanguage != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 24),
              child: AutospacedText(
                messages.pagesFallbackNotice(language: fallbackLanguage),
                key: const ValueKey('page-fallback-notice'),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ),
          if (page.contentMarkdown.trim().isEmpty)
            AutospacedText(
              messages.pagesBodyEmpty,
              key: const ValueKey('page-body-empty'),
              style: theme.textTheme.bodyLarge?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            )
          else
            AutospacedMarkdownBody(
              key: const ValueKey('page-body'),
              data: page.contentMarkdown,
              styleSheet: _styleSheet(theme),
              onTapLink: (text, href, title) {
                if (href == null) {
                  return;
                }
                final destination = tenantLinkDestinationFrom(context, href);
                if (destination != null) {
                  followTenantLink(context, destination);
                }
              },
              imageBuilder: (uri, title, alt) => _PageImage(uri: uri, alt: alt),
            ),
        ],
      ),
    );
  }

  /// Every heading one step above the body, as the site sets them: the level
  /// says where the reader is in the structure, not how loud it is.
  MarkdownStyleSheet _styleSheet(ThemeData theme) {
    final heading = theme.textTheme.titleLarge;
    return MarkdownStyleSheet(
      p: theme.textTheme.bodyLarge,
      h1: heading,
      h2: heading,
      h3: heading,
      h4: heading,
      h5: heading,
      h6: heading,
    );
  }
}

/// An image the page embeds, fetched only from an `https` address — on the
/// tenant site for a path — so the text cannot make the app read a local file
/// or a bundled asset.
class _PageImage extends StatelessWidget {
  const _PageImage({required this.uri, required this.alt});

  final Uri uri;
  final String? alt;

  @override
  Widget build(BuildContext context) {
    final url = _resolve(context);
    final fallback = alt == null || alt!.isEmpty
        ? const SizedBox.shrink()
        : AutospacedText(alt!);
    if (url == null) {
      return fallback;
    }
    return Image.network(
      url.toString(),
      semanticLabel: alt,
      errorBuilder: (context, error, stackTrace) => fallback,
    );
  }

  Uri? _resolve(BuildContext context) {
    if (uri.scheme == 'https' && uri.host.isNotEmpty) {
      return uri;
    }
    final site = LinkScope.maybeOf(context)?.site;
    final raw = uri.toString();
    if (site == null ||
        uri.hasScheme ||
        !raw.startsWith('/') ||
        raw.startsWith('//')) {
      return null;
    }
    return Uri.parse('https://${site.host}').resolveUri(uri);
  }
}
