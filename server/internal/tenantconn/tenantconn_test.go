package tenantconn

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestAcquireSetsTenantAndReleaseReturnsConnectionToPool(t *testing.T) {
	t.Parallel()

	drv := newFakeDriver(nil)
	db := openFakeDB(t, drv)
	tenantID := uuid.Must(uuid.NewV7())

	_, cleanup, err := Acquire(context.Background(), db, tenantID, discardLogger())
	if err != nil {
		t.Fatalf("Acquire: %v", err)
	}
	first := drv.lastConn()
	if first == nil {
		t.Fatal("driver did not open a connection")
	}
	cleanup()

	if first.closed.Load() {
		t.Fatal("successful clear discarded the driver connection")
	}
	if got := drv.setCalls(); got != 1 {
		t.Fatalf("set_config(tenant) calls = %d, want 1", got)
	}
	if got := drv.clearCalls(); got != 1 {
		t.Fatalf("set_config(tenant '') calls = %d, want 1", got)
	}
	if !drv.lastClear().hasDeadline {
		t.Fatal("clear ran without a deadline")
	}

	conn2, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("Conn after release: %v", err)
	}
	t.Cleanup(func() { _ = conn2.Close() })

	second := drv.lastConn()
	if second.id != first.id {
		t.Fatalf("pool opened a new connection (id %d), want reuse of %d", second.id, first.id)
	}
	if drv.openCount() != 1 {
		t.Fatalf("driver Open calls = %d, want 1 (reused)", drv.openCount())
	}
}

func TestSetUserIsClearedWhenTheConnectionReturnsToThePool(t *testing.T) {
	t.Parallel()

	drv := newFakeDriver(nil)
	db := openFakeDB(t, drv)
	conn, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), discardLogger())
	if err != nil {
		t.Fatalf("Acquire: %v", err)
	}
	if err := SetUser(context.Background(), conn, uuid.Must(uuid.NewV7())); err != nil {
		t.Fatalf("SetUser: %v", err)
	}
	cleanup()

	if got := drv.countQueries(func(query string) bool { return query == setUserSQL }); got != 1 {
		t.Fatalf("set_config(user) calls = %d, want 1", got)
	}
	if got := drv.countQueries(func(query string) bool { return query == clearUserSQL }); got != 1 {
		t.Fatalf("clear_config(user) calls = %d, want 1", got)
	}
}

func TestReleaseDiscardsConnectionWhenClearFails(t *testing.T) {
	t.Parallel()

	drv := newFakeDriver(func(call execCall) error {
		if isClearQuery(call.query) {
			return errors.New("reset refused")
		}
		return nil
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	_, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), logger)
	if err != nil {
		t.Fatalf("Acquire: %v", err)
	}
	first := drv.lastConn()
	cleanup()

	if !first.closed.Load() {
		t.Fatal("failed clear returned the driver connection to the pool")
	}
	if !bytes.Contains(logs.Bytes(), []byte("failed to clear app.current_tenant_id; discarding connection")) {
		t.Fatalf("clear failure was not logged:\n%s", logs.String())
	}

	conn2, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("Conn after discard: %v", err)
	}
	t.Cleanup(func() { _ = conn2.Close() })

	second := drv.lastConn()
	if second.id == first.id {
		t.Fatal("pool reused the connection that failed to clear")
	}
	if drv.openCount() != 2 {
		t.Fatalf("driver Open calls = %d, want 2 (discarded then replaced)", drv.openCount())
	}
}

// A query the request canceled leaves the driver connection closed, and the
// clear on the way back to the pool is refused as a bad connection. That is
// the request going away, not the database failing.
func TestReleaseDiscardsABrokenConnectionWithoutLoggingIt(t *testing.T) {
	t.Parallel()

	drv := newFakeDriver(func(call execCall) error {
		if call.query == clearUserSQL {
			return driver.ErrBadConn
		}
		return nil
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	_, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), logger)
	if err != nil {
		t.Fatalf("Acquire: %v", err)
	}
	first := drv.lastConn()
	cleanup()

	if logs.Len() != 0 {
		t.Fatalf("a connection the driver reported broken was logged:\n%s", logs.String())
	}
	assertConnDiscarded(t, db, drv, first)
}

