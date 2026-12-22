/// @docImport 'package:publira/screens/delete_account_screen.dart';
library;

import 'package:material_ui/material_ui.dart';
import 'package:publira/coins/coin_failure.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What deleting the account does to the plan the reader holds.
enum PlanConsequence {
  /// The tenant's web checkout bills it, so it is canceled with the account.
  canceled,

  /// The reader has canceled it already, and it ends with the account rather
  /// than with its period.
  endsEarly,

  /// A store bills it, and goes on doing so until the reader cancels it
  /// there.
  billedByAppStore,
  billedByGooglePlay,

  /// The plan could not be read. A reader who subscribed in the app must not
  /// be left to assume that the deletion stops the store's billing.
  unknown,
}

/// What this reader loses with the account, for [DeleteAccountScreen] to say
/// before they confirm it.
class DeletionConsequences {
  const DeletionConsequences({
    this.plan,
    this.storeProductId = '',
    this.coins,
    this.hasSavedEpisodes = false,
  });

  /// `null` for a reader who holds no plan.
  final PlanConsequence? plan;

  /// The product a plan Google Play bills is sold as, which its page of
  /// subscriptions is opened on.
  final String storeProductId;

  /// The coins the reader holds, or `null` when they hold none or the balance
  /// could not be read.
  final CoinBalance? coins;

  /// Whether the device holds episodes saved for this account, which go with
  /// it. The free ones it holds for every reader stay.
  final bool hasSavedEpisodes;

  /// The store that goes on billing the reader, or `null` when none does.
  InAppPurchaseStore? get billingStore => switch (plan) {
    PlanConsequence.billedByAppStore => InAppPurchaseStore.appStore,
    PlanConsequence.billedByGooglePlay => InAppPurchaseStore.googlePlay,
    _ => null,
  };

  /// Reads what the reader [readerId] names holds. It never throws: the
  /// reader can delete the account whatever could not be read.
  static Future<DeletionConsequences> read({
    required PurchaseRepository? purchase,
    required CoinRepository? coins,
    required OfflineLibrary? library,
    required String readerId,
    required String locale,
  }) async {
    final (plan, balance, hasSavedEpisodes) = await (
      _readPlan(purchase),
      _readCoins(coins, locale),
      _readSavedEpisodes(library, readerId),
    ).wait;
    return DeletionConsequences(
      plan: plan.consequence,
      storeProductId: plan.productId,
      coins: balance,
      hasSavedEpisodes: hasSavedEpisodes,
    );
  }

  static Future<({PlanConsequence? consequence, String productId})> _readPlan(
    PurchaseRepository? purchase,
  ) async {
    final MySubscription? subscription;
    try {
      subscription = await purchase?.mySubscription();
    } on PurchaseFailure {
      return (consequence: PlanConsequence.unknown, productId: '');
    }
    if (subscription == null || !subscription.status.held) {
      return (consequence: null, productId: '');
    }
    return (
      consequence: subscription.cancelAtPeriodEnd
          ? PlanConsequence.endsEarly
          : switch (subscription.store) {
              InAppPurchaseStore.appStore => PlanConsequence.billedByAppStore,
              InAppPurchaseStore.googlePlay =>
                PlanConsequence.billedByGooglePlay,
              null => PlanConsequence.canceled,
            },
      productId: subscription.productId,
    );
  }

  /// Asked whichever way the tenant's app sells: an app that shows nothing
  /// about coins still deletes the ones the reader bought on the site.
  static Future<CoinBalance?> _readCoins(
    CoinRepository? coins,
    String locale,
  ) async {
    try {
      final balance = await coins?.balance(locale: locale);
      return balance != null && balance.coins > 0 ? balance : null;
    } on CoinFailure {
      return null;
    }
  }

  static Future<bool> _readSavedEpisodes(
    OfflineLibrary? library,
    String readerId,
  ) async {
    final storage = await library?.readStorage() ?? OfflineStorage.empty;
    return storage.episodes.any((stored) => stored.episode.ownerId == readerId);
  }
}

/// Lists [consequences], with the way to the store where it is the reader who
/// has to cancel the plan.
class DeletionConsequenceList extends StatelessWidget {
  const DeletionConsequenceList({
    super.key,
    required this.consequences,
    required this.offersStore,
    required this.onManageSubscription,
  });

  final DeletionConsequences consequences;

  /// Whether this run can open the store's page of subscriptions.
  final bool offersStore;

  /// `null` while the page is being opened.
  final VoidCallback? onManageSubscription;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final coins = consequences.coins;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 8,
      children: [
        AutospacedText(messages.deleteAccountConsequencesLead),
        if (consequences.plan case final plan?)
          _Consequence(
            key: const ValueKey('delete-account-consequence-plan'),
            text: switch (plan) {
              PlanConsequence.canceled =>
                messages.deleteAccountConsequenceSubscription,
              PlanConsequence.endsEarly =>
                messages.deleteAccountConsequenceSubscriptionCanceled,
              PlanConsequence.billedByAppStore =>
                messages.deleteAccountConsequenceSubscriptionAppStore,
              PlanConsequence.billedByGooglePlay =>
                messages.deleteAccountConsequenceSubscriptionGooglePlay,
              PlanConsequence.unknown =>
                messages.deleteAccountConsequenceSubscriptionUnknown,
            },
            action: consequences.billingStore == null || !offersStore
                ? null
                : OutlinedButton(
                    key: const ValueKey('delete-account-manage-subscription'),
                    onPressed: onManageSubscription,
                    child: AutospacedText(messages.accountManageSubscription),
                  ),
          ),
        if (coins != null)
          _Consequence(
            key: const ValueKey('delete-account-consequence-coins'),
            text: messages.deleteAccountConsequenceCoins(
              coinName: coins.coinName,
              count: coins.coins,
            ),
          ),
        _Consequence(text: messages.deleteAccountConsequencePurchases),
        if (consequences.hasSavedEpisodes)
          _Consequence(
            key: const ValueKey('delete-account-consequence-downloads'),
            text: messages.deleteAccountConsequenceDownloads,
          ),
        _Consequence(text: messages.deleteAccountConsequenceRecords),
      ],
    );
  }
}

class _Consequence extends StatelessWidget {
  const _Consequence({super.key, required this.text, this.action});

  final String text;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: 8,
      children: [
        const ExcludeSemantics(child: AutospacedText('•')),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: 8,
            children: [AutospacedText(text), ?action],
          ),
        ),
      ],
    );
  }
}
