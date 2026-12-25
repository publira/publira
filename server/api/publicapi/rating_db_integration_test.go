package publicapi

import (
	"context"
	"database/sql"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/platformpolicy"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func rateEpisodeRequest(tenant testutil.Tenant, episodeID string, presses int32) *publirav1.RateEpisodeRequest {
	return &publirav1.RateEpisodeRequest{
		Tenant:    tenantContext(tenant),
		EpisodeId: episodeID,
		Presses:   presses,
	}
}

func myEpisodeRatingRequest(tenant testutil.Tenant, episodeID string) *publirav1.GetMyEpisodeRatingRequest {
	return &publirav1.GetMyEpisodeRatingRequest{
		Tenant:    tenantContext(tenant),
		EpisodeId: episodeID,
	}
}

// setEpisodeRatingMode writes the tenant's press mode, the way the console will.
func (e *publicDBEnv) setEpisodeRatingMode(t *testing.T, tenantID uuid.UUID, mode string) {
	t.Helper()
	if _, err := e.PG.DB.ExecContext(context.Background(), `
		INSERT INTO tenant_config (tenant_id, episode_rating_mode) VALUES ($1, $2)
		ON CONFLICT (tenant_id) DO UPDATE SET episode_rating_mode = EXCLUDED.episode_rating_mode
	`, tenantID, mode); err != nil {
		t.Fatalf("set the episode rating mode: %v", err)
	}
}

// In the mode a tenant gets by default, one press is the whole rating: it
// stores 5, and pressing again adds nothing.
func TestDBRateEpisodeStoresTheWholeRatingInSingleMode(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEA", "rate-a.example.com", "Rate A")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEA", "member-rate-a@example.com", "Member A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEA", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEA", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	client := env.ratingClient()
	token := tokenFor(t, tenant, member)

	first, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1))
	if err != nil {
		t.Fatalf("first RateEpisode: %v", err)
	}
	if first.Score != 5 || first.RatingCount != 1 {
		t.Fatalf("first RateEpisode = %+v, want score 5 and one reader", first)
	}
	if first.Mode != publirav1.EpisodeRatingMode_EPISODE_RATING_MODE_SINGLE {
		t.Fatalf("mode = %s, want single", first.Mode)
	}

	// A second press has nothing left to add, and files no event.
	second, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1))
	if err != nil {
		t.Fatalf("second RateEpisode: %v", err)
	}
	if second.Score != 5 || second.RatingCount != 1 {
		t.Fatalf("second RateEpisode = %+v, want score 5 and one reader", second)
	}
	if got := env.countRows(t,
		"SELECT COUNT(*) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND episode_id = $2",
		tenant.ID, episode.ID); got != 1 {
		t.Fatalf("rating events = %d, want 1", got)
	}
	if got := env.countRows(t,
		"SELECT COALESCE(sum(rating_score), 0) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND episode_id = $2",
		tenant.ID, episode.ID); got != 5 {
		t.Fatalf("rating points = %d, want 5", got)
	}
	// The event names the series the episode belongs to, so the daily rollup
	// finds it without the handler being trusted for that.
	if got := env.countRows(t,
		"SELECT COUNT(*) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND series_id = $2",
		tenant.ID, series.ID); got != 1 {
		t.Fatalf("rating events carrying the series = %d, want 1", got)
	}
}

