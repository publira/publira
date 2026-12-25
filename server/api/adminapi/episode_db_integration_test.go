package adminapi

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// createDBSeries creates one series for the tenant and returns its public ID.
func createDBSeries(
	t *testing.T,
	client publiraadminv1connect.AdminSeriesServiceClient,
	tenant adminDBTenant,
	title string,
) string {
	t.Helper()

	resp, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: tenant.tenantContext(),
		Title:  title,
	})
	if err != nil {
		t.Fatalf("CreateSeries %q: %v", title, err)
	}
	return resp.Series.PublicId
}

func TestDBCreateEpisodesAppendInOrder(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Episode Host Series")

	// order_index 0 means "append", which is resolved against the rows already
	// in the database rather than against anything the client sends.
	for index, title := range []string{"Episode One", "Episode Two", "Episode Three"} {
		resp, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:   tenant.tenantContext(),
			SeriesId: env.seriesID(t, seriesPublicID),
			Title:    title,
			Price:    int32(100 * (index + 1)),
		})
		if err != nil {
			t.Fatalf("CreateEpisode %s: %v", title, err)
		}
		if got, want := resp.Episode.OrderIndex, int32(index+1); got != want {
			t.Fatalf("%s order_index = %d, want %d", title, got, want)
		}
		if resp.Episode.Status != "draft" {
			t.Fatalf("%s status = %q, want draft", title, resp.Episode.Status)
		}
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	titles := make([]string, 0, len(listed.Episodes))
	for _, episode := range listed.Episodes {
		titles = append(titles, episode.Title)
	}
	if len(titles) != 3 || titles[0] != "Episode One" || titles[2] != "Episode Three" {
		t.Fatalf("ListEpisodes titles = %v, want the three episodes in creation order", titles)
	}
}

func TestDBCreateEpisodeConcurrentAppendsDistinctOrderIndexes(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Concurrent Host Series")

	const n = 8
	indexes := make(chan int32, n)
	errs := make(chan error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			resp, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
				Tenant:   tenant.tenantContext(),
				SeriesId: env.seriesID(t, seriesPublicID),
				Title:    fmt.Sprintf("Concurrent %d", i),
			})
			if err != nil {
				errs <- err
				return
			}
			indexes <- resp.Episode.OrderIndex
		}(i)
	}
	wg.Wait()
	close(indexes)
	close(errs)

	for err := range errs {
		t.Fatalf("CreateEpisode: %v", err)
	}

	seen := make(map[int32]struct{}, n)
	for index := range indexes {
		if _, exists := seen[index]; exists {
			t.Fatalf("duplicate order_index %d", index)
		}
		seen[index] = struct{}{}
	}
	if len(seen) != n {
		t.Fatalf("got %d distinct order_index values, want %d", len(seen), n)
	}
	for want := int32(1); want <= n; want++ {
		if _, ok := seen[want]; !ok {
			t.Fatalf("missing order_index %d in %v", want, seen)
		}
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	if len(listed.Episodes) != n {
		t.Fatalf("ListEpisodes count = %d, want %d (every create must also write episode_listings)", len(listed.Episodes), n)
	}
}

// An explicit order_index takes a free position and is refused on one
// another episode of the series holds, so no two episodes share a number.
func TestDBCreateEpisodeAtAnExplicitOrderIndex(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesID := env.seriesID(t, createDBSeries(t, client, tenant, "Explicit Position Series"))
	create := func(title string, orderIndex int32) (*publiraadminv1.CreateEpisodeResponse, error) {
		return client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:     tenant.tenantContext(),
			SeriesId:   seriesID,
			Title:      title,
			OrderIndex: orderIndex,
		})
	}

	if _, err := create("Episode One", 0); err != nil {
		t.Fatalf("CreateEpisode appended: %v", err)
	}
	_, err := create("Second Episode One", 1)
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("CreateEpisode at a taken order_index code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeAlreadyExists, err)
	}
	resp, err := create("Episode Five", 5)
	if err != nil {
		t.Fatalf("CreateEpisode at a free order_index: %v", err)
	}
	if resp.Episode.OrderIndex != 5 {
		t.Fatalf("order_index = %d, want 5", resp.Episode.OrderIndex)
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: seriesID,
	})
	if err != nil {
		t.Fatalf("ListEpisodes: %v", err)
	}
	got := make([]string, 0, len(listed.Episodes))
	for _, episode := range listed.Episodes {
		got = append(got, fmt.Sprintf("%d:%s", episode.OrderIndex, episode.Title))
	}
	if want := []string{"1:Episode One", "5:Episode Five"}; !slices.Equal(got, want) {
		t.Fatalf("ListEpisodes = %v, want %v", got, want)
	}
}

