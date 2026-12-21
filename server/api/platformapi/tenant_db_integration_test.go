package platformapi

import (
	"context"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBListTenantsReturnsEmptyList(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)

	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	resp, err := client.ListTenants(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if len(resp.Tenants) != 0 {
		t.Fatalf("tenant count = %d, want 0", len(resp.Tenants))
	}
}

// The name filter matches the characters given, case aside, so a % or _ in it
// is not a wildcard.
func TestDBListTenantsMatchesTheNameLiterally(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))
	for name, domain := range map[string]string{
		"Sale 50% Off": "percent.example.com",
		"Sale 500 Off": "digits.example.com",
		"A_B Comics":   "underscore.example.com",
		"AxB Comics":   "letter.example.com",
	} {
		if _, err := client.CreateTenant(ctx, &publirasplatformv1.CreateTenantRequest{DefaultLocale: "en", Name: name, Domain: domain}); err != nil {
			t.Fatalf("CreateTenant %q: %v", name, err)
		}
	}

	for filter, want := range map[string][]string{
		"50%": {"Sale 50% Off"},
		"_":   {"A_B Comics"},
		"a_b": {"A_B Comics"},
		"%":   {"Sale 50% Off"},
		" ":   {"A_B Comics", "AxB Comics", "Sale 50% Off", "Sale 500 Off"},
	} {
		listed, err := client.ListTenants(ctx, &publirasplatformv1.ListTenantsRequest{Name: filter})
		if err != nil {
			t.Fatalf("ListTenants %q: %v", filter, err)
		}
		got := make([]string, len(listed.Tenants))
		for i, tenant := range listed.Tenants {
			got[i] = tenant.Name
		}
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Fatalf("ListTenants %q = %q, want %q", filter, got, want)
		}
	}
}

func TestDBCreateTenantPersistsAndLists(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createResp, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "Integration Tenant",
		Domain:        "integration.example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	tenant := createResp.Tenant
	if tenant == nil {
		t.Fatal("CreateTenant returned nil tenant")
	}
	if tenant.Name != "Integration Tenant" {
		t.Fatalf("tenant.name = %q, want Integration Tenant", tenant.Name)
	}
	if tenant.Domain != "integration.example.com" {
		t.Fatalf("tenant.domain = %q, want integration.example.com", tenant.Domain)
	}
	if tenant.Status != tenantstatus.Active {
		t.Fatalf("tenant.status = %q, want %s", tenant.Status, tenantstatus.Active)
	}
	if tenant.PublicId == "" {
		t.Fatal("tenant.public_id is empty")
	}
	// Creation applies the tenants.timezone default; there is no unset state.
	if tenant.Timezone != tenanttz.Default {
		t.Fatalf("tenant.timezone = %q, want %s", tenant.Timezone, tenanttz.Default)
	}

	listResp, err := client.ListTenants(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{})
	if err != nil {
		t.Fatalf("ListTenants: %v", err)
	}
	if len(listResp.Tenants) != 1 {
		t.Fatalf("tenant count = %d, want 1", len(listResp.Tenants))
	}
	if listResp.Tenants[0].PublicId != tenant.PublicId {
		t.Fatalf("listed public_id = %q, want %q", listResp.Tenants[0].PublicId, tenant.PublicId)
	}

	getResp, err := client.GetTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetTenantRequest{
		PublicId: tenant.PublicId,
	})
	if err != nil {
		t.Fatalf("GetTenant: %v", err)
	}
	if getResp.Tenant.Domain != "integration.example.com" {
		t.Fatalf("GetTenant domain = %q", getResp.Tenant.Domain)
	}
}

func TestDBListTenantsPaginatesWithTokens(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createdPublicIDs := make([]string, 0, 3)
	for index, name := range []string{"First", "Second", "Third"} {
		resp, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
			DefaultLocale: "ja",
			Name:          name + " Paginated Tenant",
			Domain:        strings.ToLower(name) + "-paginated.example.com",
		})
		if err != nil {
			t.Fatalf("CreateTenant %d: %v", index, err)
		}
		createdPublicIDs = append(createdPublicIDs, resp.Tenant.PublicId)
	}

	first, err := client.ListTenants(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{Limit: 2})
	if err != nil {
		t.Fatalf("ListTenants first page: %v", err)
	}
	if len(first.Tenants) != 2 || first.PreviousToken != "" || first.NextToken == "" {
		t.Fatalf("first page = %d tenants, tokens (%q, %q); want 2, empty previous, non-empty next", len(first.Tenants), first.PreviousToken, first.NextToken)
	}

	second, err := client.ListTenants(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{
		Limit: 2,
		Token: first.NextToken,
	})
	if err != nil {
		t.Fatalf("ListTenants second page: %v", err)
	}
	if len(second.Tenants) != 1 || second.PreviousToken == "" || second.NextToken != "" {
		t.Fatalf("second page = %d tenants, tokens (%q, %q); want 1, non-empty previous, empty next", len(second.Tenants), second.PreviousToken, second.NextToken)
	}

	listedPublicIDs := []string{
		first.Tenants[0].PublicId,
		first.Tenants[1].PublicId,
		second.Tenants[0].PublicId,
	}
	slices.Sort(createdPublicIDs)
	slices.Sort(listedPublicIDs)
	if !slices.Equal(listedPublicIDs, createdPublicIDs) {
		t.Fatalf("listed public IDs = %v, want %v", listedPublicIDs, createdPublicIDs)
	}

	back, err := client.ListTenants(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListTenantsRequest{
		Limit: 2,
		Token: second.PreviousToken,
	})
	if err != nil {
		t.Fatalf("ListTenants previous page: %v", err)
	}
	if len(back.Tenants) != 2 {
		t.Fatalf("previous page tenant count = %d, want 2", len(back.Tenants))
	}
	if back.Tenants[0].PublicId != first.Tenants[0].PublicId || back.Tenants[1].PublicId != first.Tenants[1].PublicId {
		t.Fatalf("previous page public IDs = [%s %s], want [%s %s]", back.Tenants[0].PublicId, back.Tenants[1].PublicId, first.Tenants[0].PublicId, first.Tenants[1].PublicId)
	}
}

