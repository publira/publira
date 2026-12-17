package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// episodeGrantKindCreator is the episode_grants kind of an account
// linked to a creator the episode credits.
const episodeGrantKindCreator = "creator"

// episodeGrant is the grant that opens an episode to a reader, as
// GetEpisodeEntitlementSource reports it: its kind, "" when none does, and
// when the reader's hold on the episode ends, NULL when it does not.
type episodeGrant struct {
	kind   string
	endsAt sql.NullTime
}

// readerEpisodeGrant answers which grant opens the episode to the reader, and
// until when. The creator grant is reported ahead of any other the reader also
// holds, so the kind is episodeGrantKindCreator exactly when the reader is
// credited on the episode.
func (s *apiServer) readerEpisodeGrant(ctx context.Context, tenantID, userID, episodeID uuid.UUID) (episodeGrant, error) {
	row, err := s.queriesFor(ctx).GetEpisodeEntitlementSource(ctx, dbmodels.GetEpisodeEntitlementSourceParams{
		TenantID:  tenantID,
		UserID:    userID,
		EpisodeID: episodeID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return episodeGrant{}, nil
	}
	if err != nil {
		return episodeGrant{}, s.internalDBError(ctx, "failed to get the reader's episode grant", err,
			"tenant_id", tenantID.String(), "user_id", userID.String(), "episode_id", episodeID.String())
	}
	return episodeGrant{kind: row.Kind, endsAt: row.EndsAt}, nil
}

// episodeGrantKind answers which grant opens the episode to the reader, or ""
// when none does, as readerEpisodeGrant does.
func (s *apiServer) episodeGrantKind(ctx context.Context, tenantID, userID, episodeID uuid.UUID) (string, error) {
	grant, err := s.readerEpisodeGrant(ctx, tenantID, userID, episodeID)
	return grant.kind, err
}

// readerCreditedOnEpisodeError refuses a sale or a rating of the reader's own
// episode, which would count the creator's reading as a reader's.
func readerCreditedOnEpisodeError() error {
	return rpcerrors.NewErrorInfoError(connect.CodePermissionDenied,
		errors.New("the reader is credited on this episode"), rpcerrors.ReasonReaderCreditedOnEpisode)
}

// readerIsTenantStaff answers whether the reader's staff role opens the
// episode. The staff grant is reported under a purchase or a ticket, so
// episodeGrantKind does not say whether the reader is staff.
func (s *apiServer) readerIsTenantStaff(ctx context.Context, tenantID, userID, episodeID uuid.UUID) (bool, error) {
	isStaff, err := s.queriesFor(ctx).ReaderHoldsStaffGrantOnEpisode(ctx, dbmodels.ReaderHoldsStaffGrantOnEpisodeParams{
		TenantID:  tenantID,
		UserID:    userID,
		EpisodeID: episodeID,
	})
	if err != nil {
		return false, s.internalDBError(ctx, "failed to check whether the reader is tenant staff", err,
			"tenant_id", tenantID.String(), "user_id", userID.String(), "episode_id", episodeID.String())
	}
	return isStaff, nil
}

// readerIsTenantStaffError refuses a rating from a reader whose account holds a
// staff role in the tenant, which would count the tenant's own reading as a
// reader's.
func readerIsTenantStaffError() error {
	return rpcerrors.NewErrorInfoError(connect.CodePermissionDenied,
		errors.New("the reader holds a staff role in the tenant"), rpcerrors.ReasonReaderIsTenantStaff)
}

func (s *apiServer) refuseCreditedReader(ctx context.Context, tenantID, userID, episodeID uuid.UUID) error {
	kind, err := s.episodeGrantKind(ctx, tenantID, userID, episodeID)
	if err != nil {
		return err
	}
	if kind == episodeGrantKindCreator {
		return readerCreditedOnEpisodeError()
	}
	return nil
}
