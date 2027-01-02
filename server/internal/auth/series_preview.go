package auth

import (
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

// SeriesPreviewGrantTTL is how long a preview grant opens its series. It has to
// outlast reading through a new serial's page and its first episodes, and since
// nothing revokes a grant, it is also how long a link that reached somebody it
// was not meant for keeps working.
const SeriesPreviewGrantTTL = 2 * time.Hour

// AudienceSeriesPreview marks the grant a member of staff is issued to see one
// series on the site before it is public. The public catalog reads take it in a
// field of the request, beside a session or without one, and nothing accepts it
// as a session.
const AudienceSeriesPreview = "series-preview"

// IssueSeriesPreviewGrant signs a grant that opens the series seriesID names,
// of the tenant tenantID names, whatever its publication state. Its subject is
// the member of staff it was issued to.
func (m *TokenManager) IssueSeriesPreviewGrant(
	subjectPublicID string,
	tenantID uuid.UUID,
	seriesID uuid.UUID,
	now time.Time,
) (token string, expiresAt time.Time, err error) {
	subjectPublicID = strings.TrimSpace(subjectPublicID)
	if subjectPublicID == "" {
		return "", time.Time{}, errors.New("subject is required")
	}
	if tenantID == uuid.Nil {
		return "", time.Time{}, errors.New("tenant is required")
	}
	if seriesID == uuid.Nil {
		return "", time.Time{}, errors.New("series is required")
	}
	return m.sign(AccessTokenClaims{
		TenantID: tenantID.String(),
		SeriesID: seriesID.String(),
	}, subjectPublicID, AudienceSeriesPreview, "", SeriesPreviewGrantTTL, now)
}

// VerifySeriesPreviewGrant answers the series token opens when it is a preview
// grant this deployment signed for the tenant and has not expired.
func (m *TokenManager) VerifySeriesPreviewGrant(token string, tenantID uuid.UUID) (uuid.UUID, error) {
	claims, err := m.verify(token, AudienceSeriesPreview)
	if err != nil {
		return uuid.Nil, err
	}
	if claims.TenantID != tenantID.String() {
		return uuid.Nil, errors.New("the preview grant names another tenant")
	}
	seriesID, err := uuid.Parse(claims.SeriesID)
	if err != nil {
		return uuid.Nil, errors.New("the preview grant names no series")
	}
	return seriesID, nil
}

// IssuePreviewedMediaToken creates the media token on the image URLs of an
// answer given under a preview grant. It opens what IssueMediaToken and
// IssueFreeEpisodeMediaToken open, by the same rules, on an episode that is not
// public yet. subjectPublicID is the signed-in reader, or
// [FreeEpisodeMediaSubject] for a guest.
func (m *TokenManager) IssuePreviewedMediaToken(
	subjectPublicID string,
	tenantID string,
	episodeID string,
	credentialsVersion int32,
	now time.Time,
) (token string, expiresAt time.Time, err error) {
	return m.issueMediaToken(AccessTokenClaims{
		TenantID:           tenantID,
		CredentialsVersion: credentialsVersion,
		EpisodeID:          episodeID,
		Previewed:          true,
	}, subjectPublicID, AudienceMedia, now)
}
