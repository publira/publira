package publicapi

import (
	"context"
	"database/sql"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
)

func TestGetTenantAppSupportAnswersTheInstallReleases(t *testing.T) {
	tests := []struct {
		name       string
		release    string
		previous   string
		wantOldest string
	}{
		{name: "a 0.x release serves the release before it", release: "0.9.2", previous: "0.9.1", wantOldest: "0.9.1"},
		{name: "a 0.x release that knows no release before it names none", release: "0.9.2", previous: "", wantOldest: ""},
		{name: "a prerelease of 1.0.0 serves the release before it", release: "1.0.0-rc.1", previous: "0.9.2", wantOldest: "0.9.2"},
		{name: "a prerelease of 1.0.0 that knows no release before it names none", release: "1.0.0-rc.1", previous: "", wantOldest: ""},
		{name: "1.0.0 still serves the last 0.x release", release: "1.0.0", previous: "0.9.2", wantOldest: "0.9.2"},
		{name: "a later 1.x release serves every app from 1.0.0", release: "1.3.0", previous: "1.2.4", wantOldest: "1.0.0"},
		{name: "a 1.x release that knows no release before it serves every app from 1.0.0", release: "1.3.0", previous: "", wantOldest: "1.0.0"},
		{name: "a major release beside publira.v1 serves every app from 1.0.0", release: "2.0.0", previous: "1.9.0", wantOldest: "1.0.0"},
		{name: "a build that is no release names neither", release: "", previous: "", wantOldest: ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			original := installReleases
			t.Cleanup(func() { installReleases = original })
			installReleases = func() (string, string) { return tt.release, tt.previous }

			testServer, mock := newTestPublicServer(t)
			tenantID := uuid.Must(uuid.NewV7())
			expectTenantScope(mock, tenantID, time.Now())
			expectTenantLookup(mock, tenantID, "TENANT001", time.Now())

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetTenantAppSupport(context.Background(), &publirav1.GetTenantAppSupportRequest{
				Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if err != nil {
				t.Fatalf("GetTenantAppSupport: %v", err)
			}
			if got := resp.GetInstallRelease(); got != tt.release {
				t.Errorf("install_release = %q, want %q", got, tt.release)
			}
			if got := resp.GetOldestAppRelease(); got != tt.wantOldest {
				t.Errorf("oldest_app_release = %q, want %q", got, tt.wantOldest)
			}
			assertPublicExpectations(t, mock)
		})
	}
}

// The answer is the tenant's, so a tenant the install does not have is not
// answered for.
func TestGetTenantAppSupportRefusesAnUnknownTenant(t *testing.T) {
	testServer, mock := newTestPublicServer(t)
	tenantID := uuid.Must(uuid.NewV7())
	expectTenantScope(mock, tenantID, time.Now())
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantByID)).
		WithArgs(tenantID).
		WillReturnError(sql.ErrNoRows)

	client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	_, err := client.GetTenantAppSupport(context.Background(), &publirav1.GetTenantAppSupportRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("code = %v, want not found (err=%v)", connect.CodeOf(err), err)
	}
	assertPublicExpectations(t, mock)
}
