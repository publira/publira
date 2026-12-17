package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// The list is defined by the absence of a tenant role, so a tenant member must
// never appear even though the row lives in the same table.
func TestDBListEndUsersExcludesTenantMembers(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")
	member := seedEndUser(t, pg, tenantID, "MEMBER000001", "member@example.com", "Tenant Member")
	seedTenantMember(t, pg, tenantID, member.ID, "tenant_editor")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	listResp, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{})
	if err != nil {
		t.Fatalf("ListEndUsers: %v", err)
	}
	publicIDs := endUserPublicIDs(listResp.Users)
	if !slices.Equal(publicIDs, []string{reader.PublicID}) {
		t.Fatalf("listed public IDs = %v, want only the end user %q", publicIDs, reader.PublicID)
	}
	if got := listResp.Users[0].TenantIds; !slices.Equal(got, []string{"TENANT000001"}) { //nolint:staticcheck // the previous release's console reads only this field
		t.Fatalf("tenant_ids = %v, want the tenant the user belongs to", got)
	}
	if got := listResp.Users[0]; got.TenantId != tenantID.String() || got.TenantPublicId != "TENANT000001" {
		t.Fatalf("tenant = %q / %q, want %s / TENANT000001", got.TenantId, got.TenantPublicId, tenantID)
	}
	if got := listResp.Users[0].TenantName; got != "Readers" {
		t.Fatalf("tenant_name = %q, want Readers", got)
	}
}

// The tenant filter names the tenant by primary key; the console of the
// previous release names it by public ID alone, and the key wins over its twin
// when a request carries both.
func TestDBListEndUsersFiltersByTenant(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	readersID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	writersID := seedTenant(t, pg, "TENANT000002", "writers.example.com", "Writers")
	reader := seedEndUser(t, pg, readersID, "ENDUSER00001", "reader@example.com", "Reader One")
	writer := seedEndUser(t, pg, writersID, "ENDUSER00002", "writer@example.com", "Writer One")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	for _, tc := range []struct {
		name string
		req  *publirasplatformv1.ListEndUsersRequest
		want []string
	}{
		{"by primary key", &publirasplatformv1.ListEndUsersRequest{TenantId: readersID.String()}, []string{reader.PublicID}},
		{"by public ID", &publirasplatformv1.ListEndUsersRequest{TenantPublicId: "TENANT000001"}, []string{reader.PublicID}},                                              //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"by both, naming two tenants", &publirasplatformv1.ListEndUsersRequest{TenantId: writersID.String(), TenantPublicId: "TENANT000001"}, []string{writer.PublicID}}, //nolint:staticcheck // exercise the deprecated field while the previous release still sends it
		{"by a key no tenant has", &publirasplatformv1.ListEndUsersRequest{TenantId: uuid.NewString()}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			listResp, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), tc.req)
			if err != nil {
				t.Fatalf("ListEndUsers: %v", err)
			}
			if got := endUserPublicIDs(listResp.Users); !slices.Equal(got, tc.want) {
				t.Fatalf("tenant filter public IDs = %v, want %v", got, tc.want)
			}
		})
	}

	_, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{TenantId: "TENANT000001"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListEndUsers with a tenant_id that is not an identifier: %v, want invalid_argument", err)
	}
}

