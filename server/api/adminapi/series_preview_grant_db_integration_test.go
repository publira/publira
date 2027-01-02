package adminapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An auditor is issued a grant for the series alone, good for hours, and the
// audit log says so with nothing from the recorder.
func TestDBIssueSeriesPreviewGrant(t *testing.T) {
	t.Parallel()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	auditor := admin.as(env.PG.SeedTenantUser(t, admin.Tenant.ID, "TAAUDITOR01", "auditor@tenant-a.example.com", "Auditor", auth.RoleTenantAuditor))
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Unpublished"})

	before := time.Now()
	resp, err := env.seriesClient().IssueSeriesPreviewGrant(testutil.WithBearer(context.Background(), auditor.token()), &publiraadminv1.IssueSeriesPreviewGrantRequest{
		Tenant:   auditor.tenantContext(),
		SeriesId: series.ID.String(),
	})
	if err != nil {
		t.Fatalf("IssueSeriesPreviewGrant: %v", err)
	}
	opened, err := testutil.TokenManager().VerifySeriesPreviewGrant(resp.PreviewGrant, admin.Tenant.ID)
	if err != nil {
		t.Fatalf("verify the grant: %v", err)
	}
	if opened != series.ID {
		t.Fatalf("the grant opens %v, want %v", opened, series.ID)
	}
	expiresAt, err := time.Parse(time.RFC3339, resp.ExpiresAt)
	if err != nil {
		t.Fatalf("expires_at = %q: %v", resp.ExpiresAt, err)
	}
	if got := expiresAt.Sub(before); got < time.Hour || got > 24*time.Hour {
		t.Fatalf("the grant lasts %v, want hours", got)
	}
	env.wantChangeAuditEntry(t, auditor, "series_preview_grant_issued", series.PublicID)
}

func TestDBIssueSeriesPreviewGrantRefusesASeriesTheTenantDoesNotHave(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	foreign := env.PG.SeedSeries(t, other.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Another tenant's"})

	for name, tc := range map[string]struct {
		seriesID string
		want     connect.Code
	}{
		"another tenant's series": {foreign.ID.String(), connect.CodeNotFound},
		"a missing series":        {uuid.NewString(), connect.CodeNotFound},
		"no id":                   {"", connect.CodeInvalidArgument},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := env.seriesClient().IssueSeriesPreviewGrant(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.IssueSeriesPreviewGrantRequest{
				Tenant:   admin.tenantContext(),
				SeriesId: tc.seriesID,
			})
			if got := connect.CodeOf(err); got != tc.want {
				t.Fatalf("code = %v (error %v), want %v", got, err, tc.want)
			}
		})
	}
	if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE action = 'series_preview_grant_issued'"); got != 0 {
		t.Fatalf("audit entries = %d, want none for a refused grant", got)
	}
}
