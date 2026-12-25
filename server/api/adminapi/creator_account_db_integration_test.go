package adminapi

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) createCreator(t *testing.T, tenant adminDBTenant, name string) *publiraadminv1.CreateCreatorResponse {
	t.Helper()

	res, err := e.creatorClient().CreateCreator(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateCreatorRequest{
		Tenant: tenant.tenantContext(),
		Name:   name,
	})
	if err != nil {
		t.Fatalf("CreateCreator %q: %v", name, err)
	}
	return res
}

func (e *adminDBEnv) linkCreatorAccount(tenant adminDBTenant, creatorID string, reader testutil.TenantUser) (*publiraadminv1.LinkCreatorAccountResponse, error) {
	return e.creatorClient().LinkCreatorAccount(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.LinkCreatorAccountRequest{
		Tenant:    tenant.tenantContext(),
		CreatorId: creatorID,
		ReaderId:  reader.ID.String(),
	})
}

func (e *adminDBEnv) unlinkCreatorAccount(tenant adminDBTenant, creatorID string, reader testutil.TenantUser) (*publiraadminv1.UnlinkCreatorAccountResponse, error) {
	return e.creatorClient().UnlinkCreatorAccount(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UnlinkCreatorAccountRequest{
		Tenant:    tenant.tenantContext(),
		CreatorId: creatorID,
		ReaderId:  reader.ID.String(),
	})
}

func (e *adminDBEnv) creatorAccountsOf(t *testing.T, tenant adminDBTenant, creatorPublicID string) []*publiraadminv1.CreatorAccount {
	t.Helper()
	return e.creatorAccountsWithBearer(t, tenant.token(), tenant, creatorPublicID)
}

// creatorAccountsWithBearer reads the creator's links with any credential the
// admin API takes, a tenant's API key included.
func (e *adminDBEnv) creatorAccountsWithBearer(t *testing.T, bearer string, tenant adminDBTenant, creatorPublicID string) []*publiraadminv1.CreatorAccount {
	t.Helper()

	res, err := e.creatorClient().GetCreator(testutil.WithBearer(context.Background(), bearer), &publiraadminv1.GetCreatorRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: creatorPublicID,
	})
	if err != nil {
		t.Fatalf("GetCreator %s: %v", creatorPublicID, err)
	}
	return res.Accounts
}

func creatorAccountReaderPublicIDs(accounts []*publiraadminv1.CreatorAccount) []string {
	ids := make([]string, 0, len(accounts))
	for _, account := range accounts {
		ids = append(ids, account.Reader.PublicId)
	}
	return ids
}

func TestDBLinkAndUnlinkCreatorAccountsAreAudited(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "CATENANT0001", "creator-accounts.example.com", "Creator Accounts", "CAADMIN00001", "admin@creator-accounts.example.com")
	penName := env.createCreator(t, admin, "Shared Pen Name").Creator
	ownName := env.createCreator(t, admin, "Own Name").Creator
	alice := env.PG.SeedEndUser(t, admin.Tenant.ID, "CAALICE00001", "alice@creator-accounts.example.com", "Alice")
	bob := env.PG.SeedEndUser(t, admin.Tenant.ID, "CABOB0000001", "bob@creator-accounts.example.com", "Bob")

	// A shared pen name is held by two people, and one of them also writes
	// under a name of their own.
	for _, reader := range []testutil.TenantUser{alice, bob} {
		if _, err := env.linkCreatorAccount(admin, penName.Id, reader); err != nil {
			t.Fatalf("LinkCreatorAccount %s to the pen name: %v", reader.PublicID, err)
		}
	}
	linked, err := env.linkCreatorAccount(admin, ownName.Id, alice)
	if err != nil {
		t.Fatalf("LinkCreatorAccount alice to her own name: %v", err)
	}
	if got := creatorAccountReaderPublicIDs(linked.Accounts); !slices.Equal(got, []string{alice.PublicID}) {
		t.Fatalf("link response accounts = %v, want %s", got, alice.PublicID)
	}

	// Linking the same pair again changes nothing and records nothing.
	again, err := env.linkCreatorAccount(admin, penName.Id, alice)
	if err != nil {
		t.Fatalf("LinkCreatorAccount the same pair again: %v", err)
	}
	if got := creatorAccountReaderPublicIDs(again.Accounts); !slices.Equal(got, []string{alice.PublicID, bob.PublicID}) {
		t.Fatalf("relink response accounts = %v, want alice then bob", got)
	}

	accounts := env.creatorAccountsOf(t, admin, penName.PublicId)
	if got := creatorAccountReaderPublicIDs(accounts); !slices.Equal(got, []string{alice.PublicID, bob.PublicID}) {
		t.Fatalf("GetCreator accounts = %v, want alice then bob", got)
	}
	if accounts[0].Reader.Id != alice.ID.String() || accounts[0].Reader.Email != alice.Email || accounts[0].LinkedAt == "" {
		t.Fatalf("first account = %+v, want alice with a link time", accounts[0])
	}

	unlinked, err := env.unlinkCreatorAccount(admin, penName.Id, alice)
	if err != nil {
		t.Fatalf("UnlinkCreatorAccount: %v", err)
	}
	if got := creatorAccountReaderPublicIDs(unlinked.Accounts); !slices.Equal(got, []string{bob.PublicID}) {
		t.Fatalf("unlink response accounts = %v, want bob", got)
	}
	// Unlinking a pair that is not linked changes nothing and records nothing.
	if _, err := env.unlinkCreatorAccount(admin, penName.Id, alice); err != nil {
		t.Fatalf("UnlinkCreatorAccount a pair that is not linked: %v", err)
	}
	if got := creatorAccountReaderPublicIDs(env.creatorAccountsOf(t, admin, ownName.PublicId)); !slices.Equal(got, []string{alice.PublicID}) {
		t.Fatalf("own name accounts after unlinking the pen name = %v, want alice", got)
	}

	var entries []*publiraadminv1.AdminAuditLog
	for _, entry := range env.readerAuditLogs(t, admin) {
		if entry.TargetType == "creator_account" {
			entries = append(entries, entry)
		}
	}
	want := []struct{ action, targetID string }{
		{"creator_account_unlinked", penName.PublicId + "/" + alice.PublicID},
		{"creator_account_linked", ownName.PublicId + "/" + alice.PublicID},
		{"creator_account_linked", penName.PublicId + "/" + bob.PublicID},
		{"creator_account_linked", penName.PublicId + "/" + alice.PublicID},
	}
	if len(entries) != len(want) {
		t.Fatalf("creator account audit entries = %+v, want %d", entries, len(want))
	}
	// Newest first.
	for i, w := range want {
		entry := entries[i]
		if entry.Action != w.action || entry.TargetId != w.targetID || entry.ActorUserPublicId != admin.User.PublicID || entry.Outcome != "success" {
			t.Fatalf("audit entry %d = %+v, want a successful %s of %s by %s", i, entry, w.action, w.targetID, admin.User.PublicID)
		}
	}
}

