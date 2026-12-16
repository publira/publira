package adminapi

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// pagedDBEpisode creates an episode with three pages and returns its id and
// the ids of its pages in reading order.
func pagedDBEpisode(t *testing.T, env *adminDBEnv, tenant adminDBTenant) (string, []string) {
	t.Helper()

	seriesPublicID := createDBSeries(t, env.seriesClient(), tenant, "Page Reorder Host Series")
	episodeID := env.episodeID(t, createDBEpisodeWithPages(t, env, tenant, seriesPublicID, 3))
	return episodeID, episodePageIDs(t, env, tenant, episodeID)
}

// waitForEpisodeImageLockWait returns once a statement of the server is
// waiting on a lock, so the transaction that holds it commits only after the
// reorder has started behind it.
func waitForEpisodeImageLockWait(t *testing.T, env *adminDBEnv, table string) {
	t.Helper()

	deadline := time.Now().Add(10 * time.Second)
	for env.countRows(t, "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%' || $1 || '%' AND datname = current_database()", table) == 0 {
		if time.Now().After(deadline) {
			t.Fatalf("the reorder never waited on a lock of %s", table)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Two reorders of one episode run one after the other, so the pages end in
// the order one of them asked for rather than a mix of both.
func TestDBReorderEpisodeImagesConcurrentReordersLeaveOneOrder(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	episodeID, pages := pagedDBEpisode(t, env, tenant)

	candidates := [][]string{
		{pages[2], pages[1], pages[0]},
		{pages[1], pages[0], pages[2]},
	}
	errs := make(chan error, len(candidates))
	var wg sync.WaitGroup
	for _, next := range candidates {
		wg.Go(func() {
			_, err := client.ReorderEpisodeImages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodeImagesRequest{
				Tenant:    tenant.tenantContext(),
				EpisodeId: episodeID,
				ImageIds:  next,
			})
			errs <- err
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent ReorderEpisodeImages: %v", err)
		}
	}

	listed, err := client.ListEpisodeImages(ctx, &publiraadminv1.ListEpisodeImagesRequest{
		Tenant:    tenant.tenantContext(),
		EpisodeId: episodeID,
	})
	if err != nil {
		t.Fatalf("ListEpisodeImages: %v", err)
	}
	got := imageIDs(listed.Images)
	if !slices.Equal(got, candidates[0]) && !slices.Equal(got, candidates[1]) {
		t.Fatalf("pages after both reorders = %v, want %v or %v", got, candidates[0], candidates[1])
	}
}

// A page deleted by a transaction that holds the episode is seen by a
// reorder that waited for it, which is refused for naming a page the episode
// no longer has.
func TestDBReorderEpisodeImagesWaitsForTheEpisodeLock(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := context.Background()
	episodeID, pages := pagedDBEpisode(t, env, tenant)

	holding, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the holding transaction: %v", err)
	}
	defer holding.Rollback() //nolint:errcheck
	if _, err := holding.ExecContext(ctx, "SELECT id FROM episodes WHERE id = $1 FOR UPDATE", episodeID); err != nil {
		t.Fatalf("lock the episode: %v", err)
	}

	reordered := make(chan error, 1)
	go func() {
		_, err := client.ReorderEpisodeImages(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.ReorderEpisodeImagesRequest{
			Tenant:    tenant.tenantContext(),
			EpisodeId: episodeID,
			ImageIds:  []string{pages[2], pages[1], pages[0]},
		})
		reordered <- err
	}()

	waitForEpisodeImageLockWait(t, env, "episodes")
	if _, err := holding.ExecContext(ctx, "DELETE FROM episode_images WHERE id = $1", pages[1]); err != nil {
		t.Fatalf("delete a page: %v", err)
	}
	if err := holding.Commit(); err != nil {
		t.Fatalf("commit the delete: %v", err)
	}
	if err := <-reordered; connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ReorderEpisodeImages code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeInvalidArgument, err)
	}
}

// A page deleted after the reorder listed the pages is not under the episode
// lock, so the reorder finds it gone when its update runs, and is refused
// rather than writing an order with the page missing.
func TestDBReorderEpisodeImagesRefusesAPageDeletedAfterItsListing(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := context.Background()
	episodeID, pages := pagedDBEpisode(t, env, tenant)

	deleting, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the deleting transaction: %v", err)
	}
	defer deleting.Rollback() //nolint:errcheck
	if _, err := deleting.ExecContext(ctx, "DELETE FROM episode_images WHERE id = $1", pages[1]); err != nil {
		t.Fatalf("delete a page: %v", err)
	}

	reordered := make(chan error, 1)
	go func() {
		_, err := client.ReorderEpisodeImages(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.ReorderEpisodeImagesRequest{
			Tenant:    tenant.tenantContext(),
			EpisodeId: episodeID,
			ImageIds:  []string{pages[2], pages[1], pages[0]},
		})
		reordered <- err
	}()

	waitForEpisodeImageLockWait(t, env, "episode_images")
	if err := deleting.Commit(); err != nil {
		t.Fatalf("commit the delete: %v", err)
	}
	if err := <-reordered; connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("ReorderEpisodeImages code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeFailedPrecondition, err)
	}

	listed, err := client.ListEpisodeImages(testutil.WithBearer(ctx, tenant.token()), &publiraadminv1.ListEpisodeImagesRequest{
		Tenant:    tenant.tenantContext(),
		EpisodeId: episodeID,
	})
	if err != nil {
		t.Fatalf("ListEpisodeImages: %v", err)
	}
	if got, want := imageIDs(listed.Images), []string{pages[0], pages[2]}; !slices.Equal(got, want) {
		t.Fatalf("pages after the refused reorder = %v, want %v", got, want)
	}
}

