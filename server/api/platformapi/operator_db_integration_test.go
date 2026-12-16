package platformapi

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBCreateOperatorPersistsAndLists(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createResp, err := client.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "New.Operator@Example.com",
		Role:  auth.RolePlatformOperator,
	})
	if err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	created := createResp.Operator
	if created.PublicId == "" {
		t.Fatal("created operator public_id is empty")
	}
	// The handler lower-cases the address before it is stored, so the normalized
	// form has to be what actually landed in platform_users.
	if created.Email != "new.operator@example.com" {
		t.Fatalf("created email = %q, want new.operator@example.com", created.Email)
	}
	if stored := platformUserByPublicID(t, pg, created.PublicId); stored.Email != "new.operator@example.com" {
		t.Fatalf("stored email = %q, want new.operator@example.com", stored.Email)
	}
	if created.Role != auth.RolePlatformOperator {
		t.Fatalf("created role = %q, want %s", created.Role, auth.RolePlatformOperator)
	}
	if created.Status != userStatusActive {
		t.Fatalf("created status = %q, want %s", created.Status, userStatusActive)
	}

	listResp, err := client.ListOperators(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.ListOperatorsRequest{})
	if err != nil {
		t.Fatalf("ListOperators: %v", err)
	}
	// Counted before the map collapses duplicates, so a repeated row is caught.
	if len(listResp.Operators) != 2 {
		t.Fatalf("listed operators = %d, want the seeded super admin and the new operator", len(listResp.Operators))
	}
	roles := make(map[string]string, len(listResp.Operators))
	for _, operator := range listResp.Operators {
		roles[operator.PublicId] = operator.Role
	}
	if len(roles) != 2 {
		t.Fatalf("listed operators cover %d distinct public IDs, want 2", len(roles))
	}
	if roles[superAdmin.PublicID] != auth.RolePlatformSuperAdmin {
		t.Fatalf("super admin role = %q, want %s", roles[superAdmin.PublicID], auth.RolePlatformSuperAdmin)
	}
	if roles[created.PublicId] != auth.RolePlatformOperator {
		t.Fatalf("new operator role = %q, want %s", roles[created.PublicId], auth.RolePlatformOperator)
	}

	getResp, err := client.GetOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.GetOperatorRequest{
		PublicId: created.PublicId,
	})
	if err != nil {
		t.Fatalf("GetOperator: %v", err)
	}
	if getResp.Operator.PublicId != created.PublicId {
		t.Fatalf("GetOperator public_id = %q, want %q", getResp.Operator.PublicId, created.PublicId)
	}
	if getResp.Operator.Email != created.Email {
		t.Fatalf("GetOperator email = %q, want %q", getResp.Operator.Email, created.Email)
	}

	// One role row per operator: the creation must not leave extras behind.
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_roles"); got != 2 {
		t.Fatalf("platform_user_roles rows = %d, want 2", got)
	}
}

// The new account's password is one nobody is told, so the mail the worker
// sends for it is the only way in: its link sets the first password, and that
// password signs in.
func TestDBCreateOperatorMailsTheLinkThatSetsTheFirstPassword(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	operatorClient := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(transport))
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(transport))

	if _, err := operatorClient.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new-operator@example.com",
		Role:  auth.RolePlatformOperator,
	}); err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformOperatorRoleGrantedEmail); got != 0 {
		t.Fatalf("queued role granted mails = %d, want none for a new account", got)
	}

	processPasswordResetRequests(t, pg)
	mail := platformPasswordLinkMail(t, pg)
	if mail.Purpose != outbox.PlatformPasswordLinkOperatorAdded {
		t.Fatalf("mail purpose = %q, want %q", mail.Purpose, outbox.PlatformPasswordLinkOperatorAdded)
	}

	if _, err := authClient.ConfirmPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceConfirmPasswordResetRequest{
		Token:       mail.Token,
		NewPassword: "first-password-of-mine",
	}); err != nil {
		t.Fatalf("ConfirmPasswordReset: %v", err)
	}
	login, err := authClient.Login(context.Background(), &publirasplatformv1.PlatformAuthServiceLoginRequest{
		Email:    "new-operator@example.com",
		Password: "first-password-of-mine",
	})
	if err != nil {
		t.Fatalf("Login with the password the link set: %v", err)
	}
	if login.AccessToken.GetToken() == "" {
		t.Fatal("Login issued no access token")
	}
}

