package publicapi

import (
	"context"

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

// previewedSeriesID is the series a request's preview grant opens, as the
// catalog queries take it: NULL without a grant, and for one that is malformed,
// expired, or another tenant's, which reads as a request that sent none.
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