func TestDBReorderEpisodesPersistsNewOrder(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Reorder Host Series")

	created := make([]string, 0, 3)
	for _, title := range []string{"First", "Second", "Third"} {
		resp, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:   tenant.tenantContext(),
			SeriesId: env.seriesID(t, seriesPublicID),
			Title:    title,
		})
		if err != nil {
			t.Fatalf("CreateEpisode %s: %v", title, err)
		}
		created = append(created, resp.Episode.PublicId)
	}

	reversed := []string{created[2], created[1], created[0]}
	reordered, err := client.ReorderEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, seriesPublicID),
		EpisodeIds:         env.episodeIDs(t, reversed),
		ExpectedEpisodeIds: env.episodeIDs(t, created),
	})
	if err != nil {
		t.Fatalf("ReorderEpisodes: %v", err)
	}
	if got := episodePublicIDs(reordered.Episodes); !slices.Equal(got, reversed) {
		t.Fatalf("ReorderEpisodes = %v, want %v", got, reversed)
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodes after reorder: %v", err)
	}
	if got := episodePublicIDs(listed.Episodes); !slices.Equal(got, reversed) {
		t.Fatalf("reloaded order = %v, want %v", got, reversed)
	}
}

// Moving one episode writes the rows between its old place and its new one, and
// leaves the rest of the series as it was.
func TestDBReorderEpisodesWritesOnlyTheEpisodesThatMove(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesID := env.seriesID(t, createDBSeries(t, client, tenant, "Partial Reorder Host Series"))
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	created := make([]string, 0, 5)
	for _, title := range []string{"First", "Second", "Third", "Fourth", "Fifth"} {
		resp, err := client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{
			Tenant:   tenant.tenantContext(),
			SeriesId: seriesID,
			Title:    title,
		})
		if err != nil {
			t.Fatalf("CreateEpisode %s: %v", title, err)
		}
		created = append(created, env.episodeID(t, resp.Episode.PublicId))
	}

	type storedEpisode struct {
		orderIndex int
		version    string
	}
	stored := func(id string) storedEpisode {
		t.Helper()
		var row storedEpisode
		if err := env.PG.DB.QueryRowContext(context.Background(), `SELECT order_index, xmin::text FROM episodes WHERE id = $1`, id).Scan(&row.orderIndex, &row.version); err != nil {
			t.Fatalf("read episode %s: %v", id, err)
		}
		return row
	}
	before := make(map[string]storedEpisode, len(created))
	for _, id := range created {
		before[id] = stored(id)
	}

	// The fourth episode moves up to second place.
	desired := []string{created[0], created[3], created[1], created[2], created[4]}
	if _, err := client.ReorderEpisodes(ctx, &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           seriesID,
		EpisodeIds:         desired,
		ExpectedEpisodeIds: created,
	}); err != nil {
		t.Fatalf("ReorderEpisodes: %v", err)
	}

	for index, id := range desired {
		after := stored(id)
		if after.orderIndex != index+1 {
			t.Errorf("episode at place %d: order_index = %d, want %d", index+1, after.orderIndex, index+1)
		}
		moved := created[index] != id
		if written := after.version != before[id].version; written != moved {
			t.Errorf("episode at place %d: row written = %t, want %t", index+1, written, moved)
		}
	}
}

