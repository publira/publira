package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/csvexport"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/royalties"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenanttz"
)

const (
	defaultRoyaltyPageSize = 20
	maxRoyaltyPageSize     = 100
	royaltyCloseModeManual = "manual"
	royaltyCloseModeAuto   = "automatic"
)

func royaltyConfigToProto(config dbmodels.TenantRoyaltyConfig) *publiraadminv1.RoyaltyConfig {
	result := &publiraadminv1.RoyaltyConfig{
		CloseMode: royaltyCloseModeToProto(config.CloseMode),
	}
	if config.AutoCloseDay.Valid {
		day := config.AutoCloseDay.Int32
		result.AutoCloseDay = &day
	}
	if config.AutomaticSince.Valid {
		result.AutomaticSince = apitime.Format(config.AutomaticSince.Time)
	}
	return result
}

func royaltyCloseModeToProto(mode string) publiraadminv1.RoyaltyCloseMode {
	if mode == royaltyCloseModeAuto {
		return publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_AUTOMATIC
	}
	return publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_MANUAL
}

func royaltyLineSourceToProto(source royalties.Source) publiraadminv1.RoyaltyLineSource {
	switch source {
	case royalties.SourceSubscription:
		return publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_SUBSCRIPTION
	case royalties.SourceTip:
		return publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_TIP
	}
	return publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_SALE
}

func royaltyCloseModeFromProto(mode publiraadminv1.RoyaltyCloseMode) (string, error) {
	switch mode {
	case publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_MANUAL:
		return royaltyCloseModeManual, nil
	case publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_AUTOMATIC:
		return royaltyCloseModeAuto, nil
	default:
		return "", connect.NewError(connect.CodeInvalidArgument, "close_mode must be manual or automatic")
	}
}

