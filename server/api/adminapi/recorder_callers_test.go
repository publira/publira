package adminapi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// recorderCallers names every function of the package that reaches the
// recorder, through recorderFor or s.recorder, with why the entries it hands
// over accompany no change. The recorder may drop an entry, so the entry of a
// change is written with the change instead, through writeChangeAudit.
var recorderCallers = map[string]string{
	"recorderFor":              "answers the recorder",
	"SendTenantSmtpTestEmail":  "a connection test, which saves nothing",
	"recordMfaAudit":           "refusals, failures, and sign-in verifications; enrolling, disabling, and new recovery codes are written by mfaflow's AuditChange",
	"recordStaffRefundNotMade": "a refund the provider refused or had already made, whose mark is taken back",
}

// Every function that reaches the recorder is listed in recorderCallers. A
// change's entry written through the recorder can be lost after the change
// has committed, so a new caller has to say why what it records is no change.
func TestAdminRecorderCallersRecordNoChange(t *testing.T) {
	t.Parallel()

	fset := token.NewFileSet()
	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob: %v", err)
	}
	found := map[string]bool{}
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
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				selector, ok := node.(*ast.SelectorExpr)
				if !ok {
					return true
				}
				if selector.Sel.Name == "recorderFor" || selector.Sel.Name == "recorder" {
					if _, listed := recorderCallers[fn.Name.Name]; !listed {
						t.Errorf("%s reaches the recorder at %s; write a change's entry with writeChangeAudit, or list the function in recorderCallers with why it records no change", fn.Name.Name, fset.Position(selector.Pos()))
					}
					found[fn.Name.Name] = true
				}
				return true
			})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(recorderCallers)) {
		if !found[name] {
			t.Errorf("recorderCallers lists %s, which no longer reaches the recorder", name)
		}
	}
}
