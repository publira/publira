package main

import (
	"strings"
	"testing"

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

func TestRunDBUsageListsEveryCommand(t *testing.T) {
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
func TestRunDBMigrateRefusesWithoutDBURL(t *testing.T) {
	code, output := testutil.RunMain(t, []string{}, "db", "migrate")
	if code != 1 {
		t.Fatalf("exit code = %d, want 1\n%s", code, output)
	}
	if !strings.Contains(output, "PUBLIRA_DB_URL") {
		t.Fatalf("output does not name the missing variable:\n%s", output)
	}
}
