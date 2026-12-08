package outbox_test

import (
	"os"
	"testing"

	"github.com/publira/publira/server/internal/testutil"
)

func TestMain(m *testing.M) {
	os.Exit(testutil.MainTrustingSMTPServers(m))
}
