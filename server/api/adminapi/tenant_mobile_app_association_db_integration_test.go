package adminapi

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

const (
	testFingerprintA = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5"
	testFingerprintB = "A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90"
)

func getDBTenantMobileAppAssociation(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *publiraadminv1.TenantMobileAppAssociation {
	t.Helper()

	resp, err := env.tenantSettingsClient().GetTenantMobileAppAssociation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantMobileAppAssociationRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantMobileAppAssociation: %v", err)
	}
	return resp.Association
}

func updateDBTenantMobileAppAssociation(
	env *adminDBEnv,
	tenant adminDBTenant,
	association *publiraadminv1.TenantMobileAppAssociation,
) (*publiraadminv1.TenantMobileAppAssociation, error) {
	resp, err := env.tenantSettingsClient().UpdateTenantMobileAppAssociation(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateTenantMobileAppAssociationRequest{
		Tenant:      tenant.tenantContext(),
		Association: association,
	})
	if err != nil {
		return nil, err
	}
	return resp.Association, nil
}

func assertAndroidAssociation(t *testing.T, label string, got *publiraadminv1.TenantAndroidAppAssociation, wantApplicationID string, wantFingerprints ...string) {
	t.Helper()

	if got == nil {
		t.Fatalf("%s: android = nil, want %s", label, wantApplicationID)
	}
	if got.ApplicationId != wantApplicationID || !slices.Equal(got.Sha256CertFingerprints, wantFingerprints) {
		t.Fatalf("%s: android = %v, want %s with %v", label, got, wantApplicationID, wantFingerprints)
	}
}

func assertIosAssociation(t *testing.T, label string, got *publiraadminv1.TenantIosAppAssociation, wantTeamID, wantBundleIdentifier string) {
	t.Helper()

	if got == nil {
		t.Fatalf("%s: ios = nil, want %s.%s", label, wantTeamID, wantBundleIdentifier)
	}
	if got.TeamId != wantTeamID || got.BundleIdentifier != wantBundleIdentifier {
		t.Fatalf("%s: ios = %v, want %s.%s", label, got, wantTeamID, wantBundleIdentifier)
	}
}

// A tenant without an app reads as having none; both platforms are stored and
// read back normalized, replaced, and cleared one at a time.
func TestDBTenantMobileAppAssociationIsStoredReadBackAndCleared(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	if got := getDBTenantMobileAppAssociation(t, env, tenant); got.Android != nil || got.Ios != nil {
		t.Fatalf("initial association = %v, want none", got)
	}

	saved, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{
		Android: &publiraadminv1.TenantAndroidAppAssociation{
			ApplicationId:          " com.example.reader ",
			Sha256CertFingerprints: []string{strings.ToLower(testFingerprintA), testFingerprintB},
		},
		Ios: &publiraadminv1.TenantIosAppAssociation{
			TeamId:           "abcde12345",
			BundleIdentifier: "com.example.Reader",
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}
	assertAndroidAssociation(t, "saved", saved.Android, "com.example.reader", testFingerprintA, testFingerprintB)
	assertIosAssociation(t, "saved", saved.Ios, "ABCDE12345", "com.example.Reader")

	read := getDBTenantMobileAppAssociation(t, env, tenant)
	assertAndroidAssociation(t, "read", read.Android, "com.example.reader", testFingerprintA, testFingerprintB)
	assertIosAssociation(t, "read", read.Ios, "ABCDE12345", "com.example.Reader")

	// Leaving iOS out clears it, and the Android fingerprints are replaced
	// rather than added to.
	androidOnly, err := updateDBTenantMobileAppAssociation(env, tenant, &publiraadminv1.TenantMobileAppAssociation{
		Android: &publiraadminv1.TenantAndroidAppAssociation{
			ApplicationId:          "com.example.reader",
			Sha256CertFingerprints: []string{testFingerprintB},
		},
	})
	if err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation without iOS: %v", err)
	}
	assertAndroidAssociation(t, "android only", androidOnly.Android, "com.example.reader", testFingerprintB)
	if androidOnly.Ios != nil {
		t.Fatalf("ios after leaving it out = %v, want none", androidOnly.Ios)
	}

	cleared, err := updateDBTenantMobileAppAssociation(env, tenant, nil)
	if err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation clearing both: %v", err)
	}
	if cleared.Android != nil || cleared.Ios != nil {
		t.Fatalf("association after clearing = %v, want none", cleared)
	}
	if got := getDBTenantMobileAppAssociation(t, env, tenant); got.Android != nil || got.Ios != nil {
		t.Fatalf("association read after clearing = %v, want none", got)
	}
}

