import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';

/// Whether, how, and at what tax label the tenant sells in this app, which
/// every screen that offers a purchase decides from.
class SellingTerms {
  const SellingTerms({
    this.acceptsPayments = false,
    this.route,
    this.currency,
    this.taxIncluded = false,
    this.acceptsPromotionCodes = false,
  });

  /// A tenant whose terms are not read yet, which is offered no purchase.
  static const none = SellingTerms();

  /// Whether a purchase can be offered at all: the tenant takes payments, and
  /// what its [route] needs was read. The web checkout needs a [currency] to
  /// name its prices in, while the store states its own.
  final bool acceptsPayments;

  /// `null` until it is read or when it cannot be.
  final AppPurchaseRoute? route;

  /// The tenant's currency, `null` until it is read or when it cannot be.
  final String? currency;

  /// Whether the tenant states a tax rate, which the prices the app shows
  /// then say they include. False while it could not be read.
  final bool taxIncluded;

  /// Whether the tenant holds a promotion code, so a purchase offers a field
  /// for one. False while it could not be read.
  final bool acceptsPromotionCodes;

  bool get sellsOnWeb => route == AppPurchaseRoute.externalCheckout;
  bool get sellsInStore => route == AppPurchaseRoute.store;
}

/// Reads the tenant's [SellingTerms] from [purchase].
///
/// A term that cannot be read is taken for the answer that offers less, so
/// the app offers nothing it could not complete and no screen fails over it.
Future<SellingTerms> readSellingTerms(PurchaseRepository purchase) async {
  final (accepts, currency, route, invoice, promotionCodes) = await (
    purchase.acceptsPayments().onError<PurchaseFailure>((_, _) => false),
    purchase
        .currency()
        .then<String?>((currency) => currency)
        .onError<PurchaseFailure>((_, _) => null),
    purchase
        .appPurchaseRoute()
        .then<AppPurchaseRoute?>((route) => route)
        .onError<PurchaseFailure>((_, _) => null),
    purchase.invoice().onError<PurchaseFailure>((_, _) => TenantInvoice.none),
    purchase.acceptsPromotionCodes().onError<PurchaseFailure>((_, _) => false),
  ).wait;
  return SellingTerms(
    acceptsPayments:
        accepts &&
        (route == AppPurchaseRoute.store ||
            route == AppPurchaseRoute.externalCheckout && currency != null),
    route: route,
    currency: currency,
    taxIncluded: invoice.taxIncluded,
    acceptsPromotionCodes: promotionCodes,
  );
}
