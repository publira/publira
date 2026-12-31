package publishepisodes

import (
	"bytes"
	"context"
	"log/slog"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/revalidate"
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
func TestDBPublishHoldsAnEpisodeUntilItHasAPage(t *testing.T) {
	t.Parallel()
	pg, env := newPublishTestEnv(t)
	env.removePages(t)
	var logs bytes.Buffer
	r := New(env.ticker, dbmodels.New(env.ticker), (*revalidate.Requester)(nil), slog.New(slog.NewTextHandler(&logs, nil)), 0)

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

// A page whose upload failed before any of its renditions was stored leaves
// its row behind, and readers are shown no such page, so the row alone does
// not make the episode due.
func TestDBPublishHoldsAnEpisodeWhosePageHasNoRendition(t *testing.T) {
	t.Parallel()
	pg, env := newPublishTestEnv(t)
	env.removePages(t)
	if _, err := pg.DB.ExecContext(context.Background(), `
		INSERT INTO episode_images (id, tenant_id, episode_id, display_order)
		VALUES (uuidv7(), $1, $2, 1)
	`, env.tenant.ID, env.episode.ID); err != nil {
		t.Fatalf("insert a page row with no rendition: %v", err)
	}
	r := env.runner()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.RunOnce(ctx)

	if got := listingStatus(t, pg, env.episode.ID); got != testutil.EpisodeStatusScheduled {
		t.Fatalf("listing status = %q, want %s", got, testutil.EpisodeStatusScheduled)
	}
	assertNotificationCounts(t, pg, notificationCounts{})
}

// An episode listed as due and left with no pages before the job promotes it
// is left as the console saved it, as one taken back to a draft is.
func TestDBPublishLeavesAnEpisodeWhosePagesWereRemovedAfterItWasListed(t *testing.T) {
	t.Parallel()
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
