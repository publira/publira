package rpcerrors

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

// An internal error reaches whoever made the call, so its message is fixed
// text: the cause goes to the log, through each API's internalError, and never
// into the answer. A message built from an error's text hands the caller
// whatever a driver or a library put there.
func TestNoInternalErrorMessageCarriesItsCause(t *testing.T) {
	root := filepath.Join("..", "..")
	fset := token.NewFileSet()
	var found []string
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if entry.Name() == "gen" || entry.Name() == "testdata" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok || !isConnectCall(call.Fun, "NewError", "Errorf") || len(call.Args) < 2 {
				return true
			}
			if !isConnectCall(call.Args[0], "CodeInternal", "CodeUnknown") {
				return true
			}
			for _, arg := range call.Args[1:] {
				if callsErrorMethod(arg) {
					found = append(found, fset.Position(call.Pos()).String())
					break
				}
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatalf("walk the module sources: %v", err)
	}
	for _, position := range found {
		t.Errorf("%s: an internal error's message is built from an error's text; answer it through internalError instead", position)
	}
}

// isConnectCall reports whether expr names one of names in the connect package.
func isConnectCall(expr ast.Expr, names ...string) bool {
	selector, ok := expr.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	pkg, ok := selector.X.(*ast.Ident)
	if !ok || pkg.Name != "connect" {
		return false
	}
	for _, name := range names {
		if selector.Sel.Name == name {
			return true
		}
	}
	return false
}

// callsErrorMethod reports whether expr calls a method named Error with no
// arguments anywhere inside it.
func callsErrorMethod(expr ast.Expr) bool {
	found := false
	ast.Inspect(expr, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || len(call.Args) != 0 {
			return !found
		}
		if selector, ok := call.Fun.(*ast.SelectorExpr); ok && selector.Sel.Name == "Error" {
			found = true
		}
		return !found
	})
	return found
}