// A request names an address as the person wrote it, and the person may hold
// an account on more than one tenant under spellings that reach one inbox: the
// filter has to find every one of them, and nothing else.
func TestDBListEndUsersFiltersByEmailAcrossTenants(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	readersID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	writersID := seedTenant(t, pg, "TENANT000002", "writers.example.com", "Writers")
	onReaders := seedEndUser(t, pg, readersID, "ENDUSER00001", "reader@example.com", "Reader on Readers")
	onWriters := seedEndUser(t, pg, writersID, "ENDUSER00002", "reader+news@example.com", "Reader on Writers")
	_ = seedEndUser(t, pg, readersID, "ENDUSER00003", "another@example.com", "Another Reader")
	_ = seedEndUser(t, pg, writersID, "ENDUSER00004", "reader@example.org", "Reader on Another Domain")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	list := func(t *testing.T, req *publirasplatformv1.ListEndUsersRequest) []string {
		t.Helper()
		resp, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), req)
		if err != nil {
			t.Fatalf("ListEndUsers: %v", err)
		}
		got := endUserPublicIDs(resp.Users)
		slices.Sort(got)
		return got
	}

	t.Run("matches every tenant's account under any spelling of the inbox", func(t *testing.T) {
		got := list(t, &publirasplatformv1.ListEndUsersRequest{Email: " READER+legal@example.COM "})
		if want := []string{onReaders.PublicID, onWriters.PublicID}; !slices.Equal(got, want) {
			t.Fatalf("email filter public IDs = %v, want %v", got, want)
		}
	})

	t.Run("combines with the tenant filter", func(t *testing.T) {
		got := list(t, &publirasplatformv1.ListEndUsersRequest{Email: "reader@example.com", TenantId: writersID.String()})
		if want := []string{onWriters.PublicID}; !slices.Equal(got, want) {
			t.Fatalf("email and tenant filter public IDs = %v, want %v", got, want)
		}
	})

	t.Run("returns nothing for an address no account holds", func(t *testing.T) {
		if got := list(t, &publirasplatformv1.ListEndUsersRequest{Email: "nobody@example.com"}); len(got) != 0 {
			t.Fatalf("email filter public IDs = %v, want none", got)
		}
	})
}

func TestDBListEndUsersPagesAreStableWhenCreatedAtTies(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	older := seedEndUser(t, pg, tenantID, "ENDUSER00001", "older@example.com", "Older")
	newer := seedEndUser(t, pg, tenantID, "ENDUSER00002", "newer@example.com", "Newer")
	tiedAt := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	setUserCreatedAt(t, pg, older.ID, tiedAt)
	setUserCreatedAt(t, pg, newer.ID, tiedAt)

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	first, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{
		Limit: 1,
	})
	if err != nil {
		t.Fatalf("ListEndUsers first page: %v", err)
	}
	second, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{
		Limit: 1,
		Token: first.NextToken,
	})
	if err != nil {
		t.Fatalf("ListEndUsers second page: %v", err)
	}
	got := append(endUserPublicIDs(first.Users), endUserPublicIDs(second.Users)...)
	want := []string{newer.PublicID, older.PublicID}
	if !slices.Equal(got, want) {
		t.Fatalf("adjacent pages = %v, want %v (id DESC on a created_at tie)", got, want)
	}
}

func TestDBListEndUsersFiltersByStatusAndUserIDs(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	active := seedEndUser(t, pg, tenantID, "ENDUSER00001", "active@example.com", "Active Reader")
	suspended := seedEndUser(t, pg, tenantID, "ENDUSER00002", "suspended@example.com", "Suspended Reader")
	setUserStatus(t, pg, suspended.PublicID, userStatusSuspended)

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	byStatus, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{
		Status: userStatusSuspended,
	})
	if err != nil {
		t.Fatalf("ListEndUsers by status: %v", err)
	}
	if got := endUserPublicIDs(byStatus.Users); !slices.Equal(got, []string{suspended.PublicID}) {
		t.Fatalf("status filter public IDs = %v, want only %q", got, suspended.PublicID)
	}

	byID, err := client.ListEndUsers(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.ListEndUsersRequest{
		UserIds: []string{active.ID.String(), active.ID.String(), "  "},
	})
	if err != nil {
		t.Fatalf("ListEndUsers by user_ids: %v", err)
	}
	if got := endUserPublicIDs(byID.Users); !slices.Equal(got, []string{active.PublicID}) {
		t.Fatalf("user_ids filter = %v, want only %q", got, active.PublicID)
	}
}

func TestDBSuspendAndUnsuspendEndUser(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	suspendResp, err := client.SuspendEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.SuspendEndUserRequest{
		UserId: reader.ID.String(),
	})
	if err != nil {
		t.Fatalf("SuspendEndUser: %v", err)
	}
	if suspendResp.User.Status != userStatusSuspended {
		t.Fatalf("status = %q, want %s", suspendResp.User.Status, userStatusSuspended)
	}

	// Suspension has to invalidate the reader's sessions as well as the flag.
	if got := userCredentialsVersion(t, pg, reader.ID); got <= reader.CredentialsVersion {
		t.Fatalf("credentials_version = %d, want a bump from %d", got, reader.CredentialsVersion)
	}

	unsuspendResp, err := client.UnsuspendEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.UnsuspendEndUserRequest{
		UserId: reader.ID.String(),
	})
	if err != nil {
		t.Fatalf("UnsuspendEndUser: %v", err)
	}
	if unsuspendResp.User.Status != userStatusActive {
		t.Fatalf("status = %q, want %s", unsuspendResp.User.Status, userStatusActive)
	}

	getResp, err := client.GetEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetEndUserRequest{
		PublicId: reader.PublicID,
	})
	if err != nil {
		t.Fatalf("GetEndUser: %v", err)
	}
	if getResp.User.Status != userStatusActive {
		t.Fatalf("GetEndUser status = %q, want %s", getResp.User.Status, userStatusActive)
	}
}

