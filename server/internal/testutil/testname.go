package testutil

import (
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const (
	databaseTestPrefix     = "TestDB"
	databaseTestFileSuffix = "_db_integration_test.go"
)

// requireDatabaseTestName fails a test that starts PostgreSQL under a name
// `-run '^TestDB'` does not match, or from a file `*_db_integration_test.go`
// does not. Every function that starts PostgreSQL calls it before it looks at
// -short, so that a run without Docker reports a misnamed test too.
func requireDatabaseTestName(t *testing.T) {
	t.Helper()
	if problem := databaseTestNameProblem(t.Name(), callingTestFile()); problem != "" {
		t.Fatal(problem)
	}
}

// databaseTestNameProblem says what is wrong with the name of a test that
// starts PostgreSQL and with the file it is in, or answers "" when neither is.
func databaseTestNameProblem(name, file string) string {
	name, _, _ = strings.Cut(name, "/")
	if !strings.HasPrefix(name, databaseTestPrefix) {
		return name + " starts PostgreSQL, so its name has to start with " + databaseTestPrefix
	}
	if !strings.HasSuffix(file, databaseTestFileSuffix) {
		return name + " starts PostgreSQL from " + file + ", so that file's name has to end in " + databaseTestFileSuffix
	}
	return ""
}

// callingTestFile answers the name of the test file the running test or
// subtest is written in, which is the outermost one on the stack: the ones
// further in hold the helpers it called.
func callingTestFile() string {
	pcs := make([]uintptr, 64)
	frames := runtime.CallersFrames(pcs[:runtime.Callers(1, pcs)])
	file := ""
	for {
		frame, more := frames.Next()
		if strings.HasSuffix(frame.File, "_test.go") {
			file = filepath.Base(frame.File)
		}
		if !more {
			return file
		}
	}
}