func TestDBCreateOperatorRejectsExistingOperatorEmail(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	// Addresses are normalized before the lookup, so a differently cased address
	// has to collide with the stored one rather than create a second account.
	for _, email := range []string{superAdmin.Email, strings.ToUpper(superAdmin.Email)} {
		_, err := client.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
			Name:  "Duplicate",
			Email: email,
			Role:  auth.RolePlatformOperator,
		})
		if connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatalf("CreateOperator %q code = %v, want already_exists (err=%v)", email, connect.CodeOf(err), err)
		}
	}

	// The failed attempts are rolled back, so the existing operator keeps its role
	// and no second platform user is created.
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want 1", got)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_roles WHERE role = $1", auth.RolePlatformSuperAdmin); got != 1 {
		t.Fatalf("super admin role rows = %d, want 1", got)
	}
}

// A platform user that exists without a role (an end of some earlier flow) is
// promoted in place rather than duplicated.
func TestDBCreateOperatorPromotesRolelessPlatformUser(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	existing := seedPlatformUserWithoutRole(t, pg, "PLATNOROLE01", "roleless@example.com", "Roleless User")
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	createResp, err := client.CreateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.CreateOperatorRequest{
		Name:  "Promoted Operator",
		Email: existing.Email,
		Role:  auth.RolePlatformAuditor,
	})
	if err != nil {
		t.Fatalf("CreateOperator: %v", err)
	}
	if createResp.Operator.PublicId != existing.PublicID {
		t.Fatalf("public_id = %q, want the existing user %q", createResp.Operator.PublicId, existing.PublicID)
	}
	if createResp.Operator.Role != auth.RolePlatformAuditor {
		t.Fatalf("role = %q, want %s", createResp.Operator.Role, auth.RolePlatformAuditor)
	}
	// The name comes from the existing row; only the role is added.
	if createResp.Operator.Name != existing.Name {
		t.Fatalf("name = %q, want the existing %q", createResp.Operator.Name, existing.Name)
	}
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 2 {
		t.Fatalf("platform_users rows = %d, want the seeded super admin plus the promoted user", got)
	}

	// The account already has a password, so it is told it can sign in and is
	// sent no link that would replace that password.
	if got := countOutboxEvents(t, pg, outbox.EventTypePlatformPasswordResetRequest); got != 0 {
		t.Fatalf("queued password links = %d, want none for an existing account", got)
	}
	var payload outbox.PlatformOperatorRoleGrantedEmailPayload
	if err := json.Unmarshal([]byte(platformScalar(t, pg, "SELECT payload::text FROM outbox_events WHERE event_type = '"+outbox.EventTypePlatformOperatorRoleGrantedEmail+"' AND tenant_id IS NULL")), &payload); err != nil {
		t.Fatalf("decode role granted payload: %v", err)
	}
	if payload.PlatformUserID != existing.ID.String() {
		t.Fatalf("role granted mail names %q, want the promoted user %s", payload.PlatformUserID, existing.ID)
	}
}

// Adding an operator mails an address nobody has confirmed, so it spends the
// allowance the reset form does, and an address that has none left gets no
// account either.
func TestDBCreateOperatorStopsAtTheMailLimit(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnvWithMailGuard(t, mailGuardWith(platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}))
	superAdmin := pg.SeedPlatformSuperAdmin(t, "PLATADMIN001", "superadmin@example.com", "Platform Super Admin")
	transport := connecthttp.NewTransport(ts.Client(), ts.URL)
	authClient := publirasplatformv1connect.NewPlatformAuthServiceClient(connect.NewClient(transport))
	operatorClient := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(transport))

	if _, err := authClient.RequestPasswordReset(context.Background(), &publirasplatformv1.PlatformAuthServiceRequestPasswordResetRequest{
		Email: "new-operator@example.com",
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}

	ctx, call := testutil.NewClientContext(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)))
	_, err := operatorClient.CreateOperator(ctx, &publirasplatformv1.CreateOperatorRequest{
		Name:  "New Operator",
		Email: "new-operator@example.com",
		Role:  auth.RolePlatformOperator,
	})
	requireRateLimited(t, "CreateOperator", call, err)
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_users"); got != 1 {
		t.Fatalf("platform_users rows = %d, want only the seeded super admin", got)
	}
}

