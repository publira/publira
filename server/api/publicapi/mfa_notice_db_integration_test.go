package publicapi

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/outbox"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// mfaChangeNotices lists, oldest first, the changes the second factor notices
// of eventType queued for user. The console's notice and the site's carry the
// same payload.
func mfaChangeNotices(t *testing.T, env *mfaDBEnv, eventType string, user testutil.TenantUser) []mfaflow.Change {
	t.Helper()

	rows, err := env.PG.DB.QueryContext(t.Context(),
		`SELECT payload FROM outbox_events WHERE event_type = $1 AND tenant_id = $2 ORDER BY idempotency_key`,
		eventType, env.tenant.ID)
	if err != nil {
		t.Fatalf("query outbox_events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var changes []mfaflow.Change
	for rows.Next() {
		var body []byte
		if err := rows.Scan(&body); err != nil {
			t.Fatalf("scan outbox_events: %v", err)
		}
		var payload outbox.ReaderMfaChangedNoticeEmailPayload
		if err := json.Unmarshal(body, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		if payload.TenantID != env.tenant.ID.String() || payload.UserID != user.ID.String() {
			t.Fatalf("notice for %s of %s, want %s of %s", payload.UserID, payload.TenantID, user.ID, env.tenant.ID)
		}
		if _, err := time.Parse(time.RFC3339Nano, payload.ChangedAt); err != nil {
			t.Fatalf("notice changed_at = %q: %v", payload.ChangedAt, err)
		}
		changes = append(changes, mfaflow.Change(payload.Change))
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate outbox_events: %v", err)
	}
	return changes
}

// assertMfaChangeNotices checks that want is all user was told, by notices of
// eventType alone.
func assertMfaChangeNotices(t *testing.T, env *mfaDBEnv, eventType string, user testutil.TenantUser, want ...mfaflow.Change) {
	t.Helper()

	for _, candidate := range []string{outbox.EventTypeReaderMfaChangedNoticeEmail, outbox.EventTypeAdminMfaChangedNoticeEmail} {
		expected := want
		if candidate != eventType {
			expected = nil
		}
		if got := mfaChangeNotices(t, env, candidate, user); !slices.Equal(got, expected) {
			t.Fatalf("%s notices = %v, want %v", candidate, got, expected)
		}
	}
}

// changeFactorOnTheSite enrolls user's authenticator on the site, replaces its
// recovery codes, and takes it off again.
func changeFactorOnTheSite(t *testing.T, env *mfaDBEnv, user testutil.TenantUser) {
	t.Helper()

	secret, _ := env.enroll(t, user)
	regenerated, err := env.authClient().RegenerateMfaRecoveryCodes(env.session(t, user), &publirav1.RegenerateMfaRecoveryCodesRequest{
		Tenant: tenantContext(env.tenant),
		Code:   mfaCode(t, secret, 1),
	})
	if err != nil {
		t.Fatalf("RegenerateMfaRecoveryCodes: %v", err)
	}
	if _, err := env.authClient().DisableMfa(env.session(t, user), &publirav1.DisableMfaRequest{
		Tenant:   tenantContext(env.tenant),
		Password: testutil.SeededPassword,
		Code:     regenerated.RecoveryCodes[0],
	}); err != nil {
		t.Fatalf("DisableMfa: %v", err)
	}
}

// The authenticator and the recovery codes a member of staff holds are the
// console account's, so changing them on the site tells the account as the
// console would, and not a second time as a reader.
func TestDBMfaChangesOnTheSiteNoticeAConsoleAccount(t *testing.T) {
	t.Parallel()

	env := newMfaDBEnv(t)
	staff := env.PG.SeedTenantUser(t, env.tenant.ID, "MFASTAFFA002", "admin@tenant-a.example.com", "Admin", auth.RoleTenantAdmin)
	changeFactorOnTheSite(t, env, staff)

	assertMfaChangeNotices(t, env, outbox.EventTypeAdminMfaChangedNoticeEmail, staff,
		mfaflow.ChangeTotpEnabled, mfaflow.ChangeRecoveryCodesRegenerated, mfaflow.ChangeTotpDisabled)
}

func TestDBMfaChangesOnTheSiteNoticeAReader(t *testing.T) {
	t.Parallel()

	env := newMfaDBEnv(t)
	changeFactorOnTheSite(t, env, env.reader)

	assertMfaChangeNotices(t, env, outbox.EventTypeReaderMfaChangedNoticeEmail, env.reader,
		mfaflow.ChangeTotpEnabled, mfaflow.ChangeRecoveryCodesRegenerated, mfaflow.ChangeTotpDisabled)
}

// A change the site refuses leaves nothing to tell the reader.
func TestDBMfaRefusedChangesNoticeNoReader(t *testing.T) {
	t.Parallel()

	env := newMfaDBEnv(t)
	ctx := env.session(t, env.reader)
	const wrongCode = "000000"

	if _, err := env.authClient().StartMfaEnrollment(ctx, &publirav1.StartMfaEnrollmentRequest{Tenant: tenantContext(env.tenant)}); err != nil {
		t.Fatalf("StartMfaEnrollment: %v", err)
	}
	if _, err := env.authClient().ConfirmMfaEnrollment(ctx, &publirav1.ConfirmMfaEnrollmentRequest{Tenant: tenantContext(env.tenant), Code: wrongCode}); err == nil {
		t.Fatal("ConfirmMfaEnrollment took a wrong code")
	}
	assertMfaChangeNotices(t, env, outbox.EventTypeReaderMfaChangedNoticeEmail, env.reader)

	env.enroll(t, env.reader)
	if _, err := env.authClient().RegenerateMfaRecoveryCodes(ctx, &publirav1.RegenerateMfaRecoveryCodesRequest{Tenant: tenantContext(env.tenant), Code: wrongCode}); err == nil {
		t.Fatal("RegenerateMfaRecoveryCodes took a wrong code")
	}
	if _, err := env.authClient().DisableMfa(ctx, &publirav1.DisableMfaRequest{
		Tenant: tenantContext(env.tenant), Password: testutil.SeededPassword, Code: wrongCode,
	}); err == nil {
		t.Fatal("DisableMfa took a wrong code")
	}
	assertMfaChangeNotices(t, env, outbox.EventTypeReaderMfaChangedNoticeEmail, env.reader, mfaflow.ChangeTotpEnabled)
}
