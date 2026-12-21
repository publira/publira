import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_history_csv.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// How many rows before the end of the list the page under it is asked for,
/// the same read-ahead the library's lists use.
const _readAheadRows = 5;

/// Everything the reader has bought — an episode, a volume, the rest of a
/// series, or a pack of coins — newest purchase first, read from the API
/// rather than from what this device keeps, so a purchase made on the site or
/// on another device is here too.
///
/// A row opens its episode, or the series of a volume or of the rest of a
/// series, whether or not the purchase still opens it; a pack's row opens
/// nothing. The app bar exports the whole list as the CSV file the site
/// downloads.
///
/// A purchase that recorded tax states it, with the tenant's legal name and
/// registration number, as the site's purchase history does: what a reader
/// keeping the purchase as an invoice needs. A purchase a store charged names
/// that store instead, which issued its receipt.
class PurchasesScreen extends StatefulWidget {
  const PurchasesScreen({super.key});

  @override
  State<PurchasesScreen> createState() => _PurchasesScreenState();
}

class _PurchasesScreenState extends State<PurchasesScreen> {
  /// Every page read so far as one list, and `null` while the first is still
  /// in flight.
  List<MyPurchase>? _purchases;

  /// Who the tenant's invoices name. Left as it was while it could not be
  /// read: the tax a purchase recorded stands on its own.
  var _invoice = TenantInvoice.none;

  /// What the API calls the page under [_purchases]. Empty at the end of the
  /// list, which is what takes the footer away.
  var _nextToken = '';

  /// The first page's failure, which is the whole screen, and a later page's,
  /// which is the footer under the rows already on screen.
  PurchaseFailure? _failure;
  PurchaseFailure? _moreFailure;

  /// Whether a page is in flight. Set without [setState], so the list can ask
  /// for a page while it builds.
  var _reading = false;

  /// Counts the reads this screen has started, so an answer meant for the
  /// reader before this one cannot land on the list.
  var _reads = 0;

  var _accessToken = '';
  var _locale = '';
  var _started = false;

  /// The pull-to-refresh in progress, completed once the first page it asked
  /// for has answered.
  Completer<void>? _refreshing;

  /// Whether the purchase history is being read for the export, which keeps
  /// a second tap from starting another.
  var _exporting = false;

