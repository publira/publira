package revalidate

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/tenantconn"
)

// recordingQuerier keeps the outbox rows a requester writes.
type recordingQuerier struct {
	mu     sync.Mutex
	events []dbmodels.InsertOutboxEventParams
}

func (q *recordingQuerier) InsertOutboxEvent(
	_ context.Context,
	arg dbmodels.InsertOutboxEventParams,
) (dbmodels.OutboxEvent, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.events = append(q.events, arg)
	return dbmodels.OutboxEvent{ID: arg.ID, TenantID: arg.TenantID, EventType: arg.EventType}, nil
}

func (q *recordingQuerier) recorded() []dbmodels.InsertOutboxEventParams {
	q.mu.Lock()
	defer q.mu.Unlock()
	return slices.Clone(q.events)
}

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// everyTarget names an address for each web app, for a test whose client never
// reaches the network.
var everyTarget = Targets{
	WebStorefrontURL: "http://web-storefront:3000",
	WebAdminURL:      "http://web-admin:4000",
	WebPlatformURL:   "http://web-platform:4100",
}

// newRecordingApps starts a server for each of the named apps, answers the
// targets that name those apps and leave every other one unset, and collects
// the tags each one is asked to drop. Every app answers as answer says.
func newRecordingApps(t *testing.T, answer func(w http.ResponseWriter), apps ...string) (*revalidationLog, Targets) {
	t.Helper()
	log := &revalidationLog{}
	var targets Targets
	urls := map[string]*string{
		"web-storefront": &targets.WebStorefrontURL,
		"web-admin":      &targets.WebAdminURL,
		"web-platform":   &targets.WebPlatformURL,
	}
	for _, app := range apps {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var payload requestPayload
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Errorf("decode revalidate payload: %v", err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			log.add(app, payload.Tags)
			answer(w)
		}))
		t.Cleanup(server.Close)
		*urls[app] = server.URL
	}
	return log, targets
}

type revalidationLog struct {
	mu   sync.Mutex
	apps []string
	tags [][]string
}

func (l *revalidationLog) add(app string, tags []string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.apps = append(l.apps, app)
	l.tags = append(l.tags, tags)
}

func (l *revalidationLog) calls() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.tags)
}

// asked returns the apps that were asked to drop tags, sorted.
func (l *revalidationLog) asked() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	apps := slices.Clone(l.apps)
	slices.Sort(apps)
	return apps
}

// waitForCalls waits for the apps to have been asked, since the attempt runs
// off the caller's goroutine.
func (l *revalidationLog) waitForCalls(t *testing.T, want int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if l.calls() >= want {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("revalidate requests = %d, want %d", l.calls(), want)
}

func newTestClient(t *testing.T, targets Targets) *Client {
	t.Helper()
	client, err := NewClientWithTargets(testToken, targets, quietLogger())
	if err != nil {
		t.Fatalf("NewClientWithTargets() error = %v", err)
	}
	return client
}

func TestRecordWritesTheInvalidationAsATenantOutboxEvent(t *testing.T) {
	t.Parallel()

	queries := &recordingQuerier{}
	requester := NewRequester(RequesterConfig{Client: newTestClient(t, everyTarget), Queries: queries, Logger: quietLogger()})
	tenantID := uuid.Must(uuid.NewV7())

	owed, err := requester.Record(context.Background(), nil, tenantID, []string{" tenant:t:site ", "tenant:t:site", "tenant:t:pages"})
	if err != nil {
		t.Fatalf("Record() error = %v", err)
	}

	recorded := queries.recorded()
	if len(recorded) != 1 {
		t.Fatalf("recorded %d events, want 1", len(recorded))
	}
	event := recorded[0]
	if event.EventType != outbox.EventTypeNextCacheRevalidation {
		t.Errorf("event type = %q, want %q", event.EventType, outbox.EventTypeNextCacheRevalidation)
	}
	if event.TenantID != (uuid.NullUUID{UUID: tenantID, Valid: true}) {
		t.Errorf("tenant = %v, want %s", event.TenantID, tenantID)
	}
	if event.IdempotencyKey != outbox.EventTypeNextCacheRevalidation+":"+event.ID.String() {
		t.Errorf("idempotency key = %q, want the event's own id", event.IdempotencyKey)
	}
	var payload outbox.NextCacheRevalidationPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatalf("decode recorded payload: %v", err)
	}
	// The table holds a tenant event's payload to the row it belongs to.
	if payload.TenantID != tenantID.String() {
		t.Errorf("payload tenant = %q, want %s", payload.TenantID, tenantID)
	}
	if want := []string{"tenant:t:site", "tenant:t:pages"}; !slices.Equal(payload.Tags, want) {
		t.Errorf("payload tags = %v, want %v", payload.Tags, want)
	}
	if owed.tags == nil {
		t.Error("Record() returned nothing owed, want the recorded invalidation")
	}
}