func TestDBReorderEpisodesRejectsStaleExpectedOrder(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Stale Reorder Host Series")

	created := make([]string, 0, 3)
	for _, title := range []string{"First", "Second", "Third"} {
		resp, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:   tenant.tenantContext(),
			SeriesId: env.seriesID(t, seriesPublicID),
			Title:    title,
		})
		if err != nil {
			t.Fatalf("CreateEpisode %s: %v", title, err)
		}
		created = append(created, resp.Episode.PublicId)
	}

	reversed := []string{created[2], created[1], created[0]}
	if _, err := client.ReorderEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, seriesPublicID),
		EpisodeIds:         env.episodeIDs(t, reversed),
		ExpectedEpisodeIds: env.episodeIDs(t, created),
	}); err != nil {
		t.Fatalf("first ReorderEpisodes: %v", err)
	}

	_, err := client.ReorderEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, seriesPublicID),
		EpisodeIds:         []string{env.episodeID(t, created[1]), env.episodeID(t, created[0]), env.episodeID(t, created[2])},
		ExpectedEpisodeIds: env.episodeIDs(t, created),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale ReorderEpisodes code = %v, want %v (err=%v)", connect.CodeOf(err), connect.CodeFailedPrecondition, err)
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodes after rejected reorder: %v", err)
	}
	if got := episodePublicIDs(listed.Episodes); !slices.Equal(got, reversed) {
		t.Fatalf("order after rejected reorder = %v, want %v (the first write must stand)", got, reversed)
	}
}

func TestDBReorderEpisodesConcurrentSameExpectedOneWins(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Concurrent Reorder Host Series")

	created := make([]string, 0, 3)
	for _, title := range []string{"First", "Second", "Third"} {
		resp, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:   tenant.tenantContext(),
			SeriesId: env.seriesID(t, seriesPublicID),
			Title:    title,
		})
		if err != nil {
			t.Fatalf("CreateEpisode %s: %v", title, err)
		}
		created = append(created, resp.Episode.PublicId)
	}

	candidates := [][]string{
		{created[2], created[1], created[0]},
		{created[1], created[0], created[2]},
	}
	type outcome struct {
		order []string
		err   error
	}
	outcomes := make(chan outcome, len(candidates))
	var wg sync.WaitGroup
	for _, next := range candidates {
		wg.Add(1)
		go func(next []string) {
			defer wg.Done()
			resp, err := client.ReorderEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ReorderEpisodesRequest{
				Tenant:             tenant.tenantContext(),
				SeriesId:           env.seriesID(t, seriesPublicID),
				EpisodeIds:         env.episodeIDs(t, next),
				ExpectedEpisodeIds: env.episodeIDs(t, created),
			})
			if err != nil {
				outcomes <- outcome{err: err}
				return
			}
			outcomes <- outcome{order: episodePublicIDs(resp.Episodes)}
		}(next)
	}
	wg.Wait()
	close(outcomes)

	var winner []string
	failures := 0
	for result := range outcomes {
		if result.err == nil {
			if winner != nil {
				t.Fatalf("both reorders succeeded (%v and %v)", winner, result.order)
			}
			winner = result.order
			continue
		}
		if connect.CodeOf(result.err) != connect.CodeFailedPrecondition {
			t.Fatalf("losing ReorderEpisodes code = %v, want %v (err=%v)", connect.CodeOf(result.err), connect.CodeFailedPrecondition, result.err)
		}
		failures++
	}
	if winner == nil {
		t.Fatal("both reorders failed, want exactly one to apply")
	}
	if failures != 1 {
		t.Fatalf("FailedPrecondition count = %d, want 1", failures)
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodes after concurrent reorder: %v", err)
	}
	if got := episodePublicIDs(listed.Episodes); !slices.Equal(got, winner) {
		t.Fatalf("reloaded order = %v, want the winning write %v", got, winner)
	}
}

func TestDBCreateEpisodeInAnotherTenantsSeriesReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()
	theirSeries := createDBSeries(t, client, second, "Tenant B Series")

	_, err := client.CreateEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   first.tenantContext(),
		SeriesId: env.seriesID(t, theirSeries),
		Title:    "Smuggled Episode",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("CreateEpisode across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM episodes"); count != 0 {
		t.Fatalf("episode rows = %d, want 0", count)
	}
}

