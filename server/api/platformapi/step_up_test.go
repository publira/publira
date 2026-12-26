package platformapi

import (
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/testutil"
)

// The procedures that ask for a step-up token are the ones whose proto
// comment says so, every one of them is a write an operator's session makes,
// and none of them is open to the service token, which no person types a
// password for.
func TestStepUpProceduresMatchTheirProtoComments(t *testing.T) {
	t.Parallel()

	listed := make([]string, 0, len(stepUpProcedures))
	for procedure := range stepUpProcedures {
		listed = append(listed, procedure)
	}
	slices.Sort(listed)
	if marked := testutil.ProceduresCommented(t, "publira.platform.v1", "Requires a recent re-authentication."); len(marked) == 0 || !slices.Equal(listed, marked) {
		t.Fatalf("stepUpProcedures differs from the RPCs whose proto comment says \"Requires a recent re-authentication.\"\nlisted: %v\nproto:  %v", listed, marked)
	}

	for procedure, least := range stepUpProcedures {
		if platformProcedures[procedure] != platformWriteRole {
			t.Errorf("%s asks for a step-up but is not a platformWriteRole procedure", procedure)
		}
		if _, ok := serviceProcedures[procedure]; ok {
			t.Errorf("%s asks for a step-up and is open to the service token", procedure)
		}
		if least != auth.RolePlatformOperator && least != auth.RolePlatformSuperAdmin {
			t.Errorf("%s asks for a step-up from %q, which is no role that writes", procedure, least)
		}
	}
}

func TestPlatformRoleAtLeast(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		role, least string
		want        bool
	}{
		{auth.RolePlatformSuperAdmin, auth.RolePlatformSuperAdmin, true},
		{auth.RolePlatformSuperAdmin, auth.RolePlatformOperator, true},
		{auth.RolePlatformOperator, auth.RolePlatformOperator, true},
		{auth.RolePlatformOperator, auth.RolePlatformSuperAdmin, false},
		{auth.RolePlatformAuditor, auth.RolePlatformOperator, false},
		{auth.RolePlatformSuperAdmin, auth.RolePlatformAuditor, false},
	} {
		if got := platformRoleAtLeast(tc.role, tc.least); got != tc.want {
			t.Errorf("platformRoleAtLeast(%q, %q) = %v, want %v", tc.role, tc.least, got, tc.want)
		}
	}
}