// A replacement deletes the page it replaces before its insert checks the
// episode, so it takes the episode lock first, as a reorder does; otherwise
// the two deadlock and one of them answers an internal error.
func TestDBReorderEpisodeImagesAndAConcurrentReplaceDoNotDeadlock(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	episodeID, _ := pagedDBEpisode(t, env, tenant)

	for round := range 10 {
		pages := episodePageIDs(t, env, tenant, episodeID)
		var reorderErr, replaceErr error
		var wg sync.WaitGroup
		wg.Go(func() {
			_, reorderErr = client.ReorderEpisodeImages(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodeImagesRequest{
				Tenant:    tenant.tenantContext(),
				EpisodeId: episodeID,
				ImageIds:  []string{pages[2], pages[1], pages[0]},
			})
		})
		wg.Go(func() {
			_, replaceErr = client.ReplaceEpisodeImage(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReplaceEpisodeImageRequest{
				Tenant:      tenant.tenantContext(),
				EpisodeId:   episodeID,
				ImageId:     pages[1],
				Filename:    "002.png",
				ContentType: "image/png",
				Data:        oneByOnePNG,
			})
		})
		wg.Wait()

		if replaceErr != nil {
			t.Fatalf("round %d: ReplaceEpisodeImage: %v", round, replaceErr)
		}
		// The reorder names the replaced page, so after the replacement it is
		// refused for that; it never fails for any other reason.
		switch connect.CodeOf(reorderErr) {
		case connect.CodeInvalidArgument, connect.CodeFailedPrecondition:
		default:
			if reorderErr != nil {
				t.Fatalf("round %d: ReorderEpisodeImages: %v", round, reorderErr)
			}
		}
	}
}

// A delete from an approved episode of a tenant that requires review reopens
// the review, which inserts a round checked against the episode, so it takes
// the episode lock before it deletes the page, as a reorder does; otherwise
// the two deadlock and one of them answers an internal error.
func TestDBReorderEpisodeImagesAndAConcurrentDeleteThatReopensTheReviewDoNotDeadlock(t *testing.T) {
	t.Parallel()

	const rounds = 5
	env := newAdminDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "REVORD")
	env.setEpisodeReviewRequired(t, f.admin, true)
	for page := range rounds + 2 {
		env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, uuid.MustParse(f.episodeID), int32(page+1))
	}
	env.approveScheduledEpisode(t, f)
	client := env.seriesClient()

	for round := range rounds {
		if round > 0 {
			if _, err := client.ApproveEpisode(testutil.WithBearer(context.Background(), f.admin.token()), &publiraadminv1.ApproveEpisodeRequest{
				Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
			}); err != nil {
				t.Fatalf("round %d: ApproveEpisode: %v", round, err)
			}
		}
		pages := episodePageIDs(t, env, f.editor, f.episodeID)
		reversed := slices.Clone(pages)
		slices.Reverse(reversed)
		var reorderErr, deleteErr error
		var wg sync.WaitGroup
		wg.Go(func() {
			_, reorderErr = client.ReorderEpisodeImages(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.ReorderEpisodeImagesRequest{
				Tenant:    f.editor.tenantContext(),
				EpisodeId: f.episodeID,
				ImageIds:  reversed,
			})
		})
		wg.Go(func() {
			_, deleteErr = client.DeleteEpisodeImage(testutil.WithBearer(context.Background(), f.editor.token()), &publiraadminv1.DeleteEpisodeImageRequest{
				Tenant:    f.editor.tenantContext(),
				EpisodeId: f.episodeID,
				ImageId:   pages[1],
			})
		})
		wg.Wait()

		if deleteErr != nil {
			t.Fatalf("round %d: DeleteEpisodeImage: %v", round, deleteErr)
		}
		// The reorder names the deleted page, so after the delete it is
		// refused for that; it never fails for any other reason.
		switch connect.CodeOf(reorderErr) {
		case connect.CodeInvalidArgument, connect.CodeFailedPrecondition:
		default:
			if reorderErr != nil {
				t.Fatalf("round %d: ReorderEpisodeImages: %v", round, reorderErr)
			}
		}
	}
}
