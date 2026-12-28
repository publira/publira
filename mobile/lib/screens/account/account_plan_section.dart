import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The reader's plan: which one, and where it stands in the states a reader
/// can do something about — paid up and renewing, canceled and running out, a
/// payment to fix, or over. It is read when the screen is, again when the
/// reader comes back to the tab, and again when they come back to the app
/// from the billing portal, where they may have changed it.
///
/// A plan the tenant's web checkout bills offers **Manage billing**, which
/// opens the billing portal in the system browser, only where the app sells
/// through that checkout: an app that sells through the store does not send
/// the reader to an outside payment page. A plan a store bills is changed in
/// that store, which the section names, and **Manage subscription** opens the
/// store's own page of the reader's subscriptions.
///
/// Where the app sells through the store, **Restore purchases** asks the
/// store for the subscriptions it holds and confirms them, which is how a
/// plan bought on another phone reaches this account, and says what it
/// found. It is offered to a reader who holds no plan too, which is the
/// reader it is for.
///
/// Left out for a reader who has never subscribed in an app that does not
/// sell through the store, and in a build carrying no [PurchaseScope].
class AccountPlanSection extends StatefulWidget {
  const AccountPlanSection({super.key});

  @override
  State<AccountPlanSection> createState() => _AccountPlanSectionState();
}

class _AccountPlanSectionState extends State<AccountPlanSection> {
  MySubscription? _subscription;

  /// Whether the plan offers **Manage billing**.
  var _managesBilling = false;

  /// Whether the app sells through the store on this device, which offers
  /// **Restore purchases**.
  var _restores = false;
  var _failed = false;
  var _opening = false;
  var _restoring = false;
  var _reads = 0;

  /// Whether the billing portal or the store's subscriptions were handed to
  /// the browser since the plan was last read, so the reader's return to the
  /// app reads it again.
  var _portalOpened = false;

