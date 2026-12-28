package auditlog_test

import (
	"bytes"
	"context"
	"database/sql"
	"log/slog"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/tenantconn"
	"github.com/publira/publira/server/internal/testutil"
)

// committedThenTimedOut writes each entry to the database the way the
// recorder's own connections do, and reports the first write as timed out
// after it committed: the database stored the row, but the recorder stopped
// waiting before it was told so.
type committedThenTimedOut struct {
	platform *sql.DB
	admin    *sql.DB
	writes   atomic.Int32
}

func (q *committedThenTimedOut) InsertPlatformAuditLog(ctx context.Context, params dbmodels.InsertPlatformAuditLogParams) error {
	if err := dbmodels.New(q.platform).InsertPlatformAuditLog(ctx, params); err != nil {
		return err
	}
	return q.reportFirstAsTimedOut()
}

func (q *committedThenTimedOut) InsertAuditLog(ctx context.Context, params dbmodels.InsertAuditLogParams) error {
	conn, release, err := tenantconn.Acquire(ctx, q.admin, params.TenantID, nil)
	if err != nil {
		return err
	}
	defer release()
	if err := dbmodels.New(conn).InsertAuditLog(ctx, params); err != nil {
		return err
	}
	return q.reportFirstAsTimedOut()
}

func (q *committedThenTimedOut) reportFirstAsTimedOut() error {
	if q.writes.Add(1) == 1 {
		return context.DeadlineExceeded
	}
	return nil
}

// An entry whose first write committed and then timed out is retried with the
// same ID. The retry finds the row and counts the entry as persisted, so the
// entry is stored once and nothing reports it dropped.
func TestDBAsyncRecorderCountsATimedOutWriteThatCommittedAsPersisted(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "ARTTENANT001", "retried-audit.example.com", "Retried Audit")

	for _, tc := range []struct {
		name   string
		record func(*auditlog.AsyncRecorder)
		count  string
	}{
		{
			name: "platform",
			record: func(r *auditlog.AsyncRecorder) {
				r.RecordPlatform(context.Background(), auditlog.SystemPlatformActor.Entry(auditlog.PlatformEntry{
					Action:  "operator_reauthenticated",
					Outcome: auditlog.OutcomeSuccess,
				}))
			},
			count: `SELECT count(*) FROM platform_audit_logs WHERE action = 'operator_reauthenticated'`,
		},
		{
			name: "tenant",
			record: func(r *auditlog.AsyncRecorder) {
				r.RecordTenant(context.Background(), auditlog.TenantEntry{
					TenantID:  tenant.ID,
					ActorRole: auditlog.RoleSystem,
					Action:    "series.publish",
					Outcome:   auditlog.OutcomeSuccess,
				})
			},
			count: `SELECT count(*) FROM audit_logs WHERE action = 'series.publish'`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			queries := &committedThenTimedOut{platform: pg.OpenPlatformDB(t), admin: pg.OpenAdminDB(t)}
			recorder := auditlog.NewAsyncWithConfig(queries, nil, slog.New(slog.NewTextHandler(&logs, nil)), auditlog.AsyncConfig{
				WriteTimeout: 10 * time.Second,
				MaxAttempts:  3,
				RetryDelay:   time.Millisecond,
			})

			tc.record(recorder)
			recorder.Close()

			if got := queries.writes.Load(); got != 2 {
				t.Fatalf("write attempts = %d, want the timed-out one and one retry", got)
			}
			metrics := recorder.Metrics()
			if persisted, dropped := metrics.Persisted.Load(), metrics.Dropped.Load(); persisted != 1 || dropped != 0 {
				t.Fatalf("persisted = %d, dropped = %d, want the entry persisted and nothing dropped", persisted, dropped)
			}
			if strings.Contains(logs.String(), "level=ERROR") {
				t.Fatalf("recorder logged an error for an entry it stored:\n%s", logs.String())
			}
			var rows int
			if err := pg.DB.QueryRowContext(t.Context(), tc.count).Scan(&rows); err != nil {
				t.Fatalf("count the stored entries: %v", err)
			}
			if rows != 1 {
				t.Fatalf("stored entries = %d, want the entry stored once", rows)
			}
		})
	}
}