// A query the request canceled before it reached the session is refused as a
// bad connection, and database/sql closes the *sql.Conn there and then: the
// clears on the way back to the pool are answered with sql.ErrConnDone
// without reaching the driver. That is the request going away as well.
func TestReleaseDiscardsAConnectionACanceledQueryClosedWithoutLoggingIt(t *testing.T) {
	t.Parallel()

	const requestSQL = "SELECT 1"
	drv := newFakeDriver(func(call execCall) error {
		if call.query == requestSQL && call.ctx.Err() != nil {
			return driver.ErrBadConn
		}
		return nil
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	ctx, cancel := context.WithCancel(context.Background())
	conn, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), logger)
	if err != nil {
		t.Fatalf("Acquire: %v", err)
	}
	first := drv.lastConn()
	cancel()
	if _, err := conn.ExecContext(ctx, requestSQL); !errors.Is(err, driver.ErrBadConn) {
		t.Fatalf("canceled query error = %v, want driver.ErrBadConn", err)
	}
	if _, err := conn.ExecContext(context.Background(), requestSQL); !errors.Is(err, sql.ErrConnDone) {
		t.Fatalf("query after the canceled one: error = %v, want sql.ErrConnDone", err)
	}
	cleanup()

	if logs.Len() != 0 {
		t.Fatalf("a connection a canceled query closed was logged:\n%s", logs.String())
	}
	if got := drv.countQueries(func(query string) bool { return query == clearUserSQL || query == clearTenantSQL }); got != 0 {
		t.Fatalf("clear calls that reached the driver = %d, want 0", got)
	}
	assertConnDiscarded(t, db, drv, first)
}

func TestReleaseDiscardsConnectionWhenClearTimesOut(t *testing.T) {
	t.Parallel()

	started := make(chan struct{})
	drv := newFakeDriver(func(call execCall) error {
		if !isClearQuery(call.query) {
			return nil
		}
		close(started)
		<-call.ctx.Done()
		return call.ctx.Err()
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	conn, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("Conn: %v", err)
	}
	if _, err := conn.ExecContext(context.Background(), setTenantSQL, uuid.Must(uuid.NewV7()).String()); err != nil {
		t.Fatalf("set tenant: %v", err)
	}
	first := drv.lastConn()

	timeout := 40 * time.Millisecond
	done := make(chan struct{})
	go func() {
		defer close(done)
		release(conn, logger, timeout)
	}()

	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("clear did not start")
	}

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("release did not return after the clear timeout")
	}

	if !first.closed.Load() {
		t.Fatal("timed-out clear returned the driver connection to the pool")
	}
	if !bytes.Contains(logs.Bytes(), []byte("failed to clear app.current_tenant_id; discarding connection")) {
		t.Fatalf("timeout was not logged:\n%s", logs.String())
	}
	if clear := drv.lastClear(); !clear.hasDeadline {
		t.Fatal("timed-out clear ran without a deadline")
	}

	conn2, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("Conn after timeout discard: %v", err)
	}
	t.Cleanup(func() { _ = conn2.Close() })
	if drv.lastConn().id == first.id {
		t.Fatal("pool reused the connection that timed out while clearing")
	}
}

// The user is cleared before the tenant, so a failure there has to discard
// the connection on its own: one that went back to the pool would still name
// the previous member to every pool-level query on a per-user RLS table.
func TestReleaseDiscardsConnectionWhenUserClearFails(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		clearUser func(execCall) error
	}{
		{
			name:      "refused",
			clearUser: func(execCall) error { return errors.New("reset refused") },
		},
		{
			name: "times out",
			clearUser: func(call execCall) error {
				<-call.ctx.Done()
				return call.ctx.Err()
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			drv := newFakeDriver(func(call execCall) error {
				if call.query == clearUserSQL {
					return tt.clearUser(call)
				}
				return nil
			})
			db := openFakeDB(t, drv)
			var logs bytes.Buffer
			logger := slog.New(slog.NewTextHandler(&logs, nil))

			conn, err := db.Conn(context.Background())
			if err != nil {
				t.Fatalf("Conn: %v", err)
			}
			if _, err := conn.ExecContext(context.Background(), setTenantSQL, uuid.Must(uuid.NewV7()).String()); err != nil {
				t.Fatalf("set tenant: %v", err)
			}
			if err := SetUser(context.Background(), conn, uuid.Must(uuid.NewV7())); err != nil {
				t.Fatalf("SetUser: %v", err)
			}
			first := drv.lastConn()

			done := make(chan struct{})
			go func() {
				defer close(done)
				release(conn, logger, 40*time.Millisecond)
			}()
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("release did not return after the user clear failed")
			}

			if got := drv.countQueries(func(query string) bool { return query == clearUserSQL }); got != 1 {
				t.Fatalf("clear_config(user) calls = %d, want 1", got)
			}
			if got := drv.clearCalls(); got != 0 {
				t.Fatalf("clear_config(tenant) calls = %d, want 0 after the user clear failed", got)
			}
			if !bytes.Contains(logs.Bytes(), []byte("failed to clear app.current_user_id; discarding connection")) {
				t.Fatalf("user clear failure was not logged:\n%s", logs.String())
			}
			assertConnDiscarded(t, db, drv, first)
		})
	}
}

