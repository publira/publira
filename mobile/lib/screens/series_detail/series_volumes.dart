import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/follow_tenant_link.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/links/tenant_link.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/buy_bundle_button.dart';
import 'package:publira/purchase/payment_lock.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/screens/series_detail/purchase_state_failure.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The volumes of a series, each with the purchase this reader is offered of
/// it, under a field for a promotion code where one could be used.
///
/// A sliver, so that a volume below the fold is built once the reader nears
/// it.
class SeriesVolumes extends StatelessWidget {
  const SeriesVolumes({
    super.key,
    required this.series,
    required this.volumes,
    required this.holdings,
    required this.holdingsFailed,
    required this.terms,
    required this.promotion,
    required this.lock,
    required this.onPromotionChanged,
    required this.onOpened,
    required this.onRefused,
  });

  final SeriesItem series;
  final List<VolumeItem> volumes;

  /// What this reader holds of the series, or `null` while that is unknown,
  /// when no volume offers a purchase.
  final SeriesPurchaseState? holdings;

  /// Whether [holdings] could not be read, which is said above the volumes.
  final bool holdingsFailed;

  final SellingTerms terms;

  /// What the code the reader entered makes of the volumes.
  final PromotionCodeState promotion;

  /// Shared by the field and the volumes' buttons, so a checkout does not
  /// start without a code that is still being quoted.
  final PaymentLock lock;

  final ValueChanged<PromotionCodeState> onPromotionChanged;

  /// Called once a checkout has opened in the browser.
  final VoidCallback onOpened;

  /// Called when the API turned an offer down because it was out of date.
  final VoidCallback onRefused;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return SliverList.list(
      children: [
        const SizedBox(height: 24),
        AutospacedText(
          messages.seriesVolumesHeading,
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        if (holdingsFailed)
          PurchaseStateFailure(
            key: const ValueKey('series-volumes-ownership-failed'),
            message: messages.seriesVolumeOwnershipFailed,
          ),
        ?_promotionCodeField(context),
        for (final volume in volumes)
          _VolumeTile(
            volume: volume,
            series: series,
            currency: terms.currency,
            taxIncluded: terms.taxIncluded,
            control: _volumeControl(messages, volume),
          ),
      ],
    );
  }

  /// What a volume's card offers this reader: that they already own every
  /// episode in it, which is said whether or not the tenant sells it; the
  /// purchase where the app sells through the web checkout; and the website
  /// named without a link where it sells through the store, which has no
  /// product for a volume. `null` while what the reader owns is unknown.
  Widget? _volumeControl(AppMessages messages, VolumeItem volume) {
    final holdings = this.holdings;
    if (holdings == null) {
      return null;
    }
    if (holdings.owns(volume)) {
      return AutospacedText(
        key: ValueKey('volume-owned-${volume.publicId}'),
        messages.seriesVolumeOwned,
      );
    }
    if (!terms.acceptsPayments) {
      return null;
    }
    if (!terms.sellsOnWeb) {
      return AutospacedText(
        key: ValueKey('volume-sold-on-web-${volume.publicId}'),
        messages.purchaseSoldOnWeb,
      );
    }
    final sale = PromotionCodeSale.volume(volume.id);
    final quote = promotion.quoteOf(sale);
    final currency = terms.currency;
    final code = promotion.codeFor(sale);
    // Without a code the card's own line names the price, so the button need
    // not. With one the button says what the checkout will charge.
    final discounted = quote != null && currency != null;
    return BuyBundleButton(
      key: ValueKey('volume-buy-${volume.publicId}'),
      label: !discounted
          ? messages.seriesVolumeBuy
          : terms.taxIncluded
          ? messages.purchaseBuyTaxIncluded(
              price: messages.formatPrice(quote.price, currency),
            )
          : messages.purchaseBuy(
              price: messages.formatPrice(quote.price, currency),
            ),
      listPrice: discounted
          ? messages.formatPrice(quote.listPrice, currency)
          : null,
      start: (repository, _, provider) => repository.startVolumeCheckout(
        volume.id,
        promotionCode: code,
        provider: provider,
      ),
      onRefused: onRefused,
      onOpened: onOpened,
      lock: lock,
      onPromotionCodeRefused: (reason) => onPromotionChanged(
        RefusedPromotionCode(code: promotion.code, reason: reason),
      ),
    );
  }