// A suspension or unsuspension that would change nothing is refused and
// leaves no entry, and the queries themselves refuse it, so one committed
// between the handler's read and its write is refused too.
func TestDBEndUserModerationRefusesNoOpChanges(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))
	queries := dbmodels.New(pg.DB)
	countEntries := func(action string) int {
		t.Helper()
		return countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs WHERE action = $1 AND target_id = $2`, action, reader.ID.String())
	}

	if _, err := client.UnsuspendEndUser(ctx, &publirasplatformv1.UnsuspendEndUserRequest{UserId: reader.ID.String()}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UnsuspendEndUser of an active reader code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := queries.UnsuspendUserByID(context.Background(), dbmodels.UnsuspendUserByIDParams{TenantID: tenantID, ID: reader.ID}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("UnsuspendUserByID of an active reader err = %v, want sql.ErrNoRows", err)
	}
	if got := countEntries("user_unsuspended"); got != 0 {
		t.Fatalf("user_unsuspended audit rows = %d, want 0", got)
	}

	if _, err := client.SuspendEndUser(ctx, &publirasplatformv1.SuspendEndUserRequest{UserId: reader.ID.String()}); err != nil {
		t.Fatalf("SuspendEndUser: %v", err)
	}
	version := userCredentialsVersion(t, pg, reader.ID)
	if _, err := client.SuspendEndUser(ctx, &publirasplatformv1.SuspendEndUserRequest{UserId: reader.ID.String()}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SuspendEndUser of a suspended reader code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := queries.SuspendUserByID(context.Background(), dbmodels.SuspendUserByIDParams{TenantID: tenantID, ID: reader.ID}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("SuspendUserByID of a suspended reader err = %v, want sql.ErrNoRows", err)
	}
	if got := countEntries("user_suspended"); got != 1 {
		t.Fatalf("user_suspended audit rows = %d, want 1", got)
	}
	if got := userCredentialsVersion(t, pg, reader.ID); got != version {
		t.Fatalf("credentials_version = %d, want %d left as the first suspension set it", got, version)
	}
}

// Lifting a suspension must not skip the address confirmation, so an
// unconfirmed reader goes back to the state VerifyUserEmail activates.
func TestDBUnsuspendUnconfirmedEndUserLeavesItInactive(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := pg.SeedUnverifiedEndUser(t, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	if _, err := client.SuspendEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.SuspendEndUserRequest{
		UserId: reader.ID.String(),
	}); err != nil {
		t.Fatalf("SuspendEndUser: %v", err)
	}
	unsuspendResp, err := client.UnsuspendEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.UnsuspendEndUserRequest{
		UserId: reader.ID.String(),
	})
	if err != nil {
		t.Fatalf("UnsuspendEndUser: %v", err)
	}
	if unsuspendResp.User.Status != userStatusInactive {
		t.Fatalf("status = %q, want %s", unsuspendResp.User.Status, userStatusInactive)
	}
	// The audit trail names the lifted suspension, not an activation that did not happen.
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs WHERE action = 'user_unsuspended' AND target_id = $1`, reader.ID.String()); got != 1 {
		t.Fatalf("user_unsuspended audit rows = %d, want 1", got)
	}

	// The same two statements VerifyUserEmail runs when the reader follows the link.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	queries := dbmodels.New(pg.DB)
	if _, err := queries.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        tenantID,
		ID:              reader.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		t.Fatalf("UpdateUserEmailVerifiedAtByID: %v", err)
	}
	if err := queries.ActivateInactiveUserByID(ctx, dbmodels.ActivateInactiveUserByIDParams{TenantID: tenantID, ID: reader.ID}); err != nil {
		t.Fatalf("ActivateInactiveUserByID: %v", err)
	}

	getResp, err := client.GetEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetEndUserRequest{
		PublicId: reader.PublicID,
	})
	if err != nil {
		t.Fatalf("GetEndUser: %v", err)
	}
	if getResp.User.Status != userStatusActive {
		t.Fatalf("GetEndUser status = %q, want %s", getResp.User.Status, userStatusActive)
	}
}