  /// Whether the account tab was on screen when last asked.
  var _active = true;
  var _started = false;

  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onResume: _resumed);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The tab stays mounted while another is on screen, from which the
    // reader may have subscribed, so coming back to it reads the plan again.
    final active = AppTabScope.isActive(context);
    final returned = active && !_active;
    _active = active;
    if (_started && !returned) {
      return;
    }
    _started = true;
    unawaited(_read());
  }

  void _resumed() {
    if (_portalOpened) {
      unawaited(_read());
    }
  }

  Future<void> _read() async {
    final read = ++_reads;
    _portalOpened = false;
    final purchase = PurchaseScope.repositoryOf(context);
    final launcher = PurchaseScope.maybeOf(context)?.launcher;
    final subscriber = PurchaseScope.maybeOf(context)?.storeSubscriber;
    if (purchase == null) {
      return;
    }
    MySubscription? subscription;
    var managesBilling = false;
    var restores = false;
    var failed = false;
    try {
      subscription = await purchase.mySubscription();
      final stripe = subscription != null && subscription.store == null;
      if ((stripe && launcher != null) || subscriber != null) {
        final route = await purchase.appPurchaseRoute();
        managesBilling =
            stripe &&
            launcher != null &&
            route == AppPurchaseRoute.externalCheckout;
        restores = subscriber != null && route == AppPurchaseRoute.store;
      }
    } on PurchaseFailure {
      // A route that cannot be read still shows the plan, with no way out of
      // the app it might not be allowed to offer.
      failed = subscription == null;
    }
    if (!mounted || read != _reads) {
      return;
    }
    setState(() {
      _subscription = subscription;
      _managesBilling = managesBilling;
      _restores = restores;
      _failed = failed;
    });
  }

  Future<void> _manageBilling() async {
    final purchase = PurchaseScope.maybeOf(context);
    if (purchase == null || _opening) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    void report(String message) =>
        messenger.showSnackBar(SnackBar(content: AutospacedText(message)));
    setState(() {
      _opening = true;
    });
    try {
      final url = await purchase.repository!.startBillingPortal();
      if (await purchase.launcher!.open(url)) {
        _portalOpened = true;
      } else {
        report(messages.accountBillingFailed);
      }
    } on PurchaseFailure catch (failure) {
      if (!mounted) {
        return;
      }
      switch (failure.kind) {
        case PurchaseFailureKind.sessionExpired:
          // The app has signed the reader out and offers the way back in.
          break;
        case PurchaseFailureKind.notSold:
          report(messages.accountErrorsBillingUnavailable);
        case PurchaseFailureKind.network:
          report(messages.errorsRpcUnavailable);
        case PurchaseFailureKind.rateLimited:
          report(messages.errorsRpcRateLimited);
        case PurchaseFailureKind.alreadyPurchased ||
            PurchaseFailureKind.gone ||
            PurchaseFailureKind.storeUnavailable ||
            PurchaseFailureKind.notSettled ||
            PurchaseFailureKind.otherAccount ||
            PurchaseFailureKind.transactionRefused ||
            PurchaseFailureKind.promotionCodeInvalid ||
            PurchaseFailureKind.promotionCodeExpired ||
            PurchaseFailureKind.promotionCodeExhausted ||
            PurchaseFailureKind.promotionCodeAlreadyRedeemed ||
            PurchaseFailureKind.promotionCodeNotApplicable ||
            PurchaseFailureKind.promotionCodeNotInApp ||
            PurchaseFailureKind.serverFault ||
            PurchaseFailureKind.unexpected:
          report(messages.accountBillingFailed);
      }
    } finally {
      if (mounted) {
        setState(() {
          _opening = false;
        });
      }
    }
  }

  /// Opens the store's page of the reader's subscriptions, where a plan the
  /// store bills is changed and canceled.
  Future<void> _manageSubscription(MySubscription subscription) async {
    final purchase = PurchaseScope.maybeOf(context);
    final store = subscription.store;
    if (purchase == null || store == null || _opening) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    setState(() {
      _opening = true;
    });
    try {
      if (await purchase.openStoreSubscriptions(
        store,
        subscription.productId,
      )) {
        _portalOpened = true;
      } else {
        messenger.showSnackBar(
          SnackBar(
            content: AutospacedText(messages.accountManageSubscriptionFailed),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _opening = false;
        });
      }
    }
  }

  /// Confirms every subscription the store holds, says what was found, and
  /// reads the plan again.
  Future<void> _restore() async {
    final subscriber = PurchaseScope.maybeOf(context)?.storeSubscriber;
    if (subscriber == null || _restoring) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    void report(String message) =>
        messenger.showSnackBar(SnackBar(content: AutospacedText(message)));
    setState(() {
      _restoring = true;
    });
    try {
      final outcome = await subscriber.restore();
      report(switch (outcome) {
        StoreRestoreOutcome.restored => messages.accountRestoreFound,
        StoreRestoreOutcome.otherAccount =>
          messages.accountErrorsRestoreOtherAccount,
        StoreRestoreOutcome.none => messages.accountRestoreNone,
      });
    } on PurchaseFailure catch (failure) {
      if (!mounted) {
        return;
      }
      switch (failure.kind) {
        case PurchaseFailureKind.sessionExpired:
          // The app has signed the reader out and offers the way back in.
          break;
        case PurchaseFailureKind.network:
          report(messages.errorsRpcUnavailable);
        case PurchaseFailureKind.storeUnavailable:
          report(messages.purchaseErrorsStoreUnavailable);
        case PurchaseFailureKind.rateLimited:
          report(messages.errorsRpcRateLimited);
        case PurchaseFailureKind.alreadyPurchased ||
            PurchaseFailureKind.gone ||
            PurchaseFailureKind.notSold ||
            PurchaseFailureKind.notSettled ||
            PurchaseFailureKind.otherAccount ||
            PurchaseFailureKind.transactionRefused ||
            PurchaseFailureKind.promotionCodeInvalid ||
            PurchaseFailureKind.promotionCodeExpired ||
            PurchaseFailureKind.promotionCodeExhausted ||
            PurchaseFailureKind.promotionCodeAlreadyRedeemed ||
            PurchaseFailureKind.promotionCodeNotApplicable ||
            PurchaseFailureKind.promotionCodeNotInApp ||
            PurchaseFailureKind.serverFault ||
            PurchaseFailureKind.unexpected:
          report(messages.accountRestoreFailed);
      }
    } finally {
      if (mounted) {
        setState(() {
          _restoring = false;
        });
        unawaited(_read());
      }
    }
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    if (_failed) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ListTile(
            key: const ValueKey('account-plan-error'),
            title: AutospacedText(messages.accountPlanHeading),
            subtitle: AutospacedText(messages.accountPlanLoadFailed),
            trailing: TextButton(
              key: const ValueKey('account-plan-retry'),
              onPressed: () => unawaited(_read()),
              child: AutospacedText(messages.commonRetry),
            ),
          ),
          const Divider(height: 1),
        ],
      );
    }
    final subscription = _subscription;
    final restore = _restores
        ? _button(
            key: const ValueKey('account-restore-purchases'),
            onPressed: _restoring ? null : () => unawaited(_restore()),
            label: messages.accountRestorePurchases,
          )
        : null;
    if (subscription == null) {
      if (restore == null) {
        return const SizedBox.shrink();
      }
      return Column(
        key: const ValueKey('account-plan-none'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ListTile(
            title: AutospacedText(messages.accountPlanHeading),
            subtitle: AutospacedText(messages.accountPlanRestoreHint),
          ),
          restore,
          const Divider(height: 1),
        ],
      );
    }
    final state = _stateOf(messages, subscription);
    final store = subscription.status.held ? subscription.store : null;
    final textTheme = Theme.of(context).textTheme;
    return Column(
      key: const ValueKey('account-plan'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ListTile(
          title: AutospacedText(messages.accountPlanHeading),
          subtitle: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (subscription.planName.isNotEmpty)
                AutospacedText(
                  subscription.planName,
                  style: textTheme.titleMedium,
                ),
              if (state != null) AutospacedText(state),
              if (store != null)
                AutospacedText(switch (store) {
                  InAppPurchaseStore.appStore =>
                    messages.accountPlanManagedInAppStore,
                  InAppPurchaseStore.googlePlay =>
                    messages.accountPlanManagedInGooglePlay,
                }),
            ],
          ),
        ),
        if (_managesBilling)
          _button(
            key: const ValueKey('account-manage-billing'),
            onPressed: _opening ? null : () => unawaited(_manageBilling()),
            label: messages.accountManageBilling,
          ),
        if (store != null && PurchaseScope.maybeOf(context) != null)
          _button(
            key: const ValueKey('account-manage-subscription'),
            onPressed: _opening
                ? null
                : () => unawaited(_manageSubscription(subscription)),
            label: messages.accountManageSubscription,
          ),
        ?restore,
        const Divider(height: 1),
      ],
    );
  }

  static Widget _button({
    required Key key,
    required VoidCallback? onPressed,
    required String label,
  }) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
    child: Align(
      alignment: AlignmentDirectional.centerStart,
      child: OutlinedButton(
        key: key,
        onPressed: onPressed,
        child: AutospacedText(label),
      ),
    ),
  );

  /// Where [subscription] stands, or `null` for a running plan whose period
  /// end the API did not report, which leaves nothing to say about it.
  static String? _stateOf(AppMessages messages, MySubscription subscription) {
    switch (subscription.status) {
      case SubscriptionStatus.active || SubscriptionStatus.trialing:
        final end = subscription.currentPeriodEnd;
        if (end == null) {
          return null;
        }
        final date = messages.formatDate(end);
        return subscription.cancelAtPeriodEnd
            ? messages.accountPlanEndsOn(date: date)
            : messages.accountPlanRenewsOn(date: date);
      case SubscriptionStatus.pastDue:
        return messages.accountPlanPastDue;
      case SubscriptionStatus.paused || SubscriptionStatus.unpaid:
        return messages.accountPlanOnHold;
      case SubscriptionStatus.incomplete:
        return messages.accountPlanIncomplete;
      case SubscriptionStatus.incompleteExpired ||
          SubscriptionStatus.canceled ||
          SubscriptionStatus.unknown:
        return messages.accountPlanEnded;
    }
  }
}