  /// The field for a promotion code, once above the volumes, for a signed-in
  /// reader who can still buy one of them: `null` for anyone else, and where
  /// the tenant sells through the store, which has no product for a volume.
  /// The rest of the series takes no code.
  ///
  /// One lookup quotes [promotionCodeMaxSales] volumes, which is also the most
  /// the server lets a series hold. A volume past that keeps its price and is
  /// bought without the code: a second call would spend another of the few
  /// lookups a reader has.
  Widget? _promotionCodeField(BuildContext context) {
    final holdings = this.holdings;
    if (holdings == null ||
        !terms.acceptsPayments ||
        !terms.acceptsPromotionCodes ||
        !terms.sellsOnWeb ||
        !AuthScope.of(context).isSignedIn) {
      return null;
    }
    final sales = [
      for (final volume in volumes)
        if (!holdings.owns(volume)) PromotionCodeSale.volume(volume.id),
    ].take(promotionCodeMaxSales).toList();
    if (sales.isEmpty) {
      return null;
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: PromotionCodeField(
        sales: sales,
        store: false,
        state: promotion,
        onChanged: onPromotionChanged,
        lock: lock,
      ),
    );
  }
}

/// One volume of the series: its cover, its title, how many episodes it holds
/// and what it costs, [control] under them, and the bookstores selling its
/// printed book under that.
class _VolumeTile extends StatelessWidget {
  const _VolumeTile({
    required this.volume,
    required this.series,
    required this.currency,
    required this.taxIncluded,
    required this.control,
  });

  final VolumeItem volume;
  final SeriesItem series;

  /// The currency the price is shown in, or `null` while the tenant's could
  /// not be read, when the card shows no price.
  final String? currency;

  /// Whether the price says it includes tax.
  final bool taxIncluded;

  /// What the reader can do about the volume, or `null` for nothing.
  final Widget? control;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    final currency = this.currency;
    final control = this.control;
    return Padding(
      key: ValueKey('series-volume-${volume.publicId}'),
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // A volume is a book, so its cover stands upright, and the series'
          // eye-catch stands in where it has none.
          SizedBox(
            width: 64,
            child: EyeCatchCover(
              kind: 'volume',
              id: volume.publicId,
              variants: volume.coverVariants.isEmpty
                  ? series.eyeCatchVariants
                  : volume.coverVariants,
              requestHeaders: series.imageRequestHeaders,
              preferredTypes: const [eyeCatchPortrait, eyeCatchSquare],
              aspectRatio: 3 / 4,
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                AutospacedText(volume.title, style: theme.textTheme.titleSmall),
                const SizedBox(height: 4),
                AutospacedText(
                  messages.formatDetails([
                    messages.seriesEpisodeCount(
                      count: volume.episodeIds.length,
                    ),
                    if (currency != null)
                      messages.formatOfferedPrice(
                        volume.price,
                        currency,
                        taxIncluded: taxIncluded,
                      ),
                  ]),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
                if (control != null) ...[const SizedBox(height: 8), control],
                if (volume.bookstoreLinks.isNotEmpty)
                  _BookstoreLinks(volume: volume),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The bookstores selling [volume]'s printed book, under **Buy the book**, a
/// button each in the order the console saved them.
///
/// Each opens in the system browser and never inside the app, so a bookstore
/// the reader is signed in to there keeps that session. A run with no browser
/// shows none of them.
class _BookstoreLinks extends StatelessWidget {
  const _BookstoreLinks({required this.volume});

  final VolumeItem volume;

  @override
  Widget build(BuildContext context) {
    if (LinkScope.maybeOf(context)?.browser == null) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    return Padding(
      key: ValueKey('volume-bookstore-links-${volume.publicId}'),
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AutospacedText(
            messages.seriesVolumeBookstoreLinksHeading,
            style: theme.textTheme.labelLarge?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 4),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final (index, link) in volume.bookstoreLinks.indexed)
                OutlinedButton.icon(
                  key: ValueKey(
                    'volume-bookstore-link-${volume.publicId}-$index',
                  ),
                  icon: const Icon(Icons.open_in_new),
                  label: AutospacedText(link.label),
                  onPressed: () =>
                      followTenantLink(context, ExternalDestination(link.url)),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