func TestDBCreateTenantDuplicateDomainReturnsAlreadyExists(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "First Tenant",
		Domain:        "dup-domain.example.com",
	})
	if err != nil {
		t.Fatalf("first CreateTenant: %v", err)
	}

	_, err = client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "Second Tenant",
		Domain:        "dup-domain.example.com",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateTenant code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}
	if !strings.Contains(strings.ToLower(err.Error()), "domain") {
		t.Fatalf("CreateTenant error = %v, want domain duplicate message", err)
	}
}

func TestDBCreateTenantDuplicateAdminDomainReturnsAlreadyExists(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "First Tenant",
		Domain:        "first.example.com",
		AdminDomain:   "admin.shared.example.com",
	})
	if err != nil {
		t.Fatalf("first CreateTenant: %v", err)
	}

	_, err = client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "Second Tenant",
		Domain:        "second.example.com",
		AdminDomain:   "admin.shared.example.com",
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateTenant code = %v, want already_exists (err=%v)", connect.CodeOf(err), err)
	}
	if !strings.Contains(strings.ToLower(err.Error()), "admin_domain") {
		t.Fatalf("CreateTenant error = %v, want admin_domain duplicate message", err)
	}
}

func TestDBSuspendAndResumeTenant(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createResp, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "Lifecycle Tenant",
		Domain:        "lifecycle.example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	tenantID := createResp.Tenant.Id

	suspendResp, err := client.SuspendTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.SuspendTenantRequest{
		TenantId: tenantID,
	})
	if err != nil {
		t.Fatalf("SuspendTenant: %v", err)
	}
	if suspendResp.Tenant.Status != tenantstatus.Suspended {
		t.Fatalf("status after suspend = %q, want %s", suspendResp.Tenant.Status, tenantstatus.Suspended)
	}

	resumeResp, err := client.ResumeTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ResumeTenantRequest{
		TenantId: tenantID,
	})
	if err != nil {
		t.Fatalf("ResumeTenant: %v", err)
	}
	if resumeResp.Tenant.Status != tenantstatus.Active {
		t.Fatalf("status after resume = %q, want %s", resumeResp.Tenant.Status, tenantstatus.Active)
	}
}

