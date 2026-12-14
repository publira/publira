package main

import (
	"database/sql"
	"slices"
	"testing"
)

// With none of its variables set, every pool connects to localhost:5432 as the
// login of its own role, never as another's: the host is where an install
// commonly reaches PostgreSQL, and the role is what keeps a forgotten variable
// from running with more privilege than it should.
func TestEveryPoolDefaultsToItsOwnRoleOnLocalhost(t *testing.T) {
	for _, name := range []string{
		"PUBLIRA_DB_URL",
		"PUBLIRA_PUBLIC_DB_URL",
		"PUBLIRA_ADMIN_DB_URL",
		"PUBLIRA_PLATFORM_DB_URL",
		"PUBLIRA_WORKER_DB_URL",
		"PUBLIRA_TICKER_DB_URL",
		"PUBLIRA_CONTENT_STATS_DB_URL",
		publicDBReplicaURLEnv,
		contentStatsDBReplicaURLEnv,
	} {
		t.Setenv(name, "")
	}

	t.Run("server", func(t *testing.T) {
		var opened []string
		pools, err := openServerPools(allServerRoles, func(dsn string) (*sql.DB, error) {
			opened = append(opened, dsn)
			return newPingOnlyPool(t), nil
		})
		if err != nil {
			t.Fatalf("openServerPools: %v", err)
		}
		t.Cleanup(func() { _ = pools.close() })
		want := []string{
			"postgres://publira_public:publicpass@localhost:5432/publira?sslmode=disable",
			"postgres://publira_admin:adminpass@localhost:5432/publira?sslmode=disable",
			"postgres://publira_platform:platformpass@localhost:5432/publira?sslmode=disable",
		}
		if !slices.Equal(opened, want) {
			t.Fatalf("opened %v, want %v", opened, want)
		}
	})

	t.Run("worker", func(t *testing.T) {
		var opened []string
		pools, err := openWorkerPools(allWorkerQueues, func(dsn string) (*sql.DB, error) {
			opened = append(opened, dsn)
			return newPingOnlyPool(t), nil
		})
		if err != nil {
			t.Fatalf("openWorkerPools: %v", err)
		}
		t.Cleanup(func() { _ = pools.close() })
		want := []string{
			"postgres://publira_outbox:outboxpass@localhost:5432/publira?sslmode=disable",
			"postgres://publira_ticker:tickerpass@localhost:5432/publira?sslmode=disable",
			"postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable",
		}
		if !slices.Equal(opened, want) {
			t.Fatalf("opened %v, want %v", opened, want)
		}
	})
}
