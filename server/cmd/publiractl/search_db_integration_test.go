package main

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/testutil"
)

func searchCommand(t *testing.T, stdin string, args ...string) (int, string, string) {
	t.Helper()
	var stdout, stderr bytes.Buffer
	code := runGroup(t.Context(), &searchGroup, args, pipedConsole(stdin, &stderr), &stdout)
	return code, stdout.String(), stderr.String()
}

func mustSearchCommand(t *testing.T, stdin string, args ...string) string {
	t.Helper()
	code, stdout, stderr := searchCommand(t, stdin, args...)
	if code != 0 {
		t.Fatalf("search %s: exit code = %d\n%s", strings.Join(args, " "), code, stderr)
	}
	return stdout
}

// storedSearchPassword answers the saved password as it is stored, sealed.
func storedSearchPassword(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var encrypted string
	if err := pg.DB.QueryRowContext(context.Background(), "SELECT COALESCE(password_encrypted, '') FROM platform_search_config").Scan(&encrypted); err != nil {
		t.Fatalf("read platform_search_config: %v", err)
	}
	return encrypted
}

// An engine the command does not know is refused before anything is written,
// and the refusal names every engine it does know.
func TestSearchSetRefusesAnUnknownEngine(t *testing.T) {
	code, _, stderr := searchCommand(t, "", "set", "--engine", "solr")
	if code != 1 {
		t.Fatalf("exit code = %d, want 1; stderr:\n%s", code, stderr)
	}
	if !strings.Contains(stderr, "--engine") || !strings.Contains(stderr, "sql, opensearch, elasticsearch") {
		t.Fatalf("stderr = %q, want the flag and every engine named", stderr)
	}
}

// The SQL engine keeps no index, so there is nothing to build and the command
// says so rather than connecting anywhere.
func TestDBSearchReindexRefusesTheSQLEngine(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", pg.ContentStatsURL)

	code, _, stderr := searchCommand(t, "", "reindex")
	if code != 1 {
		t.Fatalf("exit code = %d, want 1; stderr:\n%s", code, stderr)
	}
	if !strings.Contains(stderr, "runs on sql") {
		t.Fatalf("stderr = %q, want the sql engine named", stderr)
	}
}

// An install on sql has a working search whether it saved that engine or never
// saved one, so the test names the engine and succeeds either way.
func TestDBSearchTestNamesTheSQLEngine(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)

	check := func(engine string) {
		t.Helper()
		stdout := mustSearchCommand(t, "", "test")
		for _, want := range []string{engine, "Checked:", "read from the database", "Not applicable:", "external engine"} {
			if !strings.Contains(stdout, want) {
				t.Fatalf("test = %q, want it to contain %q", stdout, want)
			}
		}
	}
	check("sql, the default, as no search engine is saved")
	mustSearchCommand(t, "", "set", "--engine", "sql")
	check("sql, as saved")
}

// An engine that does not answer fails the test, which names the reason
// rather than the engine the search still answers from.
func TestDBSearchTestFailsOnAnEngineThatDoesNotAnswer(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)

	mustSearchCommand(t, "", "set", "--engine", "opensearch", "--url", "http://"+testutil.UnreachableAddr(t))
	code, stdout, stderr := searchCommand(t, "", "test")
	if code != 1 || !strings.Contains(stderr, platformsearch.ReasonUnreachable) {
		t.Fatalf("exit code = %d, stderr = %q; want 1 and %s", code, stderr, platformsearch.ReasonUnreachable)
	}
	if strings.Contains(stdout, "sql") {
		t.Fatalf("stdout = %q, want the sql engine left out", stdout)
	}
}