func TestDBLinkCreatorAccountRefusesAnythingButAnActiveReaderOfTheTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	mine := env.createCreator(t, first, "Tenant A Creator").Creator
	theirs := env.createCreator(t, second, "Tenant B Creator").Creator
	reader := env.PG.SeedEndUser(t, first.Tenant.ID, "CXREADER0001", "reader@tenant-a.example.com", "Reader")
	outsider := env.PG.SeedEndUser(t, second.Tenant.ID, "CXREADER0002", "reader@tenant-b.example.com", "Outsider")
	editor := env.PG.SeedTenantUser(t, first.Tenant.ID, "CXEDITOR0001", "editor@tenant-a.example.com", "Editor", auth.RoleTenantEditor)
	unverified := env.PG.SeedUnverifiedEndUser(t, first.Tenant.ID, "CXREADER0003", "unverified@tenant-a.example.com", "Unverified")

	cases := []struct {
		name      string
		creatorID string
		reader    testutil.TenantUser
		want      connect.Code
	}{
		{"an account of another tenant", mine.Id, outsider, connect.CodeNotFound},
		{"a creator of another tenant", theirs.Id, reader, connect.CodeNotFound},
		{"a staff account", mine.Id, editor, connect.CodeNotFound},
		{"a reader who has not confirmed their address", mine.Id, unverified, connect.CodeFailedPrecondition},
	}
	for _, tc := range cases {
		if _, err := env.linkCreatorAccount(first, tc.creatorID, tc.reader); connect.CodeOf(err) != tc.want {
			t.Fatalf("link %s error = %v, want %v", tc.name, err, tc.want)
		}
	}
	if _, err := env.unlinkCreatorAccount(first, theirs.Id, reader); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unlink from a creator of another tenant error = %v, want not_found", err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM creator_accounts"); count != 0 {
		t.Fatalf("creator accounts = %d, want none", count)
	}
}

// Readers are the tenant admin's to see, so an editor can neither change a
// link nor read who is linked, and an auditor and a catalog:read API key, which
// may both read the Author, are answered it without the linked accounts.
func TestDBCreatorAccountsAreTheTenantAdminsAlone(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "CETENANT0001", "creator-editor.example.com", "Creator Editor", "CEADMIN00001", "admin@creator-editor.example.com")
	editor := admin.as(env.PG.SeedTenantUser(t, admin.Tenant.ID, "CEEDITOR0001", "editor@creator-editor.example.com", "Editor", auth.RoleTenantEditor))
	creator := env.createCreator(t, admin, "Pen Name").Creator
	auditor := admin.as(env.PG.SeedTenantUser(t, admin.Tenant.ID, "CEAUDITOR001", "auditor@creator-editor.example.com", "Auditor", auth.RoleTenantAuditor))
	catalogKey := createAPIKey(t, env, admin, publiraadminv1.ApiKeyScope_API_KEY_SCOPE_CATALOG_READ).Key
	reader := env.PG.SeedEndUser(t, admin.Tenant.ID, "CEREADER0001", "reader@creator-editor.example.com", "Reader")

	if _, err := env.linkCreatorAccount(editor, creator.Id, reader); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("editor link error = %v, want permission_denied", err)
	}
	if _, err := env.linkCreatorAccount(admin, creator.Id, reader); err != nil {
		t.Fatalf("LinkCreatorAccount: %v", err)
	}
	if _, err := env.unlinkCreatorAccount(editor, creator.Id, reader); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("editor unlink error = %v, want permission_denied", err)
	}
	if got := env.creatorAccountsOf(t, editor, creator.PublicId); len(got) != 0 {
		t.Fatalf("editor GetCreator accounts = %+v, want none", got)
	}
	if got := env.creatorAccountsOf(t, auditor, creator.PublicId); len(got) != 0 {
		t.Fatalf("auditor GetCreator accounts = %+v, want none", got)
	}
	if got := env.creatorAccountsWithBearer(t, catalogKey, admin, creator.PublicId); len(got) != 0 {
		t.Fatalf("catalog:read API key GetCreator accounts = %+v, want none", got)
	}
	if got := creatorAccountReaderPublicIDs(env.creatorAccountsOf(t, admin, creator.PublicId)); !slices.Equal(got, []string{reader.PublicID}) {
		t.Fatalf("admin GetCreator accounts = %v, want %s", got, reader.PublicID)
	}
}

