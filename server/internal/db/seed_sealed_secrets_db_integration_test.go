package dbtest

import (
	"context"
	"encoding/base64"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretreseal"
	"github.com/publira/publira/server/internal/testutil"
)

// A seed can store any text in a column the server seals, and the row then
// fails only on the day a spec reaches the code that opens it.
func TestDBSeedsSealEverySecretWithTheE2EKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	applySeeds(ctx, t, pg.DB)

	sealer := e2eSecretManager(t)
	// A dry run opens every value for the row it is stored in.
	report, err := secretreseal.Run(ctx, pg.DB, sealer, secretreseal.Options{DryRun: true})
	if err != nil {
		t.Fatalf("open the seeded secrets: %v", err)
	}
	if report.Plaintext != (secretreseal.Counts{}) {
		t.Errorf("the seeds store secrets that are not sealed: %+v", report.Plaintext)
	}
	if n := report.Unreadable(); n != 0 {
		t.Errorf("%d seeded secrets do not open with the E2E key; the log names each one", n)
	}
	primary := sealer.PrimaryKeyID()
	if keyIDs := slices.Sorted(maps.Keys(report.Keys)); !slices.Equal(keyIDs, []string{primary}) {
		t.Fatalf("the seeds seal secrets with keys %q, want only %q", keyIDs, primary)
	}
	if n := report.Keys[primary].Resealed; n != 0 {
		t.Errorf("%d seeded secrets are in a v1 envelope, which names no row they were sealed for", n)
	}
}

// e2eSecretKeyPattern is the assignment in e2e/scripts/lib.sh, which holds one
// key as `<id>:<base64url>`.
var e2eSecretKeyPattern = regexp.MustCompile(`(?m)^export PUBLIRA_SECRET_ENCRYPTION_KEYS="([^:"]+):([^:,"]+)"$`)

// e2eSecretManager opens secrets with the key the E2E stack's processes run
// with, read from the file that hands it to them.
func e2eSecretManager(t *testing.T) *secretcrypto.Manager {
	t.Helper()

	path := filepath.Join("..", "..", "..", "e2e", "scripts", "lib.sh")
	script, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read the E2E stack's environment: %v", err)
	}
	match := e2eSecretKeyPattern.FindSubmatch(script)
	if match == nil {
		t.Fatalf("%s exports no single PUBLIRA_SECRET_ENCRYPTION_KEYS key", path)
	}
	keyID := string(match[1])
	key, err := base64.RawURLEncoding.DecodeString(string(match[2]))
	if err != nil {
		t.Fatalf("decode the E2E secret encryption key: %v", err)
	}
	sealer, err := secretcrypto.NewManager(map[string][]byte{keyID: key}, keyID)
	if err != nil {
		t.Fatalf("secretcrypto.NewManager: %v", err)
	}
	return sealer
}