func TestDBListEpisodesOfAnotherTenantsSeriesIsEmpty(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: second.tenantContext(),
		Title:  "Tenant B Series",
	})
	if err != nil {
		t.Fatalf("CreateSeries for tenant B: %v", err)
	}
	theirSeries := created.Series.Id
	if _, err := client.CreateEpisode(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   second.tenantContext(),
		SeriesId: theirSeries,
		Title:    "Tenant B Episode",
	}); err != nil {
		t.Fatalf("CreateEpisode for tenant B: %v", err)
	}

	listed, err := client.ListEpisodes(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListEpisodesRequest{
		Tenant:   first.tenantContext(),
		SeriesId: theirSeries,
	})
	if err != nil {
		t.Fatalf("ListEpisodes across tenants: %v", err)
	}
	if len(listed.Episodes) != 0 {
		t.Fatalf("tenant A sees %v, want no episodes of tenant B", episodePublicIDs(listed.Episodes))
	}
}

// A time that has already passed publishes a draft or a scheduled episode
// that has a page in the write that saves it, as the console's tenant role,
// and leaves the followers' notice to the worker. Saving another past time
// over the published episode leaves it as it is, its notice included.
func TestDBUpdateEpisodePublishScheduleWithAPastTimePublishesTheEpisode(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		status      string
		scheduledAt string
	}{
		{status: "draft"},
		{status: "scheduled", scheduledAt: "2999-01-01T00:00:00Z"},
	} {
		t.Run(tc.status, func(t *testing.T) {
			env := newAdminDBEnv(t)
			tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
			client := env.seriesClient()
			seriesPublicID := createDBSeries(t, client, tenant, "Publish Now Host Series")

			created, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
				Tenant:      tenant.tenantContext(),
				SeriesId:    env.seriesID(t, seriesPublicID),
				Title:       "Publish Now Episode",
				ScheduledAt: tc.scheduledAt,
			})
			if err != nil {
				t.Fatalf("CreateEpisode: %v", err)
			}
			if created.Episode.Status != tc.status {
				t.Fatalf("created status = %q, want %q", created.Episode.Status, tc.status)
			}
			env.PG.SeedEpisodeImage(t, tenant.Tenant.ID, uuid.MustParse(created.Episode.Id), 1)

			updated, err := client.UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
				Tenant:      tenant.tenantContext(),
				EpisodeId:   created.Episode.Id,
				ScheduledAt: "2000-01-01T00:00:00Z",
			})
			if err != nil {
				t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
			}
			if updated.Episode.Status != "published" || updated.Episode.PublishedAt == "" {
				t.Fatalf("status, published_at = %q, %q, want published and a time", updated.Episode.Status, updated.Episode.PublishedAt)
			}
			if count := env.countRows(t,
				"SELECT count(*) FROM episode_listings WHERE episode_id = $1 AND status = 'published' AND published_at IS NOT NULL AND scheduled_at = '2000-01-01T00:00:00Z'",
				created.Episode.Id,
			); count != 1 {
				t.Fatalf("published listings = %d, want 1", count)
			}
			// The scheduled publication job has nothing left to publish, so it
			// will not announce the episode a second time.
			if count := env.countRows(t,
				"SELECT count(*) FROM episode_listings WHERE status = 'scheduled' AND scheduled_at <= NOW()",
			); count != 0 {
				t.Fatalf("listings due for the scheduled publication job = %d, want 0", count)
			}

			again, err := client.UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
				Tenant:      tenant.tenantContext(),
				EpisodeId:   created.Episode.Id,
				ScheduledAt: "2001-01-01T00:00:00Z",
			})
			if err != nil {
				t.Fatalf("UpdateEpisodePublishSchedule over the published episode: %v", err)
			}
			if again.Episode.Status != "published" || again.Episode.PublishedAt != updated.Episode.PublishedAt {
				t.Fatalf("status, published_at = %q, %q, want published at %s", again.Episode.Status, again.Episode.PublishedAt, updated.Episode.PublishedAt)
			}
			if count := env.countRows(t,
				"SELECT count(*) FROM outbox_events WHERE event_type = $1 AND idempotency_key = $2",
				outbox.EventTypeEpisodePublishedNotification, outbox.EpisodePublishedIdempotencyKey(uuid.MustParse(created.Episode.Id)),
			); count != 1 {
				t.Fatalf("episode published notification events = %d, want 1", count)
			}
		})
	}
}