func TestDBSearchSetSavesTheEngineAndReindexMovesTheSearchOntoIt(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	search := testutil.StartOpenSearch(t)
	alias := "catalog-publiractl-" + uuid.NewString()
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", pg.ContentStatsURL)
	t.Cleanup(func() {
		req, err := http.NewRequest(http.MethodDelete, search.URL+"/"+alias+"-*", nil)
		if err == nil {
			if resp, err := http.DefaultClient.Do(req); err == nil {
				_ = resp.Body.Close()
			}
		}
	})

	tenant := pg.SeedTenant(t, "SEARCHCTL001", "search-ctl.example.com", "Search Tenant")
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SEARCHCTL002", Title: "Seed Garden", Published: true})
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SEARCHCTL003", Title: "Seed Draft"})

	if got := mustSearchCommand(t, "", "show"); got != "No search engine is saved; the catalog search runs on sql\n" {
		t.Fatalf("show before a save = %q", got)
	}
	saved := mustSearchCommand(t, "", "set", "--engine", "opensearch", "--url", search.URL, "--index", alias)
	if !strings.HasPrefix(saved, "Saved the search engine opensearch, revision 1. The worker builds the index "+alias) {
		t.Fatalf("set = %q, want the build announced", saved)
	}
	show := mustSearchCommand(t, "", "show")
	for _, want := range []string{"Searching on:", "sql (revision 0)", "due; the worker builds the index of revision 1"} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = %q, want it to contain %q", show, want)
		}
	}

	test := mustSearchCommand(t, "", "test")
	for _, want := range []string{"OpenSearch", "Plugins:", "analysis-nori"} {
		if !strings.Contains(test, want) {
			t.Fatalf("test = %q, want it to contain %q", test, want)
		}
	}

	stdout := mustSearchCommand(t, "", "reindex")
	if !strings.HasPrefix(stdout, "Rebuilt the catalog indices behind "+alias+"; their aliases now name "+alias+"-") || !strings.HasSuffix(stdout, "The search answers from it.\n") {
		t.Fatalf("reindex stdout = %q, want the index the alias names and the search on it", stdout)
	}
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(show, "none due") || !strings.Contains(show, "opensearch at "+search.URL) {
		t.Fatalf("show after the reindex = %q, want the search on opensearch", show)
	}

	stdout = mustSearchCommand(t, "", "reindex", "--tenant", "search-ctl.example.com")
	if want := "Rewrote the catalog documents of tenant SEARCHCTL001: 1 written, 1 deleted.\n"; stdout != want {
		t.Fatalf("reindex --tenant stdout = %q, want %q", stdout, want)
	}

	if got := mustSearchCommand(t, "", "set", "--engine", "sql"); got != "Saved the search engine sql, revision 2. The search answers from it.\n" {
		t.Fatalf("set sql = %q", got)
	}
}

// A password is never taken on the command line, is stored encrypted, and is
// refused without the username it belongs to.
func TestDBSearchSetStoresThePasswordEncrypted(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	settings := []string{"set", "--engine", "opensearch", "--url", "https://search.example.com"}

	code, _, stderr := searchCommand(t, "secret\n", append(settings, "--password-stdin")...)
	if code != 1 || !strings.Contains(stderr, "--username") {
		t.Fatalf("set with a password and no username: exit code = %d, stderr = %q, want --username refused", code, stderr)
	}

	mustSearchCommand(t, testSecretValue+"\n", append(settings, "--username", "publira", "--password-stdin")...)
	encrypted := storedSearchPassword(t, pg)
	if encrypted == "" || strings.Contains(encrypted, testSecretValue) {
		t.Fatalf("password_encrypted = %q, want it sealed", encrypted)
	}
	show := mustSearchCommand(t, "", "show")
	if strings.Contains(show, testSecretValue) || !strings.Contains(show, "Password:") || !strings.Contains(show, "saved") {
		t.Fatalf("show = %q, want the password reported as saved and never printed", show)
	}

	// The saved password is kept only for the URL it was saved for, so
	// another URL needs it given again.
	code, _, stderr = searchCommand(t, "", "set", "--engine", "opensearch", "--url", "https://search.elsewhere.example", "--username", "publira")
	if code != 1 || !strings.Contains(stderr, "the saved password belongs to another URL; give the password as well") {
		t.Fatalf("set of another URL with no password: exit code = %d, stderr = %q, want the password refused", code, stderr)
	}
	var url string
	if err := pg.DB.QueryRowContext(context.Background(), "SELECT url FROM platform_search_config").Scan(&url); err != nil {
		t.Fatalf("read platform_search_config: %v", err)
	}
	if url != "https://search.example.com" {
		t.Fatalf("saved url = %q, want the stored one left alone", url)
	}
}

