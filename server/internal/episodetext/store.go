package episodetext

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/rpcerrors"
)

var (
	errHasPages = errors.New("an episode with pages cannot have a text body")
	errHasText  = errors.New("an episode with a text body cannot have pages")
)

// Reader reads a stored body.
type Reader interface {
	GetEpisodeTextByEpisodeID(ctx context.Context, arg dbmodels.GetEpisodeTextByEpisodeIDParams) (json.RawMessage, error)
}

// Writer writes a body and reads what decides whether it may.
type Writer interface {
	CountEpisodeImagesByEpisodeID(ctx context.Context, arg dbmodels.CountEpisodeImagesByEpisodeIDParams) (int32, error)
	SaveEpisodeText(ctx context.Context, arg dbmodels.SaveEpisodeTextParams) (int64, error)
	DeleteEpisodeText(ctx context.Context, arg dbmodels.DeleteEpisodeTextParams) error
}

// Load reads the episode's body, and answers an empty one for an episode that
// has none.
func Load(ctx context.Context, q Reader, tenantID, episodeID uuid.UUID) (Body, error) {
	stored, err := q.GetEpisodeTextByEpisodeID(ctx, dbmodels.GetEpisodeTextByEpisodeIDParams{TenantID: tenantID, EpisodeID: episodeID})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get episode text: %w", err)
	}
	return Parse(stored)
}

// Save replaces the episode's body, and an empty one takes it away. It is the
// one way a body is written, whatever it was read from.
//
// The caller holds the episode locked in the transaction q writes in, as every
// write of its pages does, so that no page is added between the count here and
// the commit. A refusal comes back as a *connect.Error.
func Save(ctx context.Context, q Writer, tenantID, episodeID uuid.UUID, body Body) error {
	if len(body) == 0 {
		if err := q.DeleteEpisodeText(ctx, dbmodels.DeleteEpisodeTextParams{TenantID: tenantID, EpisodeID: episodeID}); err != nil {
			return fmt.Errorf("delete episode text: %w", err)
		}
		return nil
	}
	pages, err := q.CountEpisodeImagesByEpisodeID(ctx, dbmodels.CountEpisodeImagesByEpisodeIDParams{TenantID: tenantID, EpisodeID: episodeID})
	if err != nil {
		return fmt.Errorf("count episode pages: %w", err)
	}
	if pages > 0 {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errHasPages, rpcerrors.ReasonEpisodeHasPages)
	}
	blocks, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("encode episode text: %w", err)
	}
	saved, err := q.SaveEpisodeText(ctx, dbmodels.SaveEpisodeTextParams{TenantID: tenantID, EpisodeID: episodeID, Blocks: blocks})
	if err != nil {
		return fmt.Errorf("save episode text: %w", err)
	}
	if saved == 0 {
		return connect.NewError(connect.CodeNotFound, "episode not found")
	}
	return nil
}

// RefusePages is what adding a page to an episode with a text body is refused
// with.
func RefusePages() error {
	return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, errHasText, rpcerrors.ReasonEpisodeHasText)
}
