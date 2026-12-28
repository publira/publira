package dbtest

import (
	"context"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

// The log runs across every tenant, so naming a page's targets has to look
// each reader up by key rather than read all of users.
func TestDBListPlatformAuditLogsLooksTheTargetUserUpByKey(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	conn, err := pg.DB.Conn(ctx)
	if err != nil {
		t.Fatalf("conn: %v", err)
	}
	defer conn.Close() //nolint:errcheck
	if _, err := conn.ExecContext(ctx, `SET enable_seqscan = off`); err != nil {
		t.Fatalf("disable sequential scans: %v", err)
	}
	// With sequential scans off, a join that cannot use the key still walks
	// the whole of users_pkey, so the index has to come with a condition.
	lookup := regexp.MustCompile(`using users_pkey on users target_u .*\n\s+Index Cond: `)
	for name, query := range map[string]string{
		"ListPlatformAuditLogsDescAcrossTenants": dbmodels.ListPlatformAuditLogsDescAcrossTenants,
		"ListPlatformAuditLogsAscAcrossTenants":  dbmodels.ListPlatformAuditLogsAscAcrossTenants,
	} {
		plan := explain(ctx, t, conn, query,
			nil, nil, nil, nil, nil, nil, false, nil, 21)
		if !lookup.MatchString(plan) {
			t.Fatalf("%s does not look the target user up by users_pkey:\n%s", name, plan)
		}
	}
}

// An entry about an install-wide setting has a target that is not a UUID, and
// is listed beside the entries whose target is looked up by its key.
func TestDBListPlatformAuditLogsNamesEachKindOfTarget(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedProvenEndUser(t, tenant.ID, "TAREADER", "reader@example.com", "Reader A")

	queries := dbmodels.New(pg.OpenPlatformDB(t))
	for _, target := range []struct{ kind, id string }{
		{"operator", operator.ID.String()},
		{"tenant", tenant.ID.String()},
		{"user", reader.ID.String()},
		{"user", uuid.NewString()},
		{"platform_config", "platform"},
		{"", ""},
	} {
		if err := auditlog.WritePlatform(ctx, queries, nil, auditlog.SystemPlatformActor.Entry(auditlog.PlatformEntry{
			Action:     "target_test",
			TargetType: target.kind,
			TargetID:   target.id,
			Outcome:    auditlog.OutcomeSuccess,
		})); err != nil {
			t.Fatalf("WritePlatform for %q: %v", target.kind, err)
		}
	}
	want := []string{
		"operator PLATUSER001 Platform Operator",
		"tenant TENANTA Tenant A",
		"user TAREADER Reader A",
		"user  ",
		"platform_config  ",
		"  ",
	}

	oldestFirst, err := queries.ListPlatformAuditLogsAscAcrossTenants(ctx, dbmodels.ListPlatformAuditLogsAscAcrossTenantsParams{Limit: 10})
	if err != nil {
		t.Fatalf("ListPlatformAuditLogsAscAcrossTenants: %v", err)
	}
	got := make([]string, 0, len(oldestFirst))
	for _, row := range oldestFirst {
		got = append(got, row.TargetType.String+" "+row.TargetPublicID+" "+row.TargetName)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("targets oldest first = %q, want %q", got, want)
	}

	newestFirst, err := queries.ListPlatformAuditLogsDescAcrossTenants(ctx, dbmodels.ListPlatformAuditLogsDescAcrossTenantsParams{Limit: 10})
	if err != nil {
		t.Fatalf("ListPlatformAuditLogsDescAcrossTenants: %v", err)
	}
	got = got[:0]
	for _, row := range newestFirst {
		got = append(got, row.TargetType.String+" "+row.TargetPublicID+" "+row.TargetName)
	}
	slices.Reverse(want)
	if !slices.Equal(got, want) {
		t.Fatalf("targets newest first = %q, want %q", got, want)
	}
}
