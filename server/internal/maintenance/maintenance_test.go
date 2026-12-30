package maintenance

import (
	"context"
	"database/sql"
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/storage"
)

// A caller that wired one of these up without its pool gets an error naming
// what is missing, rather than the nil dereference the first query would be.
func TestEveryJobRefusesToRunWithoutItsPool(t *testing.T) {
	jobs := []interface {
		Run(context.Context, Deps) error
	}{
		EpisodeReadProjection{},
		ContentStatsAggregation{},
		RankingAggregation{},
		RecommendFeatureBuild{},
		ContentEventPurge{},
		RankingSnapshotPurge{},
		MfaChallengePurge{},
		WithdrawnCommentPurge{},
		OrphanImagePurge{},
		WebhookDeliveryPurge{},
		NotificationEmailDeliveryPurge{},
		OutboxEventPurge{},
		DataExportBuild{},
		DataExportPurge{},
		GooglePlayVoidedPurchaseSync{},
		PaymentReconciliation{},
		RoyaltyStatementClose{},
		SearchIndexBuild{},
		TenantErasure{},
	}
	var covered []string
	for _, job := range jobs {
		name := reflect.TypeOf(job).Name()
		covered = append(covered, name)
		t.Run(name, func(t *testing.T) {
			if err := job.Run(context.Background(), Deps{}); !errors.Is(err, errNoDB) {
				t.Fatalf("error = %v, want %v", err, errNoDB)
			}
		})
	}
	requireEveryReceiver(t, "Run", covered)
}

func TestEveryCatchUpRefusesToRunWithoutItsPool(t *testing.T) {
	jobs := []interface {
		CatchUp(context.Context, Deps) error
	}{
		EpisodeReadProjection{},
		ContentStatsAggregation{},
		RankingAggregation{},
		RecommendFeatureBuild{},
	}
	var covered []string
	for _, job := range jobs {
		name := reflect.TypeOf(job).Name()
		covered = append(covered, name)
		t.Run(name, func(t *testing.T) {
			if err := job.CatchUp(context.Background(), Deps{}); !errors.Is(err, errNoDB) {
				t.Fatalf("error = %v, want %v", err, errNoDB)
			}
		})
	}
	requireEveryReceiver(t, "CatchUp", covered)
}

// The orphan image sweep is the one job that reaches past the database, and a
// bucket it cannot list is not a sweep that should delete the rows either.
func TestOrphanImagePurgeRefusesToRunWithoutStorage(t *testing.T) {
	err := OrphanImagePurge{}.Run(context.Background(), Deps{DB: &sql.DB{}})
	if !errors.Is(err, errNoStorage) {
		t.Fatalf("error = %v, want %v", err, errNoStorage)
	}
}

// A platform with no object store saved fails the sweep before it deletes a
// single row: the rows are what protect the objects in whatever bucket is saved
// next.
func TestOrphanImagePurgeFailsWithoutPlatformStorage(t *testing.T) {
	err := OrphanImagePurge{}.Run(context.Background(), Deps{DB: &sql.DB{}, Storage: unconfiguredSource{}})
	if !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("error = %v, want %v", err, storage.ErrNotConfigured)
	}
}

type unconfiguredSource struct{}

func (unconfiguredSource) Reclaimer(context.Context) (storage.Reclaimer, string, error) {
	return nil, "", storage.ErrNotConfigured
}

// requireEveryReceiver fails unless covered names every type of this package
// that declares method. No registration can be read here instead, because the
// package that registers the jobs imports this one.
func requireEveryReceiver(t *testing.T, method string, covered []string) {
	t.Helper()
	paths, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatalf("glob the package sources: %v", err)
	}
	var declared []string
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.SkipObjectResolution)
		if err != nil {
			t.Fatalf("parse %s: %v", path, err)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv == nil || fn.Name.Name != method {
				continue
			}
			receiver := fn.Recv.List[0].Type
			if pointer, ok := receiver.(*ast.StarExpr); ok {
				receiver = pointer.X
			}
			name, ok := receiver.(*ast.Ident)
			if !ok {
				t.Fatalf("%s: cannot name the receiver of a %s method", path, method)
			}
			declared = append(declared, name.Name)
		}
	}
	slices.Sort(declared)
	slices.Sort(covered)
	if !slices.Equal(covered, declared) {
		t.Fatalf("the test covers the %s method of %v, want every type that declares one: %v", method, covered, declared)
	}
}