// A refused save leaves what was stored alone.
func TestDBTenantMobileAppAssociationRefusesAnInvalidIdentity(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	valid := func() *publiraadminv1.TenantMobileAppAssociation {
		return &publiraadminv1.TenantMobileAppAssociation{
			Android: &publiraadminv1.TenantAndroidAppAssociation{
				ApplicationId:          "com.example.reader",
				Sha256CertFingerprints: []string{testFingerprintA},
			},
			Ios: &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: "com.example.reader"},
		}
	}
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, valid()); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}

	for name, mutate := range map[string]func(*publiraadminv1.TenantMobileAppAssociation){
		"an android app without an application ID": func(a *publiraadminv1.TenantMobileAppAssociation) { a.Android.ApplicationId = "" },
		"an android app without a fingerprint":     func(a *publiraadminv1.TenantMobileAppAssociation) { a.Android.Sha256CertFingerprints = nil },
		"a SHA-1 fingerprint": func(a *publiraadminv1.TenantMobileAppAssociation) {
			a.Android.Sha256CertFingerprints = []string{"DA:39:A3:EE:5E:6B:4B:0D:32:55:BF:EF:95:60:18:90:AF:D8:07:09"}
		},
		"an ios app without a team ID":           func(a *publiraadminv1.TenantMobileAppAssociation) { a.Ios.TeamId = "" },
		"an ios app without a bundle identifier": func(a *publiraadminv1.TenantMobileAppAssociation) { a.Ios.BundleIdentifier = "" },
	} {
		association := valid()
		mutate(association)
		if _, err := updateDBTenantMobileAppAssociation(env, tenant, association); connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("saving %s: code = %v, want invalid_argument (err=%v)", name, connect.CodeOf(err), err)
		}
	}

	read := getDBTenantMobileAppAssociation(t, env, tenant)
	assertAndroidAssociation(t, "after refused saves", read.Android, "com.example.reader", testFingerprintA)
	assertIosAssociation(t, "after refused saves", read.Ios, "ABCDE12345", "com.example.reader")
}

// A store's subscriptions are followed only for the app it sold them in, so
// while a store bills any, clearing or replacing that app is refused with the
// store's reason and how many it bills, and stores nothing. What the store
// does not follow through — the team ID, the signing certificates, and the
// other store's app — still changes, and once the subscriptions have ended
// the app does too.
func TestDBTenantMobileAppAssociationKeepsTheAppOfAStoreThatBillsSubscriptions(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	stored := func() *publiraadminv1.TenantMobileAppAssociation {
		return &publiraadminv1.TenantMobileAppAssociation{
			Android: &publiraadminv1.TenantAndroidAppAssociation{ApplicationId: "com.example.reader", Sha256CertFingerprints: []string{testFingerprintA}},
			Ios:     &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: "com.example.reader"},
		}
	}
	if _, err := updateDBTenantMobileAppAssociation(env, tenant, stored()); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation: %v", err)
	}

	plan := env.PG.SeedSubscriptionPlan(t, tenant.Tenant.ID, testutil.SubscriptionPlanSeed{Published: true, AppStoreProductID: "plan_monthly", GooglePlayProductID: "plan_monthly"})
	subscriptions := make([]uuid.UUID, 0, 3)
	for i, provider := range []string{"app_store", "app_store", "google_play"} {
		reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, fmt.Sprintf("TAREADER%02d", i), fmt.Sprintf("reader%d@tenant-a.example.com", i), "Reader")
		subscriptions = append(subscriptions, env.PG.SeedSubscription(t, tenant.Tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{
			Provider:            provider,
			StoreSubscriptionID: fmt.Sprintf("store-subscription-%d", i),
			StoreProductID:      "plan_monthly",
		}))
	}

	refusals := []struct {
		name   string
		mutate func(*publiraadminv1.TenantMobileAppAssociation)
		reason string
		count  string
	}{
		{"clearing the iOS app", func(a *publiraadminv1.TenantMobileAppAssociation) { a.Ios = nil }, rpcerrors.ReasonAppStoreSubscriptionsOutstanding, "2"},
		{"changing the bundle identifier", func(a *publiraadminv1.TenantMobileAppAssociation) { a.Ios.BundleIdentifier = "com.example.other" }, rpcerrors.ReasonAppStoreSubscriptionsOutstanding, "2"},
		{"clearing the Android app", func(a *publiraadminv1.TenantMobileAppAssociation) { a.Android = nil }, rpcerrors.ReasonGooglePlaySubscriptionsOutstanding, "1"},
		{"changing the application ID", func(a *publiraadminv1.TenantMobileAppAssociation) { a.Android.ApplicationId = "com.example.other" }, rpcerrors.ReasonGooglePlaySubscriptionsOutstanding, "1"},
	}
	for _, refusal := range refusals {
		association := stored()
		refusal.mutate(association)
		_, err := updateDBTenantMobileAppAssociation(env, tenant, association)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("%s: code = %v, want failed_precondition (err=%v)", refusal.name, connect.CodeOf(err), err)
		}
		if got := errorInfoReason(t, err); got != refusal.reason {
			t.Fatalf("%s: reason = %q, want %q", refusal.name, got, refusal.reason)
		}
		if got := errorInfoMetadata(t, err)[rpcerrors.MetadataSubscriptionCount]; got != refusal.count {
			t.Fatalf("%s: subscription_count = %q, want %q", refusal.name, got, refusal.count)
		}
	}
	read := getDBTenantMobileAppAssociation(t, env, tenant)
	assertAndroidAssociation(t, "after refused saves", read.Android, "com.example.reader", testFingerprintA)
	assertIosAssociation(t, "after refused saves", read.Ios, "ABCDE12345", "com.example.reader")
	const auditQuery = `SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'tenant_mobile_app_association_updated'`
	if got := env.countRows(t, auditQuery, tenant.Tenant.ID); got != 1 {
		t.Fatalf("audit rows after refused saves = %d, want the first save's", got)
	}

	unfollowed := stored()
	unfollowed.Ios.TeamId = "FGHIJ67890"
	unfollowed.Android.Sha256CertFingerprints = []string{testFingerprintA, testFingerprintB}
	saved, err := updateDBTenantMobileAppAssociation(env, tenant, unfollowed)
	if err != nil {
		t.Fatalf("changing the team ID and the certificates: %v", err)
	}
	assertAndroidAssociation(t, "with another certificate", saved.Android, "com.example.reader", testFingerprintA, testFingerprintB)
	assertIosAssociation(t, "with another team", saved.Ios, "FGHIJ67890", "com.example.reader")

	// Once neither store bills anything, either app can go.
	for _, id := range subscriptions {
		if _, err := env.PG.DB.ExecContext(t.Context(), "UPDATE subscriptions SET status = 'canceled' WHERE id = $1", id); err != nil {
			t.Fatalf("end subscription: %v", err)
		}
	}
	for _, refusal := range refusals {
		association := stored()
		refusal.mutate(association)
		if _, err := updateDBTenantMobileAppAssociation(env, tenant, association); err != nil {
			t.Fatalf("%s once the subscriptions ended: %v", refusal.name, err)
		}
		if _, err := updateDBTenantMobileAppAssociation(env, tenant, stored()); err != nil {
			t.Fatalf("restoring both apps: %v", err)
		}
	}
}

