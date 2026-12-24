import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/paged_rows.dart';
import 'package:publira/creator/creator_failure.dart';
import 'package:publira/creator/creator_figures.dart';
import 'package:publira/creator/creator_repository.dart';
import 'package:publira/creator/creator_statement_csv.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/models/my_creator.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// One Author's part of one closed month, [period] (`YYYY-MM`): the totals
/// and the lines that credit them, adjustments for refunds of earlier months
/// marked. The app bar shares the month's lines as the CSV file the site
/// downloads.
class CreatorStatementScreen extends StatefulWidget {
  const CreatorStatementScreen({
    super.key,
    required this.creatorId,
    required this.period,
  });

  /// The [MyCreator.id] of the Author.
  final String creatorId;
  final String period;

  @override
  State<CreatorStatementScreen> createState() => _CreatorStatementScreenState();
}

class _CreatorStatementScreenState extends State<CreatorStatementScreen> {
  late final _pager =
      CatalogPager<MyCreatorStatementLine, _StatementHeader, CreatorFailure>(
        _readPage,
      );

  var _started = false;

  /// Whether the lines are being read for the CSV, which keeps a second tap
  /// from starting another.
  var _sharing = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    if (CreatorScope.maybeOf(context) != null &&
        AuthScope.of(context).isSignedIn) {
      _pager.restart();
    }
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  Future<CatalogPageRead<MyCreatorStatementLine, _StatementHeader>?> _readPage(
    String token,
  ) async {
    final repository = CreatorScope.maybeOf(context);
    if (repository == null) {
      return null;
    }
    MyCreator? creator;
    if (token.isEmpty) {
      final creators = await repository.listMyCreators();
      creator = creators.creators
          .where((creator) => creator.id == widget.creatorId)
          .firstOrNull;
      // An Author the account is not linked to has no statement to read.
      if (creator == null) {
        throw const CreatorFailure(CreatorFailureKind.unavailable);
      }
    }
    final detail = await repository.statement(
      creatorId: widget.creatorId,
      period: widget.period,
      token: token,
    );
    return CatalogPageRead(
      items: detail.lines,
      nextToken: detail.nextToken,
      header: creator == null
          ? null
          : (creator: creator, statement: detail.statement),
    );
  }

