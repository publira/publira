package publicapi

import (
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/testutil"
)

// sessionRequirement is what the handler of rpc does with the caller's
// session, as its proto comment names it: "required" when it reaches
// currentUserFromSession, which refuses a caller without one, "optional" when
// it verifies a session only by the calls that can answer a guest, and "none"
// when it verifies no session.
func sessionRequirement(references map[string]map[string]bool, rpc string) string {
	switch {
	case reaches(references, rpc, []string{"currentUserFromSession"}):
		return "required"
	case reaches(references, rpc, []string{"authenticateAccessToken", "verifyAccessToken"}):
		return "optional"
	default:
		return "none"
	}
}

// TestEveryPublicRPCNamesItsAuthentication holds the last line of every RPC's
// proto comment to what its handler does with the caller's session.
func TestEveryPublicRPCNamesItsAuthentication(t *testing.T) {
	t.Parallel()

	references := packageReferences(t)
	authentications := testutil.RPCCommentTrailers(t, "publira.v1", "Authentication")

	// The references carry names without what they belong to, so the policy's
	// Follow rules read as the Follow handler. A handler is therefore only
	// looked at from its own RPC, never through another's.
	handlers := map[string]map[string]bool{}
	for procedure := range authentications {
		rpc := procedure[strings.LastIndex(procedure, "/")+1:]
		handlers[rpc] = references[rpc]
		delete(references, rpc)
	}

	for procedure, named := range authentications {
		rpc := procedure[strings.LastIndex(procedure, "/")+1:]
		if handlers[rpc] == nil {
			t.Errorf("%s has no handler in this package", procedure)
			continue
		}
		references[rpc] = handlers[rpc]
		want := sessionRequirement(references, rpc)
		delete(references, rpc)
		if named != want {
			t.Errorf("the proto comment of %s names the authentication %q, want its last line to be \"Authentication: %s.\"", procedure, named, want)
		}
	}
}
