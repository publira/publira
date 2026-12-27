package adminapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/episodetext"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func (s *adminServer) GetEpisodeText(
	ctx context.Context,
	req *publiraadminv1.GetEpisodeTextRequest,
) (*publiraadminv1.GetEpisodeTextResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	if _, err := s.queriesFor(ctx).GetEpisodeSeriesByIDForTenant(ctx, dbmodels.GetEpisodeSeriesByIDForTenantParams{TenantID: tenant.ID, ID: episodeID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for its text", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	body, err := episodetext.Load(ctx, s.queriesFor(ctx), tenant.ID, episodeID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to load episode text", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	text, err := body.Proto()
	if err != nil {
		return nil, s.internalError(ctx, "episode text holds a block this build does not know", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	return &publiraadminv1.GetEpisodeTextResponse{Text: text}, nil
}

func (s *adminServer) UpdateEpisodeText(
	ctx context.Context,
	req *publiraadminv1.UpdateEpisodeTextRequest,
) (*publiraadminv1.UpdateEpisodeTextResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	body, err := episodetext.FromProto(req.Text)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "text")
	}

	// The viewer shows the new text, so the write and the drop of the body the
	// site holds commit together.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		// Held before the pages are counted, so an upload that waited for the
		// episode finds the text and one that came first is counted.
		episode, err := q.LockEpisodeByIDForTenant(txCtx, dbmodels.LockEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID})
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, connect.NewError(connect.CodeNotFound, "episode not found")
			}
			return nil, s.internalDBError(ctx, "failed to lock episode for text update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		// Saving the text the episode already has changes nothing, so it costs
		// no approval and leaves no audit entry.
		stored, err := episodetext.Load(txCtx, q, tenant.ID, episodeID)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to load episode text for its update", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if stored.Equal(body) {
			return nil, nil
		}
		if err := episodetext.Save(txCtx, q, tenant.ID, episodeID, body); err != nil {
			if _, ok := errors.AsType[*connect.Error](err); ok {
				return nil, err
			}
			return nil, s.internalDBError(ctx, "failed to save episode text", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := s.reopenEpisodeReview(txCtx, tenant.ID, episodeID); err != nil {
			return nil, err
		}
		if err := s.writeEpisodeUpdated(txCtx, tenant.ID, episode.PublicID); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	text, err := body.Proto()
	if err != nil {
		return nil, s.internalError(ctx, "saved episode text holds a block this build does not know", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	return &publiraadminv1.UpdateEpisodeTextResponse{Text: text}, nil
}
