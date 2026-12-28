package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"syscall"
	"testing"

	"github.com/publira/publira/server/internal/dbmigrate"
	"github.com/publira/publira/server/internal/testutil"
)

func TestRunDBWithoutCommand(t *testing.T) {
	var stderr strings.Builder
	if code := run(t.Context(), []string{"db"}, &stderr); code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	if !strings.Contains(stderr.String(), "Usage: publiractl db <command> [flags]") {
		t.Fatalf("stderr = %q, want the db usage text", stderr.String())
	}
}

func TestRunUnknownDBCommand(t *testing.T) {
	var stderr strings.Builder
	if code := run(t.Context(), []string{"db", "rollback"}, &stderr); code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	out := stderr.String()
	if !strings.Contains(out, `unknown db command "rollback"`) {
		t.Fatalf("stderr = %q, want the rejected name", out)
	}
	if !strings.Contains(out, "Usage: publiractl db <command>") {
		t.Fatalf("stderr = %q, want the db usage text", out)
	}
}

func TestRunDBRejectsExtraArguments(t *testing.T) {
	var stderr strings.Builder
	if code := run(t.Context(), []string{"db", "migrate", "20260101000000"}, &stderr); code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	out := stderr.String()
	if !strings.HasPrefix(out, "publiractl: db migrate takes no arguments\n") {
		t.Fatalf("stderr = %q, want the extra argument rejection", out)
	}
	if !strings.Contains(out, "Usage: publiractl db <command>") {
		t.Fatalf("stderr = %q, want the db usage text", out)
	}
}

func TestDBUsageListsEveryCommand(t *testing.T) {
	out := dbGroup.usage()
	for _, name := range []string{"migrate", "version", "roles"} {
		if !strings.Contains(out, "\n  "+name+" ") {
			t.Fatalf("usage text is missing %q", name)
		}
	}
	if !strings.HasSuffix(out, "\nThe db commands connect with PUBLIRA_DB_URL and nothing else.\n") {
		t.Fatalf("usage text = %q, want the note on the connection", out)
	}
}

// A deployment that forgot the variable must not be migrated against the
// development database the job group falls back to.
func TestDBMigrateRefusesWithoutDBURL(t *testing.T) {
	code, output := testutil.RunMain(t, []string{}, "db", "migrate")
	if code != 1 {
		t.Fatalf("exit code = %d, want 1\n%s", code, output)
	}
	if !strings.Contains(output, "PUBLIRA_DB_URL") {
		t.Fatalf("output does not name the missing variable:\n%s", output)
	}
}

func TestDBMigrateTakesAnEmptyDatabaseToTheHead(t *testing.T) {
	pg := testutil.StartPostgres(t)
	env := testutil.Env(map[string]string{"PUBLIRA_DB_URL": pg.CreateEmptyDatabase(t)})
	head := strconv.FormatUint(uint64(headVersion(t)), 10)

	if code, output := testutil.RunMain(t, env, "db", "version"); code != 0 || !strings.Contains(output, "version 0\ndirty false\n") {
		t.Fatalf("version before migrating = (%d, %q), want version 0, not dirty", code, output)
	}
	if code, output := testutil.RunMain(t, env, "db", "migrate"); code != 0 {
		t.Fatalf("exit code = %d, want 0\n%s", code, output)
	}
	if code, output := testutil.RunMain(t, env, "db", "version"); code != 0 || !strings.Contains(output, "version "+head+"\ndirty false\n") {
		t.Fatalf("version after migrating = (%d, %q), want version %s, not dirty", code, output, head)
	}

	// A second run finds nothing to apply, and that is not a failure.
	code, output := testutil.RunMain(t, env, "db", "migrate")
	if code != 0 {
		t.Fatalf("second run exit code = %d, want 0\n%s", code, output)
	}
	if !strings.Contains(output, "from_version="+head) || !strings.Contains(output, "to_version="+head) {
		t.Fatalf("second run did not start and end at version %s:\n%s", head, output)
	}
}

// The migrations are left short of the head, so a run that got past the
// refusal would have some to apply. golang-migrate refuses a dirty database
// too, with an error of its own, so only the wording tells that publiractl
// refused before it started.
func TestDBMigrateRefusesADirtyDatabase(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	dbURL := pg.CreateEmptyDatabase(t)
	env := testutil.Env(map[string]string{"PUBLIRA_DB_URL": dbURL})
	m, err := openMigrations(dbURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = m.Close() })
	if err := m.Steps(1); err != nil {
		t.Fatal(err)
	}
	if _, err := openDB(t, dbURL).ExecContext(t.Context(), `UPDATE schema_migrations SET dirty = true`); err != nil {
		t.Fatal(err)
	}
	before, err := schemaVersion(m)
	if err != nil {
		t.Fatal(err)
	}
	if !before.dirty || before.version >= headVersion(t) {
		t.Fatalf("version before migrating = %+v, want a dirty one short of the head", before)
	}

	code, output := testutil.RunMain(t, env, "db", "migrate")
	if code != 1 {
		t.Fatalf("exit code = %d, want 1\n%s", code, output)
	}
	if want := fmt.Sprintf("refusing to migrate: the database is dirty at version %d", before.version); !strings.Contains(output, want) {
		t.Fatalf("output = %q, want it to contain %q", output, want)
	}
	if after, err := schemaVersion(m); err != nil || after != before {
		t.Fatalf("version after the refusal = %+v, %v; want %+v", after, err, before)
	}
}

// An interrupt stops db migrate between two migrations rather than letting it
// run to the head, and leaves the database clean at the version it reached.
func TestDBMigrateStopsBetweenMigrationsWhenInterrupted(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	m, err := openMigrations(pg.CreateEmptyDatabase(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = m.Close() })
	ctx, cancel := context.WithCancelCause(t.Context())

	_, to, err := migrateUp(ctx, m, func(version) { cancel(&interruptedError{signal: syscall.SIGTERM}) })
	var interrupted *interruptedError
	if !errors.As(err, &interrupted) {
		t.Fatalf("migrateUp = %v, want the interrupt", err)
	}
	if head := headVersion(t); to.version >= head || to.dirty {
		t.Fatalf("stopped at version %d (dirty %t), want a clean version short of the head %d", to.version, to.dirty, head)
	}
}

// headVersion is the version of the newest file in db/migrations.
func headVersion(t *testing.T) uint {
	t.Helper()
	dir, err := dbmigrate.RepoDir()
	if err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var head uint64
	for _, e := range entries {
		prefix, _, _ := strings.Cut(e.Name(), "_")
		v, err := strconv.ParseUint(prefix, 10, 64)
		if err != nil {
			t.Fatalf("migration %s has no numeric version: %v", e.Name(), err)
		}
		head = max(head, v)
	}
	return uint(head)
}
