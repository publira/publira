package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// jobDBURLChains names, for every job subcommand, the function that resolves
// its connection and the variables that function reads before PUBLIRA_DB_URL.
var jobDBURLChains = []struct {
	jobs    []string
	resolve func() (string, error)
	chain   []string
}{
	{
		jobs:    []string{"project-episode-reads"},
		resolve: resolveEpisodeReadProjectionDBURL,
		chain: []string{
			"PUBLIRA_EPISODE_READ_PROJECTION_DB_URL",
			"PUBLIRA_CONTENT_EVENTS_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs: []string{
			"aggregate-content-stats",
			"close-royalty-statements",
			"sync-google-play-voided-purchases",
			"build-search-index",
			"reconcile-payments",
			"build-data-exports",
			"purge-data-exports",
			"purge-webhook-deliveries",
			"purge-notification-email-deliveries",
			"purge-outbox-events",
			"erase-tenants",
		},
		resolve: resolveContentStatsDBURL,
		chain:   []string{"PUBLIRA_CONTENT_STATS_DB_URL"},
	},
	{
		jobs:    []string{"aggregate-rankings", "purge-ranking-snapshots"},
		resolve: resolveRankingDBURL,
		chain: []string{
			"PUBLIRA_CONTENT_RANKING_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs:    []string{"purge-content-events"},
		resolve: resolveContentEventsDBURL,
		chain: []string{
			"PUBLIRA_CONTENT_EVENTS_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs:    []string{"purge-mfa-challenges"},
		resolve: resolveMfaChallengeDBURL,
		chain: []string{
			"PUBLIRA_MFA_CHALLENGE_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs:    []string{"purge-withdrawn-comments"},
		resolve: resolveCommentPurgeDBURL,
		chain: []string{
			"PUBLIRA_COMMENT_PURGE_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs:    []string{"purge-orphan-images"},
		resolve: resolveOrphanImagesDBURL,
		chain: []string{
			"PUBLIRA_ORPHAN_IMAGES_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
	{
		jobs:    []string{"build-recommend-features"},
		resolve: resolveRecommendFeaturesDBURL,
		chain: []string{
			"PUBLIRA_RECOMMEND_FEATURES_DB_URL",
			"PUBLIRA_CONTENT_STATS_DB_URL",
		},
	},
}

// Each job resolves its own variables in order, then PUBLIRA_DB_URL, and with
// all of them unset connects to localhost:5432 as publira_content_stats rather
// than as the database's owner. PUBLIRA_WORKER_DB_URL is set throughout every
// case and must never be picked up: it names publira_outbox, the role that owns
// River's schema, so a job has to fall through it rather than adopt it.
func TestEveryDBURLChainResolvesItsOwnVariablesInOrder(t *testing.T) {
	for _, tc := range jobDBURLChains {
		chain := slices.Concat(tc.chain, []string{"PUBLIRA_DB_URL"})
		for _, job := range tc.jobs {
			t.Run(job, func(t *testing.T) {
				t.Setenv("PUBLIRA_WORKER_DB_URL", "worker-url")
				for _, name := range chain {
					t.Setenv(name, "  "+name+"-value  ")
				}
				// Emptying one variable at a time walks the chain, so a link read
				// out of order fails on the step that skipped it.
				for _, name := range chain {
					if got, want := mustResolve(t, tc.resolve), name+"-value"; got != want {
						t.Fatalf("URL = %q, want %q", got, want)
					}
					t.Setenv(name, "")
				}
				const want = "postgres://publira_content_stats:contentstatspass@localhost:5432/publira?sslmode=disable"
				if got := mustResolve(t, tc.resolve); got != want {
					t.Fatalf("URL with the whole chain unset = %q, want %q", got, want)
				}
			})
		}
	}
}

func mustResolve(t *testing.T, resolve func() (string, error)) string {
	t.Helper()
	url, err := resolve()
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	return url
}

// A link of a chain is taken from its file as readily as from its variable,
// and a link given both ways stops the chain rather than falling through it to
// a connection the operator did not name.
func TestADBURLChainLinkReadsItsFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "content-stats-db-url")
	if err := os.WriteFile(path, []byte("content-stats-url\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PUBLIRA_RECOMMEND_FEATURES_DB_URL", "")
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", "")
	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL_FILE", path)
	t.Setenv("PUBLIRA_DB_URL", "owner-url")
	if got := mustResolve(t, resolveRecommendFeaturesDBURL); got != "content-stats-url" {
		t.Fatalf("URL = %q, want content-stats-url", got)
	}

	t.Setenv("PUBLIRA_CONTENT_STATS_DB_URL", "content-stats-variable")
	if url, err := resolveRecommendFeaturesDBURL(); err == nil {
		t.Fatalf("URL = %q with PUBLIRA_CONTENT_STATS_DB_URL and its file both set, want an error", url)
	}
}

// A job added to the group without a row above would go untested, so the rows
// have to name every subcommand, and only those.
func TestEveryJobHasADBURLChain(t *testing.T) {
	var tested []string
	for _, tc := range jobDBURLChains {
		tested = append(tested, tc.jobs...)
	}
	var jobs []string
	for _, c := range jobGroup.commands {
		jobs = append(jobs, c.name)
	}
	slices.Sort(tested)
	slices.Sort(jobs)
	if !slices.Equal(tested, jobs) {
		t.Fatalf("jobs with a chain = %v, want every job subcommand %v", tested, jobs)
	}
}
