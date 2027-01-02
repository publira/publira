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
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPlatformAuditorCannotWritePlatformSettings(t *testing.T) {
	t.Parallel()

	server, pg := newDBIntegrationEnv(t)
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Platform Auditor")
	queries := dbmodels.New(pg.DB)

	beforeTimezone, beforeFound := dbPlatformDefaultTimezone(t, queries)
	beforeAuditLogs := dbPlatformAuditLogCount(t, pg.DB)

	client := publiraplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(server.Client(), server.URL)))
	_, err := client.UpdatePlatformSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor)), &publiraplatformv1.UpdatePlatformSettingsRequest{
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
		publiraplatformv1connect.PlatformAuthServiceGetMeProcedure:                      connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceGetMfaStatusProcedure:               connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceDisableMfaProcedure:                 connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceRegenerateMfaRecoveryCodesProcedure: connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceChangePasswordProcedure:             connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceRequestEmailChangeProcedure:         connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceStartMfaEnrollmentProcedure:         connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceConfirmMfaEnrollmentProcedure:       connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceVerifyMfaProcedure:                  connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceReauthenticateProcedure:             connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceListMyIdentitiesProcedure:           connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceLinkIdentityProcedure:               connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceUnlinkIdentityProcedure:             connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceBeginPasskeyRegistrationProcedure:   connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceFinishPasskeyRegistrationProcedure:  connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceBeginPasskeyVerificationProcedure:   connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceFinishPasskeyVerificationProcedure:  connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceBeginPasskeyConfirmationProcedure:   connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceListPasskeysProcedure:               connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceRenamePasskeyProcedure:              connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceDeletePasskeyProcedure:              connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformSetupServiceCreateInitialUserProcedure:         connect.CodeUnauthenticated,

		// A mail provider's webhook, which names no provider here.
		publiraplatformv1connect.PlatformMailEventWebhookServiceProcessPlatformMailEventWebhookProcedure: connect.CodeNotFound,

		// Signing in, the first-run setup, and the links in the mails.
		publiraplatformv1connect.PlatformAuthServiceLoginProcedure:                  connect.CodeUnauthenticated,
		publiraplatformv1connect.PlatformAuthServiceListSignInProvidersProcedure:    succeeded,
		publiraplatformv1connect.PlatformAuthServiceLoginWithIdTokenProcedure:       connect.CodeInvalidArgument,
		publiraplatformv1connect.PlatformAuthServiceSetUpSignInWithIdTokenProcedure: connect.CodeInvalidArgument,
		// This server was not told the address passkeys are bound to.
		publiraplatformv1connect.PlatformAuthServiceBeginPasskeyLoginProcedure:        connect.CodeFailedPrecondition,
		publiraplatformv1connect.PlatformAuthServiceFinishPasskeyLoginProcedure:       connect.CodeFailedPrecondition,
		publiraplatformv1connect.PlatformAuthServiceLogoutProcedure:                   succeeded,
		publiraplatformv1connect.PlatformAuthServiceRequestPasswordResetProcedure:     connect.CodeInvalidArgument,
		publiraplatformv1connect.PlatformAuthServiceVerifyPasswordResetTokenProcedure: succeeded,
		publiraplatformv1connect.PlatformAuthServiceConfirmPasswordResetProcedure:     connect.CodeInvalidArgument,
		publiraplatformv1connect.PlatformAuthServiceVerifyEmailChangeTokenProcedure:   succeeded,
		publiraplatformv1connect.PlatformAuthServiceConfirmEmailChangeProcedure:       connect.CodeInvalidArgument,
		publiraplatformv1connect.PlatformSetupServiceCheckSetupStatusProcedure:        succeeded,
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