// linkSeededCreators stores count new creators and links them all to the
// reader.
func (e *adminDBEnv) linkSeededCreators(t *testing.T, tenant adminDBTenant, reader testutil.TenantUser, count int) {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		WITH seeded AS (
			INSERT INTO creators (id, tenant_id, public_id, name)
			SELECT uuidv7(), $1, 'SEEDCR' || lpad(n::text, 6, '0'), 'Seeded ' || n
			FROM generate_series(1, $3::int) AS n
			RETURNING id
		)
		INSERT INTO creator_accounts (tenant_id, creator_id, user_id)
		SELECT $1, id, $2 FROM seeded
	`, tenant.Tenant.ID, reader.ID, count); err != nil {
		t.Fatalf("link %d seeded creators: %v", count, err)
	}
}

func TestDBLinkCreatorAccountRefusesAnAccountAtTheBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "CLTENANT0001", "creator-limit.example.com", "Creator Limit", "CLADMIN00001", "admin@creator-limit.example.com")
	last := env.createCreator(t, admin, "Last Name").Creator
	past := env.createCreator(t, admin, "One Name Too Many").Creator
	agent := env.PG.SeedEndUser(t, admin.Tenant.ID, "CLAGENT00001", "agent@creator-limit.example.com", "Agent")
	other := env.PG.SeedEndUser(t, admin.Tenant.ID, "CLOTHER00001", "other@creator-limit.example.com", "Other")
	env.linkSeededCreators(t, admin, agent, maxCreatorsPerAccount-1)

	if _, err := env.linkCreatorAccount(admin, last.Id, agent); err != nil {
		t.Fatalf("LinkCreatorAccount up to the bound: %v", err)
	}
	_, err := env.linkCreatorAccount(admin, past.Id, agent)
	if reason := errorInfoReason(t, err); connect.CodeOf(err) != connect.CodeFailedPrecondition || reason != rpcerrors.ReasonCreatorAccountLimit {
		t.Fatalf("LinkCreatorAccount past the bound = %v (reason %q), want failed_precondition %s", err, reason, rpcerrors.ReasonCreatorAccountLimit)
	}
	if got := env.creatorAccountsOf(t, admin, past.PublicId); len(got) != 0 {
		t.Fatalf("accounts after the refused link = %v, want none", creatorAccountReaderPublicIDs(got))
	}

	// A pair already linked stays so, and the bound is each account's own.
	if _, err := env.linkCreatorAccount(admin, last.Id, agent); err != nil {
		t.Fatalf("LinkCreatorAccount a linked pair again at the bound: %v", err)
	}
	if _, err := env.linkCreatorAccount(admin, past.Id, other); err != nil {
		t.Fatalf("LinkCreatorAccount for an account below the bound: %v", err)
	}
}

func TestDBConcurrentCreatorAccountLinksStopAtTheBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "CNTENANT0001", "creator-race.example.com", "Creator Race", "CNADMIN00001", "admin@creator-race.example.com")
	agent := env.PG.SeedEndUser(t, admin.Tenant.ID, "CNAGENT00001", "agent@creator-race.example.com", "Agent")
	env.linkSeededCreators(t, admin, agent, maxCreatorsPerAccount-1)
	creators := make([]string, 4)
	for i := range creators {
		creators[i] = env.createCreator(t, admin, fmt.Sprintf("Concurrent %d", i)).Creator.Id
	}

	errs := make([]error, len(creators))
	var wg sync.WaitGroup
	for i, creatorID := range creators {
		wg.Go(func() {
			_, errs[i] = env.linkCreatorAccount(admin, creatorID, agent)
		})
	}
	wg.Wait()

	linked := 0
	for _, err := range errs {
		if err == nil {
			linked++
			continue
		}
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("concurrent LinkCreatorAccount error = %v, want failed_precondition", err)
		}
	}
	if linked != 1 {
		t.Fatalf("concurrent links stored = %d, want the 1 the bound had room for", linked)
	}
}