// Two writes leaving the same tags stale are two debts, and the second must not
// be dropped as a duplicate of the first.
func TestRecordGivesEveryInvalidationItsOwnKey(t *testing.T) {
	t.Parallel()

	queries := &recordingQuerier{}
	requester := NewRequester(RequesterConfig{Client: newTestClient(t, everyTarget), Queries: queries, Logger: quietLogger()})
	tenantID := uuid.Must(uuid.NewV7())

	for range 2 {
		if _, err := requester.Record(context.Background(), nil, tenantID, []string{"tenant:t:site"}); err != nil {
			t.Fatalf("Record() error = %v", err)
		}
	}

	recorded := queries.recorded()
	if len(recorded) != 2 {
		t.Fatalf("recorded %d events, want 2", len(recorded))
	}
	if recorded[0].IdempotencyKey == recorded[1].IdempotencyKey {
		t.Fatalf("both events carry %q, want a key each", recorded[0].IdempotencyKey)
	}
}

func TestRecordRefusesAnInvalidationWithNoTenant(t *testing.T) {
	t.Parallel()

	queries := &recordingQuerier{}
	requester := NewRequester(RequesterConfig{Client: newTestClient(t, everyTarget), Queries: queries, Logger: quietLogger()})

	if _, err := requester.Record(context.Background(), nil, uuid.Nil, []string{"tenant:t:site"}); err == nil {
		t.Fatal("Record() error = nil, want the missing tenant reported")
	}
	if recorded := queries.recorded(); len(recorded) != 0 {
		t.Fatalf("recorded %v, want nothing written", recorded)
	}
}

func TestRecordWritesNothingWhenRevalidationIsTurnedOff(t *testing.T) {
	var requester *Requester

	owed, err := requester.Record(context.Background(), nil, uuid.Must(uuid.NewV7()), []string{"tenant:t:site"})
	if err != nil {
		t.Fatalf("Record() error = %v", err)
	}
	if owed.eventID != uuid.Nil {
		t.Fatalf("Record() = %v, want nothing owed", owed)
	}
}

// A writer with no client still owes the drop, and the worker sends it no
// sooner than the time it names.
func TestRecordDeferredWritesTheInvalidationForLater(t *testing.T) {
	queries := &recordingQuerier{}
	tenantID := uuid.Must(uuid.NewV7())
	availableAt := time.Date(2026, 10, 7, 9, 0, 20, 0, time.FixedZone("UTC+9", 9*60*60))

	if err := RecordDeferred(context.Background(), queries, tenantID, []string{" tenant:t:site ", "tenant:t:site"}, availableAt); err != nil {
		t.Fatalf("RecordDeferred() error = %v", err)
	}

	recorded := queries.recorded()
	if len(recorded) != 1 {
		t.Fatalf("recorded %d events, want 1", len(recorded))
	}
	event := recorded[0]
	if event.EventType != outbox.EventTypeNextCacheRevalidation {
		t.Errorf("event type = %q, want %q", event.EventType, outbox.EventTypeNextCacheRevalidation)
	}
	if event.TenantID != (uuid.NullUUID{UUID: tenantID, Valid: true}) {
		t.Errorf("tenant = %v, want %s", event.TenantID, tenantID)
	}
	if !event.AvailableAt.Equal(availableAt) {
		t.Errorf("available at = %v, want %v", event.AvailableAt, availableAt)
	}
	var payload outbox.NextCacheRevalidationPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatalf("decode recorded payload: %v", err)
	}
	if payload.TenantID != tenantID.String() || !slices.Equal(payload.Tags, []string{"tenant:t:site"}) {
		t.Errorf("payload = %+v, want the tenant and its one tag", payload)
	}
}

func TestRecordDeferredRefusesAnInvalidationWithNoTenant(t *testing.T) {
	queries := &recordingQuerier{}

	if err := RecordDeferred(context.Background(), queries, uuid.Nil, []string{"tenant:t:site"}, time.Now()); err == nil {
		t.Fatal("RecordDeferred() error = nil, want the missing tenant reported")
	}
	if recorded := queries.recorded(); len(recorded) != 0 {
		t.Fatalf("recorded %v, want nothing written", recorded)
	}
}

