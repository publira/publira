package adminapi

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// A member of staff's account is a users row a reader's could be, so the
// console holds a new address to the rules the site does: no two accounts of
// the tenant on one inbox, and none on an address the tenant refuses.

func (e *adminDBEnv) requestEmailChange(tenant adminDBTenant, newEmail string) error {
	_, err := e.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
		Tenant:          tenant.tenantContext(),
		CurrentEmail:    tenant.User.Email,
		NewEmail:        newEmail,
		CurrentPassword: testutil.SeededPassword,
	})
	return err
}

func TestDBAdminRequestEmailChangeRefusesAnInboxAnotherAccountHoldsUnderAnotherTag(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	env.PG.SeedEndUser(t, tenant.Tenant.ID, "READER01", "reader@tenant-a.example.com", "Reader")

	for _, address := range []string{"reader@tenant-a.example.com", "Reader+console@tenant-a.example.com"} {
		if err := env.requestEmailChange(tenant, address); connect.CodeOf(err) != connect.CodeAlreadyExists {
			t.Fatalf("RequestEmailChange to %s code = %v, want already_exists (err=%v)", address, connect.CodeOf(err), err)
		}
	}
	if count := env.countRows(t, `SELECT count(*) FROM user_email_change_tokens`); count != 0 {
		t.Fatalf("email change requests = %d, want none", count)
	}
}

// The account may move between tags of the inbox it already has.
func TestDBAdminRequestEmailChangeAcceptsAnotherTagOfItsOwnInbox(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	if err := env.requestEmailChange(tenant, "admin+console@tenant-a.example.com"); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
}

// An inbox taken between the request and its confirmation is refused when the
// second link is followed, and the address stays where it was.
func TestDBAdminConfirmEmailChangeRefusesAnInboxTakenSinceTheRequest(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()

	if err := env.requestEmailChange(tenant, "moved+console@tenant-a.example.com"); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	env.PG.SeedEndUser(t, tenant.Tenant.ID, "READER01", "moved@tenant-a.example.com", "Reader")

	var errs []error
	for _, event := range env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail) {
		var payload outbox.AdminEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		_, err := client.ConfirmEmailChange(context.Background(), &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
			Tenant: tenant.tenantContext(),
			Token:  payload.Token,
		})
		errs = append(errs, err)
	}
	if len(errs) != 2 || errs[0] != nil || connect.CodeOf(errs[1]) != connect.CodeAlreadyExists {
		t.Fatalf("ConfirmEmailChange errors = %v, want the first side confirmed and the second already_exists", errs)
	}
	if count := env.countRows(t, `SELECT count(*) FROM users WHERE id = $1 AND email = $2`, tenant.User.ID, tenant.User.Email); count != 1 {
		t.Fatal("the account's address moved, want it kept")
	}
}

func TestDBAdminRequestEmailChangeRefusesAnAddressTheTenantRefuses(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	if _, err := env.PG.DB.Exec(`
		INSERT INTO tenant_email_rejection_settings (tenant_id, reject_disposable_domains) VALUES ($1, false)
	`, tenant.Tenant.ID); err != nil {
		t.Fatalf("seed the email rejection settings: %v", err)
	}
	for _, entry := range []string{"refused.example", "blocked@tenant-a.example.com"} {
		if _, err := env.PG.DB.Exec(`
			INSERT INTO tenant_email_rejection_entries (tenant_id, entry) VALUES ($1, $2)
		`, tenant.Tenant.ID, entry); err != nil {
			t.Fatalf("seed the email rejection entry %q: %v", entry, err)
		}
	}

	for _, address := range []string{"someone@mail.refused.example", "blocked+tag@tenant-a.example.com"} {
		err := env.requestEmailChange(tenant, address)
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("RequestEmailChange to %s code = %v, want invalid_argument (err=%v)", address, connect.CodeOf(err), err)
		}
		if field, reason := fieldViolation(t, err); field != "new_email" || reason != rpcerrors.FieldReasonEmailRefused {
			t.Fatalf("RequestEmailChange to %s field violation = %s/%s, want new_email/%s", address, field, reason, rpcerrors.FieldReasonEmailRefused)
		}
	}
	if count := env.countRows(t, `SELECT count(*) FROM user_email_change_tokens`); count != 0 {
		t.Fatalf("email change requests = %d, want none", count)
	}
}

// fieldViolation is the one field violation err carries.
func fieldViolation(t *testing.T, err error) (field, reason string) {
	t.Helper()

	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		t.Fatalf("error type = %T, want *connect.Error", err)
	}
	for _, detail := range connectErr.Details() {
		value, valueErr := connectproto.UnmarshalErrorDetail(detail)
		if valueErr != nil {
			continue
		}
		if badRequest, ok := value.(*errdetails.BadRequest); ok && len(badRequest.FieldViolations) == 1 {
			return badRequest.FieldViolations[0].Field, badRequest.FieldViolations[0].Reason
		}
	}
	t.Fatalf("no field violation on %v", err)
	return "", ""
}