  /// Reads the list again whenever the reader or the locale changes, because
  /// what was bought belongs to whoever holds the session and is named in the
  /// app's language.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final accessToken = AuthScope.of(context).accessToken;
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (_started && accessToken == _accessToken && locale == _locale) {
      return;
    }
    _started = true;
    _accessToken = accessToken;
    _locale = locale;
    _readFirstPage();
  }

  @override
  void dispose() {
    _refreshing?.complete();
    super.dispose();
  }

  void _readFirstPage() {
    setState(() {
      _purchases = null;
      _nextToken = '';
      _failure = null;
      _moreFailure = null;
      _reading = _accessToken.isNotEmpty;
    });
    _reads++;
    if (_accessToken.isEmpty) {
      return;
    }
    unawaited(_read(_reads, ''));
    unawaited(_readInvoice());
  }

  Future<void> _readInvoice() async {
    final repository = PurchaseScope.repositoryOf(context);
    if (repository == null) {
      return;
    }
    final invoice = await repository.invoice().onError<PurchaseFailure>(
      (_, _) => _invoice,
    );
    if (!mounted) {
      return;
    }
    setState(() => _invoice = invoice);
  }

  /// Reads the list again from the top. The screen stays mounted while the
  /// reader is on another tab, so a purchase made meanwhile appears only
  /// once they ask for it.
  Future<void> _refresh() {
    final pending = Completer<void>();
    _refreshing?.complete();
    _refreshing = pending;
    _readFirstPage();
    return pending.future;
  }

  /// Asks for the page under the last one, unless it is already on its way,
  /// the list ended, or the last attempt at it failed and is waiting on the
  /// footer's retry.
  void _readMore() {
    if (_reading || _nextToken.isEmpty || _moreFailure != null) {
      return;
    }
    _reading = true;
    unawaited(_read(++_reads, _nextToken));
  }

  /// Reads every purchase afresh rather than the pages already on screen, so
  /// the file holds the whole history as it stands, a refund recorded a
  /// moment ago included, and hands it to the share sheet.
  Future<void> _export() async {
    final repository = PurchaseScope.repositoryOf(context);
    final share = LinkScope.maybeOf(context)?.share;
    if (repository == null || share == null || _exporting) {
      return;
    }
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    void reportFailure(String message) => messenger.showSnackBar(
      SnackBar(
        key: const ValueKey('purchases-export-failed'),
        content: AutospacedText(message),
      ),
    );
    final accessToken = _accessToken;
    // Every page is read in the language the export started in, so a change
    // of language part way through cannot mix two in one file.
    final locale = _locale;
    setState(() => _exporting = true);
    try {
      final purchases = <MyPurchase>[];
      var token = '';
      do {
        final page = await repository.listMyPurchases(
          locale: locale,
          token: token,
          limit: myPurchasePageLimitMax,
        );
        // A reader who signed out or changed account meanwhile is not handed
        // pages that belong to someone else.
        if (!mounted || accessToken != _accessToken) {
          return;
        }
        purchases.addAll(page.purchases);
        token = page.nextToken;
      } while (token.isNotEmpty);
      await share.shareFile(
        bytes: utf8.encode(renderPurchaseHistoryCsv(purchases)),
        name: purchaseHistoryCsvName,
        mimeType: 'text/csv',
        title: messages.purchasesTitle,
      );
    } on PurchaseFailure catch (failure) {
      reportFailure(switch (failure.kind) {
        PurchaseFailureKind.network => messages.errorsRpcUnavailable,
        PurchaseFailureKind.sessionExpired => messages.errorsRpcUnauthenticated,
        _ => messages.purchasesExportFailed,
      });
    } on PlatformException {
      // The share sheet could not be opened, so the file reached no one.
      reportFailure(messages.purchasesExportFailed);
    } finally {
      if (mounted) {
        setState(() => _exporting = false);
      }
    }
  }

  Future<void> _read(int read, String token) async {
    final repository = PurchaseScope.repositoryOf(context);
    if (repository == null) {
      return;
    }
    final isFirstPage = token.isEmpty;
    MyPurchasePage? page;
    PurchaseFailure? failure;
    try {
      page = await repository.listMyPurchases(locale: _locale, token: token);
    } on PurchaseFailure catch (error) {
      failure = error;
    }
    if (!mounted || read != _reads) {
      return;
    }
    if (isFirstPage) {
      _refreshing?.complete();
      _refreshing = null;
    }
    setState(() {
      _reading = false;
      if (page == null) {
        if (isFirstPage) {
          _failure = failure;
        } else {
          _moreFailure = failure;
        }
        return;
      }
      _purchases = [if (!isFirstPage) ...?_purchases, ...page.purchases];
      _nextToken = page.nextToken;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final purchases = _purchases;
    final canExport =
        LinkScope.maybeOf(context)?.share != null &&
        _failure == null &&
        purchases != null &&
        purchases.isNotEmpty;
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(messages.purchasesTitle),
        actions: [
          if (canExport)
            AutospacedTooltip(
              message: messages.purchasesExportCsv,
              child: IconButton(
                key: const ValueKey('purchases-export'),
                onPressed: _exporting ? null : _export,
                icon: _exporting
                    ? const SizedBox.square(
                        dimension: 24,
                        child: Padding(
                          padding: EdgeInsets.all(2),
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    : const Icon(Icons.file_download_outlined),
              ),
            ),
        ],
      ),
      body: SafeArea(child: _buildList(context)),
    );
  }

  Widget _buildList(BuildContext context) {
    final messages = AppMessages.of(context);
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('purchases-signed-out'),
        message: messages.purchasesSignInPrompt,
        actionKey: const ValueKey('purchases-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    final failure = _failure;
    if (failure != null) {
      return CatalogMessage(
        key: const ValueKey('purchases-error'),
        message: _failureCopy(messages, failure),
        actionKey: const ValueKey('purchases-retry'),
        actionLabel: messages.commonRetry,
        onAction: _readFirstPage,
      );
    }
    final purchases = _purchases;
    if (purchases == null) {
      return const Padding(
        key: ValueKey('purchases-loading'),
        padding: EdgeInsets.all(24),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    final hasFooter = _nextToken.isNotEmpty || _moreFailure != null;
    if (purchases.isEmpty && !hasFooter) {
      return RefreshIndicator(
        onRefresh: _refresh,
        // Scrollable so the pull that reads the list again still starts.
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: [
            CatalogMessage(
              key: const ValueKey('purchases-empty'),
              message: messages.purchasesEmpty,
            ),
          ],
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ReadableScrollPadding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        builder: (context, padding) => ListView.separated(
          key: const ValueKey('purchases-list'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: padding,
          itemCount: purchases.length + (hasFooter ? 1 : 0),
          separatorBuilder: (context, index) => const Divider(height: 1),
          itemBuilder: (context, index) {
            if (index >= purchases.length - _readAheadRows) {
              _readMore();
            }
            if (index == purchases.length) {
              return _PurchasesPageFooter(
                message: _moreFailure == null
                    ? null
                    : _failureCopy(messages, _moreFailure!),
                onRetry: () {
                  setState(() {
                    _moreFailure = null;
                  });
                  _readMore();
                },
              );
            }
            return _PurchaseRow(purchase: purchases[index], invoice: _invoice);
          },
        ),
      ),
    );
  }

  String _failureCopy(AppMessages messages, PurchaseFailure failure) {
    return switch (failure.kind) {
      PurchaseFailureKind.network => messages.errorsRpcUnavailable,
      PurchaseFailureKind.sessionExpired => messages.errorsRpcUnauthenticated,
      PurchaseFailureKind.alreadyPurchased ||
      PurchaseFailureKind.gone ||
      PurchaseFailureKind.storeUnavailable ||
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
      PurchaseFailureKind.promotionCodeRateLimited ||
      PurchaseFailureKind.rateLimited ||
      PurchaseFailureKind.serverFault ||
      PurchaseFailureKind.unexpected => messages.purchasesFailed,
    };
  }
}

class _PurchaseRow extends StatelessWidget {
  const _PurchaseRow({required this.purchase, required this.invoice});

  final MyPurchase purchase;
  final TenantInvoice invoice;

  /// The tax [purchase] recorded and who charged it, or `null` on a purchase
  /// that recorded none. A store's purchase states its tax alone: the store
  /// charged it, so the tenant's name and number are not what it went under.
  String? _taxLine(AppMessages messages) {
    final tax = purchase.tax;
    if (tax == null) {
      return null;
    }
    final legalName = invoice.legalName;
    final registrationNumber = invoice.registrationNumber;
    return [
      messages.purchasesTax(
        amount: messages.formatPrice(tax.amount, purchase.currency),
        rate: messages.formatBasisPoints(tax.rateBps),
      ),
      if (!purchase.chargedByStore) ...[
        if (legalName.isNotEmpty) messages.purchasesIssuer(name: legalName),
        if (registrationNumber.isNotEmpty)
          messages.purchasesRegistrationNumber(number: registrationNumber),
      ],
    ].join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    final muted = theme.colorScheme.onSurfaceVariant;
    final expiresAt = purchase.expiresAt;
    final status = purchase.status;
    final rental = purchase.kind == PurchaseKind.rental;
    // A pack and a tip are no reading right: neither expires nor is read, so
    // each says when it was bought and what was paid, and whether it was
    // refunded.
    final coinPack = purchase.item == PurchasedItem.coinPack;
    final tip = purchase.item == PurchasedItem.tip;
    final opensNothing = coinPack || tip;
    final details = <String>[
      if (rental) messages.purchasesRental,
      if (tip) messages.purchasesTip,
      if (purchase.purchasedAt case final purchasedAt?)
        messages.purchasesPurchasedAt(
          date: messages.formatDateTime(purchasedAt),
        ),
      // An episode paid with coins took no money, so its price of 0 would
      // read as free: the coins it took are what it cost.
      if (purchase.paidWithCoins)
        messages.purchasesPrice(
          price: messages.purchasesCoinsSpent(
            count: purchase.coinsSpent,
            coinName: purchase.coinName,
          ),
        )
      else if (purchase.currency.isNotEmpty && !purchase.discounted)
        messages.purchasesPrice(
          price: messages.formatPrice(purchase.price, purchase.currency),
        ),
      // A refunded or canceled purchase closed before its reading period
      // ran out, so neither the period nor its end says when it stopped: the
      // revocation does.
      ...switch (status) {
        _ when opensNothing => const [],
        MyPurchaseStatus.refunded || MyPurchaseStatus.canceled => [
          if (purchase.revokedAt case final revokedAt?)
            messages.purchasesAccessEndedAt(
              date: messages.formatDateTime(revokedAt),
            ),
        ],
        _ when expiresAt == null => [messages.purchasesNoExpiry],
        MyPurchaseStatus.active => [
          messages.purchasesReadableUntil(
            date: messages.formatDateTime(expiresAt),
          ),
        ],
        MyPurchaseStatus.expired => [
          messages.purchasesEndedAt(date: messages.formatDateTime(expiresAt)),
        ],
      },
    ];
    // A volume's title is the tenant's own and carries no locale of its own,
    // and the rest of a series and a pack are named in the app's language,
    // a pack's coins under the tenant's word for them.
    final (title, titleLocale) = switch (purchase.item) {
      PurchasedItem.episode || PurchasedItem.tip => (
        [
          '#${messages.formatInteger(purchase.orderIndex)}',
          if (purchase.episodeTitle.isNotEmpty) purchase.episodeTitle,
        ].join(' '),
        purchase.episodeTextLocale,
      ),
      PurchasedItem.volume => (purchase.volumeTitle, null),
      PurchasedItem.remainingEpisodes => (
        messages.purchasesSeriesBundleTitle(
          count: purchase.remainingEpisodeCount,
        ),
        null,
      ),
      PurchasedItem.coinPack => (
        messages.purchasesCoinPackTitle(
          count: purchase.grantedCoins,
          bonus: purchase.bonusCoins,
          coinName: purchase.coinName,
        ),
        null,
      ),
    };
    final hasSeries = purchase.seriesTitle.isNotEmpty;
    final taxLine = _taxLine(messages);
    final storeReceipt = switch (purchase.store) {
      'app_store' => messages.purchasesStoreReceiptAppStore,
      'google_play' => messages.purchasesStoreReceiptGooglePlay,
      _ => null,
    };
    // The notes run the full width of the row under the tile rather than in
    // the column beside the mark, and the whole row is what opens the
    // purchase, so they are read before the reader follows it.
    final tile = ListTile(
      // A pack is of no series, so its details are the only line under it.
      isThreeLine: hasSeries,
      title: AutospacedText(
        title,
        locale: titleLocale,
        // A tip is never active, so it is muted by its status rather than
        // by what the API answers.
        style: status == MyPurchaseStatus.active
            ? null
            : TextStyle(color: muted),
      ),
      // Two lines rather than one joined text: the title is set in the
      // language it was served in, and the details in the app's.
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (hasSeries)
            AutospacedText(
              purchase.seriesTitle,
              locale: purchase.seriesTextLocale,
            ),
          AutospacedText(details.join(' · ')),
          if (purchase.currency.isNotEmpty && purchase.discounted)
            _DiscountedPaid(purchase: purchase),
          if (taxLine != null)
            AutospacedText(
              key: ValueKey('purchase-tax-${purchase.id}'),
              taxLine,
            ),
          if (storeReceipt != null)
            AutospacedText(
              key: ValueKey('purchase-store-receipt-${purchase.id}'),
              storeReceipt,
            ),
          if (rental && status == MyPurchaseStatus.active && expiresAt != null)
            _RentalTimeLeft(purchaseId: purchase.id, expiresAt: expiresAt),
        ],
      ),
      // A pack and a tip open nothing to read, so only a refund or a dispute
      // is marked on them.
      trailing: opensNothing && status == MyPurchaseStatus.active
          ? null
          : _PurchaseState(purchase: purchase),
    );
    return MergeSemantics(
      child: InkWell(
        key: ValueKey('purchase-row-${purchase.id}'),
        // A volume and the rest of a series open several episodes, which the
        // series lists, a tip leads back to the episode it was given on, and a
        // pack has nothing to open.
        onTap: coinPack
            ? null
            : () => context.pushInTab(
                purchase.item == PurchasedItem.episode || tip
                    ? AppRoutes.episodeViewerPath(
                        purchase.seriesId,
                        purchase.episodeId,
                      )
                    : AppRoutes.seriesDetailPath(purchase.seriesId),
              ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            tile,
            _PurchaseNotes(purchase: purchase),
          ],
        ),
      ),
    );
  }
}

/// How long a rental the reader holds still opens its episode, counted down
/// against the device's clock.
///
/// The row states when the rental ends beside it; this says how far off that
/// is, and nothing once it has passed, when the end beside it says the rest
/// until the list is read again.
class _RentalTimeLeft extends StatefulWidget {
  const _RentalTimeLeft({required this.purchaseId, required this.expiresAt});

  final String purchaseId;
  final DateTime expiresAt;

  @override
  State<_RentalTimeLeft> createState() => _RentalTimeLeftState();
}

class _RentalTimeLeftState extends State<_RentalTimeLeft> {
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    // The count is in whole minutes, so a reading every few seconds keeps it
    // within a minute of the truth.
    _ticker = Timer.periodic(const Duration(seconds: 5), (_) {
      setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final left = widget.expiresAt.difference(DateTime.now());
    if (left <= Duration.zero) {
      return const SizedBox.shrink();
    }
    // Rounded up, so the count never reads zero while there is time left.
    final minutes = (left.inMilliseconds / Duration.millisecondsPerMinute)
        .ceil();
    final hours = minutes ~/ 60;
    final messages = AppMessages.of(context);
    return AutospacedText(
      key: ValueKey('purchase-time-left-${widget.purchaseId}'),
      switch ((hours, minutes % 60)) {
        (0, final minutes) => messages.purchasesTimeLeftMinutes(
          minutes: minutes,
        ),
        (final hours, 0) => messages.purchasesTimeLeftHours(hours: hours),
        (final hours, final minutes) => messages.purchasesTimeLeftHoursMinutes(
          hours: hours,
          minutes: minutes,
        ),
      },
    );
  }
}

/// Whether a purchase still opens its episode, and why not when it does not,
/// in a word and in a colour, so an ended rental does not read as something
/// the reader can open, nor a refund as a rental that ran out. A purchase
/// revoked while a refund staff asked for waits is marked as that rather than
/// as refunded, which the payment provider has not said yet, or as canceled
/// like one a dispute revoked.
class _PurchaseState extends StatelessWidget {
  const _PurchaseState({required this.purchase});

  final MyPurchase purchase;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final colors = Theme.of(context).colorScheme;
    final status = purchase.status;
    final isActive = status == MyPurchaseStatus.active;
    return Chip(
      key: ValueKey(switch (status) {
        _ when purchase.refundPending => 'purchase-refund-requested',
        MyPurchaseStatus.active => 'purchase-readable',
        MyPurchaseStatus.expired => 'purchase-expired',
        MyPurchaseStatus.refunded => 'purchase-refunded',
        MyPurchaseStatus.canceled => 'purchase-canceled',
      }),
      label: AutospacedText(switch (status) {
        _ when purchase.refundPending => messages.purchasesRefundRequested,
        MyPurchaseStatus.active => messages.purchasesReadable,
        MyPurchaseStatus.expired => messages.purchasesExpired,
        MyPurchaseStatus.refunded => messages.purchasesRefunded,
        MyPurchaseStatus.canceled => messages.purchasesCanceled,
      }),
      backgroundColor: isActive
          ? colors.primaryContainer
          : colors.surfaceContainerHighest,
      labelStyle: TextStyle(
        color: isActive ? colors.onPrimaryContainer : colors.onSurfaceVariant,
      ),
      side: BorderSide.none,
      visualDensity: VisualDensity.compact,
    );
  }
}

/// What the row's details and its mark cannot say, said before the reader taps
/// the row: a refund staff asked for that the payment provider has yet to
/// report, apart from what the provider has reported refunded, and, on a
/// purchase that no longer opens what it bought, that reading again takes a
/// new way in. A refund in part leaves the purchase readable, so the amount
/// waiting is said on a readable purchase too.
class _PurchaseNotes extends StatelessWidget {
  const _PurchaseNotes({required this.purchase});

  final MyPurchase purchase;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    // An amount needs the currency it was paid in, which a row of coins does
    // not name; nothing is refunded on one anyway.
    final priced = purchase.currency.isNotEmpty;
    final revoked =
        purchase.revokedAt != null &&
        purchase.item != PurchasedItem.coinPack &&
        purchase.item != PurchasedItem.tip;
    final notes = [
      if (priced && purchase.refundRequestedAmount > 0)
        (
          'purchase-refund-requested-note-${purchase.id}',
          messages.purchasesRefundRequestedNote(
            amount: messages.formatPrice(
              purchase.refundRequestedAmount,
              purchase.currency,
            ),
          ),
        ),
      if (priced && purchase.refundedAmount > 0)
        (
          'purchase-refunded-note-${purchase.id}',
          messages.purchasesRefundedNote(
            amount: messages.formatPrice(
              purchase.refundedAmount,
              purchase.currency,
            ),
          ),
        ),
      if (revoked)
        ('purchase-revoked-note-${purchase.id}', messages.purchasesRevokedNote),
    ];
    if (notes.isEmpty) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    return Padding(
      // In line with the tile's own text, and clear of the divider under it.
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (key, text) in notes)
            AutospacedText(
              key: ValueKey(key),
              text,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
        ],
      ),
    );
  }
}