// A press drops the cached reads of the series it rated and of no other, so the
// details of every other series the tenant has stay cached, and a press that
// raises nothing drops nothing at all.
func TestDBRateEpisodeRevalidatesOnlyTheRatedSeries(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvConfigured(t, openReaderGuards(), openMailGuard(), func(api *apiServer, db *sql.DB) {
		api.reval = recordingRequester(t, db)
	})
	tenant := env.seedTenant(t, "TENANTRATEV", "rate-reval.example.com", "Rate Reval")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEV", "member-rate-reval@example.com", "Member")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEV", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEV", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	client := env.ratingClient()
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))

	if _, err := client.RateEpisode(ctx, rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
		t.Fatalf("first RateEpisode: %v", err)
	}
	want := []string{"tenant:" + tenant.ID.String() + ":series:" + series.PublicID}
	if got := env.revalidatedTags(t, tenant); !slices.Equal(got, want) {
		t.Fatalf("recorded cache invalidations after the first press = %v, want %v", got, want)
	}

	// In the default mode the first press stored the whole rating, so this one
	// changes no read.
	if _, err := client.RateEpisode(ctx, rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
		t.Fatalf("second RateEpisode: %v", err)
	}
	if got := env.revalidatedTags(t, tenant); !slices.Equal(got, want) {
		t.Fatalf("recorded cache invalidations after a press that added nothing = %v, want %v", got, want)
	}
}

// Where a tenant lets readers press their way up, the score climbs by what each
// call reports and stops at five, and the tally still counts the reader once.
func TestDBRateEpisodeClimbsAndCapsInMultipleMode(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEB", "rate-b.example.com", "Rate B")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEB", "member-rate-b@example.com", "Member B")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEB", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEB", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	env.setEpisodeRatingMode(t, tenant.ID, "multiple")
	client := env.ratingClient()
	token := tokenFor(t, tenant, member)

	first, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 3))
	if err != nil {
		t.Fatalf("RateEpisode with three presses: %v", err)
	}
	if first.Score != 3 || first.RatingCount != 1 {
		t.Fatalf("three presses = %+v, want score 3 and one reader", first)
	}
	if first.Mode != publirav1.EpisodeRatingMode_EPISODE_RATING_MODE_MULTIPLE {
		t.Fatalf("mode = %s, want multiple", first.Mode)
	}

	// Three more would be six; five is the ceiling, and only the two points
	// that landed are filed.
	second, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 3))
	if err != nil {
		t.Fatalf("RateEpisode past the ceiling: %v", err)
	}
	if second.Score != 5 || second.RatingCount != 1 {
		t.Fatalf("past the ceiling = %+v, want score 5 and one reader", second)
	}

	if got := env.countRows(t,
		"SELECT COALESCE(sum(rating_score), 0) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND episode_id = $2",
		tenant.ID, episode.ID); got != 5 {
		t.Fatalf("rating points = %d, want 5", got)
	}
	if got := env.countRows(t, "SELECT score FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3",
		tenant.ID, member.ID, episode.ID); got != 5 {
		t.Fatalf("stored score = %d, want 5", got)
	}
}

// Presses that arrive at once must not each claim the whole difference they
// see. Whatever order they land in, the points filed for the day add up to the
// score the reader ended at.
func TestDBConcurrentPressesFileExactlyThePointsTheyAdded(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEI", "rate-i.example.com", "Rate I")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEN", "member-rate-n@example.com", "Member N")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEI", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEN", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	env.setEpisodeRatingMode(t, tenant.ID, "multiple")
	client := env.ratingClient()
	token := tokenFor(t, tenant, member)

	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
				errs <- err
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Errorf("concurrent RateEpisode: %v", err)
	}

	// Eight presses of one point each, on a scale that stops at five.
	score := env.countRows(t, "SELECT score FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3",
		tenant.ID, member.ID, episode.ID)
	if score != 5 {
		t.Fatalf("stored score = %d, want 5", score)
	}
	points := env.countRows(t,
		"SELECT COALESCE(sum(rating_score), 0) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND episode_id = $2",
		tenant.ID, episode.ID)
	if points != score {
		t.Fatalf("points filed = %d, want the %d the reader ended at", points, score)
	}
	if got := env.countRows(t,
		"SELECT COALESCE((SELECT count FROM episode_rating_counts WHERE tenant_id = $1 AND episode_id = $2), -1)",
		tenant.ID, episode.ID); got != 1 {
		t.Fatalf("readers who rated = %d, want 1", got)
	}
}

