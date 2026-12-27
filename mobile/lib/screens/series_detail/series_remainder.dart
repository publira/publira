import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/purchase/buy_bundle_button.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/screens/series_detail/purchase_state_failure.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Every episode of the series the reader does not own yet, in one checkout,
/// where the app sells through the web checkout and the API quotes a sale:
/// how many, at what price, and what the series takes off buying them one
/// by one. A quote that could not be read says so in its place.
class SeriesRemainder extends StatelessWidget {
  const SeriesRemainder({
    super.key,
    required this.seriesInternalId,
    required this.remainder,
    required this.holdingsFailed,
    required this.terms,
    required this.onOpened,
    required this.onRefused,
  });

  final String seriesInternalId;

  /// What the checkout would sell this reader, or `null` when it would sell
  /// nothing or that is unknown.
  final SeriesRemainderOffer? remainder;

  /// Whether what the reader holds, which [remainder] is quoted from, could
  /// not be read.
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
    final remainder = this.remainder;
    if (remainder == null) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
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
          if (remainder.discountPercent > 0) ...[
            const SizedBox(height: 4),
            AutospacedText(
              key: const ValueKey('series-remainder-discount'),
              messages.seriesRemainderDiscount(
                listPrice: messages.formatPrice(remainder.listPrice, currency),
                percent: messages.formatPercent(remainder.discountPercent),
              ),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