// A console form edits either the name or the host names, and the fields it
// leaves out keep what the tenant holds now rather than what the form read.
func TestDBUpdateTenantChangesOnlyTheFieldsTheRequestCarries(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))

	created, err := client.CreateTenant(ctx, &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "en",
		Name:          "Partial Tenant",
		Domain:        "partial.example.com",
		AdminDomain:   "console.partial.example.net",
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	tenantID := created.Tenant.Id

	renamed, err := client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId: tenantID,
		Name:     new("Renamed Tenant"),
	})
	if err != nil {
		t.Fatalf("UpdateTenant name: %v", err)
	}
	if got := renamed.Tenant; got.Name != "Renamed Tenant" || got.Domain != "partial.example.com" || got.AdminDomain != "console.partial.example.net" {
		t.Fatalf("after a rename = %q %q %q, want the new name and the same host names", got.Name, got.Domain, got.AdminDomain)
	}

	moved, err := client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId:    tenantID,
		Domain:      new("moved.example.com"),
		AdminDomain: new(""),
	})
	if err != nil {
		t.Fatalf("UpdateTenant domains: %v", err)
	}
	if got := moved.Tenant; got.Name != "Renamed Tenant" || got.Domain != "moved.example.com" || got.AdminDomain != "" {
		t.Fatalf("after a move = %q %q %q, want the same name, the new domain, and no admin domain", got.Name, got.Domain, got.AdminDomain)
	}

	withImages, err := client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId:    tenantID,
		ImageDomain: new("images.moved.example.com"),
	})
	if err != nil {
		t.Fatalf("UpdateTenant image domain: %v", err)
	}
	if got := withImages.Tenant; got.Domain != "moved.example.com" || got.ImageDomain != "images.moved.example.com" {
		t.Fatalf("after setting the image domain = %q %q, want the same domain and the image domain", got.Domain, got.ImageDomain)
	}

	renamedAgain, err := client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId: tenantID,
		Name:     new("Renamed Again"),
	})
	if err != nil {
		t.Fatalf("UpdateTenant name again: %v", err)
	}
	if got := renamedAgain.Tenant; got.ImageDomain != "images.moved.example.com" {
		t.Fatalf("after a rename the image domain = %q, want it kept", got.ImageDomain)
	}

	cleared, err := client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId:    tenantID,
		ImageDomain: new(""),
	})
	if err != nil {
		t.Fatalf("UpdateTenant clear image domain: %v", err)
	}
	if got := cleared.Tenant; got.ImageDomain != "" || got.Name != "Renamed Again" {
		t.Fatalf("after clearing = %q %q, want no image domain and the same name", got.Name, got.ImageDomain)
	}

	// The tenant's own domain is not an image host it may take.
	_, err = client.UpdateTenant(ctx, &publirasplatformv1.UpdateTenantRequest{
		TenantId:    tenantID,
		ImageDomain: new("moved.example.com"),
	})
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("UpdateTenant with its own domain as the image domain: code = %v, want already_exists", connect.CodeOf(err))
	}
	assertFieldViolation(t, err, "image_domain")
}

func TestDBCreateTenantRejectsEmptyDomain(t *testing.T) {
	t.Parallel()

	ts, operator := newDBIntegrationTestServer(t)
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.CreateTenant(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "No Domain",
		Domain:        "",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateTenant code = %v, want invalid_argument", connect.CodeOf(err))
	}
}

// Deleting a tenant is a Super admin's alone, takes a suspended tenant and its
// name typed back, and leaves it deleting: listed under that status, and no
// longer one that can be resumed.
func TestDBDeleteTenantMarksASuspendedTenantForASuperAdmin(t *testing.T) {
	t.Parallel()

	ts, pg, admin := newDBIntegrationSuperAdminServer(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformTenantServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	as := func(who testutil.PlatformOperator) context.Context {
		return testutil.WithBearer(context.Background(), issueDBIntegrationToken(who))
	}

	created, err := client.CreateTenant(as(admin), &publirasplatformv1.CreateTenantRequest{
		DefaultLocale: "ja",
		Name:          "Leaving Tenant",
		Domain:        "leaving.example.com",
	})
	if err != nil {
		t.Fatalf("CreateTenant: %v", err)
	}
	tenantID := created.Tenant.Id
	request := &publirasplatformv1.DeleteTenantRequest{TenantId: tenantID, Name: "Leaving Tenant"}

	if _, err := client.DeleteTenant(as(admin), request); connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonTenantNotSuspended {
		t.Fatalf("DeleteTenant of an active tenant: err = %v, want failed_precondition %s", err, rpcerrors.ReasonTenantNotSuspended)
	}
	if _, err := client.SuspendTenant(as(admin), &publirasplatformv1.SuspendTenantRequest{TenantId: tenantID}); err != nil {
		t.Fatalf("SuspendTenant: %v", err)
	}
	if _, err := client.DeleteTenant(as(operator), request); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteTenant as an operator: code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	_, err = client.DeleteTenant(as(admin), &publirasplatformv1.DeleteTenantRequest{TenantId: tenantID, Name: "Leaving"})
	assertFieldViolation(t, err, "name")

	deleted, err := client.DeleteTenant(as(admin), request)
	if err != nil {
		t.Fatalf("DeleteTenant: %v", err)
	}
	if deleted.Tenant.Status != tenantstatus.Deleting {
		t.Fatalf("status = %q, want %q", deleted.Tenant.Status, tenantstatus.Deleting)
	}

	if _, err := client.ResumeTenant(as(admin), &publirasplatformv1.ResumeTenantRequest{TenantId: tenantID}); connect.CodeOf(err) != connect.CodeFailedPrecondition || mfaErrorReason(t, err) != rpcerrors.ReasonTenantDeleting {
		t.Fatalf("ResumeTenant of a deleting tenant: err = %v, want failed_precondition %s", err, rpcerrors.ReasonTenantDeleting)
	}
	for status, want := range map[string]int{tenantstatus.Deleting: 1, tenantstatus.Suspended: 0} {
		listed, err := client.ListTenants(as(admin), &publirasplatformv1.ListTenantsRequest{Status: status})
		if err != nil {
			t.Fatalf("ListTenants %s: %v", status, err)
		}
		if len(listed.Tenants) != want {
			t.Fatalf("ListTenants %s = %d tenants, want %d", status, len(listed.Tenants), want)
		}
	}
}
