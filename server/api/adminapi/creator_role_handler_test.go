package adminapi

import (
	"context"
	"math"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func TestNormalizeCreatorRoleNameTrims(t *testing.T) {
	name, err := normalizeCreatorRoleName("  Original Author  ")
	if err != nil {
		t.Fatalf("normalizeCreatorRoleName: %v", err)
	}
	if name != "Original Author" {
		t.Fatalf("name = %q, want the trimmed name", name)
	}
}

func TestNormalizeCreatorRoleNameRejects(t *testing.T) {
	tests := []struct {
		name  string
		input string
	}{
		{name: "an empty name", input: "   "},
		{name: "a name past the length bound", input: strings.Repeat("a", maxCreatorRoleNameRunes+1)},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := normalizeCreatorRoleName(tt.input)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("normalizeCreatorRoleName error code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
		})
	}
}

// A role name is not slugged, so unlike a genre it may be written in
// punctuation alone; what it may not be is longer in code points than the bound,
// however many bytes those cost.
func TestNormalizeCreatorRoleNameCountsRunesNotBytes(t *testing.T) {
	if _, err := normalizeCreatorRoleName(strings.Repeat("原", maxCreatorRoleNameRunes)); err != nil {
		t.Fatalf("normalizeCreatorRoleName: %v", err)
	}
	if _, err := normalizeCreatorRoleName(strings.Repeat("原", maxCreatorRoleNameRunes+1)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("normalizeCreatorRoleName error code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}
}

// The creator role cursor's first key is a display_priority, which the column
// stores as an int4. A token carrying more than that would wrap on the way into
// the query and name a position no role holds, so it is refused before any
// query runs.
func TestListCreatorRolesRejectsACursorOutsideTheColumnRange(t *testing.T) {
	for _, count := range []int64{math.MaxInt32 + 1, math.MinInt32 - 1} {
		testServer, mock := newTestAdminServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		now := time.Now()
		sessionToken := issueTestAdminToken(tenantID.String(), testUserPublicID, auth.RoleTenantAuditor)
		expectTenantScope(mock, tenantID, now)
		expectTenantLookup(mock, tenantID, "TENANT", now)
		expectActiveSessionLookup(mock, tenantID, userID, sessionToken, now)

		client := publiraadminv1connect.NewAdminCreatorRoleServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		req := &publiraadminv1.ListCreatorRolesRequest{
			Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			Token:  pagination.EncodeCountUUID(pagination.Forward, count, uuid.Must(uuid.NewV7())),
		}
		_, err := client.ListCreatorRoles(testutil.WithBearer(context.Background(), sessionToken), req)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("cursor count %d code = %v, want invalid_argument (err=%v)", count, connect.CodeOf(err), err)
		}

		assertExpectations(t, mock)
	}
}
