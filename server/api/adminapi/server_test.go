package adminapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

// TestAdminHandlerExposesOnlyAdminRoutes asserts that the handler serves the
// admin API (AdminSeriesService, AdminAuthService) and registers none of the
// public API (CatalogService, AuthService) or of the platform API.
func TestAdminHandlerExposesOnlyAdminRoutes(t *testing.T) {
	ts := newAdminRouteTestServer(t)
	t.Cleanup(ts.Close)

	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminSeriesService/ListSeries", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminCreatorService/ListCreators", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminLabelService/ListLabels", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminAuthService/GetMe", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.TenantThemeService/GetTenantTheme", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminEmailSettingsService/GetTenantEmailSettings", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminPaymentSettingsService/ListTenantPaymentProviders", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminInboundEmailSettingsService/GetTenantInboundEmailSettings", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminMailEventSettingsService/GetTenantMailEventSettings", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminFcmSettingsService/GetTenantFcmSettings", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminDashboardService/GetDashboard", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminAnnouncementService/ListAnnouncements", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminNotificationService/ListNotifications", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.AdminAccessTicketService/ListAccessTickets", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.TenantSettingsService/GetTenantTimezone", true)
	assertRouteRegistered(t, ts, "/publira.admin.v1.TenantSettingsService/GetTenantDefaultLocale", true)
	assertRouteRegistered(t, ts, "/publira.v1.CatalogService/ListPublishedSeries", false)
	assertRouteRegistered(t, ts, "/publira.v1.AuthService/GetMe", false)

	// Every platform RPC is checked, read from the registry rather than listed,
	// so a platform service added later and mounted here fails as well.
	var platformProcedures int
	protoregistry.GlobalFiles.RangeFilesByPackage("publira.platform.v1", func(file protoreflect.FileDescriptor) bool {
		services := file.Services()
		for i := range services.Len() {
			methods := services.Get(i).Methods()
			for j := range methods.Len() {
				method := methods.Get(j)
				assertRouteRegistered(t, ts, "/"+string(method.Parent().FullName())+"/"+string(method.Name()), false)
				platformProcedures++
			}
		}
		return true
	})
	if platformProcedures == 0 {
		t.Fatal("no publira.platform.v1 RPC is registered, so none was checked")
	}
}

func newAdminRouteTestServer(t *testing.T) *httptest.Server {
	t.Helper()
	handler, err := newTestHandler(nil, nil, nil, slog.Default(), nil, nil)
	if err != nil {
		t.Fatalf("new admin handler: %v", err)
	}
	return httptest.NewServer(handler)
}

func TestNewWithAsyncRecorderBuildsTenantOriginsOnTheGivenScheme(t *testing.T) {
	t.Parallel()

	tokens := testutil.TokenManager()
	api, err := NewWithAsyncRecorder(nil, nil, nil, nil, nil, nil, tokens, nil, nil, nil, nil, loginguard.NewDefault(tokens), openMailGuard(), nil, signin.VerifierConfig{}, "", tenantorigin.HTTP)
	if err != nil {
		t.Fatalf("NewWithAsyncRecorder: %v", err)
	}
	rp, err := api.server.adminRelyingParty(t.Context(), dbmodels.Tenant{Domain: "comics.localhost:3180"})
	if err != nil {
		t.Fatalf("adminRelyingParty: %v", err)
	}
	if rp.Origin != "http://admin.comics.localhost:3180" {
		t.Errorf("console origin = %q, want http://admin.comics.localhost:3180", rp.Origin)
	}
}

func TestInternalDBErrorPreservesContextErrors(t *testing.T) {
	ctx := t.Context()
	server := &adminServer{logger: slog.Default()}

	// Returning the context error is only half the contract. It has to
	// come back uncoded as well: connect's wrapIfContextError turns an
	// uncoded context error into CodeCanceled / CodeDeadlineExceeded at
	// the protocol boundary, and wrapping it here — even preserving the
	// chain, which errors.Is alone would not notice — would pin the wrong
	// code instead.
	for _, tc := range []struct {
		name string
		err  error
	}{
		{name: "canceled", err: context.Canceled},
		{name: "deadline exceeded", err: context.DeadlineExceeded},
	} {
		got := server.internalDBError(ctx, "ignored", tc.err)
		if !errors.Is(got, tc.err) {
			t.Fatalf("%s error = %v, want %v", tc.name, got, tc.err)
		}
		if code := connect.CodeOf(got); code != connect.CodeUnknown {
			t.Fatalf("%s code = %v, want it left uncoded for connect to map", tc.name, code)
		}
	}

	err := server.internalDBError(ctx, "failed to list example", errors.New(`pq: relation "x" does not exist`))
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want database details hidden", err)
	}
}

func TestStorageUploadErrorPreservesContextErrors(t *testing.T) {
	ctx := t.Context()
	server := &adminServer{logger: slog.Default()}
	for _, tc := range []struct {
		name string
		err  error
	}{
		{name: "canceled", err: context.Canceled},
		{name: "deadline exceeded", err: context.DeadlineExceeded},
	} {
		got := server.storageUploadError(ctx, "ignored", tc.err)
		if !errors.Is(got, tc.err) {
			t.Fatalf("%s error = %v, want %v", tc.name, got, tc.err)
		}
		if code := connect.CodeOf(got); code != connect.CodeUnknown {
			t.Fatalf("%s code = %v, want it left uncoded for connect to map", tc.name, code)
		}
	}

	err := server.storageUploadError(ctx, "failed to store an object", errors.New("dial tcp 10.0.0.5:9000: connection refused"))
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
	}
	if err.Error() != "internal: internal server error" {
		t.Fatalf("error = %q, want storage details hidden", err)
	}
}

func assertRouteRegistered(t *testing.T, ts *httptest.Server, path string, wantRegistered bool) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, ts.URL+path, nil)
	if err != nil {
		t.Fatalf("http.NewRequest: %v", err)
	}
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatalf("Do: %v", err)
	}
	_ = resp.Body.Close()

	gotRegistered := resp.StatusCode != http.StatusNotFound
	if gotRegistered != wantRegistered {
		t.Fatalf("path %s status = %d, registered = %v, want registered = %v", path, resp.StatusCode, gotRegistered, wantRegistered)
	}
}

// A platform with no object store saved is a state the Platform Console
// resolves, so an upload says which state it is rather than failing as internal.
func TestStorageUploadErrorReportsMissingPlatformStorage(t *testing.T) {
	server := &adminServer{logger: slog.Default()}
	err := server.storageUploadError(t.Context(), "ignored", fmt.Errorf("variant persistence failed: %w", storage.ErrNotConfigured))
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || connectErr.Code() != connect.CodeFailedPrecondition {
		t.Fatalf("error = %v, want %v", err, connect.CodeFailedPrecondition)
	}
	details := connectErr.Details()
	if len(details) != 1 {
		t.Fatalf("details = %d, want one ErrorInfo", len(details))
	}
	value, detailErr := connectproto.UnmarshalErrorDetail(details[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	info, ok := value.(*errdetails.ErrorInfo)
	if !ok || info.Reason != rpcerrors.ReasonStorageNotConfigured {
		t.Fatalf("detail = %#v, want reason %q", value, rpcerrors.ReasonStorageNotConfigured)
	}
}
