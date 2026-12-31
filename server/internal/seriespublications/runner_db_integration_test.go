package seriespublications

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/tenantwebhooks"
	"github.com/publira/publira/server/internal/testutil"
)

// A series taken private and given a new episode is published again by its
// scheduled instant arriving, before the event the console queued for the
// episode has drained. The publication recorded the announcement the episode
// owes, so the job still finds it: the episode is dated from the series'
// instant and announced, once, to the followers of the episode, the series,
// and its credited Author, however the two events interleave. The episode
// announced while the series was public before owes nothing, as does any
// listing written outside a publication, so it keeps its date and is not
// announced again.
func TestDBRunOnceAnnouncesTheEpisodesAddedWhileTheSeriesWasPrivate(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Microsecond)
	tenant := pg.SeedTenant(t, "TENANTREPUB1", "republish.example.com", "Republish Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESREPUB1", Title: "Republished Series"})
	earlier := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEREP01", Title: "Announced Before", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-48 * time.Hour),
	})
	added := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEREP02", Title: "Added While Private", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-2 * time.Hour),
	})
	creator := pg.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORREP01", Name: "Credited Author"})
	pg.SeedEpisodeCreator(t, tenant.ID, earlier.ID, creator.ID, "")
	pg.SeedEpisodeCreator(t, tenant.ID, added.ID, creator.ID, "")

	seriesFollower := pg.SeedEndUser(t, tenant.ID, "READERREP001", "series@republish.example.com", "Series Follower")
	creatorFollower := pg.SeedEndUser(t, tenant.ID, "READERREP002", "creator@republish.example.com", "Author Follower")
	episodeFollower := pg.SeedEndUser(t, tenant.ID, "READERREP003", "episode@republish.example.com", "Episode Follower")
	for _, follow := range []struct {
		statement string
		userID    uuid.UUID
		targetID  uuid.UUID
	}{
		{"INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)", seriesFollower.ID, series.ID},
		{"INSERT INTO creator_follows (tenant_id, user_id, creator_id) VALUES ($1, $2, $3)", creatorFollower.ID, creator.ID},
		{"INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)", episodeFollower.ID, added.ID},
		{"INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)", episodeFollower.ID, earlier.ID},
	} {
		if _, err := pg.DB.ExecContext(ctx, follow.statement, tenant.ID, follow.userID, follow.targetID); err != nil {
			t.Fatalf("follow: %v", err)
		}
	}

	// The console publishes the new episode while the series is private, and
	// records in that transaction the announcement it owes.
	if err := dbmodels.New(pg.DB).OweEpisodeAnnouncementWhileSeriesHidden(ctx, dbmodels.OweEpisodeAnnouncementWhileSeriesHiddenParams{
		TenantID: tenant.ID, EpisodeID: added.ID,
	}); err != nil {
		t.Fatalf("OweEpisodeAnnouncementWhileSeriesHidden: %v", err)
	}

	// A delivery of the console's event while the series is private reaches
	// nobody, and leaves what the episode owes where the publication put it.
	handler := outbox.NewEpisodePublishedNotificationHandler(outbox.HandlerConfig{DB: pg.OpenOutboxDB(t)})
	if err := handler(ctx, consolePublicationEvent(t, tenant.ID, added.ID)); err != nil {
		t.Fatalf("console publication handler: %v", err)
	}
	var notifications int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM notifications").Scan(&notifications); err != nil {
		t.Fatalf("count notifications: %v", err)
	}
	if notifications != 0 {
		t.Fatalf("notifications while the series is private = %d, want 0", notifications)
	}

	// The series' scheduled instant passes.
	publishedAt := now.Add(-time.Minute)
	if _, err := pg.DB.ExecContext(ctx, "UPDATE series SET is_published = true, published_at = $2 WHERE id = $1", series.ID, publishedAt); err != nil {
		t.Fatalf("publish series: %v", err)
	}

	// The job and the handler run as the logins they run as in production, so
	// a statement either was never granted fails here.
	tickerDB := pg.OpenTickerDB(t)
	runner := New(tickerDB, (*revalidate.Requester)(nil), nil)
	runner.RunOnce(ctx)

	addedPublishedAt := listingPublishedAt(t, ctx, pg, added.ID)
	if !addedPublishedAt.Equal(publishedAt) {
		t.Errorf("published_at of the episode added while private = %v, want the series' instant %v", addedPublishedAt, publishedAt)
	}
	if got, want := listingPublishedAt(t, ctx, pg, earlier.ID), now.Add(-48*time.Hour); !got.Equal(want) {
		t.Errorf("published_at of the episode announced before = %v, want it kept at %v", got, want)
	}

	adminQueries := dbmodels.New(pg.DB)
	var eventID uuid.UUID
	if err := pg.DB.QueryRowContext(ctx, "SELECT id FROM outbox_events WHERE idempotency_key = $1",
		outbox.SeriesPublicationIdempotencyKey(added.ID, publishedAt)).Scan(&eventID); err != nil {
		t.Fatalf("find the announcement event of the episode added while private: %v", err)
	}
	event, err := adminQueries.GetOutboxEvent(ctx, eventID)
	if err != nil {
		t.Fatalf("announcement event of the episode added while private: %v", err)
	}
	var announcements, syncs int
	if err := pg.DB.QueryRowContext(ctx,
		"SELECT count(*) FILTER (WHERE event_type = $1), count(*) FILTER (WHERE event_type = $2) FROM outbox_events",
		outbox.EventTypeEpisodePublishedNotification, outbox.EventTypeCatalogIndexSync,
	).Scan(&announcements, &syncs); err != nil {
		t.Fatalf("count outbox events: %v", err)
	}
	if announcements != 1 {
		t.Errorf("announcement events = %d, want one, for the episode added while private", announcements)
	}
	if syncs != 1 {
		t.Errorf("catalog index sync events = %d, want one for the series' new latest episode", syncs)
	}

	// The console's own event drains again after the series' announcement, as
	// a redelivery would: every follower is told once.
	for _, drained := range []dbmodels.OutboxEvent{event, consolePublicationEvent(t, tenant.ID, added.ID), consolePublicationEvent(t, tenant.ID, added.ID)} {
		if err := handler(ctx, drained); err != nil {
			t.Fatalf("announcement handler for %s: %v", drained.IdempotencyKey, err)
		}
	}

	rows, err := pg.DB.QueryContext(ctx, "SELECT user_id, subject_key FROM notifications WHERE notification_type = $1", outbox.NotificationTypeEpisodePublished)
	if err != nil {
		t.Fatalf("list notifications: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var recipients []uuid.UUID
	for rows.Next() {
		var (
			userID     uuid.UUID
			subjectKey string
		)
		if err := rows.Scan(&userID, &subjectKey); err != nil {
			t.Fatalf("scan notification: %v", err)
		}
		if subjectKey != "episode:"+added.PublicID {
			t.Errorf("notification about %q, want only the episode added while private", subjectKey)
		}
		recipients = append(recipients, userID)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate notifications: %v", err)
	}
	want := []uuid.UUID{seriesFollower.ID, creatorFollower.ID, episodeFollower.ID}
	byBytes := func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) }
	slices.SortFunc(recipients, byBytes)
	slices.SortFunc(want, byBytes)
	if !slices.Equal(recipients, want) {
		t.Errorf("recipients = %v, want the series, Author, and episode followers %v", recipients, want)
	}

	var owed bool
	if err := pg.DB.QueryRowContext(ctx, "SELECT announcement_owed FROM episode_listings WHERE episode_id = $1", added.ID).Scan(&owed); err != nil {
		t.Fatalf("read episode listing: %v", err)
	}
	if owed {
		t.Error("the episode still owes its announcement once it is queued")
	}

	// The publication is applied, and the episode announced, so neither the
	// next pass nor another publication of the series announces it again.
	runner.RunOnce(ctx)
	again, err := outbox.QueueSeriesPublicationAnnouncements(ctx, dbmodels.New(tickerDB), tenant.ID, series.ID)
	if err != nil {
		t.Fatalf("QueueSeriesPublicationAnnouncements: %v", err)
	}
	if again != 0 {
		t.Errorf("announcements queued after the episode was announced = %d, want 0", again)
	}
}