/// The page under the list: a spinner while it is being read, and what went
/// wrong when it could not be.
class _PurchasesPageFooter extends StatelessWidget {
  const _PurchasesPageFooter({required this.message, required this.onRetry});

  /// What went wrong reading the page, and `null` while it is still on its
  /// way.
  final String? message;

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final message = this.message;
    if (message == null) {
      return const Padding(
        key: ValueKey('purchases-more-loading'),
        padding: EdgeInsets.all(16),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: RetryRow(
        sectionKey: 'purchases-more',
        message: message,
        onRetry: onRetry,
      ),
    );
  }
}

/// What a purchase a promotion code discounted cost: the amount paid, the
/// price before the code struck through beside it, and the tenant's code. A
/// discount taken on the provider's own page names no code, since the tenant
/// did not issue it.
class _DiscountedPaid extends StatelessWidget {
  const _DiscountedPaid({required this.purchase});

  final MyPurchase purchase;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return Wrap(
      key: ValueKey('purchase-discount-${purchase.id}'),
      spacing: 8,
      children: [
        AutospacedText(
          messages.purchasesPrice(
            price: messages.formatPrice(purchase.price, purchase.currency),
          ),
        ),
        PriceBeforePromotionCode(
          price: messages.formatPrice(purchase.listPrice, purchase.currency),
        ),
        if (purchase.promotionCode.isNotEmpty)
          AutospacedText(
            messages.purchasesPromotionCode(code: purchase.promotionCode),
          ),
      ],
    );
  }
}