func TestAcquireDiscardsConnectionWhenSetFails(t *testing.T) {
	t.Parallel()

	drv := newFakeDriver(func(call execCall) error {
		if isSetQuery(call.query) {
			return errors.New("set refused")
		}
		return nil
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	_, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), logger)
	if err == nil {
		cleanup()
		t.Fatal("Acquire succeeded, want set failure")
	}

	first := drv.lastConn()
	if drv.clearCalls() != 0 {
		t.Fatalf("clear calls = %d, want 0 after a failed set", drv.clearCalls())
	}
	if !bytes.Contains(logs.Bytes(), []byte("failed to set app.current_tenant_id; discarding connection")) {
		t.Fatalf("set failure was not logged:\n%s", logs.String())
	}
	assertConnDiscarded(t, db, drv, first)
}

func TestAcquireDiscardsConnectionWhenSetCanceled(t *testing.T) {
	t.Parallel()

	started := make(chan struct{})
	drv := newFakeDriver(func(call execCall) error {
		if !isSetQuery(call.query) {
			return nil
		}
		close(started)
		<-call.ctx.Done()
		return call.ctx.Err()
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), logger)
		if err == nil {
			cleanup()
		}
		done <- err
	}()

	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("set did not start")
	}
	cancel()

	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Acquire error = %v, want context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Acquire did not return after cancel")
	}

	if logs.Len() != 0 {
		t.Fatalf("a set the caller canceled was logged:\n%s", logs.String())
	}
	assertConnDiscarded(t, db, drv, drv.lastConn())
}

func TestAcquireDiscardsConnectionWhenSetTimesOut(t *testing.T) {
	t.Parallel()

	started := make(chan struct{})
	drv := newFakeDriver(func(call execCall) error {
		if !isSetQuery(call.query) {
			return nil
		}
		close(started)
		<-call.ctx.Done()
		return call.ctx.Err()
	})
	db := openFakeDB(t, drv)
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))

	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		_, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), logger)
		if err == nil {
			cleanup()
		}
		done <- err
	}()

	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("set did not start")
	}

	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("Acquire error = %v, want context.DeadlineExceeded", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Acquire did not return after the set timeout")
	}

	if logs.Len() != 0 {
		t.Fatalf("a set the caller's deadline ended was logged:\n%s", logs.String())
	}
	assertConnDiscarded(t, db, drv, drv.lastConn())
}

func assertConnDiscarded(t *testing.T, db *sql.DB, drv *fakeDriver, first *fakeConn) {
	t.Helper()

	if first == nil {
		t.Fatal("driver did not open a connection")
	}
	if !first.closed.Load() {
		t.Fatal("driver connection was returned to the pool")
	}

	conn2, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("Conn after discard: %v", err)
	}
	t.Cleanup(func() { _ = conn2.Close() })
	if drv.lastConn().id == first.id {
		t.Fatal("pool reused the discarded connection")
	}
}

// A bounded pool keeps one connection out of reach of tenant scope, so a
// request that holds its tenant connection and borrows another from the pool
// is not waiting on a connection every other request is holding as well.
func TestAcquireLeavesOneConnectionOfABoundedPoolFree(t *testing.T) {
	t.Parallel()

	const bound = 3
	db := openFakeDB(t, newFakeDriver(nil))
	db.SetMaxOpenConns(bound)
	db.SetMaxIdleConns(bound)

	cleanups := make([]func(), 0, bound-1)
	for range bound - 1 {
		_, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), discardLogger())
		if err != nil {
			t.Fatalf("Acquire: %v", err)
		}
		cleanups = append(cleanups, cleanup)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), discardLogger()); !errors.Is(err, context.DeadlineExceeded) {
		cleanup()
		t.Fatalf("Acquire past %d pinned connections: %v, want it to wait until the deadline", bound-1, err)
	}

	free, err := db.Conn(context.Background())
	if err != nil {
		t.Fatalf("pool-level Conn with every slot pinned: %v", err)
	}
	_ = free.Close()

	// Calling a cleanup twice gives back one slot, not two.
	cleanups[0]()
	cleanups[0]()
	_, cleanup, err := Acquire(context.Background(), db, uuid.Must(uuid.NewV7()), discardLogger())
	if err != nil {
		t.Fatalf("Acquire after a release: %v", err)
	}
	cleanups[0] = cleanup
	ctx, cancel = context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), discardLogger()); !errors.Is(err, context.DeadlineExceeded) {
		cleanup()
		t.Fatalf("Acquire after a double cleanup: %v, want it to wait: the cleanup freed two slots", err)
	}
	for _, cleanup := range cleanups {
		cleanup()
	}
}