// A time that has already passed schedules an episode that has no pages
// rather than publishing it, so no notice tells its followers about an episode
// with nothing to read. The scheduled publication job passes over it until its
// first page is there, and then publishes it.
func TestDBUpdateEpisodePublishScheduleWithAPastTimeSchedulesAnEpisodeWithNoPages(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Publish Now Host Series")

	created, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
		Title:    "Episode Without Pages",
	})
	if err != nil {
		t.Fatalf("CreateEpisode: %v", err)
	}

	updated, err := client.UpdateEpisodePublishSchedule(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateEpisodePublishScheduleRequest{
		Tenant:      tenant.tenantContext(),
		EpisodeId:   created.Episode.Id,
		ScheduledAt: "2000-01-01T00:00:00Z",
	})
	if err != nil {
		t.Fatalf("UpdateEpisodePublishSchedule: %v", err)
	}
	if updated.Episode.Status != "scheduled" || updated.Episode.ScheduledAt != "2000-01-01T00:00:00Z" || updated.Episode.PublishedAt != "" {
		t.Fatalf("status, scheduled_at, published_at = %q, %q, %q, want scheduled at 2000-01-01T00:00:00Z and unpublished",
			updated.Episode.Status, updated.Episode.ScheduledAt, updated.Episode.PublishedAt)
	}
	env.assertEpisodeWaitsForItsFirstPage(t, tenant, created.Episode.Id)
}

// A publication time that has already passed schedules the episode it
// creates rather than publishing it: a new episode has no pages, so nothing
// is announced until the scheduled publication job publishes it once its
// first page is there.
func TestDBCreateEpisodeWithPastScheduledAtSchedulesIt(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Publish Now Host Series")

	created, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:      tenant.tenantContext(),
		SeriesId:    env.seriesID(t, seriesPublicID),
		Title:       "Episode Due Already",
		ScheduledAt: "2000-01-01T00:00:00Z",
	})
	if err != nil {
		t.Fatalf("CreateEpisode: %v", err)
	}
	if created.Episode.Status != "scheduled" || created.Episode.ScheduledAt != "2000-01-01T00:00:00Z" || created.Episode.PublishedAt != "" {
		t.Fatalf("status, scheduled_at, published_at = %q, %q, %q, want scheduled at 2000-01-01T00:00:00Z and unpublished",
			created.Episode.Status, created.Episode.ScheduledAt, created.Episode.PublishedAt)
	}
	env.assertEpisodeWaitsForItsFirstPage(t, tenant, created.Episode.Id)
}

// assertEpisodeWaitsForItsFirstPage checks that an episode whose time has
// passed is neither published nor announced while it has no pages, and that
// the scheduled publication job lists it as due once a page is added.
func (e *adminDBEnv) assertEpisodeWaitsForItsFirstPage(t *testing.T, tenant adminDBTenant, episodeID string) {
	t.Helper()

	if count := e.countRows(t,
		"SELECT count(*) FROM outbox_events WHERE event_type = $1 AND idempotency_key = $2",
		outbox.EventTypeEpisodePublishedNotification, outbox.EpisodePublishedIdempotencyKey(uuid.MustParse(episodeID)),
	); count != 0 {
		t.Fatalf("episode published notification events = %d, want 0", count)
	}
	if due := e.dueEpisodeIDs(t); slices.Contains(due, episodeID) {
		t.Fatalf("episodes due = %v, want the episode with no pages left out", due)
	}

	e.PG.SeedEpisodeImage(t, tenant.Tenant.ID, uuid.MustParse(episodeID), 1)
	if due := e.dueEpisodeIDs(t); !slices.Contains(due, episodeID) {
		t.Fatalf("episodes due = %v, want %s once it has a page", due, episodeID)
	}
}

// dueEpisodeIDs answers the episodes the scheduled publication job would
// publish on its next pass, across every tenant.
func (e *adminDBEnv) dueEpisodeIDs(t *testing.T) []string {
	t.Helper()

	rows, err := dbmodels.New(e.PG.DB).ListEpisodesReadyToPublishWithTenantInfoAcrossTenants(t.Context())
	if err != nil {
		t.Fatalf("ListEpisodesReadyToPublishWithTenantInfoAcrossTenants: %v", err)
	}
	due := make([]string, 0, len(rows))
	for _, row := range rows {
		due = append(due, row.EpisodeID.String())
	}
	return due
}