// Elasticsearch is saved, tested, and rebuilt the way OpenSearch is, and the
// test names the product that answered.
func TestDBSearchReindexBuildsTheIndexOnElasticsearch(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	search := testutil.StartElasticsearch(t)
	alias := "catalog-publiractl-" + uuid.NewString()
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", pg.ContentStatsURL)
	t.Cleanup(func() {
		req, err := http.NewRequest(http.MethodDelete, search.URL+"/"+alias+"-*", nil)
		if err == nil {
			if resp, err := http.DefaultClient.Do(req); err == nil {
				_ = resp.Body.Close()
			}
		}
	})
	tenant := pg.SeedTenant(t, "SEARCHCTL101", "search-es.example.com", "Search Tenant")
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SEARCHCTL102", Title: "Seed Garden", Published: true})

	mustSearchCommand(t, "", "set", "--engine", "elasticsearch", "--url", search.URL, "--index", alias)
	if test := mustSearchCommand(t, "", "test"); !strings.Contains(test, "Elasticsearch") {
		t.Fatalf("test = %q, want Elasticsearch named", test)
	}
	stdout := mustSearchCommand(t, "", "reindex")
	if !strings.HasPrefix(stdout, "Rebuilt the catalog indices behind "+alias+"; their aliases now name "+alias+"-") {
		t.Fatalf("reindex stdout = %q", stdout)
	}
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(show, "elasticsearch at "+search.URL) || !strings.Contains(show, "none due") {
		t.Fatalf("show after the reindex = %q, want the search on elasticsearch", show)
	}

	// The same node saved as OpenSearch fails its test, naming the product.
	mustSearchCommand(t, "", "set", "--engine", "opensearch", "--url", search.URL, "--index", alias)
	code, stdout, stderr := searchCommand(t, "", "test")
	if code != 1 || !strings.Contains(stdout, "Elasticsearch") || !strings.Contains(stderr, "SEARCH_TEST_WRONG_PRODUCT") {
		t.Fatalf("test of opensearch on Elasticsearch: exit code = %d, stdout = %q, stderr = %q", code, stdout, stderr)
	}
}