// The immediate attempt is an optimization: once every app that is a
// destination has answered, the row is done and the worker has nothing left to
// send. An app without a URL is not one of them, so a deployment that runs no
// Platform Console completes its drops all the same.
func TestSendMarksTheInvalidationDoneOnceEveryAppAnswered(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		apps []string
	}{
		{name: "one destination", apps: []string{"web-storefront"}},
		{name: "two destinations", apps: []string{"web-admin", "web-storefront"}},
		{name: "three destinations", apps: []string{"web-admin", "web-platform", "web-storefront"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			apps, targets := newRecordingApps(t, func(http.ResponseWriter) {}, tc.apps...)
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatalf("sqlmock.New: %v", err)
			}
			t.Cleanup(func() { _ = db.Close() })

			tenantID := uuid.Must(uuid.NewV7())
			eventID := uuid.Must(uuid.NewV7())
			mock.ExpectExec(regexp.QuoteMeta(tenantconn.SetTenantSQL)).WithArgs(tenantID.String()).
				WillReturnResult(sqlmock.NewResult(0, 1))
			mock.ExpectQuery(regexp.QuoteMeta(dbmodels.MarkPendingOutboxEventDone)).WithArgs(eventID).
				WillReturnRows(sqlmock.NewRows([]string{
					"id", "tenant_id", "event_type", "payload", "idempotency_key",
					"status", "attempts", "available_at", "last_error", "created_at", "updated_at", "progress_cursor",
				}).AddRow(
					eventID, uuid.NullUUID{UUID: tenantID, Valid: true}, outbox.EventTypeNextCacheRevalidation,
					json.RawMessage("{}"), "key", "done", int32(0), time.Now().UTC(), nil, time.Now().UTC(), time.Now().UTC(), nil,
				))
			// The connection is reset before it goes back to the pool.
			mock.ExpectExec(regexp.QuoteMeta(tenantconn.ClearUserSQL)).WillReturnResult(sqlmock.NewResult(0, 1))
			mock.ExpectExec(regexp.QuoteMeta(tenantconn.ClearTenantSQL)).WillReturnResult(sqlmock.NewResult(0, 1))

			requester := NewRequester(RequesterConfig{Client: newTestClient(t, targets), DB: db, Logger: quietLogger()})
			requester.Send(context.Background(), Owed{eventID: eventID, tenantID: tenantID, tags: []string{"tenant:t:site"}})

			apps.waitForCalls(t, len(tc.apps))
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				if err = mock.ExpectationsWereMet(); err == nil {
					break
				}
				time.Sleep(5 * time.Millisecond)
			}
			if err != nil {
				t.Fatalf("unmet SQL expectations: %v", err)
			}
			if got := apps.asked(); !slices.Equal(got, tc.apps) {
				t.Fatalf("asked %v, want %v", got, tc.apps)
			}
		})
	}
}

// roundTripFunc is a transport that answers in the test's own goroutines, where
// a synctest bubble sees an attempt that waits: it cannot see one waiting on a
// network connection.
type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

// A console save must not wait on an app that never answers, and the row it
// recorded is what makes the drop happen anyway.
func TestSendReturnsWhileAnAppHangs(t *testing.T) {
	t.Parallel()

	client := newTestClient(t, everyTarget)

	synctest.Test(t, func(t *testing.T) {
		var asked atomic.Int32
		client.httpClient.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
			asked.Add(1)
			<-req.Context().Done()
			return nil, req.Context().Err()
		})
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatalf("sqlmock.New: %v", err)
		}
		defer db.Close() //nolint:errcheck
		mock.ExpectExec(regexp.QuoteMeta(tenantconn.SetTenantSQL))

		requester := NewRequester(RequesterConfig{Client: client, DB: db, Logger: quietLogger()})
		started := time.Now()
		requester.Send(context.Background(), Owed{
			eventID:  uuid.Must(uuid.NewV7()),
			tenantID: uuid.Must(uuid.NewV7()),
			tags:     []string{"tenant:t:site"},
		})
		// The bubble's clock moves only while everything in it waits.
		if elapsed := time.Since(started); elapsed != 0 {
			t.Fatalf("Send() took %s, want it to return without waiting on the app", elapsed)
		}
		synctest.Wait()
		if got := asked.Load(); got != 3 {
			t.Fatalf("apps asked = %d, want all 3", got)
		}

		// The attempt gives up on the apps, so nothing is completed: the row
		// stays pending and the worker is what retries it. The connection the
		// completion would take is still expected.
		time.Sleep(defaultSendTimeout)
		synctest.Wait()
		if mock.ExpectationsWereMet() == nil {
			t.Fatal("the invalidation was completed, want it left pending for the worker")
		}
	})
}

// A requester with no database cannot complete what it sends, so it does not
// send: the drain the record is waiting on is the one that drops the tags.
func TestSendLeavesEverythingToTheWorkerWithoutADatabase(t *testing.T) {
	t.Parallel()

	client := newTestClient(t, everyTarget)

	synctest.Test(t, func(t *testing.T) {
		var asked atomic.Int32
		client.httpClient.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
			asked.Add(1)
			return nil, errors.New("no app is expected to be asked")
		})

		requester := NewRequester(RequesterConfig{Client: client, Logger: quietLogger()})
		requester.Send(context.Background(), Owed{
			eventID:  uuid.Must(uuid.NewV7()),
			tenantID: uuid.Must(uuid.NewV7()),
			tags:     []string{"tenant:t:site"},
		})

		synctest.Wait()
		if got := asked.Load(); got != 0 {
			t.Fatalf("revalidate requests = %d, want none", got)
		}
	})
}