// A press the previous release is still storing shares a lock with this
// release's, so the points the two file add up to the score as well.
func TestDBAPressWaitsForOneThePreviousReleaseIsStoring(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEP", "rate-p.example.com", "Rate P")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEP", "member-rate-p@example.com", "Member P")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEP", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEP", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	client := env.ratingClient()
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))

	previous, err := env.PG.DB.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin the previous release's press: %v", err)
	}
	defer previous.Rollback() //nolint:errcheck
	if _, err := previous.ExecContext(context.Background(),
		"SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || $2::uuid::text || $3::uuid::text, 0))",
		tenant.ID, member.ID, episode.ID); err != nil {
		t.Fatalf("take the previous release's lock: %v", err)
	}
	if _, err := previous.ExecContext(context.Background(),
		"INSERT INTO episode_ratings (tenant_id, user_id, episode_id, score) VALUES ($1, $2, $3, 3)",
		tenant.ID, member.ID, episode.ID); err != nil {
		t.Fatalf("store the previous release's rating: %v", err)
	}
	if _, err := previous.ExecContext(context.Background(), `
		INSERT INTO content_events (id, tenant_id, event_type, user_id, series_id, episode_id, rating_score)
		VALUES ($1, $2, 'rating', $3, $4, $5, 3)
	`, uuid.Must(uuid.NewV7()), tenant.ID, member.ID, series.ID, episode.ID); err != nil {
		t.Fatalf("file the previous release's points: %v", err)
	}

	pressed := make(chan error, 1)
	go func() {
		_, err := client.RateEpisode(ctx, rateEpisodeRequest(tenant, episode.ID.String(), 1))
		pressed <- err
	}()
	testutil.WaitForBlockedCall(t, env.PG.DB, pressed)
	if err := previous.Commit(); err != nil {
		t.Fatalf("commit the previous release's press: %v", err)
	}
	if err := <-pressed; err != nil {
		t.Fatalf("RateEpisode beside the previous release: %v", err)
	}

	score := env.countRows(t, "SELECT score FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3",
		tenant.ID, member.ID, episode.ID)
	if score != 5 {
		t.Fatalf("stored score = %d, want 5", score)
	}
	points := env.countRows(t,
		"SELECT COALESCE(sum(rating_score), 0) FROM content_events WHERE tenant_id = $1 AND event_type = 'rating' AND episode_id = $2",
		tenant.ID, episode.ID)
	if points != score {
		t.Fatalf("points filed = %d, want the %d the reader ended at", points, score)
	}
}

// Changing the mode leaves stored scores exactly as they were, in either
// direction: that is what makes a single press worth the whole 5.
func TestDBChangingTheRatingModeLeavesStoredScoresAlone(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEC", "rate-c.example.com", "Rate C")
	pressedUp := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEC", "member-rate-c@example.com", "Member C")
	pressedOnce := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATED", "member-rate-d@example.com", "Member D")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEC", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEC", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	client := env.ratingClient()

	env.setEpisodeRatingMode(t, tenant.ID, "multiple")
	if _, err := client.RateEpisode(testutil.WithBearer(context.Background(), tokenFor(t, tenant, pressedUp)), rateEpisodeRequest(tenant, episode.ID.String(), 3)); err != nil {
		t.Fatalf("RateEpisode in multiple mode: %v", err)
	}

	env.setEpisodeRatingMode(t, tenant.ID, "single")
	if _, err := client.RateEpisode(testutil.WithBearer(context.Background(), tokenFor(t, tenant, pressedOnce)), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
		t.Fatalf("RateEpisode in single mode: %v", err)
	}

	// The reader who stopped at three still has three, and the one press is a
	// whole rating rather than the weakest one on record.
	if got := env.countRows(t, "SELECT score FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2", tenant.ID, pressedUp.ID); got != 3 {
		t.Fatalf("score after the mode changed = %d, want the 3 that was stored", got)
	}
	if got := env.countRows(t, "SELECT score FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2", tenant.ID, pressedOnce.ID); got != 5 {
		t.Fatalf("single-mode score = %d, want 5", got)
	}
	if got := env.countRows(t,
		"SELECT COALESCE((SELECT count FROM episode_rating_counts WHERE tenant_id = $1 AND episode_id = $2), -1)",
		tenant.ID, episode.ID); got != 2 {
		t.Fatalf("readers who rated = %d, want 2", got)
	}
}

