package testutil

import "testing"

func TestDatabaseTestNameProblem(t *testing.T) {
	for _, tc := range []struct {
		title string
		name  string
		file  string
		want  string
	}{
		{"follows the rule", "TestDBListSeries", "series_db_integration_test.go", ""},
		{"a subtest is judged by its test", "TestDBListSeries/as_an_editor", "series_db_integration_test.go", ""},
		{
			"another function name", "TestListSeries/TestDB", "series_db_integration_test.go",
			"TestListSeries starts PostgreSQL, so its name has to start with TestDB",
		},
		{
			"another file name", "TestDBListSeries", "series_integration_test.go",
			"TestDBListSeries starts PostgreSQL from series_integration_test.go, so that file's name has to end in _db_integration_test.go",
		},
	} {
		t.Run(tc.title, func(t *testing.T) {
			if got := databaseTestNameProblem(tc.name, tc.file); got != tc.want {
				t.Fatalf("problem = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestCallingTestFileIsTheFileOfTheTest(t *testing.T) {
	if got := callingTestFile(); got != "testname_test.go" {
		t.Fatalf("file = %q, want testname_test.go", got)
	}
}
