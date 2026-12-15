package publicapi

import (
	"context"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"

	"github.com/publira/publira/server/internal/rpcmiddleware"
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
