package contentranking

import (
	"context"
	"strings"
	"testing"
)

func TestRunRequiresADatabase(t *testing.T) {
	// A zero reference date is not an incomplete option: it means every
	// tenant's own yesterday, which only the run itself can resolve.
	if _, err := New(nil).Run(context.Background(), Options{}); err == nil ||
		!strings.Contains(err.Error(), "requires a database") {
		t.Fatalf("missing database error = %v, want a database requirement", err)
	}
}

func TestWeightsOrderTheSignalsTheyRank(t *testing.T) {
	// The empty-ranking guard counts a row as rankable from the signals alone,
	// so a weight that is not positive would fail a tenant whose rows carry
	// only that signal.
	signals := []struct {
		name   string
		weight float64
	}{
		{"purchase", purchaseWeight},
		{"comment", commentWeight},
		{"follow", favoriteWeight},
		{"distinct viewer", uniqueViewerWeight},
		{"view", viewWeight},
	}
	for i, signal := range signals {
		if signal.weight <= 0 {
			t.Errorf("%s weight = %v, want a positive weight", signal.name, signal.weight)
		}
		if i > 0 && signals[i-1].weight <= signal.weight {
			t.Errorf("%s weight = %v, want more than the %s weight %v",
				signals[i-1].name, signals[i-1].weight, signal.name, signal.weight)
		}
	}
	if ratingWeight*maxRatingScore != favoriteWeight {
		t.Errorf("a whole rating is worth %v, want the follow weight %v",
			ratingWeight*maxRatingScore, favoriteWeight)
	}
}
