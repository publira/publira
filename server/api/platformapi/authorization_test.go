package platformapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestEnsurePlatformWriteRole(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		role    string
		wantErr bool
	}{
		{name: "auditor", role: auth.RolePlatformAuditor, wantErr: true},
		{name: "operator", role: auth.RolePlatformOperator},
		{name: "super admin", role: auth.RolePlatformSuperAdmin},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ensurePlatformWriteRole(tc.role)
			if tc.wantErr {
				if got := connect.CodeOf(err); got != connect.CodePermissionDenied {
					t.Fatalf("ensurePlatformWriteRole(%q) code = %v, want permission_denied", tc.role, got)
				}
			} else if err != nil {
				t.Fatalf("ensurePlatformWriteRole(%q): %v", tc.role, err)
			}
		})
	}
}

// TestEveryPlatformProcedureIsClassified holds platformProcedures to the
// RPCs the server is generated from, so an RPC added to publira.platform.v1
// without saying what it asks of its caller fails here as well as at runtime.
func TestEveryPlatformProcedureIsClassified(t *testing.T) {
	t.Parallel()

	registered := registeredPlatformProcedures(t)
	for _, procedure := range registered {
		if _, ok := platformProcedures[procedure]; !ok {
			t.Errorf("%s is not in platformProcedures; classify it as platformWriteRole, platformAnyRole, or platformOpen", procedure)
		}
	}
	for procedure := range platformProcedures {
		if !slices.Contains(registered, procedure) {
			t.Errorf("platformProcedures names %s, which publira.platform.v1 does not define", procedure)
		}
	}
	for procedure := range serviceProcedures {
		if platformProcedures[procedure] != platformAnyRole {
			t.Errorf("%s is open to the service token but is not a platformAnyRole procedure", procedure)
		}
	}
}

// sessionlessProcedures are the platformOpen procedures that a caller without
// a session may use, each on whatever its own comment in the proto asks for
// instead. Every other platformOpen procedure acts on the signed-in operator's
// own account, and its handler checks the session.
var sessionlessProcedures = []string{
	publiraplatformv1connect.PlatformAuthServiceLoginProcedure,
	publiraplatformv1connect.PlatformAuthServiceLogoutProcedure,
	publiraplatformv1connect.PlatformAuthServiceVerifyMfaProcedure,
	publiraplatformv1connect.PlatformAuthServiceStartMfaEnrollmentProcedure,
	publiraplatformv1connect.PlatformAuthServiceConfirmMfaEnrollmentProcedure,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyRegistrationProcedure,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyRegistrationProcedure,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyVerificationProcedure,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyVerificationProcedure,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyLoginProcedure,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyLoginProcedure,
	publiraplatformv1connect.PlatformAuthServiceRequestPasswordResetProcedure,
	publiraplatformv1connect.PlatformAuthServiceVerifyPasswordResetTokenProcedure,
	publiraplatformv1connect.PlatformAuthServiceConfirmPasswordResetProcedure,
	publiraplatformv1connect.PlatformAuthServiceVerifyEmailChangeTokenProcedure,
	publiraplatformv1connect.PlatformAuthServiceConfirmEmailChangeProcedure,
	publiraplatformv1connect.PlatformAuthServiceListSignInProvidersProcedure,
	publiraplatformv1connect.PlatformAuthServiceLoginWithIdTokenProcedure,
	publiraplatformv1connect.PlatformAuthServiceSetUpSignInWithIdTokenProcedure,
	publiraplatformv1connect.PlatformMailEventWebhookServiceProcessPlatformMailEventWebhookProcedure,
	publiraplatformv1connect.PlatformSetupServiceCheckSetupStatusProcedure,
	publiraplatformv1connect.PlatformSetupServiceCreateInitialUserProcedure,
}

// minimumPlatformRole is the weakest operator role procedure admits, as its
// proto comment names it: "none" for one that needs no session.
func minimumPlatformRole(procedure string) string {
	switch platformProcedures[procedure] {
	case platformWriteRole:
		method := procedure[strings.LastIndex(procedure, "/")+1:]
		if _, ok := superAdminRPCs[method]; ok {
			return auth.RolePlatformSuperAdmin
		}
		return auth.RolePlatformOperator
	case platformOpen:
		if slices.Contains(sessionlessProcedures, procedure) {
			return "none"
		}
	}
	return auth.RolePlatformAuditor
}

// TestEveryPlatformRPCNamesItsMinimumRole holds the last line of every RPC's
// proto comment to the role the server admits it from.
func TestEveryPlatformRPCNamesItsMinimumRole(t *testing.T) {
	t.Parallel()

	for procedure, named := range testutil.RPCCommentTrailers(t, "publira.platform.v1", "Minimum role") {
		if want := minimumPlatformRole(procedure); named != want {
			t.Errorf("the proto comment of %s names the minimum role %q, want its last line to be \"Minimum role: %s.\"", procedure, named, want)
		}
	}
	for _, procedure := range sessionlessProcedures {
		if platformProcedures[procedure] != platformOpen {
			t.Errorf("%s is listed as needing no session but is not a platformOpen procedure", procedure)
		}
	}
}

