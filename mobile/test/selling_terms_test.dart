import 'package:flutter_test/flutter_test.dart';
import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';

import 'support/fake_purchase.dart';

/// Refuses the reads [failing] names, and answers the others as the fake does.
class _PartlyFailingPurchases extends FakePurchaseRepository {
  _PartlyFailingPurchases(this.failing, {super.route}) {
    tenantInvoice = const TenantInvoice(taxRateBps: 1000);
    promotionCodes = true;
  }

  final Set<String> failing;

  Future<T> _unless<T>(String read, Future<T> Function() answer) async {
    if (failing.contains(read)) {
      throw const PurchaseFailure(PurchaseFailureKind.unexpected);
    }
    return answer();
  }

  @override
  Future<bool> acceptsPayments() =>
      _unless('acceptsPayments', super.acceptsPayments);

  @override
  Future<String> currency() => _unless('currency', super.currency);

  @override
  Future<AppPurchaseRoute> appPurchaseRoute() =>
      _unless('appPurchaseRoute', super.appPurchaseRoute);

  @override
  Future<TenantInvoice> invoice() => _unless('invoice', super.invoice);

  @override
  Future<bool> acceptsPromotionCodes() =>
      _unless('acceptsPromotionCodes', super.acceptsPromotionCodes);
}

void main() {
  Future<SellingTerms> read({
    Set<String> failing = const {},
    AppPurchaseRoute route = AppPurchaseRoute.externalCheckout,
  }) => readSellingTerms(_PartlyFailingPurchases(failing, route: route));

  test('carries what the tenant answers', () async {
    final terms = await read();

    expect(terms.acceptsPayments, isTrue);
    expect(terms.currency, 'JPY');
    expect(terms.taxIncluded, isTrue);
    expect(terms.acceptsPromotionCodes, isTrue);
    expect(terms.sellsOnWeb, isTrue);
    expect(terms.sellsInStore, isFalse);
  });

  test('sells nothing for a tenant that takes no payments', () async {
    final terms = await readSellingTerms(
      FakePurchaseRepository(payments: false),
    );

    expect(terms.acceptsPayments, isFalse);
  });

  test('sells nothing when whether the tenant takes payments cannot be '
      'read', () async {
    final terms = await read(failing: {'acceptsPayments'});

    expect(terms.acceptsPayments, isFalse);
  });

  test('sells nothing on a route that cannot be read', () async {
    final terms = await read(failing: {'appPurchaseRoute'});

    expect(terms.acceptsPayments, isFalse);
    expect(terms.sellsOnWeb, isFalse);
    expect(terms.sellsInStore, isFalse);
  });

  test('sells nothing on the web without a currency', () async {
    final terms = await read(failing: {'currency'});

    expect(terms.acceptsPayments, isFalse);
    expect(terms.currency, isNull);
  });

  test('sells in the store without a currency', () async {
    final terms = await read(
      failing: {'currency'},
      route: AppPurchaseRoute.store,
    );

    expect(terms.acceptsPayments, isTrue);
    expect(terms.sellsInStore, isTrue);
    expect(terms.currency, isNull);
  });

  test('still sells when the invoice and the promotion codes cannot be '
      'read', () async {
    final terms = await read(failing: {'invoice', 'acceptsPromotionCodes'});

    expect(terms.acceptsPayments, isTrue);
    expect(terms.taxIncluded, isFalse);
    expect(terms.acceptsPromotionCodes, isFalse);
  });
}