// Tenant members are managed from the tenant console, so the platform end-user
// RPCs refuse them instead of reaching into another console's data.
func TestDBEndUserOperationsRejectTenantMembers(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	member := seedEndUser(t, pg, tenantID, "MEMBER000001", "member@example.com", "Tenant Member")
	seedTenantMember(t, pg, tenantID, member.ID, "tenant_editor")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := client.SuspendEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.SuspendEndUserRequest{
		UserId: member.ID.String(),
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("SuspendEndUser code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.DeleteEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.DeleteEndUserRequest{
		UserId: member.ID.String(),
	}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteEndUser code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}

	stored, ok := userByPublicID(t, pg, member.PublicID)
	if !ok {
		t.Fatal("tenant member was removed, want it untouched")
	}
	if stored.Status != userStatusActive {
		t.Fatalf("tenant member status = %q, want %s", stored.Status, userStatusActive)
	}
}

// The delete is physical, and the rows hanging off the user go with it through
// the ON DELETE CASCADE foreign keys.
func TestDBDeleteEndUserCascadesRelatedRows(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")
	kept := seedEndUser(t, pg, tenantID, "ENDUSER00002", "kept@example.com", "Reader Two")
	seedUserNotificationSetting(t, pg, tenantID, reader.ID)
	seedUserNotificationSetting(t, pg, tenantID, kept.ID)

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	deleteResp, err := client.DeleteEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.DeleteEndUserRequest{
		UserId: reader.ID.String(),
	})
	if err != nil {
		t.Fatalf("DeleteEndUser: %v", err)
	}
	if deleteResp.PublicId != reader.PublicID {
		t.Fatalf("deleted public_id = %q, want %q", deleteResp.PublicId, reader.PublicID)
	}

	if _, ok := userByPublicID(t, pg, reader.PublicID); ok {
		t.Fatal("deleted user is still readable, want the row gone")
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM user_notification_settings WHERE user_id = $1", reader.ID); got != 0 {
		t.Fatalf("notification settings for the deleted user = %d, want 0", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM user_notification_settings WHERE user_id = $1", kept.ID); got != 1 {
		t.Fatalf("notification settings for the other user = %d, want 1", got)
	}

	_, err = client.GetEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.GetEndUserRequest{
		PublicId: reader.PublicID,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetEndUser after delete code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

// Purchases are the exception to that cascade. They are commerce records the
// day's revenue figures are recomputed from, so the delete takes the buyer off
// them and leaves them where they are.
func TestDBDeleteEndUserKeepsThePurchasesWithoutTheBuyer(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")
	series := pg.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIESPUB001", Published: true})
	episode := pg.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODE00001",
		Price:    500,
		Status:   testutil.EpisodeStatusPublished,
	})
	pg.SeedPurchase(t, tenantID, reader.ID, episode.ID, 500)

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	if _, err := client.DeleteEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.DeleteEndUserRequest{
		UserId: reader.ID.String(),
	}); err != nil {
		t.Fatalf("DeleteEndUser for a reader who bought an episode: %v", err)
	}

	if _, ok := userByPublicID(t, pg, reader.PublicID); ok {
		t.Fatal("deleted user is still readable, want the row gone")
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM purchases WHERE tenant_id = $1 AND episode_id = $2", tenantID, episode.ID); got != 1 {
		t.Fatalf("purchases of the episode after the delete = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM purchases WHERE user_id IS NOT NULL"); got != 0 {
		t.Fatalf("purchases still naming their buyer = %d, want 0", got)
	}
}

