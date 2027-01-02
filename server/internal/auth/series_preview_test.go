package auth

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSeriesPreviewGrant(t *testing.T) {
	manager := NewTokenManager([]byte("test-secret-at-least-32-bytes-long"))
	tenantID, seriesID := uuid.New(), uuid.New()
	now := time.Now()
	issue := func(t *testing.T, at time.Time) string {
		t.Helper()
		token, expiresAt, err := manager.IssueSeriesPreviewGrant("staff-public-id", tenantID, seriesID, at)
		if err != nil {
			t.Fatalf("IssueSeriesPreviewGrant() error = %v", err)
		}
		if want := at.Add(SeriesPreviewGrantTTL); !expiresAt.Equal(want) {
			t.Fatalf("expiresAt = %v, want %v", expiresAt, want)
		}
		return token
	}

	t.Run("names the series it was issued for", func(t *testing.T) {
		got, err := manager.VerifySeriesPreviewGrant(issue(t, now), tenantID)
		if err != nil {
			t.Fatalf("VerifySeriesPreviewGrant() error = %v", err)
		}
		if got != seriesID {
			t.Fatalf("series = %v, want %v", got, seriesID)
		}
	})

	t.Run("is refused", func(t *testing.T) {
		grant := issue(t, now)
		session, _, err := manager.Issue("staff-public-id", AudienceAdmin, tenantID.String(), RoleTenantAdmin, 1, now)
		if err != nil {
			t.Fatalf("Issue() error = %v", err)
		}
		otherDeployment, _, err := NewTokenManager([]byte("other-secret-at-least-32-bytes-long")).IssueSeriesPreviewGrant("staff-public-id", tenantID, seriesID, now)
		if err != nil {
			t.Fatalf("IssueSeriesPreviewGrant() error = %v", err)
		}
		for name, tc := range map[string]struct {
			token  string
			tenant uuid.UUID
		}{
			"on another tenant":               {grant, uuid.New()},
			"once it has expired":             {issue(t, now.Add(-SeriesPreviewGrantTTL-time.Second)), tenantID},
			"when it is a session":            {session, tenantID},
			"when another deployment made it": {otherDeployment, tenantID},
			"when it is malformed":            {"not-a-grant", tenantID},
		} {
			t.Run(name, func(t *testing.T) {
				if got, err := manager.VerifySeriesPreviewGrant(tc.token, tc.tenant); err == nil {
					t.Fatalf("VerifySeriesPreviewGrant() = %v, want an error", got)
				}
			})
		}
	})

	t.Run("is no credential anywhere else", func(t *testing.T) {
		grant := issue(t, now)
		for _, audience := range []string{AudiencePublic, AudienceAdmin, AudienceMedia, AudienceAdminMedia} {
			if _, err := manager.Verify(grant, audience); err == nil {
				t.Errorf("Verify(%s) accepted a preview grant", audience)
			}
		}
	})
}

func TestIssuePreviewedMediaToken(t *testing.T) {
	manager := NewTokenManager([]byte("test-secret-at-least-32-bytes-long"))
	now := time.Now()
	token, expiresAt, err := manager.IssuePreviewedMediaToken(FreeEpisodeMediaSubject, "tenant-id", "episode-id", 0, now)
	if err != nil {
		t.Fatalf("IssuePreviewedMediaToken() error = %v", err)
	}
	if want := now.Add(MediaTokenTTL); !expiresAt.Equal(want) {
		t.Fatalf("expiresAt = %v, want %v", expiresAt, want)
	}
	claims, err := manager.Verify(token, AudienceMedia)
	if err != nil {
		t.Fatalf("Verify() error = %v", err)
	}
	if !claims.Previewed || claims.TenantID != "tenant-id" || claims.EpisodeID != "episode-id" || claims.Subject != FreeEpisodeMediaSubject {
		t.Fatalf("claims = %+v, want a previewed token of the episode", claims)
	}

	ordinary, _, err := manager.IssueMediaToken("reader", "tenant-id", "episode-id", 0, now)
	if err != nil {
		t.Fatalf("IssueMediaToken() error = %v", err)
	}
	if claims, err := manager.Verify(ordinary, AudienceMedia); err != nil || claims.Previewed {
		t.Fatalf("an ordinary media token verified as %+v (error %v), want one that is not previewed", claims, err)
	}
}