// A definition built on analysis-nori is saved from a file and rebuilt into a
// new index behind the alias the search answers from, which keeps answering
// from the index it has until the rebuild has moved the alias.
func TestDBSearchSetSavesAnAnalysisFileAndReindexBuildsIt(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	search := testutil.StartOpenSearch(t)
	alias := "catalog-publiractl-" + uuid.NewString()
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", pg.ContentStatsURL)
	t.Cleanup(func() {
		req, err := http.NewRequest(http.MethodDelete, search.URL+"/"+alias+"-*", nil)
		if err == nil {
			if resp, err := http.DefaultClient.Do(req); err == nil {
				_ = resp.Body.Close()
			}
		}
	})
	mustSearchCommand(t, "", "set", "--engine", "opensearch", "--url", search.URL, "--index", alias)
	mustSearchCommand(t, "", "reindex")

	dir := t.TempDir()
	write := func(name, content string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	korean := write("korean.json", `{
  "analyzer": {
    "written_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]},
    "alternate_form": {"type": "custom", "tokenizer": "nori_tokenizer", "filter": ["nori_part_of_speech", "lowercase"]}
  },
  "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}
}`)
	settings := []string{"set", "--engine", "opensearch", "--url", search.URL, "--index", alias}

	code, _, stderr := searchCommand(t, "", append(settings, "--analysis-file", korean, "--default-analysis")...)
	if code != 1 || !strings.Contains(stderr, "cannot both be given") {
		t.Fatalf("set with both analysis flags: exit code = %d, stderr = %q", code, stderr)
	}
	absent := filepath.Join(t.TempDir(), "absent.json")
	code, _, stderr = searchCommand(t, "", append(settings, "--analysis-file", absent)...)
	if code != 1 || !strings.Contains(stderr, "--analysis-file") || !strings.Contains(stderr, absent) {
		t.Fatalf("set with no such file: exit code = %d, stderr = %q, want 1 naming --analysis-file and the file", code, stderr)
	}
	missing := write("missing.json", `{"analyzer": {"written_form": {"type": "standard"}}}`)
	code, _, stderr = searchCommand(t, "", append(settings, "--analysis-file", missing)...)
	if code != 1 || !strings.Contains(stderr, "--analysis-file") || !strings.Contains(stderr, "alternate_form") {
		t.Fatalf("set with a role missing: exit code = %d, stderr = %q, want --analysis-file and the role named", code, stderr)
	}
	refused := write("refused.json", `{"analyzer": {"written_form": {"type": "custom", "tokenizer": "no_such_tokenizer"}, "alternate_form": {"type": "standard"}}, "normalizer": {"exact_match": {"type": "custom"}}}`)
	code, _, stderr = searchCommand(t, "", append(settings, "--analysis-file", refused)...)
	if code != 1 || !strings.Contains(stderr, "no_such_tokenizer") {
		t.Fatalf("set with a refused analysis: exit code = %d, stderr = %q, want the engine's reason", code, stderr)
	}

	saved := mustSearchCommand(t, "", append(settings, "--analysis-file", korean)...)
	if !strings.Contains(saved, "revision 2.") || !strings.Contains(saved, "The worker builds the index") {
		t.Fatalf("set with the Korean analysis = %q, want a build due", saved)
	}
	show := mustSearchCommand(t, "", "show")
	for _, want := range []string{"Analysis:\tsaved", "default analysis (revision 1)", "due; the worker builds the index of revision 2"} {
		if !strings.Contains(strings.Join(strings.Fields(show), " "), strings.Join(strings.Fields(want), " ")) {
			t.Fatalf("show = %q, want it to contain %q", show, want)
		}
	}
	mustSearchCommand(t, "", "reindex")
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(show, "saved analysis (revision 2)") || !strings.Contains(show, "none due") {
		t.Fatalf("show after the reindex = %q, want the search on the saved analysis", show)
	}

	if saved := mustSearchCommand(t, "", append(settings, "--default-analysis")...); !strings.Contains(saved, "revision 3.") {
		t.Fatalf("set --default-analysis = %q, want revision 3", saved)
	}
}

// A language's own definition is saved from a file given with its locale,
// show names the languages that have one, and the shared analysis takes the
// language back.
func TestDBSearchSetSavesALanguagesAnalysisFile(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	search := testutil.StartOpenSearch(t)
	alias := "catalog-publiractl-" + uuid.NewString()
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", pg.ContentStatsURL)
	t.Cleanup(func() {
		req, err := http.NewRequest(http.MethodDelete, search.URL+"/"+alias+"-*", nil)
		if err == nil {
			if resp, err := http.DefaultClient.Do(req); err == nil {
				_ = resp.Body.Close()
			}
		}
	})
	settings := []string{"set", "--engine", "opensearch", "--url", search.URL, "--index", alias}
	mustSearchCommand(t, "", settings...)
	mustSearchCommand(t, "", "reindex")
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(show, "Own analysis:") || !strings.Contains(show, "none") {
		t.Fatalf("show = %q, want no language with an analysis of its own", show)
	}

	dir := t.TempDir()
	write := func(name, content string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	english := write("english.json", `{"analyzer": {"written_form": {"type": "standard"}, "alternate_form": {"type": "standard"}}, "normalizer": {"exact_match": {"type": "custom", "filter": ["lowercase"]}}}`)
	refused := write("refused.json", `{"analyzer": {"written_form": {"type": "custom", "tokenizer": "no_such_tokenizer"}, "alternate_form": {"type": "standard"}}, "normalizer": {"exact_match": {"type": "custom"}}}`)

	code, _, stderr := searchCommand(t, "", append(settings, "--locale-analysis-file", english)...)
	if code != 1 || !strings.Contains(stderr, "LOCALE=FILE") {
		t.Fatalf("set with no locale: exit code = %d, stderr = %q, want the form of the flag named", code, stderr)
	}
	code, _, stderr = searchCommand(t, "", append(settings, "--locale-analysis-file", "en="+english, "--locale-analysis-file", "ko="+refused)...)
	if code != 1 || !strings.Contains(stderr, "--locale-analysis-file") || !strings.Contains(stderr, "ko: ") || !strings.Contains(stderr, "no_such_tokenizer") {
		t.Fatalf("set with a refused definition: exit code = %d, stderr = %q, want the flag, ko, and the engine's reason", code, stderr)
	}
	code, _, stderr = searchCommand(t, "", append(settings, "--shared-analysis-for", "fr")...)
	if code != 1 || !strings.Contains(stderr, "--shared-analysis-for") || !strings.Contains(stderr, `"fr"`) {
		t.Fatalf("set for a language with no index: exit code = %d, stderr = %q, want the flag and the language named", code, stderr)
	}

	if saved := mustSearchCommand(t, "", append(settings, "--locale-analysis-file", "en="+english)...); !strings.Contains(saved, "revision 2.") || !strings.Contains(saved, "The worker builds the index") {
		t.Fatalf("set with en's analysis = %q, want a build due", saved)
	}
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(strings.Join(strings.Fields(show), " "), "Own analysis: en") {
		t.Fatalf("show = %q, want en named", show)
	}
	if saved := mustSearchCommand(t, "", append(settings, "--shared-analysis-for", "en")...); !strings.Contains(saved, "revision 3.") {
		t.Fatalf("set --shared-analysis-for en = %q, want revision 3", saved)
	}
	if show := mustSearchCommand(t, "", "show"); !strings.Contains(strings.Join(strings.Fields(show), " "), "Own analysis: none") {
		t.Fatalf("show = %q, want no language named", show)
	}
}

// The saved password stays with the username it was saved for when that
// username is given again with no password, and goes when the username does.
func TestDBSearchSetKeepsThePasswordOnlyWithItsUsername(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	settings := []string{"set", "--engine", "opensearch", "--url", "https://search.example.com"}
	mustSearchCommand(t, testSecretValue, append(settings, "--username", "publira", "--password-stdin")...)
	saved := storedSearchPassword(t, pg)
	if saved == "" {
		t.Fatal("the password was not saved")
	}

	// The index changes, so this save writes the row rather than leaving it.
	mustSearchCommand(t, "", append(settings, "--username", "publira", "--index", "catalog")...)
	if got := countPlatformRows(t, pg, `SELECT revision FROM platform_search_config`); got != 2 {
		t.Fatalf("revision = %d after a changed index, want 2", got)
	}
	if got := storedSearchPassword(t, pg); got != saved {
		t.Fatal("a set that gave the username and no password replaced the saved password")
	}

	mustSearchCommand(t, "", append(settings, "--username", "")...)
	if got := storedSearchPassword(t, pg); got != "" {
		t.Fatal(`a set with --username "" kept the saved password`)
	}
}

// A set changes only what its flags name: the URL and the username with its
// password stay as saved. An empty flag clears its setting.
func TestDBSearchSetKeepsWhatItsFlagsLeaveOut(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	mustSearchCommand(t, testSecretValue, "set", "--engine", "opensearch", "--url", "https://search.example.com", "--username", "publira", "--password-stdin")

	mustSearchCommand(t, "", "set", "--index", "catalog")
	show := mustSearchCommand(t, "", "show")
	for label, want := range map[string]string{
		"Engine":   "opensearch",
		"URL":      "https://search.example.com",
		"Index":    "catalog",
		"Username": "publira",
		"Password": "saved",
		"Revision": "2",
	} {
		if got := showValue(show, label); got != want {
			t.Fatalf("%s = %q after set --index, want %q\n%s", label, got, want, show)
		}
	}

	mustSearchCommand(t, "", "set", "--username", "", "--index", "")
	show = mustSearchCommand(t, "", "show")
	for label, want := range map[string]string{
		"Index":    "publira-catalog",
		"Username": "none",
		"Password": "not saved",
	} {
		if got := showValue(show, label); got != want {
			t.Fatalf("%s = %q after the empty flags, want %q\n%s", label, got, want, show)
		}
	}

	// The SQL engine has no use for the saved URL, so naming it keeps none.
	mustSearchCommand(t, "", "set", "--engine", "sql")
	if got := showValue(mustSearchCommand(t, "", "show"), "Engine"); got != "sql" {
		t.Fatalf("Engine = %q, want sql", got)
	}
}

// A set refuses to save over settings another session saved after it read
// them, and leaves that session's save as it was.
func TestDBSearchSetRefusesSettingsChangedSinceItReadThem(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	mustSearchCommand(t, "", "set", "--engine", "opensearch", "--url", "https://search.example.com")

	code, stderr := runDuringAConcurrentSave(t, pg, "platform_search_config", func() (int, string, string) {
		return searchCommand(t, "", "set", "--index", "catalog")
	})
	if code != 1 || !strings.Contains(stderr, platformsearch.ErrConflict.Error()) {
		t.Fatalf("exit code = %d, stderr = %q; want the save refused as a conflict", code, stderr)
	}
	show := mustSearchCommand(t, "", "show")
	if got := showValue(show, "Index"); got != "publira-catalog" {
		t.Fatalf("Index = %q, want the refused save to have written nothing\n%s", got, show)
	}
	if got := showValue(show, "Revision"); got != "2" {
		t.Fatalf("Revision = %q, want the concurrent save's 2\n%s", got, show)
	}
}