// The deleted reader can reach no billing page to cancel a subscription, so
// the delete queues the cancellation of each one Stripe would go on billing.
func TestDBDeleteEndUserQueuesTheCancellationOfTheReadersSubscriptions(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")
	plan := pg.SeedSubscriptionPlan(t, tenantID, testutil.SubscriptionPlanSeed{Published: true})
	pg.SeedSubscription(t, tenantID, reader.ID, plan.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_billed", Status: "past_due"})
	pg.SeedSubscription(t, tenantID, reader.ID, plan.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_over", Status: "incomplete_expired"})

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	if _, err := client.DeleteEndUser(testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator)), &publirasplatformv1.DeleteEndUserRequest{
		UserId: reader.ID.String(),
	}); err != nil {
		t.Fatalf("DeleteEndUser: %v", err)
	}

	if got := countRows(t, pg,
		"SELECT COUNT(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 AND payload->>'subscription_id' = 'sub_billed'",
		tenantID, outbox.EventTypeSubscriptionCancel,
	); got != 1 {
		t.Fatalf("cancellations queued for the billed subscription = %d, want 1", got)
	}
	if got := countRows(t, pg,
		"SELECT COUNT(*) FROM outbox_events WHERE tenant_id = $1 AND event_type = $2",
		tenantID, outbox.EventTypeSubscriptionCancel,
	); got != 1 {
		t.Fatalf("cancellations queued = %d, want only the billed subscription's", got)
	}
}

func TestDBEndUserRPCsRequirePlatformSession(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	_, err := client.ListEndUsers(context.Background(), &publirasplatformv1.ListEndUsersRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListEndUsers without a token code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

func endUserPublicIDs(users []*publirasplatformv1.EndUser) []string {
	publicIDs := make([]string, 0, len(users))
	for _, user := range users {
		publicIDs = append(publicIDs, user.PublicId)
	}
	return publicIDs
}

func setUserCreatedAt(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID, createdAt time.Time) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `UPDATE users SET created_at = $2 WHERE id = $1`, userID, createdAt); err != nil {
		t.Fatalf("set created_at for %s: %v", userID, err)
	}
}

func setUserStatus(t *testing.T, pg *testutil.PostgresEnv, publicID, status string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `UPDATE users SET status = $2 WHERE public_id = $1`, publicID, status); err != nil {
		t.Fatalf("UpdateUserStatus %s: %v", publicID, err)
	}
}

func seedUserNotificationSetting(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID uuid.UUID) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := dbmodels.New(pg.DB).UpsertUserNotificationSettings(ctx, dbmodels.UpsertUserNotificationSettingsParams{
		TenantID: tenantID,
		UserID:   userID,
	}); err != nil {
		t.Fatalf("UpsertUserNotificationSettings: %v", err)
	}
}

func userCredentialsVersion(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID) int32 {
	t.Helper()
	return int32(scanInt(t, pg, "SELECT credentials_version FROM users WHERE id = $1", userID))
}

// platform_auditor reads end users but neither suspends nor deletes one, and
// the refused calls leave the reader as it was.
func TestDBPlatformAuditorCannotSuspendOrDeleteAnEndUser(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	auditor := pg.SeedPlatformAuditor(t, "PLATAUDIT01", "auditor@example.com", "Platform Auditor")
	tenantID := seedTenant(t, pg, "TENANT000001", "readers.example.com", "Readers")
	reader := seedEndUser(t, pg, tenantID, "ENDUSER00001", "reader@example.com", "Reader One")
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor))

	client := publirasplatformv1connect.NewPlatformUserServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	if _, err := client.GetEndUser(ctx, &publirasplatformv1.GetEndUserRequest{PublicId: reader.PublicID}); err != nil {
		t.Fatalf("GetEndUser as the auditor: %v", err)
	}
	if _, err := client.SuspendEndUser(ctx, &publirasplatformv1.SuspendEndUserRequest{UserId: reader.ID.String()}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("SuspendEndUser as the auditor code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.DeleteEndUser(ctx, &publirasplatformv1.DeleteEndUserRequest{UserId: reader.ID.String()}); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("DeleteEndUser as the auditor code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}

	row, found := userByPublicID(t, pg, reader.PublicID)
	if !found {
		t.Fatal("the reader was deleted")
	}
	if row.Status != userStatusActive {
		t.Fatalf("status = %q, want %s", row.Status, userStatusActive)
	}
	if got := userCredentialsVersion(t, pg, reader.ID); got != reader.CredentialsVersion {
		t.Fatalf("credentials_version = %d, want %d", got, reader.CredentialsVersion)
	}
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs`); got != 0 {
		t.Fatalf("platform audit rows = %d, want 0", got)
	}
}
