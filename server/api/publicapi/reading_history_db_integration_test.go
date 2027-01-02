package publicapi

import (
	"context"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// readingHistoryFixture is a reader who finished two episodes of two series
// and left a position in each, beside another reader of the tenant and one of
// another tenant who did the same with theirs.
type readingHistoryFixture struct {
	env          *publicDBEnv
	tenant       testutil.Tenant
	otherTenant  testutil.Tenant
	reader       testutil.TenantUser
	neighbour    testutil.TenantUser
	foreigner    testutil.TenantUser
	series       testutil.Series
	first        testutil.Episode
	second       testutil.Episode
	foreignTitle testutil.Episode
}

func newReadingHistoryFixture(t *testing.T) *readingHistoryFixture {
	t.Helper()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESHIST1", Title: "First series", Published: true})
	otherSeries := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESHIST2", Title: "Second series", Published: true})
	foreignSeries := env.PG.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "SERIESHIST3", Title: "Foreign series", Published: true})
	f := &readingHistoryFixture{
		env: env, tenant: tenant, otherTenant: otherTenant, series: series,
		reader:       env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERHIST1", "reader@history.example.com", "Reader"),
		neighbour:    env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERHIST2", "neighbour@history.example.com", "Neighbour"),
		foreigner:    env.PG.SeedProvenEndUser(t, otherTenant.ID, "MEMBERHIST3", "foreigner@history.example.com", "Foreigner"),
		first:        seedEpisodeWithPages(t, env, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEHIST1", Title: "First", Status: testutil.EpisodeStatusPublished}, 10),
		second:       seedEpisodeWithPages(t, env, tenant.ID, otherSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODEHIST2", Title: "Second", Status: testutil.EpisodeStatusPublished}, 10),
		foreignTitle: seedEpisodeWithPages(t, env, otherTenant.ID, foreignSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODEHIST3", Title: "Foreign", Status: testutil.EpisodeStatusPublished}, 10),
	}
	for _, reader := range []testutil.TenantUser{f.reader, f.neighbour} {
		f.read(t, tenant, reader, f.first)
		f.read(t, tenant, reader, f.second)
	}
	f.read(t, otherTenant, f.foreigner, f.foreignTitle)
	return f
}

func (f *readingHistoryFixture) ctx(t *testing.T, tenant testutil.Tenant, user testutil.TenantUser) context.Context {
	t.Helper()
	return testutil.WithBearer(context.Background(), tokenFor(t, tenant, user))
}

// read stops on a page of the episode and finishes it.
func (f *readingHistoryFixture) read(t *testing.T, tenant testutil.Tenant, user testutil.TenantUser, episode testutil.Episode) {
	t.Helper()

	client := f.env.episodeReadClient()
	if _, err := client.SaveReadingPosition(f.ctx(t, tenant, user), saveReadingPositionRequest(tenant, episode.ID.String(), 4)); err != nil {
		t.Fatalf("SaveReadingPosition %s: %v", episode.PublicID, err)
	}
	if _, err := client.MarkEpisodeAsRead(f.ctx(t, tenant, user), episodeReadRequest(tenant, episode.ID.String())); err != nil {
		t.Fatalf("MarkEpisodeAsRead %s: %v", episode.PublicID, err)
	}
}

func (f *readingHistoryFixture) remove(t *testing.T, episodeID string) error {
	t.Helper()
	_, err := f.env.episodeReadClient().DeleteMyReadingHistoryEntry(f.ctx(t, f.tenant, f.reader), &publirav1.DeleteMyReadingHistoryEntryRequest{
		Tenant: tenantContext(f.tenant), EpisodeId: episodeID,
	})
	return err
}

// history is the public IDs of the episodes ListMyEpisodeReads answers.
func (f *readingHistoryFixture) history(t *testing.T, tenant testutil.Tenant, user testutil.TenantUser) []string {
	t.Helper()

	response, err := f.env.episodeReadClient().ListMyEpisodeReads(f.ctx(t, tenant, user), episodeReadListRequest(tenant, 20, ""))
	if err != nil {
		t.Fatalf("ListMyEpisodeReads: %v", err)
	}
	ids := make([]string, 0, len(response.Reads))
	for _, read := range response.Reads {
		ids = append(ids, read.Episode.PublicId)
	}
	slices.Sort(ids)
	return ids
}

func (f *readingHistoryFixture) hasPosition(t *testing.T, tenant testutil.Tenant, user testutil.TenantUser, episode testutil.Episode) bool {
	t.Helper()

	response, err := f.env.episodeReadClient().GetMyReadingPosition(f.ctx(t, tenant, user), getReadingPositionRequest(tenant, episode.ID.String()))
	if err != nil {
		t.Fatalf("GetMyReadingPosition: %v", err)
	}
	return response.Position != nil
}

// assertOthersKeepTheirs fails when a removal reached the records of another
// reader, of this tenant or of the other one.
func (f *readingHistoryFixture) assertOthersKeepTheirs(t *testing.T) {
	t.Helper()

	if got, want := f.history(t, f.tenant, f.neighbour), []string{f.first.PublicID, f.second.PublicID}; !slices.Equal(got, want) {
		t.Errorf("the neighbour's history = %v, want %v", got, want)
	}
	if !f.hasPosition(t, f.tenant, f.neighbour, f.first) || !f.hasPosition(t, f.tenant, f.neighbour, f.second) {
		t.Error("the neighbour lost a reading position")
	}
	if got, want := f.history(t, f.otherTenant, f.foreigner), []string{f.foreignTitle.PublicID}; !slices.Equal(got, want) {
		t.Errorf("the other tenant's history = %v, want %v", got, want)
	}
	if !f.hasPosition(t, f.otherTenant, f.foreigner, f.foreignTitle) {
		t.Error("the other tenant's reader lost their reading position")
	}
}

func TestDBDeleteMyReadingHistoryEntryForgetsOneEpisode(t *testing.T) {
	t.Parallel()

	f := newReadingHistoryFixture(t)
	env := f.env
	// A next episode is what keeps the series among the ones to continue while
	// its first one is finished.
	seedEpisodeWithPages(t, env, f.tenant.ID, f.series.ID, testutil.EpisodeSeed{PublicID: "EPISODEHIST4", Title: "Next", OrderIndex: 9, Status: testutil.EpisodeStatusPublished}, 10)
	env.PG.SeedPurchase(t, f.tenant.ID, f.reader.ID, f.first.ID, 300)
	if _, err := env.PG.DB.ExecContext(context.Background(), "INSERT INTO episode_ratings (tenant_id, user_id, episode_id, score) VALUES ($1, $2, $3, 4)", f.tenant.ID, f.reader.ID, f.first.ID); err != nil {
		t.Fatalf("seed rating: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO episode_comments (id, tenant_id, public_id, episode_id, user_id, body, status)
		VALUES ($1, $2, 'COMMENTHIST1', $3, $4, 'What a night.', 'pending')
	`, uuid.Must(uuid.NewV7()), f.tenant.ID, f.first.ID, f.reader.ID); err != nil {
		t.Fatalf("seed comment: %v", err)
	}
	client := env.episodeReadClient()
	ctx := f.ctx(t, f.tenant, f.reader)

	recent := func() []string {
		response, err := client.ListMyRecentSeries(ctx, &publirav1.ListMyRecentSeriesRequest{Tenant: tenantContext(f.tenant)})
		if err != nil {
			t.Fatalf("ListMyRecentSeries: %v", err)
		}
		ids := make([]string, 0, len(response.Series))
		for _, item := range response.Series {
			ids = append(ids, item.Series.PublicId)
		}
		return ids
	}
	if got, want := recent(), []string{f.series.PublicID}; !slices.Equal(got, want) {
		t.Fatalf("recent series before the removal = %v, want %v", got, want)
	}

	// The second removal has nothing left to delete, and answers the same.
	for range 2 {
		if err := f.remove(t, f.first.ID.String()); err != nil {
			t.Fatalf("DeleteMyReadingHistoryEntry: %v", err)
		}
	}

	if got, want := f.history(t, f.tenant, f.reader), []string{f.second.PublicID}; !slices.Equal(got, want) {
		t.Errorf("history = %v, want %v", got, want)
	}
	if got := recent(); len(got) != 0 {
		t.Errorf("recent series = %v, want none", got)
	}
	progress, err := client.GetMySeriesProgress(ctx, seriesProgressRequest(f.tenant, f.series.ID.String()))
	if err != nil {
		t.Fatalf("GetMySeriesProgress: %v", err)
	}
	if progress.Progress != nil || len(progress.FinishedEpisodePublicIds) != 0 {
		t.Errorf("series progress = %v, want that of a series never opened", progress)
	}
	if f.hasPosition(t, f.tenant, f.reader, f.first) {
		t.Error("the removed episode kept its reading position")
	}
	if !f.hasPosition(t, f.tenant, f.reader, f.second) {
		t.Error("the other episode lost its reading position")
	}
	f.assertOthersKeepTheirs(t)

	for _, table := range []string{"purchases", "episode_ratings", "episode_comments"} {
		if got := env.countRows(t, "SELECT COUNT(*) FROM "+table+" WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3", f.tenant.ID, f.reader.ID, f.first.ID); got != 1 {
			t.Errorf("%s rows = %d, want the 1 the reader had", table, got)
		}
	}

	f.read(t, f.tenant, f.reader, f.first)
	if got, want := f.history(t, f.tenant, f.reader), []string{f.first.PublicID, f.second.PublicID}; !slices.Equal(got, want) {
		t.Errorf("history after reading again = %v, want %v", got, want)
	}
	if !f.hasPosition(t, f.tenant, f.reader, f.first) {
		t.Error("reading again saved no position")
	}
}

func TestDBClearMyReadingHistoryForgetsEveryEpisodeOfTheReaderAlone(t *testing.T) {
	t.Parallel()

	f := newReadingHistoryFixture(t)
	for range 2 {
		if _, err := f.env.episodeReadClient().ClearMyReadingHistory(f.ctx(t, f.tenant, f.reader), &publirav1.ClearMyReadingHistoryRequest{Tenant: tenantContext(f.tenant)}); err != nil {
			t.Fatalf("ClearMyReadingHistory: %v", err)
		}
	}

	if got := f.history(t, f.tenant, f.reader); len(got) != 0 {
		t.Errorf("history = %v, want none", got)
	}
	for _, episode := range []testutil.Episode{f.first, f.second} {
		if f.hasPosition(t, f.tenant, f.reader, episode) {
			t.Errorf("%s kept its reading position", episode.PublicID)
		}
	}
	f.assertOthersKeepTheirs(t)
}

// An episode that is not there, or is another tenant's, is answered as one
// never opened, so the answer names nothing the tenant does not show.
func TestDBDeleteMyReadingHistoryEntryAnswersAnEpisodeTheReaderNeverOpenedAlike(t *testing.T) {
	t.Parallel()

	f := newReadingHistoryFixture(t)
	for _, id := range []string{uuid.NewString(), f.foreignTitle.ID.String()} {
		if err := f.remove(t, id); err != nil {
			t.Errorf("DeleteMyReadingHistoryEntry %s: %v", id, err)
		}
	}
	if err := f.remove(t, "not-an-id"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("DeleteMyReadingHistoryEntry of a malformed ID = %v, want invalid_argument", err)
	}

	client := f.env.episodeReadClient()
	_, err := client.DeleteMyReadingHistoryEntry(context.Background(), &publirav1.DeleteMyReadingHistoryEntryRequest{Tenant: tenantContext(f.tenant), EpisodeId: f.first.ID.String()})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("DeleteMyReadingHistoryEntry without a session = %v, want unauthenticated", err)
	}
	_, err = client.ClearMyReadingHistory(context.Background(), &publirav1.ClearMyReadingHistoryRequest{Tenant: tenantContext(f.tenant)})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("ClearMyReadingHistory without a session = %v, want unauthenticated", err)
	}

	if got, want := f.history(t, f.tenant, f.reader), []string{f.first.PublicID, f.second.PublicID}; !slices.Equal(got, want) {
		t.Errorf("history = %v, want %v untouched", got, want)
	}
	f.assertOthersKeepTheirs(t)
}

// The console counts a member once for each episode they finished, so an
// episode removed and finished again is still one completion, whether or not
// the event of the first one is still inside the retention period.
func TestDBAnEpisodeRemovedAndFinishedAgainIsOneCompletion(t *testing.T) {
	t.Parallel()

	f := newReadingHistoryFixture(t)
	completions := func() int {
		return f.env.countRows(t, "SELECT COUNT(*) FROM content_events WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3 AND event_type = 'episode_complete'", f.tenant.ID, f.reader.ID, f.first.ID)
	}
	if err := f.remove(t, f.first.ID.String()); err != nil {
		t.Fatalf("DeleteMyReadingHistoryEntry: %v", err)
	}
	f.read(t, f.tenant, f.reader, f.first)
	if got := completions(); got != 1 {
		t.Fatalf("episode_complete events = %d, want 1", got)
	}

	if _, err := f.env.PG.DB.ExecContext(context.Background(), "DELETE FROM content_events WHERE tenant_id = $1", f.tenant.ID); err != nil {
		t.Fatalf("purge the events: %v", err)
	}
	if err := f.remove(t, f.first.ID.String()); err != nil {
		t.Fatalf("DeleteMyReadingHistoryEntry after the purge: %v", err)
	}
	f.read(t, f.tenant, f.reader, f.first)
	if got := completions(); got != 0 {
		t.Fatalf("episode_complete events after the purge = %d, want none filed again", got)
	}
}

// What a reader finished is kept apart from their history at the first time
// they finished it, under the id its event is filed by.
func TestDBARemovedReadIsKeptAtItsFirstFinish(t *testing.T) {
	t.Parallel()

	f := newReadingHistoryFixture(t)
	first := func(table string) (id uuid.UUID, readAt time.Time) {
		t.Helper()
		if err := f.env.PG.DB.QueryRowContext(context.Background(), "SELECT id, read_at FROM "+table+" WHERE user_id = $1 AND episode_id = $2", f.reader.ID, f.first.ID).Scan(&id, &readAt); err != nil {
			t.Fatalf("read the first episode's row of %s: %v", table, err)
		}
		return id, readAt
	}
	wantID, wantAt := first("episode_reads")

	if err := f.remove(t, f.first.ID.String()); err != nil {
		t.Fatalf("DeleteMyReadingHistoryEntry: %v", err)
	}
	f.read(t, f.tenant, f.reader, f.first)
	if _, err := f.env.episodeReadClient().ClearMyReadingHistory(f.ctx(t, f.tenant, f.reader), &publirav1.ClearMyReadingHistoryRequest{Tenant: tenantContext(f.tenant)}); err != nil {
		t.Fatalf("ClearMyReadingHistory: %v", err)
	}

	if got := f.env.countRows(t, "SELECT COUNT(*) FROM removed_episode_reads WHERE user_id = $1", f.reader.ID); got != 2 {
		t.Errorf("kept reads = %d, want one for each of the 2 episodes", got)
	}
	if id, at := first("removed_episode_reads"); id != wantID || !at.Equal(wantAt) {
		t.Errorf("kept read = %s at %s, want the first one, %s at %s", id, at, wantID, wantAt)
	}
	if got := f.env.countRows(t, "SELECT COUNT(*) FROM removed_episode_reads WHERE user_id <> $1", f.reader.ID); got != 0 {
		t.Errorf("kept reads of other readers = %d, want 0", got)
	}
}
