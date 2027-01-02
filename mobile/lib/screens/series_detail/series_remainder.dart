import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/buy_bundle_button.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/screens/series_detail/purchase_state_failure.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Every episode of the series the reader does not own yet, in one checkout,
/// where the app sells through the web checkout and the API quotes a sale:
/// how many, at what price, and what the series takes off buying them one
/// by one. A quote that could not be read says so in its place.
///
/// The sale is of permanent copies, so it holds episodes the reader can read
/// without it: one their plan opens, and one in a free window. A line for each
/// says so, since the rows below mark those episodes as open to them while the
/// price counts them. Neither says for how long a copy can be read, which is
/// each episode's own reading period to set.
class SeriesRemainder extends StatelessWidget {
  const SeriesRemainder({
    super.key,
    required this.seriesInternalId,
    required this.episodes,
    required this.holdings,
    required this.holdingsFailed,
    required this.terms,
    required this.onOpened,
    required this.onRefused,
  });

  final String seriesInternalId;

  /// Every episode the series screen lists.
  final List<EpisodeItem> episodes;

  /// What the reader holds of the series and the sale quoted from it, or
  /// `null` while that is unknown.
  final SeriesPurchaseState? holdings;

  /// Whether [holdings] could not be read.
  final bool holdingsFailed;

  final SellingTerms terms;

  /// Called once the checkout has opened in the browser.
  final VoidCallback onOpened;

  /// Called when the API turned the offer down because it was out of date.
  final VoidCallback onRefused;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final currency = terms.currency;
    if (!terms.acceptsPayments || !terms.sellsOnWeb || currency == null) {
      return const SizedBox.shrink();
    }
    if (holdingsFailed) {
      return PurchaseStateFailure(
        key: const ValueKey('series-remainder-failed'),
        message: messages.seriesRemainderFailed,
      );
    }
    final holdings = this.holdings;
    final remainder = holdings?.remainder;
    if (holdings == null || remainder == null) {
      return const SizedBox.shrink();
    }
    final forSale = holdings.leftToSell(episodes);
    final now = clock.now();
    final price = messages.formatPrice(remainder.price, currency);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          BuyBundleButton(
            key: const ValueKey('series-remainder-buy'),
            label: terms.taxIncluded
                ? messages.seriesRemainderBuyTaxIncluded(
                    count: remainder.episodeCount,
                    price: price,
                  )
                : messages.seriesRemainderBuy(
                    count: remainder.episodeCount,
                    price: price,
                  ),
            start: (repository, locale, provider) =>
                repository.startSeriesRemainderCheckout(
                  seriesInternalId,
                  locale: locale,
                  provider: provider,
                ),
            onRefused: onRefused,
            onOpened: onOpened,
          ),
          if (remainder.discountPercent > 0)
            _RemainderNote(
              key: const ValueKey('series-remainder-discount'),
              messages.seriesRemainderDiscount(
                listPrice: messages.formatPrice(remainder.listPrice, currency),
                percent: messages.formatPercent(remainder.discountPercent),
              ),
            ),
          if (forSale.any(
            (episode) =>
                holdings.entitlementSources[episode.id] ==
                EpisodeEntitlementSource.subscription,
          ))
            _RemainderNote(
              key: const ValueKey('series-remainder-plan-note'),
              messages.seriesRemainderPlanNote,
            ),
          if (forSale.any((episode) => episode.isFreeAt(now)))
            _RemainderNote(
              key: const ValueKey('series-remainder-free-period-note'),
              messages.seriesRemainderFreePeriodNote,
            ),
        ],
      ),
    );
  }
}

/// A line under the button about what the sale holds.
class _RemainderNote extends StatelessWidget {
  const _RemainderNote(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: AutospacedText(
        text,
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        ),
      ),
    );
  }
}
