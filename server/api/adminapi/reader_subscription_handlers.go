package adminapi

import (
	"context"
	"database/sql"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const (
	defaultReaderSubscriptionListLimit = int32(20)
	maxReaderSubscriptionListLimit     = int32(100)
)

// readerSubscriptionRow is the shape both directions of the list read in.
type readerSubscriptionRow = dbmodels.ListReaderSubscriptionsDescRow

func (s *adminServer) readerSubscriptionPage(
	ctx context.Context,
	tenantID, readerID uuid.UUID,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]readerSubscriptionRow, error) {
	params := dbmodels.ListReaderSubscriptionsDescParams{
		TenantID:        tenantID,
		UserID:          readerID,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:           limit,
	}
	if direction != pagination.Backward {
		return s.queriesFor(ctx).ListReaderSubscriptionsDesc(ctx, params)
	}
	rows, err := s.queriesFor(ctx).ListReaderSubscriptionsAsc(ctx, dbmodels.ListReaderSubscriptionsAscParams(params))
	if err != nil {
		return nil, err
	}
	mapped := make([]readerSubscriptionRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, readerSubscriptionRow(row))
	}
	return mapped, nil
}

func mapReaderSubscription(row readerSubscriptionRow) (*publiraadminv1.ReaderSubscription, error) {
	status, err := protomapper.SubscriptionStatusFromStored(row.Status)
	if err != nil {
		return nil, err
	}
	subscription := &publiraadminv1.ReaderSubscription{
		Id:                     row.ID.String(),
		PlanId:                 row.PlanID.String(),
		PlanName:               row.PlanName,
		Status:                 status,
		CreatedAt:              apitime.Format(row.CreatedAt),
		CurrentPeriodEnd:       formatOptionalTime(row.CurrentPeriodEnd),
		CancelAtPeriodEnd:      row.CancelAtPeriodEnd,
		InAppPurchaseStore:     protomapper.InAppPurchaseStoreFromStored(row.Provider),
		Test:                   row.IsTest,
		ProviderSubscriptionId: row.ProviderSubscriptionID,
	}
	if subscription.InAppPurchaseStore == publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_UNSPECIFIED {
		subscription.Provider = row.Provider
	}
	// A store subscription can start again after it ended, and the previous
	// release records that without clearing the end it does not know of.
	switch status {
	case publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_CANCELED,
		publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_INCOMPLETE_EXPIRED:
		subscription.EndedAt = formatOptionalTime(row.EndedAt)
	}
	return subscription, nil
}

// ListReaderSubscriptions lists the subscriptions one reader holds or has held.
func (s *adminServer) ListReaderSubscriptions(
	ctx context.Context,
	req *publiraadminv1.ListReaderSubscriptionsRequest,
) (*publiraadminv1.ListReaderSubscriptionsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	readerID, err := parseRecordID(req.ReaderId, "reader_id")
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultReaderSubscriptionListLimit, maxReaderSubscriptionListLimit)
	listKey := pagination.NewListKey("created_at_desc").Value("reader_id", readerID.String())
	cursor, keys, err := rpcerrors.DecodePageToken(req.Token, listKey.DecodeTimeUUID)
	if err != nil {
		return nil, err
	}
	if _, err := s.tenantReaderByID(ctx, tenant.ID, readerID); err != nil {
		return nil, err
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.readerSubscriptionPage(ctx, tenant.ID, readerID, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's subscriptions", err, "tenant_id", tenant.ID.String(), "user_id", readerID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)
	subscriptions := make([]*publiraadminv1.ReaderSubscription, 0, len(rows))
	for _, row := range rows {
		subscription, err := mapReaderSubscription(row)
		if err != nil {
			return nil, s.internalError(ctx, "subscription holds a status this build does not know", err, "tenant_id", tenant.ID.String(), "subscription_id", row.ID.String())
		}
		subscriptions = append(subscriptions, subscription)
	}

	res := &publiraadminv1.ListReaderSubscriptionsResponse{Subscriptions: subscriptions}
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(listKey, cursor, keys, rows, hasMore, func(row readerSubscriptionRow) (time.Time, uuid.UUID) {
		return row.CreatedAt, row.ID
	})

	return res, nil
}
