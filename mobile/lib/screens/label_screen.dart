import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/catalog/paged_series_sliver.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/published_label.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// A label: its artwork, and its published series, one cursor page at a time.
///
/// `/labels/:labelId` reads `GetPublishedLabelDetail`: the label's artwork and
/// name above its published series in title order. A label that does not
/// exist is said not to, and a read the API could not answer offers a retry.
/// The API alone answers it.
///
/// A reader reaches a label from the search screen and from the label on a
/// row of the catalog list.
class LabelScreen extends StatefulWidget {
  const LabelScreen({super.key, required this.labelId});

  final String labelId;

  @override
  State<LabelScreen> createState() => _LabelScreenState();
}

class _LabelScreenState extends State<LabelScreen> {
  CatalogRepository? _catalog;
  String? _locale;
  CatalogPager<SeriesItem, PublishedLabel, CatalogFailure>? _pager;

  /// Reads the label again whenever the repository or the locale changes, for
  /// the reason the author screen does.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (identical(catalog, _catalog) && locale == _locale) {
      return;
    }
    _catalog = catalog;
    _locale = locale;
    Future<CatalogPageRead<SeriesItem, PublishedLabel>?> read(
      String token,
    ) async {
      final detail = await catalog.getLabelDetail(
        widget.labelId,
        locale: locale,
        token: token,
      );
      if (detail == null) {
        return null;
      }
      return CatalogPageRead(
        items: detail.series.series,
        nextToken: detail.series.nextToken,
        header: detail.label,
      );
    }

    (_pager ??= CatalogPager(read)).restart(read);
  }

  @override
  void dispose() {
    _pager?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final pager = _pager!;
    return ListenableBuilder(
      listenable: pager,
      builder: (context, child) {
        final label = pager.header;
        return Scaffold(
          appBar: AppBar(
            title: AutospacedText(label?.name ?? messages.labelTitle),
          ),
          body: _body(messages, pager, label),
        );
      },
    );
  }

  Widget _body(
    AppMessages messages,
    CatalogPager<SeriesItem, PublishedLabel, CatalogFailure> pager,
    PublishedLabel? label,
  ) {
    if (pager.notFound) {
      return CatalogMessage(
        key: const ValueKey('label-not-found'),
        message: messages.labelNotFound(id: widget.labelId),
        actionLabel: messages.commonBackToCatalog,
        onAction: () => context.goNamed('catalog'),
      );
    }
    final failure = pager.failure;
    if (failure != null) {
      return CatalogMessage(
        key: const ValueKey('label-error'),
        message: catalogFailureCopy(
          messages,
          failure,
          messages.labelLoadFailed,
        ),
        actionKey: const ValueKey('label-retry'),
        actionLabel: messages.commonRetry,
        onAction: pager.restart,
        failure: failure,
      );
    }
    if (label == null || pager.items == null) {
      return const Center(
        key: ValueKey('label-loading'),
        child: CircularProgressIndicator(),
      );
    }
    return CustomScrollView(
      key: const ValueKey('label-body'),
      slivers: [
        SliverToBoxAdapter(child: _LabelHeader(label: label)),
        PagedSeriesSliver(
          pager: pager,
          sectionKey: 'label-series',
          emptyMessage: messages.labelSeriesEmpty,
        ),
      ],
    );
  }
}

class _LabelHeader extends StatelessWidget {
  const _LabelHeader({required this.label});

  final PublishedLabel label;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (label.eyeCatchVariants.isNotEmpty) ...[
            // Capped for the reason the series banner is: a tablet's width
            // at 16:9 would push the series off the first screen.
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 220),
              child: EyeCatchCover(
                kind: 'label',
                id: label.id,
                variants: label.eyeCatchVariants,
                requestHeaders: label.imageRequestHeaders,
                preferredTypes: const [eyeCatchLandscape, eyeCatchSquare],
                aspectRatio: 16 / 9,
              ),
            ),
            const SizedBox(height: 16),
          ],
          AutospacedText(label.name, style: theme.textTheme.headlineSmall),
          if (label.seriesCount case final count?) ...[
            const SizedBox(height: 4),
            AutospacedText(
              messages.commonSeriesCount(count: messages.formatInteger(count)),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
          const SizedBox(height: 24),
          AutospacedText(
            messages.labelSeriesHeading,
            style: theme.textTheme.titleMedium,
          ),
        ],
      ),
    );
  }
}
