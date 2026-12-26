package adminapi

import (
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/testutil"
)

// The procedures that ask for a step-up token are the ones whose proto
// comment says so, every one of them is a tenant_admin's, and none of them is
// open to a credential that no person types a password for.
func TestStepUpProceduresMatchTheirProtoComments(t *testing.T) {
	listed := make([]string, 0, len(stepUpProcedures))
	for procedure := range stepUpProcedures {
		listed = append(listed, procedure)
	}
	slices.Sort(listed)
	if marked := testutil.ProceduresCommented(t, "publira.admin.v1", "Requires a recent re-authentication."); !slices.Equal(listed, marked) {
		t.Fatalf("stepUpProcedures differs from the RPCs whose proto comment says \"Requires a recent re-authentication.\"\nlisted: %v\nproto:  %v", listed, marked)
	}

	levels := adminRPCLevels(t)
	for _, procedure := range listed {
		if levels[procedure] != auth.RoleTenantAdmin {
			t.Errorf("%s asks for a step-up at level %q; every such RPC is tenant_admin, which is what lets a weaker role reach the handler's own refusal", procedure, levels[procedure])
		}
		if _, ok := apiKeyProcedures[procedure]; ok {
			t.Errorf("%s asks for a step-up and is open to an API key, which has no password to re-authenticate with", procedure)
		}
		if _, ok := serviceProcedures[procedure]; ok {
			t.Errorf("%s asks for a step-up and is open to the service credential", procedure)
		}
	}
}
