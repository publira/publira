package adminapi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/auth"
	_ "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// levelHelpers maps each level helper to the role it names.
var levelHelpers = map[string]string{
	"requireTenantAdmin":   auth.RoleTenantAdmin,
	"requireTenantEditor":  auth.RoleTenantEditor,
	"requireTenantAuditor": auth.RoleTenantAuditor,
}

// levelFreeProcedures are the AdminAuthService RPCs that carry no level: they
// run before a session exists, or act on the caller's own account and nothing
// of the tenant's.
var levelFreeProcedures = []string{
	"/publira.admin.v1.AdminAuthService/Login",
	"/publira.admin.v1.AdminAuthService/ListSignInProviders",
	"/publira.admin.v1.AdminAuthService/LoginWithIdToken",
	"/publira.admin.v1.AdminAuthService/Logout",
	"/publira.admin.v1.AdminAuthService/RequestPasswordReset",
	"/publira.admin.v1.AdminAuthService/ConfirmPasswordReset",
	"/publira.admin.v1.AdminAuthService/ChangePassword",
	"/publira.admin.v1.AdminAuthService/GetMe",
	"/publira.admin.v1.AdminAuthService/GetTenantByDomain",
	"/publira.admin.v1.AdminAuthService/GetTenantAdminInvitationState",
	"/publira.admin.v1.AdminAuthService/AcceptTenantAdminInvitation",
	"/publira.admin.v1.AdminAuthService/RequestEmailChange",
	"/publira.admin.v1.AdminAuthService/ConfirmEmailChange",
	"/publira.admin.v1.AdminAuthService/VerifyMfa",
	"/publira.admin.v1.AdminAuthService/GetMfaStatus",
	"/publira.admin.v1.AdminAuthService/StartMfaEnrollment",
	"/publira.admin.v1.AdminAuthService/ConfirmMfaEnrollment",
	"/publira.admin.v1.AdminAuthService/DisableMfa",
	"/publira.admin.v1.AdminAuthService/RegenerateMfaRecoveryCodes",
	"/publira.admin.v1.AdminAuthService/BeginPasskeyRegistration",
	"/publira.admin.v1.AdminAuthService/FinishPasskeyRegistration",
	"/publira.admin.v1.AdminAuthService/BeginPasskeyLogin",
	"/publira.admin.v1.AdminAuthService/FinishPasskeyLogin",
	"/publira.admin.v1.AdminAuthService/BeginPasskeyVerification",
	"/publira.admin.v1.AdminAuthService/FinishPasskeyVerification",
	"/publira.admin.v1.AdminAuthService/BeginPasskeyConfirmation",
	"/publira.admin.v1.AdminAuthService/LinkIdentity",
	"/publira.admin.v1.AdminAuthService/ListMyIdentities",
	"/publira.admin.v1.AdminAuthService/ListPasskeys",
	"/publira.admin.v1.AdminAuthService/RenamePasskey",
	"/publira.admin.v1.AdminAuthService/DeletePasskey",
	"/publira.admin.v1.AdminAuthService/Reauthenticate",
}

// adminRPCLevels reads, from the proto sources, the level every
// publira.admin.v1 RPC names in its comment, keyed by procedure. An RPC whose
// comment names none maps to "".
func adminRPCLevels(t *testing.T) map[string]string {
	t.Helper()
	return testutil.RPCCommentTrailers(t, "publira.admin.v1", "Minimum role")
}

// levelHelperCalls counts, for every function and method of this package, the
// calls it makes to each level helper.
func levelHelperCalls(t *testing.T) map[string]map[string]int {
	t.Helper()

	fset := token.NewFileSet()
	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob the package sources: %v", err)
	}
	calls := map[string]map[string]int{}
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", path, err)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			name := fn.Name.Name
			if fn.Recv != nil {
				name = "adminServer." + name
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				selector, ok := call.Fun.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				if _, ok := levelHelpers[selector.Sel.Name]; ok {
					if calls[name] == nil {
						calls[name] = map[string]int{}
					}
					calls[name][selector.Sel.Name]++
				}
				return true
			})
		}
	}
	return calls
}

func TestEveryAdminRPCRequiresItsLevel(t *testing.T) {
	levels := adminRPCLevels(t)
	calls := levelHelperCalls(t)

	handlers := map[string]bool{}
	for procedure, level := range levels {
		method := procedure[strings.LastIndex(procedure, "/")+1:]
		handler := "adminServer." + method
		handlers[handler] = true
		made := calls[handler]

		if slices.Contains(levelFreeProcedures, procedure) {
			if level != "" {
				t.Errorf("%s names %s in its proto but is listed as an RPC without a level", procedure, level)
			}
			if len(made) != 0 {
				t.Errorf("%s calls %v but is listed as an RPC without a level", procedure, made)
			}
			continue
		}

		if !slices.Contains([]string{auth.RoleTenantAdmin, auth.RoleTenantEditor, auth.RoleTenantAuditor}, level) {
			t.Errorf("%s names no level in its proto comment; end the comment with \"Minimum role: tenant_<level>.\"", procedure)
			continue
		}
		total := 0
		for helper, count := range made {
			total += count
			if levelHelpers[helper] != level {
				t.Errorf("%s calls %s, but its proto names %s", procedure, helper, level)
			}
		}
		if total != 1 {
			t.Errorf("%s calls a level helper %d times (%v), want exactly once", procedure, total, made)
		}
	}

	// A helper that checks the level on a handler's behalf hides it from the
	// handler, and from this test.
	for function, made := range calls {
		if !handlers[function] {
			t.Errorf("%s calls %v; only an RPC handler calls a level helper", function, made)
		}
	}
}

func TestServiceProceduresAreAuditorReads(t *testing.T) {
	levels := adminRPCLevels(t)
	for procedure := range serviceProcedures {
		if levels[procedure] != auth.RoleTenantAuditor {
			t.Errorf("%s is open to the service credential at level %q; only tenant_auditor reads may be", procedure, levels[procedure])
		}
	}
}