// Rating asks for the body access reading the episode asks for.
func TestDBRateEpisodeRequiresCurrentPublicationAndBodyAccess(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEE", "member-rate-e@example.com", "Member E")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATED", Title: "Public series", Published: true})
	free := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATED", Title: "Free", Status: testutil.EpisodeStatusPublished})
	paid := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEE", Title: "Paid", Status: testutil.EpisodeStatusPublished, Price: 500})
	purchased := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEF", Title: "Purchased", Status: testutil.EpisodeStatusPublished, Price: 500})
	ticketed := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEG", Title: "Ticketed", Status: testutil.EpisodeStatusPublished, Price: 500})
	draft := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEH", Title: "Draft", Status: testutil.EpisodeStatusDraft})
	foreignSeries := env.PG.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEE", Title: "Foreign", Published: true})
	foreign := env.PG.SeedEpisode(t, otherTenant.ID, foreignSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEI", Title: "Foreign", Status: testutil.EpisodeStatusPublished})
	env.PG.SeedPurchase(t, tenant.ID, member.ID, purchased.ID, purchased.Price)
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.Must(uuid.NewV7()), tenant.ID, "TICKETRATE01", ticketed.ID, member.ID); err != nil {
		t.Fatalf("seed access ticket: %v", err)
	}

	client := env.ratingClient()
	token := tokenFor(t, tenant, member)
	for _, episode := range []testutil.Episode{free, purchased, ticketed} {
		response, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1))
		if err != nil {
			t.Fatalf("RateEpisode %s: %v", episode.PublicID, err)
		}
		if response.Score == 0 {
			t.Fatalf("RateEpisode %s left the reader at a score of 0", episode.PublicID)
		}
	}
	for _, id := range []string{paid.ID.String(), draft.ID.String(), foreign.ID.String(), uuid.NewString()} {
		_, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, id, 1))
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("RateEpisode %s code = %v, want not_found (err=%v)", id, connect.CodeOf(err), err)
		}
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_ratings WHERE tenant_id = $1 AND user_id = $2", tenant.ID, member.ID); got != 3 {
		t.Fatalf("stored ratings = %d, want the 3 readable episodes", got)
	}
}

