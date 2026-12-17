package storagesettings_test

import (
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/orphanimages"
	"github.com/publira/publira/server/internal/storagesettings"
)

// A probe whose delete was refused is reclaimed by the orphan sweep, which
// walks nothing outside its own prefix.
func TestProbeKeysAreWhereTheOrphanSweepReclaimsThem(t *testing.T) {
	t.Parallel()

	key, err := storagesettings.NewProbeKey()
	if err != nil {
		t.Fatalf("NewProbeKey: %v", err)
	}
	if !strings.HasPrefix(key, orphanimages.DefaultPrefix) {
		t.Fatalf("probe key %q is outside %q, which the orphan sweep walks", key, orphanimages.DefaultPrefix)
	}
}
