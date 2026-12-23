package testutil

import (
	"database/sql"
	"sync"
	"testing"
	"time"
)

// A case about a handler that must keep one row per account submits
// ConcurrentBursts bursts of ConcurrentRequests requests and checks the rows
// after every burst. Requests released together overlap inside the transaction
// only some of the time, so a single burst lets a missing lock through often
// enough to be no guard at all.
const (
	ConcurrentRequests = 5
	ConcurrentBursts   = 8
)

// RunConcurrently releases n copies of one request together and fails the test
// if any of them errors.
func RunConcurrently(t *testing.T, n int, request func() error) {
	t.Helper()

	start := make(chan struct{})
	errs := make(chan error, n)
	var wg sync.WaitGroup
	for range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			errs <- request()
		}()
	}
	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("one of %d concurrent requests failed: %v", n, err)
		}
	}
}

// WaitForBlockedBackend waits until a connection to this database is waiting on
// a lock, a row's or an advisory one. A case that holds the lock itself uses it
// to know the request it started has reached that lock rather than merely been
// dispatched, which is what makes "the row changed while the request waited" a
// step rather than a race. pg_stat_activity lists the whole cluster, so the
// query keeps to this database: a test running in parallel on a database of its
// own waits on locks too.
func WaitForBlockedBackend(t *testing.T, db *sql.DB) {
	t.Helper()

	WaitForBlockedBackends(t, db, 1)
}

// WaitForBlockedBackends is WaitForBlockedBackend for n requests queued behind
// the same held lock, so a case can release them into it together only once
// every one of them has got past whatever it does before taking it.
func WaitForBlockedBackends(t *testing.T, db *sql.DB, n int) {
	t.Helper()

	waitForBlockedBackends(t, db, n, func() {})
}

// WaitForBlockedCall is WaitForBlockedBackend for a call that sends its result
// on finished. A call that no longer takes the lock finishes instead of
// waiting, and the test fails with that result as soon as it does.
func WaitForBlockedCall[T any](t *testing.T, db *sql.DB, finished <-chan T) {
	t.Helper()

	waitForBlockedBackends(t, db, 1, func() {
		t.Helper()

		select {
		case result := <-finished:
			t.Fatalf("the call finished without waiting on a lock: %+v", result)
		default:
		}
	})
}

func waitForBlockedBackends(t *testing.T, db *sql.DB, n int, checkFinished func()) {
	t.Helper()

	deadline := time.Now().Add(30 * time.Second)
	blocked := 0
	for time.Now().Before(deadline) {
		if err := db.QueryRow(`
			SELECT count(*) FROM pg_stat_activity
			WHERE wait_event_type = 'Lock' AND state = 'active'
				AND datname = current_database()
		`).Scan(&blocked); err != nil {
			t.Fatalf("read pg_stat_activity: %v", err)
		}
		if blocked >= n {
			return
		}
		checkFinished()
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("%d of %d connections were waiting on a lock at the timeout", blocked, n)
}
