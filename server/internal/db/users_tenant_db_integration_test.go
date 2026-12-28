package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// Every account belongs to a tenant. One stored without a tenant would be
// hidden from every tenant's reads by row-level security, and could share its
// address with another.
func TestDBUsersRefuseAnAccountWithoutATenant(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	_, err := pg.DB.ExecContext(ctx, `
		INSERT INTO users (id, public_id, email, password_hash, name)
		VALUES ($1, 'ENDUSERA0001', 'reader@example.com', '', 'Reader')
	`, uuid.Must(uuid.NewV7()))
	if !isNotNullViolation(err) || columnName(err) != "tenant_id" {
		t.Fatalf("insert without a tenant error = %v (%s), want not_null_violation of tenant_id", err, columnName(err))
	}
}
