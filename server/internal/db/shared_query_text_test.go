package dbtest

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/dbmigrate"
)

// finalStatement matches the line a statement that opens with a WITH clause
// goes on from after it: the first one that starts at the margin.
var finalStatement = regexp.MustCompile(`(?m)^(SELECT|INSERT|DELETE)\b`)

// withClause answers the WITH clause a statement opens with.
func withClause(statement string) string {
	start := strings.Index(statement, "WITH ")
	end := finalStatement.FindStringIndex(statement)
	if start < 0 || end == nil {
		return ""
	}
	return statement[start:end[0]]
}

// between answers the part of a statement from the first from through the
// first to after it.
func between(from, to string) func(string) string {
	return func(statement string) string {
		start := strings.Index(statement, from)
		if start < 0 {
			return ""
		}
		length := strings.Index(statement[start:], to)
		if length < 0 {
			return ""
		}
		return statement[start : start+length+len(to)]
	}
}

// sqlc compiles every query on its own, so two queries that have to agree on a
// rule each write it out. One edited without the other would rebuild different
// rows on a replica than on the primary, or have a check count rows the
// statement it guards does not read.
func TestQueriesThatShareARuleSpellItAlike(t *testing.T) {
	statements := readQueryStatements(t)
	for _, tc := range []struct {
		name          string
		first, second string
		shared        func(statement string) string
	}{
		{"daily stats of a day", "RebuildContentDailyStats", "ReadRebuiltContentDailyStats", withClause},
		{"active readers of a day", "RebuildReaderDailyActivity", "ReadRebuiltReaderDailyActivity", withClause},
		{"page reach of a day", "RebuildEpisodePageReachStats", "ReadRebuiltEpisodePageReachStats", withClause},
		{"readers' features", "RebuildUserRecommendFeatures", "ReadRebuiltUserRecommendFeatures", withClause},
		{
			"what a leaderboard admits", "CountRankableContentDailyStats", "RebuildContentRankingSnapshot",
			between("sqlc.narg('genre_id')::uuid IS NULL", "'all') = sqlc.narg('age_rating')"),
		},
		{
			"what a snapshot's retention is", "CountExpiredContentRankingSnapshots", "DeleteExpiredContentRankingSnapshots",
			between("WITH retention", "GROUP BY held.genre_id, held.surface, held.age_rating, held.ranking_key, held.entity_type"),
		},
		{
			"which snapshots have expired", "CountExpiredContentRankingSnapshots", "DeleteExpiredContentRankingSnapshots",
			between("FROM content_ranking_snapshots s\n", "AND s.period_end < l.period_end"),
		},
		{
			"which events have expired", "CountExpiredContentEvents", "DeleteExpiredContentEvents",
			between("FROM content_events old", "AND old.occurred_at < sqlc.arg('cutoff')"),
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// The two may nest the rule to different depths.
			first := strings.Join(strings.Fields(tc.shared(statements[tc.first])), " ")
			second := strings.Join(strings.Fields(tc.shared(statements[tc.second])), " ")
			if first == "" || second == "" {
				t.Fatalf("the shared text is missing from %s or %s", tc.first, tc.second)
			}
			if first != second {
				t.Fatalf("%s and %s differ:\n%s\n\n%s", tc.first, tc.second, first, second)
			}
		})
	}
}

// readQueryStatements reads every query in db/query by its name, without the
// comments.
func readQueryStatements(t *testing.T) map[string]string {
	t.Helper()
	migrations, err := dbmigrate.RepoDir()
	if err != nil {
		t.Fatalf("find db/migrations: %v", err)
	}
	paths, err := filepath.Glob(filepath.Join(filepath.Dir(migrations), "query", "*.sql"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("list db/query: %v (%d files)", err, len(paths))
	}
	statements := map[string]string{}
	for _, path := range paths {
		source, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		text := string(source)
		starts := queryNameLine.FindAllStringSubmatchIndex(text, -1)
		for i, start := range starts {
			end := len(text)
			if i+1 < len(starts) {
				end = starts[i+1][0]
			}
			statements[text[start[2]:start[3]]] = strings.TrimLeft(lineComment.ReplaceAllString(text[start[1]:end], ""), "\n")
		}
	}
	return statements
}
