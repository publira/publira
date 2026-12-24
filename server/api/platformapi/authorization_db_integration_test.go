package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPlatformAuditorCannotWritePlatformSettings(t *testing.T) {
	t.Parallel()

	server, pg := newDBIntegrationEnv(t)
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Platform Auditor")
	queries := dbmodels.New(pg.DB)

	beforeTimezone, beforeFound := dbPlatformDefaultTimezone(t, queries)
	beforeAuditLogs := dbPlatformAuditLogCount(t, pg.DB)

	client := publirasplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(server.Client(), server.URL)))
	_, err := client.UpdatePlatformSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor)), &publirasplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone: "UTC",
	})
	if got := connect.CodeOf(err); got != connect.CodePermissionDenied {
		t.Fatalf("UpdatePlatformSettings code = %v, want permission_denied (err=%v)", got, err)
	}

	afterTimezone, afterFound := dbPlatformDefaultTimezone(t, queries)
	if afterFound != beforeFound || afterTimezone != beforeTimezone {
		t.Fatalf("platform config changed: before=(%q, %t), after=(%q, %t)", beforeTimezone, beforeFound, afterTimezone, afterFound)
	}
	if afterAuditLogs := dbPlatformAuditLogCount(t, pg.DB); afterAuditLogs != beforeAuditLogs {
		t.Fatalf("platform audit log count = %d, want %d", afterAuditLogs, beforeAuditLogs)
	}
}

func dbPlatformDefaultTimezone(t *testing.T, queries dbmodels.Querier) (string, bool) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	config, err := queries.GetPlatformConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false
	}
	if err != nil {
		t.Fatalf("GetPlatformConfig: %v", err)
	}
	return config.DefaultTimezone, true
}

func dbPlatformAuditLogCount(t *testing.T, db *sql.DB) int {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var count int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM platform_audit_logs").Scan(&count); err != nil {
		t.Fatalf("count platform audit logs: %v", err)
	}
	return count
}

// TestDBPlatformOpenProceduresWithoutCredentials calls every procedure served
// without the session interceptor with no credential and an empty request.
// Each is listed with the code it has to answer, so one added to the open
// server is a decision written down here: unauthenticated for an RPC that acts
// on the signed-in operator's account or hands out the platform, and for the
// ones that run before a session exists, what their empty request gets.
func TestDBPlatformOpenProceduresWithoutCredentials(t *testing.T) {
	t.Parallel()

	ts, _ := newDBIntegrationEnv(t)

	// The succeeded entries answer only about the empty request itself: no
	// setup yet, no session to end, no such token.
	const succeeded connect.Code = 0
	want := map[string]connect.Code{
		// The signed-in operator's own account, and the platform itself.
		publirasplatformv1connect.PlatformAuthServiceGetMeProcedure:                      connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceGetMfaStatusProcedure:               connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceDisableMfaProcedure:                 connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceRegenerateMfaRecoveryCodesProcedure: connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceChangePasswordProcedure:             connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceRequestEmailChangeProcedure:         connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceStartMfaEnrollmentProcedure:         connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceConfirmMfaEnrollmentProcedure:       connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceVerifyMfaProcedure:                  connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceReauthenticateProcedure:             connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceListMyIdentitiesProcedure:           connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceLinkIdentityProcedure:               connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceUnlinkIdentityProcedure:             connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformSetupServiceCreateInitialUserProcedure:         connect.CodeUnauthenticated,

		// A mail provider's webhook, which names no provider here.
		publirasplatformv1connect.PlatformMailEventWebhookServiceProcessPlatformMailEventWebhookProcedure: connect.CodeNotFound,

		// Signing in, the first-run setup, and the links in the mails.
		publirasplatformv1connect.PlatformAuthServiceLoginProcedure:                    connect.CodeUnauthenticated,
		publirasplatformv1connect.PlatformAuthServiceListSignInProvidersProcedure:      succeeded,
		publirasplatformv1connect.PlatformAuthServiceLoginWithIdTokenProcedure:         connect.CodeInvalidArgument,
		publirasplatformv1connect.PlatformAuthServiceSetUpSignInWithIdTokenProcedure:   connect.CodeInvalidArgument,
		publirasplatformv1connect.PlatformAuthServiceLogoutProcedure:                   succeeded,
		publirasplatformv1connect.PlatformAuthServiceRequestPasswordResetProcedure:     connect.CodeInvalidArgument,
		publirasplatformv1connect.PlatformAuthServiceVerifyPasswordResetTokenProcedure: succeeded,
		publirasplatformv1connect.PlatformAuthServiceConfirmPasswordResetProcedure:     connect.CodeInvalidArgument,
		publirasplatformv1connect.PlatformAuthServiceVerifyEmailChangeTokenProcedure:   succeeded,
		publirasplatformv1connect.PlatformAuthServiceConfirmEmailChangeProcedure:       connect.CodeInvalidArgument,
		publirasplatformv1connect.PlatformSetupServiceCheckSetupStatusProcedure:        succeeded,
	}

	for procedure, access := range platformProcedures {
		if access == platformOpen {
			if _, ok := want[procedure]; !ok {
				t.Errorf("%s is served without a session but is not listed here", procedure)
			}
		}
	}
	for procedure, code := range want {
		if platformProcedures[procedure] != platformOpen {
			t.Errorf("%s is listed here but is not a platformOpen procedure", procedure)
			continue
		}
		if got := callPlatformProcedure(t, ts, procedure, ""); got != code {
			t.Errorf("%s without credentials code = %v, want %v", procedure, got, code)
		}
	}
}
