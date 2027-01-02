package publicapi

import (
	"context"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// DeleteMyReadingHistoryEntry takes one episode out of the authenticated
// member's reading history, the finished read and the saved position together.
// It answers an episode the member never opened, or that the tenant does not
// hold, like one it removed, so the answer tells them nothing about what the
// tenant holds.
func (s *apiServer) DeleteMyReadingHistoryEntry(
	ctx context.Context,
	req *publirav1.DeleteMyReadingHistoryEntryRequest,
) (*publirav1.DeleteMyReadingHistoryEntryResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionRecordReadingProgress, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	episodeID, err := requestRecordID("episode_id", req.EpisodeId)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "episode read"); err != nil {
		return nil, err
	}

	if err := s.queriesFor(ctx).DeleteMyReadingHistoryEntry(ctx, dbmodels.DeleteMyReadingHistoryEntryParams{
		TenantID:  tenant.ID,
		UserID:    user.ID,
		EpisodeID: episodeID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to delete reading history entry", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return noStorePrivateResponse(ctx, &publirav1.DeleteMyReadingHistoryEntryResponse{}), nil
}

// ClearMyReadingHistory takes every episode out of the authenticated member's
// reading history.
func (s *apiServer) ClearMyReadingHistory(
	ctx context.Context,
	req *publirav1.ClearMyReadingHistoryRequest,
) (*publirav1.ClearMyReadingHistoryResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionRecordReadingProgress, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "episode read"); err != nil {
		return nil, err
	}

	if err := s.queriesFor(ctx).ClearMyReadingHistory(ctx, dbmodels.ClearMyReadingHistoryParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to clear reading history", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return noStorePrivateResponse(ctx, &publirav1.ClearMyReadingHistoryResponse{}), nil
}
