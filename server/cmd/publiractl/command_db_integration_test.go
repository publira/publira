package main

import (
	"testing"

	"github.com/publira/publira/server/internal/testutil"
)

func TestDBOpenPlatformDBConnectsAsThePlatformRole(t *testing.T) {
	pg := testutil.StartPostgres(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)

	db, err := (&commandEnv{}).openPlatformDB()
	if err != nil {
		t.Fatalf("openPlatformDB: %v", err)
	}
	defer db.Close() //nolint:errcheck

	var role string
	if err := db.QueryRowContext(t.Context(), "SELECT current_user").Scan(&role); err != nil {
		t.Fatalf("current_user: %v", err)
	}
	if role != "publira_platform" {
		t.Fatalf("current_user = %q, want publira_platform", role)
	}
}