  /// Reads every line afresh rather than the pages already on screen, so the
  /// file holds the whole month, and hands it to the share sheet.
  Future<void> _share() async {
    final repository = CreatorScope.maybeOf(context);
    final share = LinkScope.maybeOf(context)?.share;
    final creator = _pager.header?.creator;
    if (repository == null || share == null || creator == null || _sharing) {
      return;
    }
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    void reportFailure(String message) => messenger.showSnackBar(
      SnackBar(
        key: const ValueKey('creator-statement-share-failed'),
        content: AutospacedText(message),
      ),
    );
    final title = messages.creatorPagesStatementTitle(
      period: messages.formatCalendarMonth(widget.period),
    );
    setState(() => _sharing = true);
    try {
      Future<MyCreatorStatementDetail> page(String token) =>
          repository.statement(
            creatorId: widget.creatorId,
            period: widget.period,
            token: token,
            limit: myCreatorPageLimitMax,
          );
      var detail = await page('');
      final statement = detail.statement;
      final lines = [...detail.lines];
      while (detail.nextToken.isNotEmpty) {
        detail = await page(detail.nextToken);
        lines.addAll(detail.lines);
      }
      if (!mounted) {
        return;
      }
      await share.shareFile(
        bytes: utf8.encode(renderCreatorStatementCsv(statement, lines)),
        name: creatorStatementCsvName(creator, widget.period),
        mimeType: 'text/csv',
        title: title,
      );
    } on CreatorFailure catch (failure) {
      reportFailure(
        creatorFailureCopy(
          messages,
          failure,
          fallback: messages.creatorPagesShareCsvFailed,
        ),
      );
    } on PlatformException {
      // The share sheet could not be opened, so the file reached no one.
      reportFailure(messages.creatorPagesShareCsvFailed);
    } finally {
      if (mounted) {
        setState(() => _sharing = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) => _screen(context),
    );
  }

  Widget _screen(BuildContext context) {
    final messages = AppMessages.of(context);
    final canShare =
        LinkScope.maybeOf(context)?.share != null && _pager.header != null;
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(
          messages.creatorPagesStatementTitle(
            period: messages.formatCalendarMonth(widget.period),
          ),
        ),
        actions: [
          if (canShare)
            AutospacedTooltip(
              message: messages.creatorPagesShareCsv,
              child: IconButton(
                key: const ValueKey('creator-statement-share'),
                onPressed: _sharing ? null : _share,
                icon: _sharing
                    ? const SizedBox.square(
                        dimension: 24,
                        child: Padding(
                          padding: EdgeInsets.all(2),
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    : const Icon(Icons.ios_share),
              ),
            ),
        ],
      ),
      body: SafeArea(child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    final messages = AppMessages.of(context);
    if (!AuthScope.of(context).isSignedIn) {
      return const SignedOutNotice();
    }
    final failure = _pager.failure;
    if (failure != null) {
      return CatalogMessage(
        key: const ValueKey('creator-statement-error'),
        message: creatorFailureCopy(
          messages,
          failure,
          fallback: messages.creatorPagesStatementFailed,
        ),
        failure: failure,
        actionKey: const ValueKey('creator-statement-retry'),
        actionLabel: messages.commonRetry,
        onAction: _pager.restart,
      );
    }
    final read = _pager.header;
    if (read == null) {
      return const Padding(
        key: ValueKey('creator-statement-loading'),
        padding: EdgeInsets.all(24),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    final (:creator, :statement) = read;
    final currency = statement.currency;
    final lines = _pager.items ?? const <MyCreatorStatementLine>[];
    final header = <Widget>[
      CreatorPagesHeader(
        creator: creator,
        subtitle: messages.creatorPagesStatementClosedAt(
          date: messages.formatDate(statement.closedAt),
          currency: currency,
        ),
      ),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: CreatorFigureGrid(
          children: [
            CreatorFigure(
              key: const ValueKey('creator-statement-sales'),
              label: messages.creatorPagesSales,
              value: messages.formatInteger(statement.saleCount),
            ),
            CreatorFigure(
              key: const ValueKey('creator-statement-gross'),
              label: messages.creatorPagesGross,
              value: messages.formatPrice(statement.grossAmount, currency),
            ),
            CreatorFigure(
              key: const ValueKey('creator-statement-refunded'),
              label: messages.creatorPagesRefunded,
              value: messages.formatPrice(statement.refundedAmount, currency),
            ),
            CreatorFigure(
              key: const ValueKey('creator-statement-payout'),
              label: messages.creatorPagesPayout,
              value: messages.formatPrice(statement.payoutAmount, currency),
            ),
          ],
        ),
      ),
      CreatorSectionHeading(
        title: messages.creatorPagesLinesHeading,
        description: messages.creatorPagesLinesDescription,
      ),
      if (lines.isEmpty && !_pager.hasFooter)
        Padding(
          key: const ValueKey('creator-statement-lines-empty'),
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: AutospacedText(messages.creatorPagesLinesEmpty),
        ),
    ];
    final rows = PagedRows(
      pager: _pager,
      items: lines,
      sectionKey: 'creator-statement-more',
      failureCopy: (failure) => creatorFailureCopy(
        messages,
        failure,
        fallback: messages.creatorPagesMoreFailed,
      ),
      itemBuilder: (line) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          _LineRow(line: line, currency: currency),
          const Divider(height: 1),
        ],
      ),
    );
    return ReadableScrollPadding(
      padding: const EdgeInsets.only(bottom: 24),
      builder: (context, padding) => ListView.builder(
        key: const ValueKey('creator-statement-list'),
        padding: padding,
        itemCount: header.length + rows.count,
        itemBuilder: (context, index) => index < header.length
            ? header[index]
            : rows.build(context, index - header.length),
      ),
    );
  }
}

/// What stands above the lines of a statement: the Author, who the header
/// names and whose public ID the CSV carries, and the month's totals.
typedef _StatementHeader = ({MyCreator creator, MyCreatorStatement statement});

class _LineRow extends StatelessWidget {
  const _LineRow({required this.line, required this.currency});

  final MyCreatorStatementLine line;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final colors = Theme.of(context).colorScheme;
    final number = line.lineNumber;
    // A tip or subscription line is not the episode's sales, so it says what
    // it is. An adjustment carries a change of the line it adjusts and keeps
    // that line's source, so it is marked apart beside that source.
    final marks = [
      if (line.source == CreatorStatementLineSource.tip)
        (
          key: ValueKey('creator-statement-tip-$number'),
          label: messages.creatorPagesTip,
          isAdjustment: false,
        ),
      if (line.source == CreatorStatementLineSource.subscription)
        (
          key: ValueKey('creator-statement-subscription-$number'),
          label: messages.creatorPagesSubscription,
          isAdjustment: false,
        ),
      if (line.isAdjustment)
        (
          key: ValueKey('creator-statement-adjustment-$number'),
          label: messages.creatorPagesAdjustment(
            period: messages.formatCalendarMonth(line.adjustedPeriod),
          ),
          isAdjustment: true,
        ),
    ];
    return ListTile(
      key: ValueKey('creator-statement-line-$number'),
      title: AutospacedText(line.episodeTitle),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          AutospacedText(line.seriesTitle),
          if (marks.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Wrap(
                spacing: 4,
                runSpacing: 4,
                children: [
                  for (final mark in marks)
                    Chip(
                      key: mark.key,
                      label: AutospacedText(mark.label),
                      backgroundColor: mark.isAdjustment
                          ? colors.errorContainer
                          : colors.secondaryContainer,
                      labelStyle: TextStyle(
                        color: mark.isAdjustment
                            ? colors.onErrorContainer
                            : colors.onSecondaryContainer,
                      ),
                      side: BorderSide.none,
                      visualDensity: VisualDensity.compact,
                    ),
                ],
              ),
            ),
          CreatorFigureLine(
            figures: [
              if (line.roleName.isNotEmpty)
                (
                  key: null,
                  label: messages.creatorPagesRole,
                  value: line.roleName,
                ),
              (
                key: null,
                label: messages.creatorPagesSales,
                value: messages.formatInteger(line.saleCount),
              ),
              (
                key: null,
                label: messages.creatorPagesGross,
                value: messages.formatPrice(line.grossAmount, currency),
              ),
              (
                key: null,
                label: messages.creatorPagesRefunded,
                value: messages.formatPrice(line.refundedAmount, currency),
              ),
              (
                key: null,
                label: messages.creatorPagesShare,
                value: messages.formatShareBps(line.shareBps),
              ),
              (
                key: ValueKey('creator-statement-line-payout-$number'),
                label: messages.creatorPagesPayout,
                value: messages.formatPrice(line.payoutAmount, currency),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
