package publicapi

import (
	"context"
	"database/sql"
	"errors"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// previewableRequest is a read that answers an unpublished series to a preview
// grant. Every request with the field is a read that writes nothing, so a
// request carrying a grant records nothing anywhere.
type previewableRequest interface {
	GetPreviewGrant() string
}

// carriesPreviewGrant reports whether req was sent with a preview grant, a
// valid one or not.
func carriesPreviewGrant(req proto.Message) bool {
	previewable, ok := req.(previewableRequest)
	return ok && previewable.GetPreviewGrant() != ""
}

// previewedSeriesID is the series a request's preview grant opens. It is not
// valid without a grant, and for one that is malformed, expired, or another
// tenant's, which reads as a request that sent none.
func (s *apiServer) previewedSeriesID(ctx context.Context, tenantID uuid.UUID, grant string) uuid.NullUUID {
	if grant == "" || s.tokens == nil {
		return uuid.NullUUID{}
	}
	seriesID, err := s.tokens.VerifySeriesPreviewGrant(grant, tenantID)
	if err != nil {
		s.logger.InfoContext(ctx, "preview grant rejected, continuing without it", "tenant_id", tenantID.String(), "error", err)
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: seriesID, Valid: true}
}

// catalogReads are the reads that answer the series page and the episode page.
// The queries of a request are the published ones, and [previewedReads] is what
// a preview grant answers instead.
type catalogReads interface {
	GetSeriesDetail(ctx context.Context, arg dbmodels.GetSeriesDetailParams) (dbmodels.GetSeriesDetailRow, error)
	GetPublishedSeriesAgeRating(ctx context.Context, arg dbmodels.GetPublishedSeriesAgeRatingParams) (dbmodels.GetPublishedSeriesAgeRatingRow, error)
	GetPublishedEpisodeForTenant(ctx context.Context, arg dbmodels.GetPublishedEpisodeForTenantParams) (dbmodels.GetPublishedEpisodeForTenantRow, error)
	ListPublishedEpisodeNeighborsForTenant(ctx context.Context, arg dbmodels.ListPublishedEpisodeNeighborsForTenantParams) ([]dbmodels.ListPublishedEpisodeNeighborsForTenantRow, error)
	GetNextPublishedFreeEpisodeForTenant(ctx context.Context, arg dbmodels.GetNextPublishedFreeEpisodeForTenantParams) (dbmodels.GetNextPublishedFreeEpisodeForTenantRow, error)
	ListPublishedEpisodeAccessInSeries(ctx context.Context, arg dbmodels.ListPublishedEpisodeAccessInSeriesParams) ([]dbmodels.ListPublishedEpisodeAccessInSeriesRow, error)
	GetSeriesForRemainderSale(ctx context.Context, arg dbmodels.GetSeriesForRemainderSaleParams) (dbmodels.GetSeriesForRemainderSaleRow, error)
	ListSeriesRemainderEpisodes(ctx context.Context, arg dbmodels.ListSeriesRemainderEpisodesParams) ([]dbmodels.ListSeriesRemainderEpisodesRow, error)
}

// previewedReads answers [catalogReads] whatever the publication state, with
// the terms an episode will open on. It answers any series of the tenant, so
// a handler uses it only for the series the request's grant names.
type previewedReads struct {
	queries Querier
}

func (r previewedReads) GetSeriesDetail(ctx context.Context, arg dbmodels.GetSeriesDetailParams) (dbmodels.GetSeriesDetailRow, error) {
	row, err := r.queries.GetPreviewedSeriesDetail(ctx, dbmodels.GetPreviewedSeriesDetailParams(arg))
	return dbmodels.GetSeriesDetailRow(row), err
}

func (r previewedReads) GetPublishedSeriesAgeRating(ctx context.Context, arg dbmodels.GetPublishedSeriesAgeRatingParams) (dbmodels.GetPublishedSeriesAgeRatingRow, error) {
	row, err := r.queries.GetPreviewedSeriesAgeRating(ctx, dbmodels.GetPreviewedSeriesAgeRatingParams(arg))
	return dbmodels.GetPublishedSeriesAgeRatingRow(row), err
}

func (r previewedReads) GetPublishedEpisodeForTenant(ctx context.Context, arg dbmodels.GetPublishedEpisodeForTenantParams) (dbmodels.GetPublishedEpisodeForTenantRow, error) {
	row, err := r.queries.GetPreviewedEpisodeForTenant(ctx, dbmodels.GetPreviewedEpisodeForTenantParams(arg))
	return dbmodels.GetPublishedEpisodeForTenantRow(row), err
}

func (r previewedReads) ListPublishedEpisodeNeighborsForTenant(ctx context.Context, arg dbmodels.ListPublishedEpisodeNeighborsForTenantParams) ([]dbmodels.ListPublishedEpisodeNeighborsForTenantRow, error) {
	rows, err := r.queries.ListPreviewedEpisodeNeighborsForTenant(ctx, dbmodels.ListPreviewedEpisodeNeighborsForTenantParams(arg))
	if err != nil {
		return nil, err
	}
	published := make([]dbmodels.ListPublishedEpisodeNeighborsForTenantRow, len(rows))
	for i, row := range rows {
		published[i] = dbmodels.ListPublishedEpisodeNeighborsForTenantRow(row)
	}
	return published, nil
}

func (r previewedReads) GetNextPublishedFreeEpisodeForTenant(ctx context.Context, arg dbmodels.GetNextPublishedFreeEpisodeForTenantParams) (dbmodels.GetNextPublishedFreeEpisodeForTenantRow, error) {
	row, err := r.queries.GetNextPreviewedFreeEpisodeForTenant(ctx, dbmodels.GetNextPreviewedFreeEpisodeForTenantParams(arg))
	return dbmodels.GetNextPublishedFreeEpisodeForTenantRow(row), err
}

func (r previewedReads) ListPublishedEpisodeAccessInSeries(ctx context.Context, arg dbmodels.ListPublishedEpisodeAccessInSeriesParams) ([]dbmodels.ListPublishedEpisodeAccessInSeriesRow, error) {
	rows, err := r.queries.ListPreviewedEpisodeAccessInSeries(ctx, dbmodels.ListPreviewedEpisodeAccessInSeriesParams(arg))
	if err != nil {
		return nil, err
	}
	published := make([]dbmodels.ListPublishedEpisodeAccessInSeriesRow, len(rows))
	for i, row := range rows {
		published[i] = dbmodels.ListPublishedEpisodeAccessInSeriesRow(row)
	}
	return published, nil
}

func (r previewedReads) GetSeriesForRemainderSale(ctx context.Context, arg dbmodels.GetSeriesForRemainderSaleParams) (dbmodels.GetSeriesForRemainderSaleRow, error) {
	row, err := r.queries.GetPreviewedSeriesForRemainderSale(ctx, dbmodels.GetPreviewedSeriesForRemainderSaleParams(arg))
	return dbmodels.GetSeriesForRemainderSaleRow(row), err
}

func (r previewedReads) ListSeriesRemainderEpisodes(ctx context.Context, arg dbmodels.ListSeriesRemainderEpisodesParams) ([]dbmodels.ListSeriesRemainderEpisodesRow, error) {
	rows, err := r.queries.ListPreviewedSeriesRemainderEpisodes(ctx, dbmodels.ListPreviewedSeriesRemainderEpisodesParams(arg))
	if err != nil {
		return nil, err
	}
	published := make([]dbmodels.ListSeriesRemainderEpisodesRow, len(rows))
	for i, row := range rows {
		published[i] = dbmodels.ListSeriesRemainderEpisodesRow(row)
	}
	return published, nil
}

// readSeriesDetail reads the series arg names, and answers true beside it when
// it is the one the request's grant opens. A grant for another series changes
// nothing about this one.
func (s *apiServer) readSeriesDetail(ctx context.Context, arg dbmodels.GetSeriesDetailParams, previewedSeriesID uuid.NullUUID) (dbmodels.GetSeriesDetailRow, bool, error) {
	queries := s.queriesFor(ctx)
	if previewedSeriesID.Valid {
		row, err := previewedReads{queries}.GetSeriesDetail(ctx, arg)
		if err == nil && row.ID == previewedSeriesID.UUID {
			return row, true, nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetSeriesDetailRow{}, false, err
		}
	}
	row, err := queries.GetSeriesDetail(ctx, arg)
	return row, false, err
}

// readEpisode is readSeriesDetail for an episode: it reads the one arg names,
// and answers the reads the rest of its page comes from and true when its
// series is the one the request's grant opens.
func (s *apiServer) readEpisode(ctx context.Context, arg dbmodels.GetPublishedEpisodeForTenantParams, previewedSeriesID uuid.NullUUID) (dbmodels.GetPublishedEpisodeForTenantRow, catalogReads, bool, error) {
	queries := s.queriesFor(ctx)
	if previewedSeriesID.Valid {
		previewed := previewedReads{queries}
		row, err := previewed.GetPublishedEpisodeForTenant(ctx, arg)
		if err == nil && row.SeriesID == previewedSeriesID.UUID {
			return row, previewed, true, nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetPublishedEpisodeForTenantRow{}, nil, false, err
		}
	}
	row, err := queries.GetPublishedEpisodeForTenant(ctx, arg)
	return row, queries, false, err
}

// previewedMediaToken is the credential on the image URLs of an episode
// answered under a preview grant, naming the signed-in reader when there is
// one. A nil reader is a guest.
func (s *apiServer) previewedMediaToken(tenantID, episodeID uuid.UUID, reader *dbmodels.User) (string, error) {
	subject, credentialsVersion := auth.FreeEpisodeMediaSubject, int32(0)
	if reader != nil {
		subject, credentialsVersion = reader.PublicID, reader.CredentialsVersion
	}
	token, _, err := s.tokens.IssuePreviewedMediaToken(subject, tenantID.String(), episodeID.String(), credentialsVersion, s.now())
	return token, err
}
