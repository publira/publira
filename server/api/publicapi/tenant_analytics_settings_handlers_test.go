package publicapi

import (
	"context"
	"errors"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/googletag"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
)

// Settings that cannot be read, or that name a mode this build does not know,
// are not a tenant without a tag: answering none would have the storefront stop
// the tenant's measurement.
func TestGetTenantAnalyticsSettingsFailsRatherThanAnswerNoTag(t *testing.T) {
	tests := []struct {
		name            string
		servingMode     string
		consentMode     string
		settingsErr     error
		verificationErr error
		wantTag         bool
	}{
		{
			// Shows that the failures below come from what each case changes.
			name:        "answers the tag when both reads succeed",
			servingMode: googletag.ServingModeGoogle,
			consentMode: googletag.ConsentModeOptIn,
			wantTag:     true,
		},
		{
			name:        "the analytics settings cannot be read",
			settingsErr: errors.New("connection reset"),
		},
		{
			name:            "the site verification codes cannot be read",
			servingMode:     googletag.ServingModeGoogle,
			consentMode:     googletag.ConsentModeOptIn,
			verificationErr: errors.New("connection reset"),
		},
		{
			name:        "the stored serving mode is unknown",
			servingMode: "unknown",
			consentMode: googletag.ConsentModeOptIn,
		},
		{
			name:        "the stored consent mode is unknown",
			servingMode: googletag.ServingModeGoogle,
			consentMode: "unknown",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			testServer, mock := newTestPublicServer(t)

			tenantID := uuid.Must(uuid.NewV7())
			now := time.Now()
			expectTenantLookup(mock, tenantID, "TENANT001", now)
			settingsRead := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantAnalyticsSettings)).WithArgs(tenantID)
			if tt.settingsErr != nil {
				settingsRead.WillReturnError(tt.settingsErr)
			} else {
				settingsRead.WillReturnRows(sqlmock.NewRows([]string{
					"tenant_id", "ga4_measurement_id", "gtm_container_id", "serving_mode", "server_container_url",
					"gateway_path", "created_at", "updated_at", "consent_mode", "enforce_script_csp",
				}).AddRow(tenantID, "G-ABC1234567", nil, tt.servingMode, nil, nil, now, now, tt.consentMode, false))
			}
			// Expected in every case, though a failure before it leaves it
			// unread: without it, a handler that ignored that failure would
			// still answer internal, for a query sqlmock did not expect.
			verificationRead := mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetTenantSiteVerification)).WithArgs(tenantID)
			if tt.verificationErr != nil {
				verificationRead.WillReturnError(tt.verificationErr)
			} else {
				verificationRead.WillReturnRows(sqlmock.NewRows([]string{
					"tenant_id", "google_site_verification", "bing_site_verification", "created_at", "updated_at",
				}).AddRow(tenantID, "google-code", nil, now, now))
			}

			client := publirav1connect.NewTenantServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
			resp, err := client.GetTenantAnalyticsSettings(context.Background(), &publirav1.GetTenantAnalyticsSettingsRequest{
				Tenant: &publiratypesv1.TenantContext{TenantId: tenantID.String()},
			})
			if tt.wantTag {
				if err != nil {
					t.Fatalf("GetTenantAnalyticsSettings: %v", err)
				}
				if got := resp.GetGoogleTag().GetGa4MeasurementId(); got != "G-ABC1234567" {
					t.Fatalf("ga4_measurement_id = %q, want G-ABC1234567", got)
				}
				return
			}
			if connect.CodeOf(err) != connect.CodeInternal {
				t.Fatalf("code = %v, want internal (err=%v)", connect.CodeOf(err), err)
			}
		})
	}
}
