package publicapi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
)

// sessionReads are the public RPCs that take the reader's session and write
// nothing, so they spend no allowance: the read guard in front of the whole API
// is what bounds them.
var sessionReads = []string{
	"CountUnreadNotifications",
	"DownloadMyDataExport",
	"GetAnnouncement",
	"GetCoinBalance",
	"GetEpisodeDetail",
	"GetMe",
	"GetMfaStatus",
	"GetMyCreatorStatement",
	"GetMyCreatorStats",
	"GetMyDataExport",
	"GetMyEpisodeRating",
	"GetMyFollowStatus",
	"GetMyLegalPageAgreements",
	"GetMyReadingPosition",
	"GetMySeriesProgress",
	"GetMySeriesRating",
	"GetMyTicketState",
	"GetNotificationSettings",
	"GetSeriesEpisodeAccess",
	"GetViewerPreferences",
	"ListAnnouncements",
	"ListCoinTransactions",
	"ListMyCreatorEpisodeComments",
	"ListMyCreatorStatements",
	"ListMyCreators",
	"ListMyEpisodeComments",
	"ListMyEpisodeReads",
	"ListMyFollowUpdates",
	"ListMyFollows",
	"ListMyIdentities",
	"ListMyPasskeys",
	"ListMyPurchases",
	"ListMyRecentSeries",
	"ListMyRecommendedSeries",
	"ListNotifications",
	"ListRankedSeries",
}

// sessionWritesSpendingNoAllowance are the public RPCs that write on the
// reader's session and spend no allowance on purpose, each with the reason.
// server/AGENTS.md names the same ones.
var sessionWritesSpendingNoAllowance = map[string]string{
	"FinishPasskeyRegistration": "it spends the ceremony BeginPasskeyRegistration stored, and that begin spent the passkey allowance",
}

// allowanceCharges are the functions whose call spends an allowance: the one
// every reader and client action is charged through, and the step-up check of
// the RPCs that ask for the account's password on top of the session, which
// the email change and the password change charge inside the flows they share
// with the consoles: the one through its password proof,
// credentialflow.Password, the other by itself.
var allowanceCharges = []string{"chargeAction", "ChargeStepUp", "credentialflow.Password", "credentialflow.ChangePassword"}

// packageReferences maps every function and method of this package to the
// names its body refers to. A method is keyed by its name alone, without its
// receiver, so two methods of the same name on different types share one
// entry: the graph can only find more charges than there are, never fewer
// sessions.
func packageReferences(t *testing.T) map[string]map[string]bool {
	t.Helper()

	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob the package sources: %v", err)
	}
	fset := token.NewFileSet()
	references := map[string]map[string]bool{}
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
			names := references[fn.Name.Name]
			if names == nil {
				names = map[string]bool{}
				references[fn.Name.Name] = names
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				switch node := node.(type) {
				case *ast.Ident:
					names[node.Name] = true
				case *ast.SelectorExpr:
					names[node.Sel.Name] = true
					// A function of another package is also recorded with
					// its package's name, so a charge made there can be
					// named without matching every name it shares.
					if pkg, ok := node.X.(*ast.Ident); ok {
						names[pkg.Name+"."+node.Sel.Name] = true
					}
				}
				return true
			})
		}
	}
	return references
}

// reaches reports whether from, or anything of this package it refers to,
// refers to one of targets.
func reaches(references map[string]map[string]bool, from string, targets []string) bool {
	seen := map[string]bool{}
	pending := []string{from}
	for len(pending) > 0 {
		name := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		if seen[name] {
			continue
		}
		seen[name] = true
		for referenced := range references[name] {
			if slices.Contains(targets, referenced) {
				return true
			}
			if _, ok := references[referenced]; ok {
				pending = append(pending, referenced)
			}
		}
	}
	return false
}

// Every public RPC that takes the reader's session spends an allowance, or is
// listed above as a read or as a write left out on purpose, so a write added
// later without a charge fails here rather than reaching the database as often
// as a script can ask.
func TestEverySessionWriteSpendsAnAllowance(t *testing.T) {
	references := packageReferences(t)

	var rpcs []string
	protoregistry.GlobalFiles.RangeFilesByPackage("publira.v1", func(file protoreflect.FileDescriptor) bool {
		services := file.Services()
		for i := range services.Len() {
			methods := services.Get(i).Methods()
			for j := range methods.Len() {
				rpcs = append(rpcs, string(methods.Get(j).Name()))
			}
		}
		return true
	})
	if len(rpcs) == 0 {
		t.Fatal("no publira.v1 RPC is registered")
	}

	for _, rpc := range rpcs {
		if _, ok := references[rpc]; !ok {
			t.Errorf("%s has no handler in this package", rpc)
			continue
		}
		session := reaches(references, rpc, []string{"authenticateAccessToken"})
		spends := reaches(references, rpc, allowanceCharges)
		read := slices.Contains(sessionReads, rpc)
		_, exempt := sessionWritesSpendingNoAllowance[rpc]
		switch {
		case read && exempt:
			t.Errorf("%s is listed both as a read and as a write that spends no allowance", rpc)
		case (read || exempt) && (!session || spends):
			t.Errorf("%s is listed as spending no allowance, but it takes no session or spends one: take it off the list", rpc)
		case session && !spends && !read && !exempt:
			t.Errorf("%s takes the reader's session and spends no allowance: charge it with chargeReaderAction, or list it in sessionReads or, naming it in server/AGENTS.md too, in sessionWritesSpendingNoAllowance", rpc)
		}
	}
	for _, listed := range slices.Concat(sessionReads, slices.Collect(maps.Keys(sessionWritesSpendingNoAllowance))) {
		if !slices.Contains(rpcs, listed) {
			t.Errorf("%s is listed, but no publira.v1 RPC has that name", listed)
		}
	}
}