func listingPublishedAt(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, episodeID uuid.UUID) time.Time {
	t.Helper()
	var publishedAt sql.NullTime
	if err := pg.DB.QueryRowContext(ctx, "SELECT published_at FROM episode_listings WHERE episode_id = $1", episodeID).Scan(&publishedAt); err != nil {
		t.Fatalf("read episode listing: %v", err)
	}
	return publishedAt.Time
}

func consolePublicationEvent(t *testing.T, tenantID, episodeID uuid.UUID) dbmodels.OutboxEvent {
	t.Helper()
	payload, err := json.Marshal(outbox.EpisodePublishedNotificationPayload{TenantID: tenantID.String(), EpisodeID: episodeID.String()})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outbox.EventTypeEpisodePublishedNotification,
		Payload:        payload,
		IdempotencyKey: outbox.EpisodePublishedIdempotencyKey(episodeID),
	}
}

// A series made public by its scheduled instant arriving owes episode.published
// to the endpoints that subscribed to it, once for each episode published in
// it, saying the series put it back on the site, and neither for a draft nor
// to an endpoint that did not subscribe. A publication the job of the previous
// release owed the webhooks of and did not mark applied is applied in full by
// the next pass, which owes nothing twice.
func TestDBRunOnceOwesTheWebhooksEveryEpisodePublishedInTheSeries(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Microsecond)
	tenant := pg.SeedTenant(t, "TENANTHOOK01", "hooks.example.com", "Hook Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESHOOK01", Title: "Returning Series"})
	first := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEHOOK1", Title: "First", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-48 * time.Hour),
	})
	second := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEHOOK2", Title: "Second", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-24 * time.Hour),
	})
	pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEHOOK3", Title: "Draft"})
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $3, 'https://cms.example.com/publira', 'sealed', 'whsec_••••', ARRAY['episode.published']),
			($2, $3, 'https://crm.example.com/publira', 'sealed', 'whsec_••••', ARRAY['purchase.completed'])
	`, uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), tenant.ID); err != nil {
		t.Fatalf("insert webhook endpoints: %v", err)
	}

	// The series' scheduled instant passes.
	if _, err := pg.DB.ExecContext(ctx, "UPDATE series SET is_published = true, published_at = $2 WHERE id = $1", series.ID, now.Add(-time.Minute)); err != nil {
		t.Fatalf("publish series: %v", err)
	}

	// The job runs as the login it runs as in production, so a statement it
	// was never granted fails here.
	ticker := pg.OpenTickerDB(t)
	runner := New(ticker, (*revalidate.Requester)(nil), nil)
	runner.RunOnce(ctx)
	if _, err := pg.DB.ExecContext(ctx, "UPDATE series SET publication_revalidated_at = NULL WHERE id = $1", series.ID); err != nil {
		t.Fatalf("leave the publication unapplied: %v", err)
	}
	runner.RunOnce(ctx)

	got := episodePublishedDeliveries(t, ctx, pg, tenant.ID)
	want := []tenantwebhooks.Episode{
		{EpisodePublicID: first.PublicID, SeriesPublicID: series.PublicID, Title: "First", PublishedAt: listingPublishedAt(t, ctx, pg, first.ID).UTC().Format(time.RFC3339), Published: tenantwebhooks.PublishedSeries},
		{EpisodePublicID: second.PublicID, SeriesPublicID: series.PublicID, Title: "Second", PublishedAt: listingPublishedAt(t, ctx, pg, second.ID).UTC().Format(time.RFC3339), Published: tenantwebhooks.PublishedSeries},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("deliveries = %+v, want %+v", got, want)
	}
}

// A series deleted, hidden, rescheduled, or applied by a save after the
// listing read it, before the pass reached it, is passed over: the save owes
// what it changes, and an event saying the episodes came back would follow it.
// One rescheduled ahead still owes its publication, for the new instant.
func TestDBApplyPassesOverASeriesChangedSinceTheListing(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Microsecond)
	tenant := pg.SeedTenant(t, "TENANTHOOK02", "hooks-changed.example.com", "Hook Changed Tenant")
	seedWebhookEndpoint(t, ctx, pg, tenant.ID)
	ticker := pg.OpenTickerDB(t)

	for _, tc := range []struct {
		name     string
		publicID string
		change   string
		stillDue bool
	}{
		{name: "deleted", publicID: "SERIESCHG001", change: "DELETE FROM series WHERE id = $1"},
		{name: "hidden", publicID: "SERIESCHG002", change: "UPDATE series SET is_published = false, published_at = NULL WHERE id = $1"},
		{name: "rescheduled", publicID: "SERIESCHG003", change: "UPDATE series SET published_at = now() + interval '1 hour' WHERE id = $1", stillDue: true},
		{name: "applied", publicID: "SERIESCHG004", change: "UPDATE series SET publication_revalidated_at = now() WHERE id = $1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: tc.publicID, Title: "Changed", Published: true, PublishedAt: now.Add(-time.Minute)})
			// The deletion of a series takes no episode with it.
			if tc.name != "deleted" {
				pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
					PublicID: "EPISODE" + tc.publicID[7:], Title: "Published", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-24 * time.Hour),
				})
			}
			due, err := dbmodels.New(ticker).ListSeriesPublicationsDueAcrossTenants(ctx)
			if err != nil || len(due) != 1 {
				t.Fatalf("ListSeriesPublicationsDueAcrossTenants = %+v, %v, want the series", due, err)
			}
			if _, err := pg.DB.ExecContext(ctx, tc.change, series.ID); err != nil {
				t.Fatalf("change the series: %v", err)
			}

			applied, err := New(ticker, outboxRecorder{}, nil).apply(ctx, due[0])
			if err != nil {
				t.Fatalf("apply: %v", err)
			}
			if applied {
				t.Error("apply reported a series changed since the listing as applied")
			}
			if got := queuedEventTypes(t, ctx, pg); len(got) != 0 {
				t.Errorf("queued %v, want nothing", got)
			}
			if got := episodePublishedDeliveries(t, ctx, pg, tenant.ID); len(got) != 0 {
				t.Errorf("deliveries = %+v, want none", got)
			}
			if tc.stillDue && publicationApplied(t, ctx, pg, series.ID) {
				t.Error("the publication is marked applied, want the new instant still owed")
			}
		})
	}
}

// Every write a publication owes commits with its mark: the announcement, the
// webhooks, the search sync, and the drop, which names the series beside the
// tenant's lists. A second pass finds nothing left to apply.
func TestDBRunOnceRecordsOneDropForEachSeriesApplied(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Microsecond)
	tenant := pg.SeedTenant(t, "TENANTDROP01", "drops.example.com", "Drop Tenant")
	first := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDROP01", Title: "First", Published: true, PublishedAt: now.Add(-2 * time.Minute)})
	second := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDROP02", Title: "Second", Published: true, PublishedAt: now.Add(-time.Minute)})

	runner := New(pg.OpenTickerDB(t), outboxRecorder{}, nil)
	runner.RunOnce(ctx)
	runner.RunOnce(ctx)

	rows, err := pg.DB.QueryContext(ctx, "SELECT payload FROM outbox_events WHERE event_type = $1 ORDER BY id", outbox.EventTypeNextCacheRevalidation)
	if err != nil {
		t.Fatalf("list the drops: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var drops [][]string
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatalf("scan a drop: %v", err)
		}
		var payload outbox.NextCacheRevalidationPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode a drop: %v", err)
		}
		drops = append(drops, payload.Tags)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the drops: %v", err)
	}
	want := [][]string{RevalidateTags(tenant.ID, first.PublicID), RevalidateTags(tenant.ID, second.PublicID)}
	if !slices.EqualFunc(drops, want, slices.Equal) {
		t.Errorf("drops = %v, want %v", drops, want)
	}
	for _, series := range []testutil.Series{first, second} {
		if !publicationApplied(t, ctx, pg, series.ID) {
			t.Errorf("the publication of %s is not marked applied", series.PublicID)
		}
	}
}

// A pass that fails on any one of a publication's writes leaves none of them,
// so the passes that follow while it keeps failing pile up neither drops nor
// search syncs, and the publication and its episode's announcement stay owed.
// The pass that finds the failure gone applies it once.
func TestDBRunOnceLeavesNothingOfAPublicationItFailsToApply(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		trigger string
	}{
		{"mark", "BEFORE UPDATE ON series FOR EACH ROW"},
		{"search sync", "BEFORE INSERT ON outbox_events FOR EACH ROW WHEN (NEW.event_type = '" + outbox.EventTypeCatalogIndexSync + "')"},
		{"drop", "BEFORE INSERT ON outbox_events FOR EACH ROW WHEN (NEW.event_type = '" + outbox.EventTypeNextCacheRevalidation + "')"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			pg := testutil.StartIsolatedPostgres(t)

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			now := time.Now().UTC().Truncate(time.Microsecond)
			tenant := pg.SeedTenant(t, "TENANTFAIL01", "fails.example.com", "Failing Tenant")
			seedWebhookEndpoint(t, ctx, pg, tenant.ID)
			series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFAIL01", Title: "Failing", Published: true, PublishedAt: now.Add(-time.Minute)})
			episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
				PublicID: "EPISODEFAIL1", Title: "Added While Hidden", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-time.Hour),
			})
			if _, err := pg.DB.ExecContext(ctx, "UPDATE episode_listings SET announcement_owed = true WHERE episode_id = $1", episode.ID); err != nil {
				t.Fatalf("owe the announcement: %v", err)
			}
			if _, err := pg.DB.ExecContext(ctx, `
				CREATE FUNCTION refuse_write() RETURNS trigger LANGUAGE plpgsql AS $$
				BEGIN RAISE EXCEPTION 'the write failed'; END $$;
				CREATE TRIGGER refuse_write `+tc.trigger+` EXECUTE FUNCTION refuse_write();
			`); err != nil {
				t.Fatalf("create the failing trigger: %v", err)
			}

			var logs bytes.Buffer
			runner := New(pg.OpenTickerDB(t), outboxRecorder{}, slog.New(slog.NewTextHandler(&logs, nil)))
			runner.RunOnce(ctx)
			runner.RunOnce(ctx)

			if got := strings.Count(logs.String(), "level=ERROR msg=\"failed to apply a series publication\""); got != 2 {
				t.Errorf("log = %q, want both passes to report the failure", logs.String())
			}
			if got := queuedEventTypes(t, ctx, pg); len(got) != 0 {
				t.Errorf("queued %v after two failed passes, want nothing", got)
			}
			if got := episodePublishedDeliveries(t, ctx, pg, tenant.ID); len(got) != 0 {
				t.Errorf("deliveries = %+v after two failed passes, want none", got)
			}
			if publicationApplied(t, ctx, pg, series.ID) {
				t.Error("the publication is marked applied after two failed passes")
			}
			if got, want := listingPublishedAt(t, ctx, pg, episode.ID), now.Add(-time.Hour); !got.Equal(want) {
				t.Errorf("published_at of the episode = %v after two failed passes, want it left at %v", got, want)
			}

			if _, err := pg.DB.ExecContext(ctx, "DROP FUNCTION refuse_write CASCADE"); err != nil {
				t.Fatalf("drop the failing trigger: %v", err)
			}
			runner.RunOnce(ctx)
			want := []string{outbox.EventTypeCatalogIndexSync, outbox.EventTypeEpisodePublishedNotification, outbox.EventTypeNextCacheRevalidation}
			slices.Sort(want)
			got := slices.DeleteFunc(queuedEventTypes(t, ctx, pg), func(eventType string) bool {
				return !slices.Contains(want, eventType)
			})
			if !slices.Equal(got, want) {
				t.Errorf("queued %v once the writes succeed, want %v", got, want)
			}
			if got := episodePublishedDeliveries(t, ctx, pg, tenant.ID); len(got) != 1 {
				t.Errorf("deliveries = %+v once the writes succeed, want one", got)
			}
			if !publicationApplied(t, ctx, pg, series.ID) {
				t.Error("the publication is not marked applied once the writes succeed")
			}
		})
	}
}

// A publication that cannot be applied says nothing about the publications
// after it, of its own tenant or of another, which are applied on the same
// pass.
func TestDBRunOnceAppliesTheOtherPublicationsWhenOneFails(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// trigger is formatted with the first series listed and its tenant.
		trigger string
		// siblingApplied says whether the other series of the failing one's
		// tenant is out of the failure's reach.
		siblingApplied bool
	}{
		{"mark fails for one series", "BEFORE UPDATE ON series FOR EACH ROW WHEN (OLD.id = '%[1]s')", true},
		{"drop fails for one tenant", "BEFORE INSERT ON outbox_events FOR EACH ROW WHEN (NEW.tenant_id = '%[2]s' AND NEW.event_type = '" + outbox.EventTypeNextCacheRevalidation + "')", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			pg := testutil.StartIsolatedPostgres(t)

			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			now := time.Now().UTC().Truncate(time.Microsecond)
			tenant := pg.SeedTenant(t, "TENANTPART01", "part-a.example.com", "Failing Tenant")
			otherTenant := pg.SeedTenant(t, "TENANTPART02", "part-b.example.com", "Other Tenant")
			// The pass lists the earliest publication first.
			failing := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPART01", Title: "Failing", Published: true, PublishedAt: now.Add(-3 * time.Minute)})
			sibling := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESPART02", Title: "Sibling", Published: true, PublishedAt: now.Add(-2 * time.Minute)})
			other := pg.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "SERIESPART03", Title: "Other", Published: true, PublishedAt: now.Add(-time.Minute)})
			if _, err := pg.DB.ExecContext(ctx, `
				CREATE FUNCTION refuse_write() RETURNS trigger LANGUAGE plpgsql AS $$
				BEGIN RAISE EXCEPTION 'the write failed'; END $$;
				CREATE TRIGGER refuse_write `+fmt.Sprintf(tc.trigger, failing.ID, tenant.ID)+` EXECUTE FUNCTION refuse_write();
			`); err != nil {
				t.Fatalf("create the failing trigger: %v", err)
			}

			New(pg.OpenTickerDB(t), outboxRecorder{}, slog.New(slog.DiscardHandler)).RunOnce(ctx)

			for _, publication := range []struct {
				name string
				id   uuid.UUID
				want bool
			}{
				{"the failing series", failing.ID, false},
				{"the other series of its tenant", sibling.ID, tc.siblingApplied},
				{"the series of the other tenant", other.ID, true},
			} {
				if got := publicationApplied(t, ctx, pg, publication.id); got != publication.want {
					t.Errorf("%s: applied = %t, want %t", publication.name, got, publication.want)
				}
			}
		})
	}
}

// A pass that cannot list the publications says so and attempts nothing else.
func TestRunOnceReportsAFailedListing(t *testing.T) {
	t.Parallel()

	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close() //nolint:errcheck
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListSeriesPublicationsDueAcrossTenants)).WillReturnError(errors.New("connection refused"))
	var logs bytes.Buffer

	New(db, outboxRecorder{}, slog.New(slog.NewTextHandler(&logs, nil))).RunOnce(t.Context())

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Error(err)
	}
	if got := logs.String(); strings.Count(got, "level=") != 1 || !strings.Contains(got, "level=ERROR msg=\"failed to list due series publications\"") {
		t.Errorf("log = %q, want the failed listing alone", got)
	}
}

// An episode taken back to a draft while the publication of its series waits
// on its listing is left out of the publication's events: the save that takes
// it off the site holds the listing, and owes its own episode.unpublished, so
// an episode.published owed after it would tell a mirror to restore a draft.
func TestDBRunOnceOwesNoWebhookForAnEpisodeWithdrawnWhileTheSeriesIsPublished(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Microsecond)
	tenant := pg.SeedTenant(t, "TENANTHOOK03", "hooks-withdrawn.example.com", "Hook Withdrawn Tenant")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESHOOK03", Title: "Returning Series"})
	kept := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEHOOK5", Title: "Kept", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-48 * time.Hour),
	})
	withdrawn := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEHOOK6", Title: "Withdrawn", Status: testutil.EpisodeStatusPublished, PublishedAt: now.Add(-24 * time.Hour),
	})
	seedWebhookEndpoint(t, ctx, pg, tenant.ID)
	if _, err := pg.DB.ExecContext(ctx, "UPDATE series SET is_published = true, published_at = $2 WHERE id = $1", series.ID, now.Add(-time.Minute)); err != nil {
		t.Fatalf("publish series: %v", err)
	}

	ticker := pg.OpenTickerDB(t)
	queries := dbmodels.New(ticker)
	due, err := queries.ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil || len(due) != 1 {
		t.Fatalf("ListSeriesPublicationsDueAcrossTenants = %+v, %v, want the series", due, err)
	}

	// The save takes the episode back to a draft, as UpdateEpisodePublishSchedule
	// does, and has not committed yet.
	save, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the save: %v", err)
	}
	defer save.Rollback() //nolint:errcheck
	saveQueries := dbmodels.New(save)
	if err := saveQueries.LockEpisodeListingForScheduleSave(ctx, dbmodels.LockEpisodeListingForScheduleSaveParams{TenantID: tenant.ID, EpisodeID: withdrawn.ID}); err != nil {
		t.Fatalf("LockEpisodeListingForScheduleSave: %v", err)
	}
	saved, err := saveQueries.UpdateEpisodePublishScheduleByIDForTenant(ctx, dbmodels.UpdateEpisodePublishScheduleByIDForTenantParams{TenantID: tenant.ID, ID: withdrawn.ID})
	if err != nil || !saved.WithdrawsPublication {
		t.Fatalf("UpdateEpisodePublishScheduleByIDForTenant = %+v, %v, want the publication taken back", saved, err)
	}

	passed := make(chan error, 1)
	go func() {
		_, err := New(ticker, (*revalidate.Requester)(nil), nil).apply(ctx, due[0])
		passed <- err
	}()
	// The pass waits on the listing the save holds before the save commits.
	testutil.WaitForBlockedCall(t, pg.DB, passed)
	if err := save.Commit(); err != nil {
		t.Fatalf("commit the save: %v", err)
	}
	if err := <-passed; err != nil {
		t.Fatalf("apply: %v", err)
	}

	got := episodePublishedDeliveries(t, ctx, pg, tenant.ID)
	if len(got) != 1 || got[0].EpisodePublicID != kept.PublicID {
		t.Fatalf("deliveries = %+v, want only %s, which is still published", got, kept.PublicID)
	}
}

// episodePublishedDeliveries answers the data of every episode.published
// delivery owed on the tenant, by episode, failing the test on one owed to an
// endpoint other than the one that subscribed to it.
func episodePublishedDeliveries(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantID uuid.UUID) []tenantwebhooks.Episode {
	t.Helper()
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT e.url, d.payload->'data'
		FROM webhook_deliveries d
			JOIN tenant_webhook_endpoints e ON e.id = d.endpoint_id
		WHERE d.tenant_id = $1 AND d.event_type = 'episode.published'
		ORDER BY d.payload->'data'->>'episode_public_id'
	`, tenantID)
	if err != nil {
		t.Fatalf("list the deliveries: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []tenantwebhooks.Episode
	for rows.Next() {
		var (
			url  string
			data []byte
		)
		if err := rows.Scan(&url, &data); err != nil {
			t.Fatalf("scan a delivery: %v", err)
		}
		if url != "https://cms.example.com/publira" {
			t.Errorf("delivery to %s, want only the subscribed endpoint", url)
		}
		var episode tenantwebhooks.Episode
		if err := json.Unmarshal(data, &episode); err != nil {
			t.Fatalf("decode a delivery's data %s: %v", data, err)
		}
		got = append(got, episode)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list the deliveries: %v", err)
	}
	return got
}

// A tenant deleted after the listing read its publications, before the pass
// reached them, took its series with it, so the pass finds nothing to apply
// and reports no failure.
func TestDBApplyPassesOverASeriesDeletedWithItsTenant(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANTGONE01", "gone.example.com", "Deleted Tenant")
	pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESGONE01", Title: "Deleted With Its Tenant", Published: true, PublishedAt: time.Now().Add(-time.Minute)})

	ticker := pg.OpenTickerDB(t)
	due, err := dbmodels.New(ticker).ListSeriesPublicationsDueAcrossTenants(ctx)
	if err != nil || len(due) != 1 {
		t.Fatalf("ListSeriesPublicationsDueAcrossTenants = %+v, %v, want the series", due, err)
	}
	// A series restricts the delete of its tenant, so the catalog goes first,
	// as the seeds that start a tenant over delete it.
	for _, statement := range []string{
		"DELETE FROM series WHERE tenant_id = $1",
		"DELETE FROM tenants WHERE id = $1",
	} {
		if _, err := pg.DB.ExecContext(ctx, statement, tenant.ID); err != nil {
			t.Fatalf("delete tenant: %v", err)
		}
	}

	applied, err := New(ticker, outboxRecorder{}, nil).apply(ctx, due[0])
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	if applied {
		t.Error("apply reported a series deleted with its tenant as applied")
	}
}

// outboxRecorder records each drop as the worker's requester does, without the
// client a requester takes to know that revalidation is on.
type outboxRecorder struct{}

func (outboxRecorder) Record(ctx context.Context, q outboxevent.Inserter, tenantID uuid.UUID, tags []string) (revalidate.Owed, error) {
	return revalidate.Owed{}, revalidate.RecordDeferred(ctx, q, tenantID, tags, time.Now())
}

// seedWebhookEndpoint gives the tenant the one endpoint
// episodePublishedDeliveries expects, subscribed to episode.published.
func seedWebhookEndpoint(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantID uuid.UUID) {
	t.Helper()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types)
		VALUES ($1, $2, 'https://cms.example.com/publira', 'sealed', 'whsec_••••', ARRAY['episode.published'])
	`, uuid.Must(uuid.NewV7()), tenantID); err != nil {
		t.Fatalf("insert webhook endpoint: %v", err)
	}
}

// queuedEventTypes answers the type of every outbox event, sorted.
func queuedEventTypes(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv) []string {
	t.Helper()
	rows, err := pg.DB.QueryContext(ctx, "SELECT event_type FROM outbox_events")
	if err != nil {
		t.Fatalf("list outbox events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var eventTypes []string
	for rows.Next() {
		var eventType string
		if err := rows.Scan(&eventType); err != nil {
			t.Fatalf("scan an outbox event: %v", err)
		}
		eventTypes = append(eventTypes, eventType)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("list outbox events: %v", err)
	}
	slices.Sort(eventTypes)
	return eventTypes
}

func publicationApplied(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, seriesID uuid.UUID) bool {
	t.Helper()
	var appliedAt sql.NullTime
	if err := pg.DB.QueryRowContext(ctx, "SELECT publication_revalidated_at FROM series WHERE id = $1", seriesID).Scan(&appliedAt); err != nil {
		t.Fatalf("read the series publication: %v", err)
	}
	return appliedAt.Valid
}