func TestDBGetEpisodeReturnsDraftAndScheduled(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "GetEpisode Host Series")

	draft, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
		Title:    "Draft Episode",
	})
	if err != nil {
		t.Fatalf("CreateEpisode draft: %v", err)
	}

	gotDraft, err := client.GetEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         tenant.tenantContext(),
		SeriesPublicId: seriesPublicID,
		PublicId:       draft.Episode.PublicId,
	})
	if err != nil {
		t.Fatalf("GetEpisode draft: %v", err)
	}
	if gotDraft.Episode.Status != "draft" {
		t.Fatalf("draft status = %q, want draft", gotDraft.Episode.Status)
	}
	if gotDraft.Episode.ScheduledAt != "" {
		t.Fatalf("draft scheduled_at = %q, want empty", gotDraft.Episode.ScheduledAt)
	}

	scheduledAt := "2030-01-01T01:00:00Z"
	scheduled, err := client.CreateEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:      tenant.tenantContext(),
		SeriesId:    env.seriesID(t, seriesPublicID),
		Title:       "Scheduled Episode",
		ScheduledAt: scheduledAt,
	})
	if err != nil {
		t.Fatalf("CreateEpisode scheduled: %v", err)
	}

	gotScheduled, err := client.GetEpisode(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         tenant.tenantContext(),
		SeriesPublicId: seriesPublicID,
		PublicId:       scheduled.Episode.PublicId,
	})
	if err != nil {
		t.Fatalf("GetEpisode scheduled: %v", err)
	}
	if gotScheduled.Episode.Status != "scheduled" {
		t.Fatalf("scheduled status = %q, want scheduled", gotScheduled.Episode.Status)
	}
	if gotScheduled.Episode.ScheduledAt != scheduledAt {
		t.Fatalf("scheduled_at = %q, want %q", gotScheduled.Episode.ScheduledAt, scheduledAt)
	}
}

func TestDBGetEpisodeTenantBoundary(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()

	theirSeries := createDBSeries(t, client, second, "Tenant B Series")
	theirs, err := client.CreateEpisode(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   second.tenantContext(),
		SeriesId: env.seriesID(t, theirSeries),
		Title:    "Tenant B Episode",
	})
	if err != nil {
		t.Fatalf("CreateEpisode for tenant B: %v", err)
	}

	_, err = client.GetEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         first.tenantContext(),
		SeriesPublicId: theirSeries,
		PublicId:       theirs.Episode.PublicId,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEpisode across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}

	mineSeries := createDBSeries(t, client, first, "Tenant A Series")
	_, err = client.GetEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         first.tenantContext(),
		SeriesPublicId: mineSeries,
		PublicId:       theirs.Episode.PublicId,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEpisode of tenant B's episode under tenant A's series code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}

	// Both series and the episode are tenant A's, so only the series the request
	// names can refuse this one.
	mine, err := client.CreateEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   first.tenantContext(),
		SeriesId: env.seriesID(t, mineSeries),
		Title:    "Tenant A Episode",
	})
	if err != nil {
		t.Fatalf("CreateEpisode for tenant A: %v", err)
	}
	otherSeries := createDBSeries(t, client, first, "Tenant A Other Series")
	_, err = client.GetEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         first.tenantContext(),
		SeriesPublicId: otherSeries,
		PublicId:       mine.Episode.PublicId,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEpisode under another series of the tenant code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	got, err := client.GetEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         first.tenantContext(),
		SeriesPublicId: mineSeries,
		PublicId:       mine.Episode.PublicId,
	})
	if err != nil {
		t.Fatalf("GetEpisode under its own series: %v", err)
	}
	if got.Episode.PublicId != mine.Episode.PublicId {
		t.Fatalf("GetEpisode under its own series public_id = %q, want %q", got.Episode.PublicId, mine.Episode.PublicId)
	}

	_, err = client.GetEpisode(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetEpisodeRequest{
		Tenant:         first.tenantContext(),
		SeriesPublicId: mineSeries,
		PublicId:       "EPISODE_MISSING",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEpisode missing code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}