// Many more requests than the pool has connections, each holding its tenant
// connection while it borrows a second from the pool, all finish. Without the
// slot kept free, every connection ends up pinned by a request waiting for
// another one, and none of them returns.
func TestAcquireDoesNotDeadlockRequestsThatBorrowFromThePool(t *testing.T) {
	t.Parallel()

	const bound = 4
	db := openFakeDB(t, newFakeDriver(nil))
	db.SetMaxOpenConns(bound)
	db.SetMaxIdleConns(bound)

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	// Each request waits, after pinning, until as many requests have pinned
	// as the pool has connections — the interleaving a burst produces and the
	// one that deadlocks — or until it is clear that no more of them can.
	const requests = bound * 4
	var pinned atomic.Int32
	allPinned := make(chan struct{})
	errs := make(chan error, requests)
	var done sync.WaitGroup
	for range requests {
		done.Add(1)
		go func() {
			defer done.Done()
			_, cleanup, err := Acquire(ctx, db, uuid.Must(uuid.NewV7()), discardLogger())
			if err != nil {
				errs <- fmt.Errorf("Acquire: %w", err)
				return
			}
			defer cleanup()
			if pinned.Add(1) == bound {
				close(allPinned)
			}
			select {
			case <-allPinned:
			case <-time.After(100 * time.Millisecond):
			}
			borrowed, err := db.Conn(ctx)
			if err != nil {
				errs <- fmt.Errorf("pool-level Conn while holding a tenant connection: %w", err)
				return
			}
			_ = borrowed.Close()
		}()
	}
	done.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}

var driverSeq atomic.Int64

func openFakeDB(t *testing.T, drv *fakeDriver) *sql.DB {
	t.Helper()

	name := fmt.Sprintf("tenantconn_fake_%d", driverSeq.Add(1))
	sql.Register(name, drv)
	db, err := sql.Open(name, "")
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func isSetQuery(query string) bool {
	return query == setTenantSQL
}

func isClearQuery(query string) bool {
	return query == clearTenantSQL
}

type execCall struct {
	query       string
	ctx         context.Context
	hasDeadline bool
}

type fakeDriver struct {
	mu    sync.Mutex
	next  int
	conns []*fakeConn
	hook  func(execCall) error
}

func newFakeDriver(hook func(execCall) error) *fakeDriver {
	return &fakeDriver{hook: hook}
}

func (d *fakeDriver) Open(string) (driver.Conn, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.next++
	conn := &fakeConn{id: d.next, hook: d.hook}
	d.conns = append(d.conns, conn)
	return conn, nil
}

func (d *fakeDriver) lastConn() *fakeConn {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.conns) == 0 {
		return nil
	}
	return d.conns[len(d.conns)-1]
}

func (d *fakeDriver) openCount() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.next
}

func (d *fakeDriver) setCalls() int {
	return d.countQueries(isSetQuery)
}

func (d *fakeDriver) clearCalls() int {
	return d.countQueries(isClearQuery)
}

func (d *fakeDriver) lastClear() execCall {
	d.mu.Lock()
	defer d.mu.Unlock()
	for i := len(d.conns) - 1; i >= 0; i-- {
		calls := d.conns[i].snapshot()
		for j := len(calls) - 1; j >= 0; j-- {
			if isClearQuery(calls[j].query) {
				return calls[j]
			}
		}
	}
	return execCall{}
}

func (d *fakeDriver) countQueries(match func(string) bool) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	n := 0
	for _, conn := range d.conns {
		for _, call := range conn.snapshot() {
			if match(call.query) {
				n++
			}
		}
	}
	return n
}

type fakeConn struct {
	id     int
	hook   func(execCall) error
	closed atomic.Bool

	mu    sync.Mutex
	calls []execCall
}

func (c *fakeConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("Prepare is not used")
}

func (c *fakeConn) Begin() (driver.Tx, error) {
	return nil, errors.New("Begin is not used")
}

func (c *fakeConn) Close() error {
	c.closed.Store(true)
	return nil
}

func (c *fakeConn) ExecContext(ctx context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	if c.closed.Load() {
		return nil, driver.ErrBadConn
	}
	call := execCall{query: query, ctx: ctx}
	if deadline, ok := ctx.Deadline(); ok {
		call.hasDeadline = true
		_ = deadline
	}
	c.mu.Lock()
	c.calls = append(c.calls, call)
	c.mu.Unlock()
	if c.hook != nil {
		if err := c.hook(call); err != nil {
			return nil, err
		}
	}
	return driver.RowsAffected(0), nil
}

func (c *fakeConn) snapshot() []execCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]execCall, len(c.calls))
	copy(out, c.calls)
	return out
}