// TestPlatformSessionProceduresRefuseACallerWithoutASession calls every
// procedure that needs a session without one. The mock expects no query, so a
// handler reached before the refusal fails the case too.
func TestPlatformSessionProceduresRefuseACallerWithoutASession(t *testing.T) {
	t.Parallel()

	for procedure, access := range platformProcedures {
		if access == platformOpen && slices.Contains(sessionlessProcedures, procedure) {
			continue
		}
		t.Run(procedure, func(t *testing.T) {
			t.Parallel()

			ts, mock := newIntegrationTestServer(t)
			if got := callPlatformProcedure(t, ts, procedure, ""); got != connect.CodeUnauthenticated {
				t.Fatalf("%s without a session code = %v, want unauthenticated", procedure, got)
			}
			assertIntegrationExpectations(t, mock)
		})
	}
}

// TestPlatformWriteProceduresRefuseTheAuditor calls every write procedure as
// platform_auditor. The mock expects only the queries that authenticate the
// session, so the refusal has to come before the handler reads or writes
// anything.
func TestPlatformWriteProceduresRefuseTheAuditor(t *testing.T) {
	t.Parallel()

	for procedure, access := range platformProcedures {
		if access != platformWriteRole {
			continue
		}
		t.Run(procedure, func(t *testing.T) {
			t.Parallel()

			ts, mock := newIntegrationTestServer(t)
			token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformAuditor, time.Now())
			if got := callPlatformProcedure(t, ts, procedure, token); got != connect.CodePermissionDenied {
				t.Fatalf("%s as platform_auditor code = %v, want permission_denied", procedure, got)
			}
			assertIntegrationExpectations(t, mock)
		})
	}
}

// registeredPlatformProcedures reads every procedure of publira.platform.v1
// from the descriptors the server is generated from.
func registeredPlatformProcedures(t *testing.T) []string {
	t.Helper()

	var procedures []string
	protoregistry.GlobalFiles.RangeFilesByPackage("publira.platform.v1", func(file protoreflect.FileDescriptor) bool {
		services := file.Services()
		for i := range services.Len() {
			methods := services.Get(i).Methods()
			for j := range methods.Len() {
				method := methods.Get(j)
				procedures = append(procedures, "/"+string(method.Parent().FullName())+"/"+string(method.Name()))
			}
		}
		return true
	})
	if len(procedures) == 0 {
		t.Fatal("no procedure of publira.platform.v1 is registered")
	}
	return procedures
}

// callPlatformProcedure makes a unary Connect call to procedure with an empty
// request, as a client that knows nothing of its message would, and answers
// the code it ended with: zero when it succeeded.
func callPlatformProcedure(t *testing.T, ts *httptest.Server, procedure, bearer string) connect.Code {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, ts.URL+procedure, strings.NewReader("{}"))
	if err != nil {
		t.Fatalf("build the request to %s: %v", procedure, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connect-Protocol-Version", "1")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatalf("call %s: %v", procedure, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusOK {
		return 0
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode the error %s answered with status %d: %v", procedure, resp.StatusCode, err)
	}
	var code connect.Code
	if err := code.UnmarshalText([]byte(body.Code)); err != nil {
		t.Fatalf("%s answered the unknown code %q: %v", procedure, body.Code, err)
	}
	return code
}

func TestPlatformAuditorCannotWriteBeforeSideEffects(t *testing.T) {
	ts, mock := newIntegrationTestServer(t)
	now := time.Now()
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformAuditor, now)

	client := publiraplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.UpdatePlatformSettings(testutil.WithBearer(context.Background(), token), &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone: "UTC",
	})
	if got := connect.CodeOf(err); got != connect.CodePermissionDenied {
		t.Fatalf("UpdatePlatformSettings code = %v, want permission_denied (err=%v)", got, err)
	}
	assertIntegrationExpectations(t, mock)
}

func TestPlatformAuditorCanReadPlatformSettings(t *testing.T) {
	ts, mock := newIntegrationTestServer(t)
	now := time.Now()
	token := expectOperatorAuth(mock, uuid.Must(uuid.NewV7()), auth.RolePlatformAuditor, now)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetPlatformConfig)).
		WillReturnRows(platformConfigRow("UTC", "ja", 1, now))
	expectDefaultCurrencyLock(mock, false)

	client := publiraplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.GetPlatformSettings(testutil.WithBearer(context.Background(), token), &publiraplatformv1.GetPlatformSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	if got := resp.GetSettings().GetDefaultTimezone(); got != "UTC" {
		t.Fatalf("default_timezone = %q, want UTC", got)
	}
	if got := resp.GetSettings().GetDefaultLocale(); got != "ja" {
		t.Fatalf("default_locale = %q, want ja", got)
	}
	assertIntegrationExpectations(t, mock)
}