// GetRoyaltyConfig returns manual for tenants that have not chosen a policy.
func (s *adminServer) GetRoyaltyConfig(
	ctx context.Context,
	req *publiraadminv1.GetRoyaltyConfigRequest,
) (*publiraadminv1.GetRoyaltyConfigResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	config, err := s.queriesFor(ctx).GetTenantRoyaltyConfigByTenantID(ctx, tenant.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return &publiraadminv1.GetRoyaltyConfigResponse{
			Config: &publiraadminv1.RoyaltyConfig{CloseMode: publiraadminv1.RoyaltyCloseMode_ROYALTY_CLOSE_MODE_MANUAL},
		}, nil
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get royalty config", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.GetRoyaltyConfigResponse{Config: royaltyConfigToProto(config)}, nil
}

func (s *adminServer) UpdateRoyaltyConfig(
	ctx context.Context,
	req *publiraadminv1.UpdateRoyaltyConfigRequest,
) (*publiraadminv1.UpdateRoyaltyConfigResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	closeMode, err := royaltyCloseModeFromProto(req.CloseMode)
	if err != nil {
		return nil, err
	}
	day := sql.NullInt32{}
	if req.AutoCloseDay != nil {
		day = sql.NullInt32{Int32: *req.AutoCloseDay, Valid: true}
	}
	if closeMode == royaltyCloseModeAuto && !day.Valid {
		return nil, connect.NewError(connect.CodeInvalidArgument, "auto_close_day is required when close_mode is automatic")
	}
	if closeMode == royaltyCloseModeManual && day.Valid {
		return nil, connect.NewError(connect.CodeInvalidArgument, "auto_close_day must not be set when close_mode is manual")
	}
	if day.Valid && (day.Int32 < 1 || day.Int32 > 28) {
		return nil, connect.NewError(connect.CodeInvalidArgument, "auto_close_day must be between 1 and 28")
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin the royalty config transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)
	config, err := txq.UpsertTenantRoyaltyConfig(ctx, dbmodels.UpsertTenantRoyaltyConfigParams{
		TenantID: tenant.ID, CloseMode: closeMode, AutoCloseDay: day,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to update royalty config", err, "tenant_id", tenant.ID.String())
	}
	if err := s.writeChangeAudit(ctx, txq, auditlog.TenantEntry{
		TenantID: tenant.ID, ActorUserID: sessionCtx.User.ID, ActorRole: sessionCtx.Role,
		Action: "royalty_config_updated", TargetType: "royalty_config", TargetID: tenant.PublicID,
		Outcome: auditlog.OutcomeSuccess, ClientIP: clientip.FromContext(ctx),
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit the royalty config", err, "tenant_id", tenant.ID.String())
	}
	return &publiraadminv1.UpdateRoyaltyConfigResponse{Config: royaltyConfigToProto(config)}, nil
}

// royaltyMonth resolves the requested period of the tenant in the tenant's
// current zone. Where the month starts and ends is settled inside the preview
// or the close, against the statements of the months next to it.
func (s *adminServer) royaltyMonth(ctx context.Context, tenant dbmodels.Tenant, rawPeriod string) (royalties.Month, error) {
	period, err := royalties.ParsePeriod(rawPeriod)
	if err != nil {
		return royalties.Month{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "period")
	}
	return royalties.Month{
		TenantID: tenant.ID,
		Period:   period,
		TimeZone: tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

// royaltyDB is the request's tenant-scoped connection, which the close and the
// preview open their own transactions on.
func (s *adminServer) royaltyDB(ctx context.Context) (royalties.TxBeginner, error) {
	if conn, ok := rpcmiddleware.TenantConnFromContext(ctx); ok {
		return conn, nil
	}
	return nil, errors.New("tenant-scoped connection is required for royalty statements")
}

// previewRoyaltyMonth computes the requested period of a tenant as closing it
// now would, for the preview and for its export.
func (s *adminServer) previewRoyaltyMonth(ctx context.Context, tenant dbmodels.Tenant, rawPeriod string) (royalties.Month, royalties.Computation, error) {
	month, err := s.royaltyMonth(ctx, tenant, rawPeriod)
	if err != nil {
		return royalties.Month{}, royalties.Computation{}, err
	}
	db, err := s.royaltyDB(ctx)
	if err != nil {
		return royalties.Month{}, royalties.Computation{}, s.internalError(ctx, "failed to preview royalty statement", err, "tenant_id", tenant.ID.String())
	}
	computation, err := royalties.PreviewStatement(ctx, db, month, time.Now())
	switch {
	case errors.Is(err, royalties.ErrAlreadyClosed), errors.Is(err, royalties.ErrNotStarted):
		return royalties.Month{}, royalties.Computation{}, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case err != nil:
		return royalties.Month{}, royalties.Computation{}, s.internalDBError(ctx, "failed to preview royalty statement", err,
			"tenant_id", tenant.ID.String(), "period", rawPeriod)
	}
	return month, computation, nil
}

// PreviewRoyaltyStatement computes a month that is not closed yet.
func (s *adminServer) PreviewRoyaltyStatement(
	ctx context.Context,
	req *publiraadminv1.PreviewRoyaltyStatementRequest,
) (*publiraadminv1.PreviewRoyaltyStatementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	month, computation, err := s.previewRoyaltyMonth(ctx, tenant, req.Period)
	if err != nil {
		return nil, err
	}

	lines := make([]*publiraadminv1.RoyaltyStatementLine, 0, len(computation.Lines)+len(computation.SubscriptionLines)+len(computation.Adjustments))
	for _, row := range computation.Lines {
		lines = append(lines, &publiraadminv1.RoyaltyStatementLine{
			LineNumber:      int32(len(lines) + 1),
			CreatorPublicId: row.CreatorPublicID,
			CreatorName:     row.CreatorName,
			SeriesPublicId:  row.SeriesPublicID,
			SeriesTitle:     row.SeriesTitle,
			EpisodePublicId: row.EpisodePublicID,
			EpisodeTitle:    row.EpisodeTitle,
			RolePublicId:    row.RolePublicID.String,
			RoleName:        row.RoleName.String,
			SaleCount:       row.SaleCount,
			GrossAmount:     row.GrossAmount,
			RefundedAmount:  row.RefundedAmount,
			ShareBps:        row.ShareBps,
			PayoutAmount:    row.PayoutAmount,
			Source:          royaltyLineSourceToProto(royalties.Source(row.Source)),
			TaxRateBps:      optional(row.TaxRateBps),
			TaxAmount:       optionalInt64(royalties.LineTax(row.TaxRateBps, row.PayoutAmount)),
		})
	}
	for _, row := range computation.SubscriptionLines {
		lines = append(lines, &publiraadminv1.RoyaltyStatementLine{
			LineNumber:      int32(len(lines) + 1),
			CreatorPublicId: row.CreatorPublicID,
			CreatorName:     row.CreatorName,
			SeriesPublicId:  row.SeriesPublicID,
			SeriesTitle:     row.SeriesTitle,
			EpisodePublicId: row.EpisodePublicID,
			EpisodeTitle:    row.EpisodeTitle,
			RolePublicId:    row.RolePublicID.String,
			RoleName:        row.RoleName.String,
			SaleCount:       row.SaleCount,
			GrossAmount:     row.GrossAmount,
			RefundedAmount:  row.RefundedAmount,
			ShareBps:        row.ShareBps,
			PayoutAmount:    row.PayoutAmount,
			Source:          publiraadminv1.RoyaltyLineSource_ROYALTY_LINE_SOURCE_SUBSCRIPTION,
			TaxRateBps:      optional(row.TaxRateBps),
			TaxAmount:       optionalInt64(royalties.LineTax(row.TaxRateBps, row.PayoutAmount)),
		})
	}
	for _, row := range computation.Adjustments {
		lines = append(lines, &publiraadminv1.RoyaltyStatementLine{
			LineNumber:      int32(len(lines) + 1),
			CreatorPublicId: row.CreatorPublicID.String,
			CreatorName:     row.CreatorName,
			SeriesPublicId:  row.SeriesPublicID.String,
			SeriesTitle:     row.SeriesTitle,
			EpisodePublicId: row.EpisodePublicID.String,
			EpisodeTitle:    row.EpisodeTitle,
			RolePublicId:    row.RolePublicID.String,
			RoleName:        row.RoleName.String,
			SaleCount:       row.SaleCount,
			GrossAmount:     row.GrossAmount,
			RefundedAmount:  row.RefundedAmount,
			ShareBps:        row.ShareBps,
			PayoutAmount:    row.PayoutAmount,
			AdjustedPeriod:  royalties.FormatPeriod(row.AdjustedPeriod),
			Source:          royaltyLineSourceToProto(royalties.Source(row.Source)),
			TaxRateBps:      optional(row.TaxRateBps),
			TaxAmount:       optionalInt64(royalties.AdjustmentTax(row.TaxRateBps, row.CountedPayoutAmount, row.PayoutAmount)),
		})
	}

	return &publiraadminv1.PreviewRoyaltyStatementResponse{
		Period:   royalties.FormatPeriod(month.Period),
		TimeZone: month.TimeZone,
		Currency: computation.Currency,
		StartsAt: apitime.Format(computation.Bounds.Start),
		EndsAt:   apitime.Format(computation.Bounds.End),
		Totals: &publiraadminv1.RoyaltyStatementTotals{
			Gross:       computation.Totals.Gross,
			Refunded:    computation.Totals.Refunded,
			Adjustment:  computation.Totals.Adjustment,
			Payout:      computation.Totals.Payout,
			Tax:         optionalInt64(computation.Totals.Tax),
			Withholding: optionalInt64(computation.Totals.Withholding),
		},
		Lines:              lines,
		CreatorSubtotals:   computedSubtotalsToProto(computation.Subtotals),
		WithholdingRateBps: optional(computation.WithholdingRate),
	}, nil
}

// CloseRoyaltyStatement closes a month that is over. The audit entry commits
// with the statement: a close cannot be repeated, so an entry the best-effort
// recorder dropped could never be written again.
func (s *adminServer) CloseRoyaltyStatement(
	ctx context.Context,
	req *publiraadminv1.CloseRoyaltyStatementRequest,
) (*publiraadminv1.CloseRoyaltyStatementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	month, err := s.royaltyMonth(ctx, tenant, req.Period)
	if err != nil {
		return nil, err
	}
	db, err := s.royaltyDB(ctx)
	if err != nil {
		return nil, s.internalError(ctx, "failed to close royalty statement", err, "tenant_id", tenant.ID.String())
	}

	period := royalties.FormatPeriod(month.Period)
	closedBy := uuid.NullUUID{UUID: sessionCtx.User.ID, Valid: true}
	statement, err := royalties.CloseStatement(ctx, db, month, closedBy,
		func(ctx context.Context, queries *dbmodels.Queries, _ dbmodels.RoyaltyStatement) error {
			return auditlog.WriteTenant(ctx, queries, s.logger, auditlog.TenantEntry{
				TenantID:    tenant.ID,
				ActorUserID: sessionCtx.User.ID,
				ActorRole:   sessionCtx.Role,
				Action:      "royalty_statement_closed",
				TargetType:  "royalty_statement",
				TargetID:    period,
				Outcome:     auditlog.OutcomeSuccess,
				ClientIP:    clientip.FromContext(ctx),
			})
		})
	switch {
	case errors.Is(err, royalties.ErrAlreadyClosed):
		return nil, connect.NewError(connect.CodeAlreadyExists, err.Error()).WithCause(err)
	case errors.Is(err, royalties.ErrNotOver):
		return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	case err != nil:
		return nil, s.internalDBError(ctx, "failed to close royalty statement", err,
			"tenant_id", tenant.ID.String(), "period", period)
	}

	return &publiraadminv1.CloseRoyaltyStatementResponse{
		Statement: royaltyStatementToProto(statement, sessionCtx.User.PublicID, sessionCtx.User.Name),
	}, nil
}

// ListRoyaltyStatements lists the closed months, newest first. A statement is
// never deleted while its tenant exists, so a boundary row cannot disappear
// and the list issues no recovery token.
func (s *adminServer) ListRoyaltyStatements(
	ctx context.Context,
	req *publiraadminv1.ListRoyaltyStatementsRequest,
) (*publiraadminv1.ListRoyaltyStatementsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultRoyaltyPageSize, maxRoyaltyPageSize)
	cursor, cursorPeriod, err := rpcerrors.DecodePageToken(req.Token, decodeRoyaltyStatementCursor)
	if err != nil {
		return nil, err
	}

	var rows []dbmodels.ListRoyaltyStatementsDescRow
	if cursor.Direction == pagination.Backward {
		ascending, err := s.queriesFor(ctx).ListRoyaltyStatementsAsc(ctx, dbmodels.ListRoyaltyStatementsAscParams{
			TenantID:     tenant.ID,
			CursorPeriod: cursorPeriod,
			Limit:        limit + 1,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list royalty statements", err, "tenant_id", tenant.ID.String())
		}
		for _, row := range ascending {
			rows = append(rows, dbmodels.ListRoyaltyStatementsDescRow(row))
		}
	} else {
		rows, err = s.queriesFor(ctx).ListRoyaltyStatementsDesc(ctx, dbmodels.ListRoyaltyStatementsDescParams{
			TenantID:     tenant.ID,
			CursorPeriod: cursorPeriod,
			Limit:        limit + 1,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list royalty statements", err, "tenant_id", tenant.ID.String())
		}
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	statements := make([]*publiraadminv1.RoyaltyStatement, 0, len(rows))
	for _, row := range rows {
		statements = append(statements, royaltyStatementToProto(royaltyStatementOf(row), row.ClosedByUserPublicID.String, row.ClosedByUserName.String))
	}

	res := &publiraadminv1.ListRoyaltyStatementsResponse{Statements: statements}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore, func(direction pagination.Direction, row dbmodels.ListRoyaltyStatementsDescRow) string {
		return pagination.Encode(direction, royalties.FormatPeriod(row.Period))
	}, nil)
	return res, nil
}

// GetRoyaltyStatement reads a closed month and a page of its lines. The token
// names the period it was issued for, because a line number means a position
// in one statement only. Lines are never deleted, so no recovery token is
// issued, as in ListRoyaltyStatements.
func (s *adminServer) GetRoyaltyStatement(
	ctx context.Context,
	req *publiraadminv1.GetRoyaltyStatementRequest,
) (*publiraadminv1.GetRoyaltyStatementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	period, err := royalties.ParsePeriod(req.Period)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "period")
	}
	periodKey := royalties.FormatPeriod(period)

	limit := pagination.NormalizeLimit(req.Limit, defaultRoyaltyPageSize, maxRoyaltyPageSize)
	cursor, cursorLine, err := rpcerrors.DecodePageToken(req.Token, func(cursor pagination.Cursor) (sql.NullInt32, error) {
		return decodeRoyaltyLineCursor(cursor, periodKey)
	})
	if err != nil {
		return nil, err
	}

	header, err := s.queriesFor(ctx).GetRoyaltyStatementByPeriod(ctx, dbmodels.GetRoyaltyStatementByPeriodParams{
		TenantID: tenant.ID,
		Period:   period,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "royalty statement not found")
		}
		return nil, s.internalDBError(ctx, "failed to get royalty statement", err, "tenant_id", tenant.ID.String(), "period", periodKey)
	}

	var rows []dbmodels.ListRoyaltyStatementLinesAscRow
	if cursor.Direction == pagination.Backward {
		descending, err := s.queriesFor(ctx).ListRoyaltyStatementLinesDesc(ctx, dbmodels.ListRoyaltyStatementLinesDescParams{
			TenantID:         tenant.ID,
			StatementID:      header.ID,
			CursorLineNumber: cursorLine,
			Limit:            limit + 1,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list royalty statement lines", err, "tenant_id", tenant.ID.String(), "period", periodKey)
		}
		for _, row := range descending {
			rows = append(rows, dbmodels.ListRoyaltyStatementLinesAscRow(row))
		}
	} else {
		rows, err = s.queriesFor(ctx).ListRoyaltyStatementLinesAsc(ctx, dbmodels.ListRoyaltyStatementLinesAscParams{
			TenantID:         tenant.ID,
			StatementID:      header.ID,
			CursorLineNumber: cursorLine,
			Limit:            limit + 1,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list royalty statement lines", err, "tenant_id", tenant.ID.String(), "period", periodKey)
		}
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	lines := make([]*publiraadminv1.RoyaltyStatementLine, 0, len(rows))
	for _, row := range rows {
		lines = append(lines, &publiraadminv1.RoyaltyStatementLine{
			LineNumber:      row.LineNumber,
			CreatorPublicId: row.CreatorPublicID.String,
			CreatorName:     row.CreatorName,
			SeriesPublicId:  row.SeriesPublicID.String,
			SeriesTitle:     row.SeriesTitle,
			EpisodePublicId: row.EpisodePublicID.String,
			EpisodeTitle:    row.EpisodeTitle,
			RolePublicId:    row.RolePublicID.String,
			RoleName:        row.RoleName.String,
			SaleCount:       row.SaleCount,
			GrossAmount:     row.GrossAmount,
			RefundedAmount:  row.RefundedAmount,
			ShareBps:        row.ShareBps,
			PayoutAmount:    row.PayoutAmount,
			AdjustedPeriod:  nullPeriodString(row.AdjustedPeriod),
			Source:          royaltyLineSourceToProto(royalties.LineSource(row.Source)),
			TaxRateBps:      optional(row.TaxRateBps),
			TaxAmount:       optionalInt64(row.TaxAmount),
		})
	}

	subtotals, err := s.queriesFor(ctx).ListRoyaltyStatementCreatorSubtotals(ctx, dbmodels.ListRoyaltyStatementCreatorSubtotalsParams{
		TenantID:    tenant.ID,
		StatementID: header.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list royalty statement subtotals", err, "tenant_id", tenant.ID.String(), "period", periodKey)
	}
	creatorSubtotals := make([]*publiraadminv1.RoyaltyCreatorSubtotal, 0, len(subtotals))
	for _, row := range subtotals {
		creatorSubtotals = append(creatorSubtotals, &publiraadminv1.RoyaltyCreatorSubtotal{
			CreatorPublicId:   row.CreatorPublicID.String,
			CreatorName:       row.CreatorName,
			PayoutAmount:      row.PayoutAmount,
			TaxAmount:         optionalInt64(row.TaxAmount),
			WithholdingAmount: optionalInt64(row.WithholdingAmount),
		})
	}

	res := &publiraadminv1.GetRoyaltyStatementResponse{
		Statement:        royaltyStatementToProto(royaltyStatementOf(dbmodels.ListRoyaltyStatementsDescRow(header)), header.ClosedByUserPublicID.String, header.ClosedByUserName.String),
		Lines:            lines,
		CreatorSubtotals: creatorSubtotals,
	}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore, func(direction pagination.Direction, row dbmodels.ListRoyaltyStatementLinesAscRow) string {
		return pagination.Encode(direction, periodKey, strconv.Itoa(int(row.LineNumber)))
	}, nil)
	return res, nil
}

// ExportRoyaltyStatement encodes a closed month as CSV from its stored lines
// alone, so the same month always exports the same bytes. It reads one line
// past the bound, so that a statement with more is refused: a month cannot be
// narrowed, and its lines are still read a page at a time through
// GetRoyaltyStatement.
func (s *adminServer) ExportRoyaltyStatement(
	ctx context.Context,
	req *publiraadminv1.ExportRoyaltyStatementRequest,
) (*publiraadminv1.ExportRoyaltyStatementResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	period, err := royalties.ParsePeriod(req.Period)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "period")
	}
	periodKey := royalties.FormatPeriod(period)

	header, err := s.queriesFor(ctx).GetRoyaltyStatementByPeriod(ctx, dbmodels.GetRoyaltyStatementByPeriodParams{
		TenantID: tenant.ID,
		Period:   period,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the month is not closed")
		}
		return nil, s.internalDBError(ctx, "failed to get royalty statement", err, "tenant_id", tenant.ID.String(), "period", periodKey)
	}
	lines, err := s.queriesFor(ctx).ListRoyaltyStatementLinesForExport(ctx, dbmodels.ListRoyaltyStatementLinesForExportParams{
		TenantID:    tenant.ID,
		StatementID: header.ID,
		Limit:       int32(s.exportRows) + 1,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list royalty statement lines", err, "tenant_id", tenant.ID.String(), "period", periodKey)
	}
	if len(lines) > s.exportRows {
		return nil, csvexport.TooManyRows(s.exportRows)
	}
	subtotals, err := s.queriesFor(ctx).ListRoyaltyStatementCreatorSubtotals(ctx, dbmodels.ListRoyaltyStatementCreatorSubtotalsParams{
		TenantID:    tenant.ID,
		StatementID: header.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list royalty statement subtotals", err, "tenant_id", tenant.ID.String(), "period", periodKey)
	}

	body := royaltyStatementCSV(periodKey, header.Currency, header.WithholdingRateBps.Valid, lines, subtotals)
	// The file takes the tenant's payouts out of the console, and the entry is
	// the only record that it did, so the file is answered only once the entry
	// has landed.
	if err := s.writeChangeAudit(ctx, s.queriesFor(ctx), auditlog.TenantEntry{
		TenantID: tenant.ID, ActorUserID: sessionCtx.User.ID, ActorRole: sessionCtx.Role,
		Action: "royalty_statement_exported", TargetType: "royalty_statement", TargetID: periodKey,
		Outcome: auditlog.OutcomeSuccess, ClientIP: clientip.FromContext(ctx),
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.ExportRoyaltyStatementResponse{Csv: body}, nil
}

// ExportRoyaltyStatementPreview encodes a month that is not closed as the CSV
// ExportRoyaltyStatement would answer had it been closed now.
func (s *adminServer) ExportRoyaltyStatementPreview(
	ctx context.Context,
	req *publiraadminv1.ExportRoyaltyStatementPreviewRequest,
) (*publiraadminv1.ExportRoyaltyStatementPreviewResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	month, computation, err := s.previewRoyaltyMonth(ctx, tenant, req.Period)
	if err != nil {
		return nil, err
	}
	lines := computation.ExportLines()
	if len(lines) > s.exportRows {
		return nil, csvexport.TooManyRows(s.exportRows)
	}

	periodKey := royalties.FormatPeriod(month.Period)
	body := royaltyStatementCSV(periodKey, computation.Currency, computation.WithholdingRate.Valid, lines, computation.ExportSubtotals())
	if err := s.writeChangeAudit(ctx, s.queriesFor(ctx), auditlog.TenantEntry{
		TenantID: tenant.ID, ActorUserID: sessionCtx.User.ID, ActorRole: sessionCtx.Role,
		Action: "royalty_statement_preview_exported", TargetType: "royalty_statement", TargetID: periodKey,
		Outcome: auditlog.OutcomeSuccess, ClientIP: clientip.FromContext(ctx),
	}); err != nil {
		return nil, err
	}
	return &publiraadminv1.ExportRoyaltyStatementPreviewResponse{Csv: body}, nil
}

// royaltyStatementCSV writes the columns ExportRoyaltyStatementResponse
// documents, in that order. A statement that states tax or withholding has
// the tax columns and a row for each Author's subtotal after its lines; one
// that states neither is written as statements were before they carried tax.
func royaltyStatementCSV(
	period, currency string,
	withheld bool,
	lines []dbmodels.ListRoyaltyStatementLinesForExportRow,
	subtotals []dbmodels.ListRoyaltyStatementCreatorSubtotalsRow,
) []byte {
	taxed := withheld
	for _, line := range lines {
		taxed = taxed || line.TaxRateBps.Valid
	}
	header := []string{
		"period",
		"creator_id", "creator_name",
		"role_id", "role_name",
		"series_id", "series_title",
		"episode_id", "episode_title",
		"sale_count", "gross_amount", "refunded_amount", "share_percent", "payout_amount",
		"currency",
		"adjusted_period",
		"source",
	}
	if taxed {
		header = append(header, "row_type", "tax_rate_percent", "tax_amount", "withholding_amount")
	}
	w := csvexport.New(header...)
	for _, line := range lines {
		row := []string{
			period,
			nullUUIDString(line.CreatorID), line.CreatorName,
			nullUUIDString(line.RoleID), line.RoleName.String,
			nullUUIDString(line.SeriesID), line.SeriesTitle,
			nullUUIDString(line.EpisodeID), line.EpisodeTitle,
			strconv.Itoa(int(line.SaleCount)),
			strconv.FormatInt(line.GrossAmount, 10),
			strconv.FormatInt(line.RefundedAmount, 10),
			fmt.Sprintf("%d.%02d", line.ShareBps/100, line.ShareBps%100),
			strconv.FormatInt(line.PayoutAmount, 10),
			currency,
			nullPeriodString(line.AdjustedPeriod),
			string(royalties.LineSource(line.Source)),
		}
		if taxed {
			row = append(row, "line", bpsPercent(line.TaxRateBps), nullInt64String(line.TaxAmount), "")
		}
		w.Row(row...)
	}
	if taxed {
		for _, subtotal := range subtotals {
			w.Row(
				period,
				nullUUIDString(subtotal.CreatorID), subtotal.CreatorName,
				"", "",
				"", "",
				"", "",
				"", "", "", "",
				strconv.FormatInt(subtotal.PayoutAmount, 10),
				currency,
				"",
				"",
				"creator_subtotal", "", nullInt64String(subtotal.TaxAmount), nullInt64String(subtotal.WithholdingAmount),
			)
		}
	}
	return w.Bytes()
}

// bpsPercent writes basis points as a percentage with two decimals, 10.00 for
// 1000, or nothing where there is no rate.
func bpsPercent(bps sql.NullInt32) string {
	if !bps.Valid {
		return ""
	}
	return fmt.Sprintf("%d.%02d", bps.Int32/100, bps.Int32%100)
}

func nullInt64String(value sql.NullInt64) string {
	if !value.Valid {
		return ""
	}
	return strconv.FormatInt(value.Int64, 10)
}

func optionalInt64(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	return new(value.Int64)
}

func computedSubtotalsToProto(subtotals []royalties.CreatorSubtotal) []*publiraadminv1.RoyaltyCreatorSubtotal {
	out := make([]*publiraadminv1.RoyaltyCreatorSubtotal, 0, len(subtotals))
	for _, subtotal := range subtotals {
		out = append(out, &publiraadminv1.RoyaltyCreatorSubtotal{
			CreatorPublicId:   subtotal.CreatorPublicID,
			CreatorName:       subtotal.CreatorName,
			PayoutAmount:      subtotal.Payout,
			TaxAmount:         optionalInt64(subtotal.Tax),
			WithholdingAmount: optionalInt64(subtotal.Withholding),
		})
	}
	return out
}

func nullUUIDString(id uuid.NullUUID) string {
	if !id.Valid {
		return ""
	}
	return id.UUID.String()
}

// nullPeriodString writes the month an adjustment line adjusts, or nothing for
// a line of the month's own sales.
func nullPeriodString(period sql.NullTime) string {
	if !period.Valid {
		return ""
	}
	return royalties.FormatPeriod(period.Time)
}

// decodeRoyaltyStatementCursor reads the period a ListRoyaltyStatements token
// points at.
func decodeRoyaltyStatementCursor(cursor pagination.Cursor) (sql.NullTime, error) {
	if len(cursor.Keys) != 1 {
		return sql.NullTime{}, pagination.ErrInvalidToken
	}
	period, err := royalties.ParsePeriod(cursor.Keys[0])
	if err != nil {
		return sql.NullTime{}, pagination.ErrInvalidToken
	}
	return sql.NullTime{Time: period, Valid: true}, nil
}

// decodeRoyaltyLineCursor reads the line number a GetRoyaltyStatement token
// points at. The token names the period of the statement whose lines it pages,
// so one issued for another statement is refused.
func decodeRoyaltyLineCursor(cursor pagination.Cursor, period string) (sql.NullInt32, error) {
	if len(cursor.Keys) != 2 {
		return sql.NullInt32{}, pagination.ErrInvalidToken
	}
	if cursor.Keys[0] != period {
		return sql.NullInt32{}, pagination.ErrListMismatch
	}
	line, err := strconv.ParseInt(cursor.Keys[1], 10, 32)
	if err != nil || line < 0 {
		return sql.NullInt32{}, pagination.ErrInvalidToken
	}
	return sql.NullInt32{Int32: int32(line), Valid: true}, nil
}

func royaltyStatementOf(row dbmodels.ListRoyaltyStatementsDescRow) dbmodels.RoyaltyStatement {
	return dbmodels.RoyaltyStatement{
		ID:                 row.ID,
		TenantID:           row.TenantID,
		Period:             row.Period,
		TimeZone:           row.TimeZone,
		StartsAt:           row.StartsAt,
		EndsAt:             row.EndsAt,
		ClosedAt:           row.ClosedAt,
		ClosedByUserID:     row.ClosedByUserID,
		Currency:           row.Currency,
		TotalGross:         row.TotalGross,
		TotalRefunded:      row.TotalRefunded,
		TotalAdjustment:    row.TotalAdjustment,
		TotalPayout:        row.TotalPayout,
		WithholdingRateBps: row.WithholdingRateBps,
		TotalTax:           row.TotalTax,
		TotalWithholding:   row.TotalWithholding,
	}
}

func royaltyStatementToProto(statement dbmodels.RoyaltyStatement, closedByPublicID, closedByName string) *publiraadminv1.RoyaltyStatement {
	return &publiraadminv1.RoyaltyStatement{
		Period:               royalties.FormatPeriod(statement.Period),
		TimeZone:             statement.TimeZone,
		ClosedAt:             apitime.Format(statement.ClosedAt),
		ClosedByUserPublicId: closedByPublicID,
		ClosedByUserName:     closedByName,
		Currency:             statement.Currency,
		Totals: &publiraadminv1.RoyaltyStatementTotals{
			Gross:       statement.TotalGross,
			Refunded:    statement.TotalRefunded,
			Adjustment:  statement.TotalAdjustment,
			Payout:      statement.TotalPayout,
			Tax:         optionalInt64(statement.TotalTax),
			Withholding: optionalInt64(statement.TotalWithholding),
		},
		WithholdingRateBps: optional(statement.WithholdingRateBps),
	}
}