func TestDBUpdateOperatorRoleReplacesTheExistingRole(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	target := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	updateResp, err := client.UpdateOperatorRole(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.UpdateOperatorRoleRequest{
		OperatorId: target.ID.String(),
		Role:       auth.RolePlatformAuditor,
	})
	if err != nil {
		t.Fatalf("UpdateOperatorRole: %v", err)
	}
	if updateResp.Operator.Role != auth.RolePlatformAuditor {
		t.Fatalf("role = %q, want %s", updateResp.Operator.Role, auth.RolePlatformAuditor)
	}

	// Roles are replaced, not accumulated; the old row has to be gone.
	if got := countRows(t, pg, "SELECT COUNT(*) FROM platform_user_roles WHERE platform_user_id = $1", target.ID); got != 1 {
		t.Fatalf("role rows for the target = %d, want exactly the new role", got)
	}
	if got := countRows(t, pg,
		"SELECT COUNT(*) FROM platform_user_roles WHERE platform_user_id = $1 AND role = $2",
		target.ID, auth.RolePlatformAuditor,
	); got != 1 {
		t.Fatalf("auditor role rows = %d, want 1", got)
	}
}

func TestDBUpdateOperatorRoleRejectsSelfDemotion(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.UpdateOperatorRole(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.UpdateOperatorRoleRequest{
		OperatorId: superAdmin.ID.String(),
		Role:       auth.RolePlatformOperator,
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdateOperatorRole code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	// The refusal comes before the role rows are rewritten, so the only super
	// admin must still hold the role.
	if got := countRows(t, pg,
		"SELECT COUNT(*) FROM platform_user_roles WHERE platform_user_id = $1 AND role = $2",
		superAdmin.ID, auth.RolePlatformSuperAdmin,
	); got != 1 {
		t.Fatalf("super admin role rows = %d, want the role kept", got)
	}
}

func TestDBOperatorStatusTransitions(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	target := pg.SeedPlatformOperator(t, "PLATUSER001", "operator@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	suspendResp, err := client.SuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.SuspendOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if err != nil {
		t.Fatalf("SuspendOperator: %v", err)
	}
	if suspendResp.Operator.Status != userStatusSuspended {
		t.Fatalf("status = %q, want %s", suspendResp.Operator.Status, userStatusSuspended)
	}

	_, err = client.SuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.SuspendOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second SuspendOperator code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	unsuspendResp, err := client.UnsuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.UnsuspendOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if err != nil {
		t.Fatalf("UnsuspendOperator: %v", err)
	}
	if unsuspendResp.Operator.Status != userStatusActive {
		t.Fatalf("status = %q, want %s", unsuspendResp.Operator.Status, userStatusActive)
	}

	_, err = client.UnsuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.UnsuspendOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second UnsuspendOperator code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	deactivateResp, err := client.DeactivateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.DeactivateOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if err != nil {
		t.Fatalf("DeactivateOperator: %v", err)
	}
	if deactivateResp.Operator.Status != userStatusInactive {
		t.Fatalf("status = %q, want %s", deactivateResp.Operator.Status, userStatusInactive)
	}

	_, err = client.DeactivateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.DeactivateOperatorRequest{
		OperatorId: target.ID.String(),
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second DeactivateOperator code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	// A deactivated operator keeps its row (and its audit trail); only the status
	// moves.
	stored := platformUserByPublicID(t, pg, target.PublicID)
	if stored.Status != userStatusInactive {
		t.Fatalf("stored status = %q, want %s", stored.Status, userStatusInactive)
	}
}

func TestDBOperatorStatusChangesRejectSelf(t *testing.T) {
	t.Parallel()

	ts, pg, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	if _, err := client.SuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.SuspendOperatorRequest{
		OperatorId: superAdmin.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SuspendOperator on self code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.DeactivateOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.DeactivateOperatorRequest{
		OperatorId: superAdmin.ID.String(),
	}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("DeactivateOperator on self code = %v, want failed_precondition (err=%v)", connect.CodeOf(err), err)
	}

	stored := platformUserByPublicID(t, pg, superAdmin.PublicID)
	if stored.Status != userStatusActive {
		t.Fatalf("status = %q, want the refused changes to leave %s", stored.Status, userStatusActive)
	}
	if stored.CredentialsVersion != superAdmin.CredentialsVersion {
		t.Fatalf("credentials_version = %d, want it untouched at %d", stored.CredentialsVersion, superAdmin.CredentialsVersion)
	}
}

// operatorRemovals are the changes that take a super admin's role or account
// away, keyed by the RPC that makes them.
var operatorRemovals = map[string]func(ctx context.Context, client publirasplatformv1connect.PlatformOperatorServiceClient, target uuid.UUID) error{
	"UpdateOperatorRole": func(ctx context.Context, client publirasplatformv1connect.PlatformOperatorServiceClient, target uuid.UUID) error {
		_, err := client.UpdateOperatorRole(ctx, &publirasplatformv1.UpdateOperatorRoleRequest{OperatorId: target.String(), Role: auth.RolePlatformOperator})
		return err
	},
	"SuspendOperator": func(ctx context.Context, client publirasplatformv1connect.PlatformOperatorServiceClient, target uuid.UUID) error {
		_, err := client.SuspendOperator(ctx, &publirasplatformv1.SuspendOperatorRequest{OperatorId: target.String()})
		return err
	},
	"DeactivateOperator": func(ctx context.Context, client publirasplatformv1connect.PlatformOperatorServiceClient, target uuid.UUID) error {
		_, err := client.DeactivateOperator(ctx, &publirasplatformv1.DeactivateOperatorRequest{OperatorId: target.String()})
		return err
	},
}

// TestDBOperatorChangesKeepAnActiveSuperAdmin has the only two super admins
// take each other's role or account away at the same moment, in every pairing
// of the three changes that can: each request targets someone else, so only
// the count under the operator lock can refuse the second one.
func TestDBOperatorChangesKeepAnActiveSuperAdmin(t *testing.T) {
	t.Parallel()

	for _, first := range slices.Sorted(maps.Keys(operatorRemovals)) {
		for _, second := range slices.Sorted(maps.Keys(operatorRemovals)) {
			t.Run(first+"/"+second, func(t *testing.T) {
				t.Parallel()

				ts, pg, a := newDBIntegrationSuperAdminServer(t)
				b := pg.SeedPlatformSuperAdmin(t, "PLATADMIN002", "other-superadmin@example.com", "Other Super Admin")
				client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

				var wg sync.WaitGroup
				errs := make([]error, 2)
				wg.Go(func() {
					errs[0] = operatorRemovals[first](testutil.WithBearer(context.Background(), issueDBIntegrationToken(a)), client, b.ID)
				})
				wg.Go(func() {
					errs[1] = operatorRemovals[second](testutil.WithBearer(context.Background(), issueDBIntegrationToken(b)), client, a.ID)
				})
				wg.Wait()

				if got := countRows(t, pg, `
					SELECT COUNT(*)
					FROM platform_users pu
					WHERE pu.status = 'active'
						AND EXISTS (
							SELECT 1 FROM platform_user_roles pur
							WHERE pur.platform_user_id = pu.id AND pur.role = $1
						)`, auth.RolePlatformSuperAdmin); got != 1 {
					t.Fatalf("active super admins = %d, want 1 (errors: %v)", got, errs)
				}
				accepted := 0
				for _, err := range errs {
					if err == nil {
						accepted++
					}
				}
				if accepted != 1 {
					t.Fatalf("accepted %d of the two changes, want 1 (errors: %v)", accepted, errs)
				}
			})
		}
	}
}

func TestDBOperatorNotFoundReturnsNotFound(t *testing.T) {
	t.Parallel()

	ts, _, superAdmin := newDBIntegrationSuperAdminServer(t)
	client := publirasplatformv1connect.NewPlatformOperatorServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.GetOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.GetOperatorRequest{
		PublicId: "MISSINGUSER1",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetOperator code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}

	_, err = client.SuspendOperator(testutil.WithBearer(context.Background(), issueDBIntegrationToken(superAdmin)), &publirasplatformv1.SuspendOperatorRequest{
		OperatorId: uuid.Must(uuid.NewV7()).String(),
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("SuspendOperator code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

// platformPasswordLinkMail is the one password link mail the worker queued.
func platformPasswordLinkMail(t *testing.T, pg *testutil.PostgresEnv) outbox.PlatformPasswordResetEmailPayload {
	t.Helper()

	var payload outbox.PlatformPasswordResetEmailPayload
	if err := json.Unmarshal([]byte(platformScalar(t, pg, "SELECT payload::text FROM outbox_events WHERE event_type = '"+outbox.EventTypePlatformPasswordResetEmail+"' AND tenant_id IS NULL")), &payload); err != nil {
		t.Fatalf("decode password link payload: %v", err)
	}
	if payload.Token == "" {
		t.Fatal("password link mail carries no token")
	}
	return payload
}