// GetMyEpisodeRating asks only that the episode be published: a rating already
// given stays readable after the rental that allowed it has run out.
func TestDBGetMyEpisodeRatingAnswersTheReadersOwnScoreAndThePublicTally(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEF", "rate-f.example.com", "Rate F")
	first := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEJ", "member-rate-j@example.com", "Member J")
	second := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEK", "member-rate-k@example.com", "Member K")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEF", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEJ", Title: "Paid", Status: testutil.EpisodeStatusPublished, Price: 500})
	ticket := uuid.Must(uuid.NewV7())
	if _, err := env.PG.DB.ExecContext(context.Background(), `
		INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id)
		VALUES ($1, $2, $3, $4, $5)
	`, ticket, tenant.ID, "TICKETRATE02", episode.ID, first.ID); err != nil {
		t.Fatalf("seed access ticket: %v", err)
	}
	client := env.ratingClient()
	firstToken := tokenFor(t, tenant, first)
	secondToken := tokenFor(t, tenant, second)

	before, err := client.GetMyEpisodeRating(testutil.WithBearer(context.Background(), secondToken), myEpisodeRatingRequest(tenant, episode.ID.String()))
	if err != nil {
		t.Fatalf("GetMyEpisodeRating before any rating: %v", err)
	}
	if before.Score != 0 || before.RatingCount != 0 {
		t.Fatalf("GetMyEpisodeRating before any rating = %+v, want score 0 and no readers", before)
	}

	if _, err := client.RateEpisode(testutil.WithBearer(context.Background(), firstToken), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
		t.Fatalf("RateEpisode: %v", err)
	}

	// The second reader gave nothing and still sees the first one in the tally.
	other, err := client.GetMyEpisodeRating(testutil.WithBearer(context.Background(), secondToken), myEpisodeRatingRequest(tenant, episode.ID.String()))
	if err != nil {
		t.Fatalf("GetMyEpisodeRating as the other member: %v", err)
	}
	if other.Score != 0 {
		t.Fatalf("GetMyEpisodeRating as the other member reported a score of %d", other.Score)
	}
	if other.RatingCount != 1 {
		t.Fatalf("GetMyEpisodeRating as the other member count = %d, want 1", other.RatingCount)
	}

	// The rental runs out. The rating is still theirs to read back.
	if _, err := env.PG.DB.ExecContext(context.Background(),
		"UPDATE access_tickets SET expires_at = $1 WHERE id = $2", time.Now().Add(-time.Minute), ticket); err != nil {
		t.Fatalf("expire the access ticket: %v", err)
	}
	mine, err := client.GetMyEpisodeRating(testutil.WithBearer(context.Background(), firstToken), myEpisodeRatingRequest(tenant, episode.ID.String()))
	if err != nil {
		t.Fatalf("GetMyEpisodeRating after the rental ran out: %v", err)
	}
	if mine.Score != 5 {
		t.Fatalf("own score after the rental ran out = %d, want 5", mine.Score)
	}
}

// The episode detail carries the same tally, so the page renders it before the
// reader's own state has been asked for.
func TestDBEpisodeDetailCarriesTheStoredRatingCount(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTRATEG", "rate-g.example.com", "Rate G")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEL", "member-rate-l@example.com", "Member L")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEG", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEL", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	detailRequest := func() *publirav1.GetEpisodeDetailRequest {
		return &publirav1.GetEpisodeDetailRequest{
			Tenant:   tenantContext(tenant),
			PublicId: episode.PublicID,
		}
	}

	detail, err := env.catalogClient().GetEpisodeDetail(context.Background(), detailRequest())
	if err != nil {
		t.Fatalf("GetEpisodeDetail before any rating: %v", err)
	}
	if got := detail.GetEpisode().GetRatingCount(); got != 0 {
		t.Fatalf("rating_count before any rating = %d, want 0", got)
	}

	if _, err := env.ratingClient().RateEpisode(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
		t.Fatalf("RateEpisode: %v", err)
	}

	detail, err = env.catalogClient().GetEpisodeDetail(context.Background(), detailRequest())
	if err != nil {
		t.Fatalf("GetEpisodeDetail after the rating: %v", err)
	}
	if got := detail.GetEpisode().GetRatingCount(); got != 1 {
		t.Fatalf("rating_count after the rating = %d, want 1", got)
	}
}

// The flood control the reader-writable RPCs share covers this one.
func TestDBRateEpisodeChargesTheSharedFloodControl(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.Community.EpisodeRating = platformpolicy.MinuteDay{PerMinute: 2, PerDay: 2}
	}))
	tenant := env.seedTenant(t, "TENANTRATEH", "rate-h.example.com", "Rate H")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERRATEM", "member-rate-m@example.com", "Member M")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRATEH", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERATEM", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	env.setEpisodeRatingMode(t, tenant.ID, "multiple")
	client := env.ratingClient()
	token := tokenFor(t, tenant, member)

	for range 2 {
		if _, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
			t.Fatalf("RateEpisode within the allowance: %v", err)
		}
	}
	_, err := client.RateEpisode(testutil.WithBearer(context.Background(), token), rateEpisodeRequest(tenant, episode.ID.String(), 1))
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("RateEpisode past the allowance code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
}
