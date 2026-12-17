package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// episodeBodyRule is what decides who may open one episode's body, before anything
// about the reader is known: how old the tenant's rule makes a reader be for
// its series, and whether the body is free to everyone right now.
type episodeBodyRule struct {
	id             uuid.UUID
	minimumAge     int
	freeToEveryone bool
}

// episodeBodyRuleFor resolves the age the tenant's rule asks of the episode's
// series, which costs a query only for a series that carries a rating.
func (s *apiServer) episodeBodyRuleFor(ctx context.Context, tenantID, episodeID uuid.UUID, seriesAgeRating sql.NullString, freeToEveryone bool) (episodeBodyRule, error) {
	minimumAge, err := s.requiredMinimumAgeForSeries(ctx, tenantID, seriesAgeRating)
	if err != nil {
		return episodeBodyRule{}, s.internalError(ctx, "failed to resolve the tenant age rule for a series", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	return episodeBodyRule{id: episodeID, minimumAge: minimumAge, freeToEveryone: freeToEveryone}, nil
}

// readerEpisodeAccess decides whether the reader may open one episode's body.
// Every RPC that shows the body, or lets a reader do what needs it read —
// comment on it, rate it, spend a ticket on it — asks here, so none of them
// can open to a reader the episode itself would not. A nil reader is a guest.
//
// The reader's grant is looked up only when it decides the answer, so it is
// the zero grant for a body the age rule stops or that is free to everyone.
func (s *apiServer) readerEpisodeAccess(ctx context.Context, tenant dbmodels.Tenant, body episodeBodyRule, reader *dbmodels.User) (publirav1.EpisodeAccess, episodeGrant, error) {
	var birthDate sql.NullTime
	if reader != nil {
		birthDate = reader.BirthDate
	}
	clearsAgeGate, err := s.readerClearsMinimumAge(ctx, tenant, body.minimumAge, birthDate)
	if err != nil {
		return publirav1.EpisodeAccess_EPISODE_ACCESS_UNSPECIFIED, episodeGrant{}, s.internalError(ctx, "failed to check the reader against the tenant age rule", err, "tenant_id", tenant.ID.String(), "episode_id", body.id.String())
	}
	var grant episodeGrant
	if clearsAgeGate && !body.freeToEveryone && reader != nil {
		grant, err = s.readerEpisodeGrant(ctx, tenant.ID, reader.ID, body.id)
		if err != nil {
			return publirav1.EpisodeAccess_EPISODE_ACCESS_UNSPECIFIED, episodeGrant{}, err
		}
	}
	return episodeAccessFor(clearsAgeGate, body.freeToEveryone, grant.kind != ""), grant, nil
}

// episodeAccessFor is the order an episode's body opens in: the age rule
// outranks the price, and a free body outranks a grant. A reader the rule
// stops is stopped whether the body is free, priced, or already bought.
func episodeAccessFor(clearsAgeGate, freeToEveryone, hasGrant bool) publirav1.EpisodeAccess {
	switch {
	case !clearsAgeGate:
		return publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED
	case freeToEveryone:
		return publirav1.EpisodeAccess_EPISODE_ACCESS_FREE
	case hasGrant:
		return publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED
	default:
		return publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED
	}
}

// ageRestrictedError refuses a write that needs the body read to a reader the
// tenant's age rule stops from opening it.
func ageRestrictedError() error {
	return rpcerrors.NewErrorInfoError(connect.CodePermissionDenied,
		errors.New("the tenant's age rule stops this reader from opening the episode"), rpcerrors.ReasonAgeRestricted)
}
