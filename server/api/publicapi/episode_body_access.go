package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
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

// readerEpisodeState is what a row of a reader's own list says about the
// reader and the episode it names. The zero value, whose access is
// unspecified, stands for an episode deleted since the list was read.
type readerEpisodeState struct {
	access   publirav1.EpisodeAccess
	finished bool
}

// readerEpisodeStates answers, by episode id, the reader's state on each
// episode of one page, and puts the price the row quotes onto the episode.
// The episodes are read with one statement, and the age rule is resolved once
// per rating on the page rather than once per row.
func (s *apiServer) readerEpisodeStates(ctx context.Context, tenant dbmodels.Tenant, reader dbmodels.User, episodes ...*publiratypesv1.Episode) (map[string]readerEpisodeState, error) {
	if len(episodes) == 0 {
		return nil, nil
	}
	ids, err := protomapper.EpisodeIDs(episodes)
	if err != nil {
		return nil, s.internalError(ctx, "episode response carries an id that is not one", err, "tenant_id", tenant.ID.String())
	}
	rows, err := s.queriesFor(ctx).ListReaderEpisodeAccessByIDs(ctx, dbmodels.ListReaderEpisodeAccessByIDsParams{
		TenantID:   tenant.ID,
		UserID:     reader.ID,
		EpisodeIds: ids,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the reader's access to episodes", err, "tenant_id", tenant.ID.String(), "user_id", reader.ID.String())
	}
	protomapper.SetEpisodePrices(episodes, rows)

	clearsByRating := make(map[string]bool)
	states := make(map[string]readerEpisodeState, len(rows))
	for _, row := range rows {
		clearsAgeGate, resolved := clearsByRating[row.AgeRating]
		if !resolved {
			clearsAgeGate, err = s.readerClearsAgeRating(ctx, tenant, row.AgeRating, reader)
			if err != nil {
				return nil, err
			}
			clearsByRating[row.AgeRating] = clearsAgeGate
		}
		states[row.ID.String()] = readerEpisodeState{
			access:   episodeAccessFor(clearsAgeGate, row.FreeToEveryone, row.HasGrant),
			finished: row.Finished,
		}
	}
	return states, nil
}

// readerClearsAgeRating reports whether the tenant's age rule lets the reader
// open a series of the rating.
func (s *apiServer) readerClearsAgeRating(ctx context.Context, tenant dbmodels.Tenant, ageRating string, reader dbmodels.User) (bool, error) {
	minimumAge, err := s.requiredMinimumAgeForSeries(ctx, tenant.ID, sql.NullString{String: ageRating, Valid: true})
	if err != nil {
		return false, s.internalError(ctx, "failed to resolve the tenant age rule for a rating", err, "tenant_id", tenant.ID.String(), "age_rating", ageRating)
	}
	clears, err := s.readerClearsMinimumAge(ctx, tenant, minimumAge, reader.BirthDate)
	if err != nil {
		return false, s.internalError(ctx, "failed to check the reader against the tenant age rule", err, "tenant_id", tenant.ID.String(), "age_rating", ageRating)
	}
	return clears, nil
}

// ageRestrictedError refuses a write that needs the body read to a reader the
// tenant's age rule stops from opening it.
func ageRestrictedError() error {
	return rpcerrors.NewErrorInfoError(connect.CodePermissionDenied,
		errors.New("the tenant's age rule stops this reader from opening the episode"), rpcerrors.ReasonAgeRestricted)
}
