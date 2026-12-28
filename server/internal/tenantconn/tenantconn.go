// Package tenantconn binds a pooled *sql.Conn to one tenant for the
// duration of a request.
//
// RLS policies read current_setting('app.current_tenant_id'), so the
// GUC is the isolation boundary. A borrowed connection must have the
// value set before any tenant query, and must have it cleared — or the
// connection discarded — before it goes back to database/sql. Pool-level
// queriers never set the GUC; reusing a connection that still carries a
// previous tenant would let those paths see the wrong tenant's rows.
//
// A connection bound here is held for the whole request, and the request
// may still borrow another one from the same pool while it holds it — a
// pool-level querier, a resolver reading the platform's settings. On a
// bounded pool that is a deadlock waiting for a burst: every connection
// pinned by a request that is itself waiting for one. Acquire therefore
// pins at most one fewer connection than the pool may open, so a pool-level
// borrower always finds one, finishes, and gives it back.
package tenantconn

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
)

// ClearTimeout is how long cleanup waits for set_config to reset
// app.current_tenant_id. The request context may already be
// canceled, so cleanup uses a fresh one; without a deadline a hung
// reset would never reach Close and the connection would never
// return to the pool.
const ClearTimeout = 3 * time.Second

// The statements that bind a connection and clear it again, exported so that a
// test of a caller expects them by name instead of copying their SQL.
const (
	SetTenantSQL   = "SELECT set_config('app.current_tenant_id', $1, false)"
	ClearTenantSQL = "SELECT set_config('app.current_tenant_id', '', false)"
	SetUserSQL     = "SELECT set_config('app.current_user_id', $1, false)"
	ClearUserSQL   = "SELECT set_config('app.current_user_id', '', false)"
)

// Acquire takes a connection from db, sets app.current_tenant_id, and
// returns a cleanup that clears the setting (with [ClearTimeout]) and
// returns the connection to the pool. If setting or clearing fails,
// the connection is discarded: set_config is session-scoped, so a
// canceled or timed-out ExecContext may still have applied the GUC, and
// pool-level queriers would inherit it.
//
// A discard is logged at ERROR unless the request abandoned the
// connection rather than the database failing it. A set that ctx ended
// is the request's caller going away, and is returned without a record,
// as the RPC handlers return it. A clear that finds the session already
// gone, as a canceled query leaves it, is not recorded either: the
// driver refuses it with [driver.ErrBadConn], or, when an earlier query
// on conn was refused that way, database/sql has closed conn and answers
// [sql.ErrConnDone] without reaching the driver. Either way the
// connection is not pooled again, and the GUC went with the session.
//
// On a bounded pool it first waits, under ctx, for one of the slots
// that keep a connection free for pool-level queriers (see the package
// documentation). The cleanup may be called more than once.
func Acquire(ctx context.Context, db *sql.DB, tenantID uuid.UUID, logger *slog.Logger) (*sql.Conn, func(), error) {
	logger = loggerOrDefault(logger)

	slots := pinSlots(db)
	if slots != nil {
		select {
		case slots <- struct{}{}:
		case <-ctx.Done():
			return nil, func() {}, ctx.Err()
		}
	}
	unpin := func() {
		if slots != nil {
			<-slots
		}
	}

	conn, err := db.Conn(ctx)
	if err != nil {
		unpin()
		return nil, func() {}, err
	}

	if _, err := conn.ExecContext(ctx, SetTenantSQL, tenantID.String()); err != nil {
		if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
			logger.ErrorContext(ctx, "failed to set app.current_tenant_id; discarding connection", "error", err)
		}
		discard(conn, logger)
		unpin()
		return nil, func() {}, err
	}

	var once sync.Once
	return conn, func() {
		once.Do(func() {
			release(conn, logger, ClearTimeout)
			unpin()
		})
	}, nil
}

// slotsByPool holds, per pool, the semaphore Acquire pins a connection
// under. Pools live as long as the process, so an entry is never removed.
var slotsByPool sync.Map // map[*sql.DB]chan struct{}

// pinSlots returns the semaphore for db, sized one below the bound the pool
// was opened with (sqldb.Open sets it), or nil for a pool with no bound,
// where a borrower never waits and nothing needs to be kept free. A pool of
// one has no connection to spare and gets no semaphore either; sqldb refuses
// to open one.
//
// The size is read when the pool is first acquired from, so a bound changed
// with SetMaxOpenConns after that is not followed.
func pinSlots(db *sql.DB) chan struct{} {
	maxOpen := db.Stats().MaxOpenConnections
	if maxOpen <= 1 {
		return nil
	}
	if slots, ok := slotsByPool.Load(db); ok {
		return slots.(chan struct{})
	}
	slots, _ := slotsByPool.LoadOrStore(db, make(chan struct{}, maxOpen-1))
	return slots.(chan struct{})
}

// SetUser binds a tenant-scoped request connection to an authenticated member.
// It is only needed for relations whose RLS policy additionally isolates rows
// by app.current_user_id. Release clears it before the connection returns to
// the pool.
func SetUser(ctx context.Context, conn *sql.Conn, userID uuid.UUID) error {
	if conn == nil {
		return errors.New("tenant connection is nil")
	}
	_, err := conn.ExecContext(ctx, SetUserSQL, userID.String())
	return err
}

// Release clears app.current_tenant_id with [ClearTimeout] and returns
// conn to the pool, or discards it when the reset fails. Prefer the
// cleanup from [Acquire] at call sites that also set the GUC.
func Release(conn *sql.Conn, logger *slog.Logger) {
	release(conn, loggerOrDefault(logger), ClearTimeout)
}

func release(conn *sql.Conn, logger *slog.Logger, timeout time.Duration) {
	if conn == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	if _, err := conn.ExecContext(ctx, ClearUserSQL); err != nil {
		logClearFailure(logger, "failed to clear app.current_user_id; discarding connection", err)
		discard(conn, logger)
		return
	}

	if _, err := conn.ExecContext(ctx, ClearTenantSQL); err != nil {
		logClearFailure(logger, "failed to clear app.current_tenant_id; discarding connection", err)
		discard(conn, logger)
		return
	}

	if err := conn.Close(); err != nil {
		logger.Error("failed to return tenant-scoped connection to pool", "error", err)
	}
}

// logClearFailure logs a clear that failed, unless it was refused because
// the session was already gone: by the driver with [driver.ErrBadConn], or
// by database/sql with [sql.ErrConnDone] once it closed conn after an
// earlier query was refused that way (see [Acquire]). A clear that timed
// out is still an error: the session was there and did not answer.
func logClearFailure(logger *slog.Logger, msg string, err error) {
	if errors.Is(err, driver.ErrBadConn) || errors.Is(err, sql.ErrConnDone) {
		return
	}
	logger.Error(msg, "error", err)
}

// discard marks the underlying driver connection bad so database/sql
// closes it instead of putting it back in the idle pool. There is no
// public "do not reuse" API on *sql.Conn; returning driver.ErrBadConn
// from Raw is the supported signal.
func discard(conn *sql.Conn, logger *slog.Logger) {
	err := conn.Raw(func(any) error { return driver.ErrBadConn })
	if err == nil || errors.Is(err, driver.ErrBadConn) || errors.Is(err, sql.ErrConnDone) {
		return
	}
	logger.Error("failed to discard tenant-scoped connection", "error", err)
}

func loggerOrDefault(logger *slog.Logger) *slog.Logger {
	if logger == nil {
		return slog.Default()
	}
	return logger
}
