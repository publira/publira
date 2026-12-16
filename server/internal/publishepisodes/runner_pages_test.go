package publishepisodes

import (
	"bytes"
	"context"
	"log/slog"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// removePages deletes every page of the environment's episode.
func (env publishTestEnv) removePages(t *testing.T) {
	t.Helper()
	if _, err := env.pg.DB.ExecContext(context.Background(),
		`DELETE FROM episode_images WHERE tenant_id = $1 AND episode_id = $2`, env.tenant.ID, env.episode.ID); err != nil {
		t.Fatalf("delete the episode's pages: %v", err)
	}
}

// An episode with no pages is not due however long ago its time passed, so no
// follower is told about an episode with nothing to read: it is neither
// published nor reported as a failure, and is published on the first run
// after its first page is there.
func TestPublishHoldsAnEpisodeUntilItHasAPage(t *testing.T) {
	pg, env := newPublishTestEnv(t)
	env.removePages(t)
	var logs bytes.Buffer
	r := New(pg.DB, dbmodels.New(pg.DB), nil, slog.New(slog.NewTextHandler(&logs, nil)), 0)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusScheduled)
	}
	assertNotificationCounts(t, pg, notificationCounts{})
	if bytes.Contains(logs.Bytes(), []byte("level=ERROR")) || bytes.Contains(logs.Bytes(), []byte("level=WARN")) {
		t.Fatalf("an episode waiting for its pages was logged as a failure: %s", logs.String())
	}

	pg.SeedEpisodeImage(t, env.tenant.ID, env.episode.ID, 1)
	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusPublished {
		t.Fatalf("listing status after its first page = %q, want %s", got, testutil.EpisodeStatusPublished)
	}
}

// An episode listed as due and left with no pages before the job promotes it
// is left as the console saved it, as one taken back to a draft is.
func TestPublishLeavesAnEpisodeWhosePagesWereRemovedAfterItWasListed(t *testing.T) {
	pg, env := newPublishTestEnv(t)
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	rows, err := r.queries.ListEpisodesReadyToPublishWithTenantInfoAcrossTenants(ctx)
	if err != nil {
		t.Fatalf("list due episodes: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("due episodes = %d, want the one with a page", len(rows))
	}
	env.removePages(t)

	r.publishEpisodeWithRetry(ctx, rows[0])

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusScheduled)
	}
	assertNotificationCounts(t, pg, notificationCounts{})
}