func TestDBUpdateTenantMobileAppAssociationRequiresTenantAdmin(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	editor := env.PG.SeedTenantUser(t, tenant.Tenant.ID, "TAUSER02", "editor@tenant-a.example.com", "Tenant A Editor", auth.RoleTenantEditor)

	_, err := updateDBTenantMobileAppAssociation(env, tenant.as(editor), &publiraadminv1.TenantMobileAppAssociation{
		Ios: &publiraadminv1.TenantIosAppAssociation{TeamId: "ABCDE12345", BundleIdentifier: "com.example.reader"},
	})
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want permission_denied (err=%v)", connect.CodeOf(err), err)
	}
	if got := getDBTenantMobileAppAssociation(t, env, tenant); got.Ios != nil {
		t.Fatalf("ios after a refused save = %v, want none", got.Ios)
	}
}

// One tenant's apps are never another's: each reads back only what it saved,
// and an admin session cannot write to a tenant it does not belong to.
func TestDBTenantMobileAppAssociationIsIsolatedPerTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)

	if _, err := updateDBTenantMobileAppAssociation(env, first, &publiraadminv1.TenantMobileAppAssociation{
		Android: &publiraadminv1.TenantAndroidAppAssociation{
			ApplicationId:          "com.tenant_a.reader",
			Sha256CertFingerprints: []string{testFingerprintA},
		},
		Ios: &publiraadminv1.TenantIosAppAssociation{TeamId: "AAAAA11111", BundleIdentifier: "com.tenant-a.reader"},
	}); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation for the first tenant: %v", err)
	}
	if _, err := updateDBTenantMobileAppAssociation(env, second, &publiraadminv1.TenantMobileAppAssociation{
		Ios: &publiraadminv1.TenantIosAppAssociation{TeamId: "BBBBB22222", BundleIdentifier: "com.tenant-b.reader"},
	}); err != nil {
		t.Fatalf("UpdateTenantMobileAppAssociation for the second tenant: %v", err)
	}

	firstRead := getDBTenantMobileAppAssociation(t, env, first)
	assertAndroidAssociation(t, "first tenant", firstRead.Android, "com.tenant_a.reader", testFingerprintA)
	assertIosAssociation(t, "first tenant", firstRead.Ios, "AAAAA11111", "com.tenant-a.reader")
	secondRead := getDBTenantMobileAppAssociation(t, env, second)
	if secondRead.Android != nil {
		t.Fatalf("second tenant android = %v, want none", secondRead.Android)
	}
	assertIosAssociation(t, "second tenant", secondRead.Ios, "BBBBB22222", "com.tenant-b.reader")

	_, err := env.tenantSettingsClient().UpdateTenantMobileAppAssociation(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.UpdateTenantMobileAppAssociationRequest{
		Tenant: second.tenantContext(),
	})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("UpdateTenantMobileAppAssociation with another tenant's context: code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	assertIosAssociation(t, "second tenant after another tenant's admin tried to clear it", getDBTenantMobileAppAssociation(t, env, second).Ios, "BBBBB22222", "com.tenant-b.reader")
}
