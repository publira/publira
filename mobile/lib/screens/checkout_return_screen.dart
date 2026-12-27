import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Where a checkout the browser hands back lands: it finds the series of the
/// episode the return URL names and opens that episode's viewer, which is what
/// confirms the purchase by reading `GetEpisodeDetail` again.
///
/// Checkout returns to `/{locale}/checkout/return?episode=…&status=…` on the
/// tenant host, with `status` either `success` or `cancelled`, and the app
/// claims that address as a link. A checkout of a tip to the episode's Authors
/// returns there with `tip` set to the amount, and opens the viewer told how
/// the tip ended instead: a tip opens nothing, so there is no purchase for the
/// viewer to confirm.
class CheckoutReturnScreen extends StatefulWidget {
  const CheckoutReturnScreen({
    super.key,
    required this.episodeId,
    required this.outcome,
    this.tip = false,
  });

  final String episodeId;

  /// Whether the checkout was of a tip rather than of the episode.
  final bool tip;

  /// `null` for a status the API does not send, which opens the episode as it
  /// stands.
  final CheckoutOutcome? outcome;

  @override
  State<CheckoutReturnScreen> createState() => _CheckoutReturnScreenState();
}

class _CheckoutReturnScreenState extends State<CheckoutReturnScreen> {
  var _started = false;
  Future<String?>? _series;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    _resolve();
  }

  /// A second return link differs only in its query, which go_router answers
  /// with this same state, so the new episode is looked up in place of the old.
  @override
  void didUpdateWidget(CheckoutReturnScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.episodeId != oldWidget.episodeId ||
        widget.outcome != oldWidget.outcome ||
        widget.tip != oldWidget.tip) {
      _resolve();
    }
  }

  void _resolve() {
    final repository = PurchaseScope.maybeOf(context)?.repository;
    if (repository == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          context.go(AppRoutes.catalog);
        }
      });
      return;
    }
    final series = repository.seriesOfEpisode(widget.episodeId);
    setState(() {
      _series = series;
    });
    unawaited(_open(series));
  }

  Future<void> _open(Future<String?> series) async {
    final String? seriesId;
    try {
      seriesId = await series;
    } on Object {
      // The screen shows the failure, whatever it is, and offers the retry.
      return;
    }
    if (!mounted || seriesId == null || series != _series) {
      return;
    }
    // In place of this screen, with the series behind the viewer the way any
    // other link to an episode opens.
    context.go(
      widget.tip
          ? AppRoutes.episodeViewerPath(
              seriesId,
              widget.episodeId,
              tip: widget.outcome,
            )
          : AppRoutes.episodeViewerPath(
              seriesId,
              widget.episodeId,
              checkout: widget.outcome,
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.viewerTitle)),
      body: OneOffReadBuilder<String>(
        future: _series,
        builder: (context, read) => OneOffReadBody(
          read: read,
          sectionKey: 'checkout-return',
          notFound: CatalogMessage(
            key: const ValueKey('checkout-return-error'),
            message: messages.viewerNotFound(id: widget.episodeId),
            actionLabel: messages.commonBackToCatalog,
            onAction: () => context.go(AppRoutes.catalog),
          ),
          failureCopy: (failure) => switch (failure) {
            PurchaseFailure(kind: PurchaseFailureKind.network) =>
              messages.errorsRpcUnavailable,
            PurchaseFailure(kind: PurchaseFailureKind.rateLimited) =>
              messages.errorsRpcRateLimited,
            _ => messages.viewerLoadFailed,
          },
          onRetry: _resolve,
          // The spinner stays while the series found is being opened.
          builder: (context, _) => const Center(
            key: ValueKey('checkout-return-loading'),
            child: CircularProgressIndicator(),
          ),
        ),
      ),
    );
  }
}
