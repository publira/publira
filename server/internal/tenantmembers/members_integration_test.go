package tenantmembers

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// Two administrators demoting each other at the same moment would each see the
// other one left. The second has to wait for the first and then be refused.
func TestUpdateRoleKeepsAnAdminWhenTwoAdminsDemoteEachOther(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	first := pg.SeedTenantAdmin(t, tenant.ID, "TAFIRST", "first@tenant-a.example.com", "First")
	second := pg.SeedTenantAdmin(t, tenant.ID, "TASECOND", "second@tenant-a.example.com", "Second")

	firstTx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer firstTx.Rollback() //nolint:errcheck
	if _, err := UpdateRole(ctx, firstTx, UpdateRoleParams{
		TenantID: tenant.ID, UserPublicID: second.PublicID, Role: auth.RoleTenantEditor, KeepAnAdmin: true,
	}); err != nil {
		t.Fatalf("first admin demotes the second: %v", err)
	}

	secondResult := make(chan error, 1)
	go func() {
		tx, err := pg.DB.BeginTx(ctx, nil)
		if err != nil {
			secondResult <- err
			return
		}
		defer tx.Rollback() //nolint:errcheck
		_, err = UpdateRole(ctx, tx, UpdateRoleParams{
			TenantID: tenant.ID, UserPublicID: first.PublicID, Role: auth.RoleTenantEditor, KeepAnAdmin: true,
		})
		if err == nil {
			err = tx.Commit()
		}
		secondResult <- err
	}()

	waitForAdvisoryLockWaiter(t, pg)
	if err := firstTx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	select {
	case err := <-secondResult:
		if !errors.Is(err, ErrLastAdmin) {
			t.Fatalf("second admin demotes the first: err = %v, want ErrLastAdmin", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the second demotion never finished")
	}
}

// A Platform Console removal is not refused for taking the last tenant_admin
// away, but it still takes the administrator lock, so a tenant administrator's
// demotion of themselves waits for it and then counts the administrator it
// removed as gone, instead of leaving the tenant with no tenant_admin at all.
func TestUpdateRoleKeepsAnAdminWhenThePlatformRemovesTheOther(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	first := pg.SeedTenantAdmin(t, tenant.ID, "TAFIRST", "first@tenant-a.example.com", "First")
	second := pg.SeedTenantAdmin(t, tenant.ID, "TASECOND", "second@tenant-a.example.com", "Second")

	platformTx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer platformTx.Rollback() //nolint:errcheck
	if _, err := Remove(ctx, platformTx, RemoveParams{TenantID: tenant.ID, UserID: first.ID}); err != nil {
		t.Fatalf("the platform removes the first admin: %v", err)
	}

	demotion := make(chan error, 1)
	go func() {
		tx, err := pg.DB.BeginTx(ctx, nil)
		if err != nil {
			demotion <- err
			return
		}
		defer tx.Rollback() //nolint:errcheck
		_, err = UpdateRole(ctx, tx, UpdateRoleParams{
			TenantID: tenant.ID, UserID: second.ID, Role: auth.RoleTenantEditor, KeepAnAdmin: true,
		})
		if err == nil {
			err = tx.Commit()
		}
		demotion <- err
	}()

	waitForAdvisoryLockWaiter(t, pg)
	if err := platformTx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	select {
	case err := <-demotion:
		if !errors.Is(err, ErrLastAdmin) {
			t.Fatalf("the second admin demotes themselves: err = %v, want ErrLastAdmin", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the demotion never finished")
	}
	assertRoles(t, pg, first.ID)
	assertRoles(t, pg, second.ID, auth.RoleTenantAdmin)
}

// Two adds of one user at the same moment, each with its own role, would both
// find the user holding none and leave them holding both. The second has to
// wait for the first and then be refused.
func TestAddGivesOneRoleWhenTwoAddsOfOneUserRace(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	user := pg.SeedProvenEndUser(t, tenant.ID, "READER01", "staff@tenant-a.example.com", "Staff")

	firstTx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer firstTx.Rollback() //nolint:errcheck
	if _, err := Add(ctx, firstTx, AddParams{TenantID: tenant.ID, UserID: user.ID, Role: auth.RoleTenantEditor}); err != nil {
		t.Fatalf("first add: %v", err)
	}

	secondResult := make(chan error, 1)
	go func() {
		tx, err := pg.DB.BeginTx(ctx, nil)
		if err != nil {
			secondResult <- err
			return
		}
		defer tx.Rollback() //nolint:errcheck
		_, err = Add(ctx, tx, AddParams{TenantID: tenant.ID, UserID: user.ID, Role: auth.RoleTenantAuditor})
		if err == nil {
			err = tx.Commit()
		}
		secondResult <- err
	}()

	waitForAdvisoryLockWaiter(t, pg)
	if err := firstTx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	select {
	case err := <-secondResult:
		if !errors.Is(err, ErrAlreadyMember) {
			t.Fatalf("second add: err = %v, want ErrAlreadyMember", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the second add never finished")
	}
	assertRoles(t, pg, user.ID, auth.RoleTenantEditor)
}

// A member holding more than one console role is reported under the highest,
// as everything that checks what the member may do resolves it, not under
// whichever role sorts first.
func TestFindByEmailReportsTheHighestRole(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	const email = "staff@tenant-a.example.com"
	user := pg.SeedProvenEndUser(t, tenant.ID, "READER01", email, "Staff")
	q := dbmodels.New(pg.DB)
	for _, role := range []string{auth.RoleTenantEditor, auth.RoleTenantAuditor} {
		if _, err := q.CreateTenantUserRole(ctx, dbmodels.CreateTenantUserRoleParams{
			ID: uuid.Must(uuid.NewV7()), TenantID: tenant.ID, UserID: user.ID, Role: role,
		}); err != nil {
			t.Fatalf("CreateTenantUserRole %s: %v", role, err)
		}
	}

	member, found, err := FindByEmail(ctx, q, tenant.ID, email)
	if err != nil || !found {
		t.Fatalf("FindByEmail: found = %v, err = %v", found, err)
	}
	if member.Role != auth.RoleTenantEditor {
		t.Fatalf("Role = %q, want %q", member.Role, auth.RoleTenantEditor)
	}
}

func waitForAdvisoryLockWaiter(t *testing.T, pg *testutil.PostgresEnv) {
	t.Helper()

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		var waiting int
		if err := pg.DB.QueryRowContext(context.Background(),
			"SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
		).Scan(&waiting); err != nil {
			t.Fatalf("read pg_locks: %v", err)
		}
		if waiting > 0 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("the second change never waited for the administrator lock")
}
