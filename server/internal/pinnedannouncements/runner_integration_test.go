package pinnedannouncements

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/testutil"
)

// outboxRecorder records each drop as the worker's requester does, without the
// client a requester takes to know that revalidation is on.
type outboxRecorder struct{}

func (outboxRecorder) Record(ctx context.Context, q outboxevent.Inserter, tenantID uuid.UUID, tags []string) (revalidate.Owed, error) {
	return revalidate.Owed{}, revalidate.RecordDeferred(ctx, q, tenantID, tags, time.Now())
}

func quietLogger() *slog.Logger {
	return slog.New(slog.DiscardHandler)
}

// insertPinnedAnnouncement writes a delivered announcement pinned until
// pinnedUntil.
func insertPinnedAnnouncement(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, pinnedUntil time.Time) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	if _, err := pg.DB.ExecContext(t.Context(), `
		INSERT INTO announcements (id, tenant_id, announcement_type, pinned, pinned_until)
		VALUES ($1, $2, 'announcement', true, $3)
	`, id, tenantID, pinnedUntil); err != nil {
		t.Fatalf("insert pinned announcement: %v", err)
	}
	return id
}

func isPinned(t *testing.T, pg *testutil.PostgresEnv, id uuid.UUID) bool {
	t.Helper()
	var pinned bool
	if err := pg.DB.QueryRowContext(t.Context(), "SELECT pinned FROM announcements WHERE id = $1", id).Scan(&pinned); err != nil {
		t.Fatalf("read pinned: %v", err)
	}
	return pinned
}

// recordedDrops answers the tags of every recorded drop, in the order they
// were recorded.
func recordedDrops(t *testing.T, pg *testutil.PostgresEnv) [][]string {
	t.Helper()
	rows, err := pg.DB.QueryContext(t.Context(), "SELECT payload FROM outbox_events WHERE event_type = $1 ORDER BY id", outbox.EventTypeNextCacheRevalidation)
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
	return drops
}

// A pass takes down every banner whose window has closed, on the ticker role's
// own connection, and owes the drop of its tenant's banner for each. A window
// still open is left as it is, and a second pass finds nothing left to do.
func TestRunOnceTakesDownEveryClosedWindow(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenantA := pg.SeedTenant(t, "PINRUN000001", "pins-a.example.com", "Pinned Tenant A")
	tenantB := pg.SeedTenant(t, "PINRUN000002", "pins-b.example.com", "Pinned Tenant B")
	closed := []uuid.UUID{
		insertPinnedAnnouncement(t, pg, tenantA.ID, time.Now().Add(-time.Minute)),
		insertPinnedAnnouncement(t, pg, tenantB.ID, time.Now().Add(-time.Hour)),
	}
	open := insertPinnedAnnouncement(t, pg, tenantA.ID, time.Now().Add(time.Hour))

	runner := New(pg.OpenTickerDB(t), outboxRecorder{}, quietLogger())
	runner.RunOnce(t.Context())
	runner.RunOnce(t.Context())

	for _, id := range closed {
		if isPinned(t, pg, id) {
			t.Errorf("announcement %s is still pinned past its window", id)
		}
	}
	if !isPinned(t, pg, open) {
		t.Errorf("announcement %s was taken down inside its window", open)
	}
	got := recordedDrops(t, pg)
	slices.SortFunc(got, slices.Compare)
	want := [][]string{RevalidateTags(tenantA.ID), RevalidateTags(tenantB.ID)}
	slices.SortFunc(want, slices.Compare)
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Errorf("drops = %v, want %v", got, want)
	}
}

// A deployment with revalidation turned off still clears the flags instead of
// collecting them.
func TestRunOnceClearsPinsWithNoRecorder(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PINRUN000003", "pins-off.example.com", "Pinned Tenant Off")
	id := insertPinnedAnnouncement(t, pg, tenant.ID, time.Now().Add(-time.Minute))

	New(pg.OpenTickerDB(t), nil, quietLogger()).RunOnce(t.Context())

	if isPinned(t, pg, id) {
		t.Fatal("the announcement is still pinned past its window")
	}
}

// A pass that cannot clear the pin, or cannot record the drop, does neither:
// the passes that follow while it keeps failing record no drop, and the pin
// stays due for the pass that finds the failure gone.
func TestRunOnceClearsThePinAndRecordsTheDropTogether(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		trigger string
	}{
		{"clear fails", "BEFORE UPDATE ON announcements"},
		{"drop fails", "BEFORE INSERT ON outbox_events"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pg := testutil.StartIsolatedPostgres(t)
			tenant := pg.SeedTenant(t, "PINRUN000004", "pins-fail.example.com", "Pinned Tenant Failing")
			id := insertPinnedAnnouncement(t, pg, tenant.ID, time.Now().Add(-time.Minute))
			if _, err := pg.DB.ExecContext(t.Context(), `
				CREATE FUNCTION refuse_write() RETURNS trigger LANGUAGE plpgsql AS $$
				BEGIN RAISE EXCEPTION 'the write failed'; END $$;
				CREATE TRIGGER refuse_write `+tc.trigger+` FOR EACH ROW EXECUTE FUNCTION refuse_write();
			`); err != nil {
				t.Fatalf("create the failing trigger: %v", err)
			}

			runner := New(pg.OpenTickerDB(t), outboxRecorder{}, quietLogger())
			runner.RunOnce(t.Context())
			runner.RunOnce(t.Context())
			if got := recordedDrops(t, pg); len(got) != 0 {
				t.Errorf("drops = %v after two failed passes, want none", got)
			}
			if !isPinned(t, pg, id) {
				t.Error("the pin was cleared without the drop it owes")
			}

			if _, err := pg.DB.ExecContext(t.Context(), "DROP FUNCTION refuse_write CASCADE"); err != nil {
				t.Fatalf("drop the failing trigger: %v", err)
			}
			runner.RunOnce(t.Context())
			if got := recordedDrops(t, pg); len(got) != 1 {
				t.Errorf("drops = %v once the writes succeed, want one", got)
			}
			if isPinned(t, pg, id) {
				t.Error("the announcement is still pinned once the writes succeed")
			}
		})
	}
}

// An announcement the console deleted, unpinned, or gave a later end after the
// listing is passed over, and owes no drop of the job's own.
func TestTakeDownPassesOverAnAnnouncementNoLongerDue(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "PINRUN000005", "pins-changed.example.com", "Pinned Tenant Changed")
	for _, tc := range []struct {
		name   string
		change string
	}{
		{"deleted", "DELETE FROM announcements WHERE id = $1"},
		{"unpinned", "UPDATE announcements SET pinned = false, pinned_until = NULL WHERE id = $1"},
		{"extended", "UPDATE announcements SET pinned_until = now() + interval '1 hour' WHERE id = $1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := insertPinnedAnnouncement(t, pg, tenant.ID, time.Now().Add(-time.Minute))
			if _, err := pg.DB.ExecContext(t.Context(), tc.change, id); err != nil {
				t.Fatalf("change announcement: %v", err)
			}

			cleared, err := New(pg.OpenTickerDB(t), outboxRecorder{}, quietLogger()).takeDown(t.Context(), tenant.ID, id)
			if err != nil {
				t.Fatalf("takeDown: %v", err)
			}
			if cleared {
				t.Error("takeDown reported an announcement no longer due as taken down")
			}
			if got := recordedDrops(t, pg); len(got) != 0 {
				t.Errorf("drops = %v, want none", got)
			}
		})
	}
}
