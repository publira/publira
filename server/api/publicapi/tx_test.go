package publicapi

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"regexp"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantconn"
)

func TestBeginTenantTxUsesContextConn(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	ctx := context.Background()
	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("db.Conn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	mock.ExpectBegin()
	mock.ExpectCommit()

	// No pool on the server: a fallback to s.db would fail.
	tx, err := (&apiServer{}).beginTenantTx(rpcmiddleware.WithTenantConn(ctx, conn))
	if err != nil {
		t.Fatalf("beginTenantTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	assertPublicExpectations(t, mock)
}

// A server holding a pool still refuses to begin on it: a connection borrowed
// from the pool has never set app.current_tenant_id.
func TestBeginTenantTxRequiresTenantConn(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	if _, err := (&apiServer{db: db}).beginTenantTx(context.Background()); err == nil {
		t.Fatal("beginTenantTx succeeded on the pool, without a tenant-scoped connection")
	}
	assertPublicExpectations(t, mock)
}

// Every reader-scoped handler shares the message, so the line has to say which
// of them failed.
func TestScopeReaderUserLogsWhatItWasScopingFor(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	ctx := context.Background()
	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatalf("db.Conn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	userID := uuid.New()
	mock.ExpectExec(regexp.QuoteMeta(tenantconn.SetUserSQL)).WithArgs(userID.String()).WillReturnError(errors.New("connection lost"))

	var logs bytes.Buffer
	server := &apiServer{logger: slog.New(slog.NewTextHandler(&logs, nil))}
	err = server.scopeReaderUser(rpcmiddleware.WithTenantConn(ctx, conn), userID, "rating")
	if got := connect.CodeOf(err); got != connect.CodeInternal {
		t.Fatalf("scopeReaderUser = %v, want code %v", err, connect.CodeInternal)
	}
	for _, want := range []string{"purpose=rating", "user_id=" + userID.String()} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("log %q does not contain %q", logs.String(), want)
		}
	}
	assertPublicExpectations(t, mock)
}
