package adminapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func (e *adminDBEnv) listReaderSubscriptions(tenant adminDBTenant, readerID string, limit int32, token string) (*publiraadminv1.ListReaderSubscriptionsResponse, error) {
	return e.userClient().ListReaderSubscriptions(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListReaderSubscriptionsRequest{
		Tenant:   tenant.tenantContext(),
		ReaderId: readerID,
		Limit:    limit,
		Token:    token,
	})
}

func TestDBListReaderSubscriptions(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "RSUTENANT001", "reader-subscriptions.example.com", "Aoto Press", "RSUADMIN0001", "admin@reader-subscriptions.example.com")
	other := env.seedTenantWithAdmin(t, "RSUTENANT002", "reader-subscriptions-2.example.com", "Other Press", "RSUADMIN0002", "admin@reader-subscriptions-2.example.com")
	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "RSUREADER001", "mika@reader-subscriptions.example.com", "Mika")
	neighbor := env.PG.SeedEndUser(t, tenant.Tenant.ID, "RSUREADER002", "sora@reader-subscriptions.example.com", "Sora")
	monthly := env.PG.SeedSubscriptionPlan(t, tenant.Tenant.ID, testutil.SubscriptionPlanSeed{Name: "All you can read"})
	yearly := env.PG.SeedSubscriptionPlan(t, tenant.Tenant.ID, testutil.SubscriptionPlanSeed{Name: "A year of reading", GooglePlayProductID: "plan_yearly"})

	now := time.Now().UTC().Truncate(time.Second)
	endedAt := now.AddDate(0, 0, -40)
	canceled := env.PG.SeedSubscription(t, tenant.Tenant.ID, reader.ID, monthly.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_canceled", Status: "canceled", CurrentPeriodEnd: now.AddDate(0, 0, -30)})
	store := env.PG.SeedSubscription(t, tenant.Tenant.ID, reader.ID, yearly.ID, testutil.SubscriptionSeed{Provider: "google_play", StoreSubscriptionID: "play-token", CurrentPeriodEnd: now.AddDate(0, 0, 20)})
	live := env.PG.SeedSubscription(t, tenant.Tenant.ID, reader.ID, monthly.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_live", Status: "past_due", CurrentPeriodEnd: now.AddDate(0, 0, 10)})
	env.PG.SeedSubscription(t, tenant.Tenant.ID, neighbor.ID, monthly.ID, testutil.SubscriptionSeed{})

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := env.PG.DB.ExecContext(t.Context(), query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	exec("UPDATE subscriptions SET created_at = $2, ended_at = $3 WHERE id = $1", canceled, now.AddDate(0, 0, -60), endedAt)
	// The store subscription goes on again after an end that the previous
	// release, which knows of none, left in place.
	exec("UPDATE subscriptions SET created_at = $2, ended_at = $3, is_test = true WHERE id = $1", store, now.AddDate(0, 0, -20), now.AddDate(0, 0, -5))
	exec("UPDATE subscriptions SET created_at = $2, cancel_at_period_end = true WHERE id = $1", live, now.AddDate(0, 0, -1))

	all, err := env.listReaderSubscriptions(tenant, reader.ID.String(), 0, "")
	if err != nil {
		t.Fatalf("ListReaderSubscriptions: %v", err)
	}
	want := []*publiraadminv1.ReaderSubscription{
		{
			Id:                     live.String(),
			PlanId:                 monthly.ID.String(),
			PlanName:               "All you can read",
			Status:                 publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_PAST_DUE,
			CreatedAt:              now.AddDate(0, 0, -1).Format(time.RFC3339),
			CurrentPeriodEnd:       now.AddDate(0, 0, 10).Format(time.RFC3339),
			CancelAtPeriodEnd:      true,
			Provider:               "stripe",
			ProviderSubscriptionId: "sub_live",
		},
		{
			Id:                     store.String(),
			PlanId:                 yearly.ID.String(),
			PlanName:               "A year of reading",
			Status:                 publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE,
			CreatedAt:              now.AddDate(0, 0, -20).Format(time.RFC3339),
			CurrentPeriodEnd:       now.AddDate(0, 0, 20).Format(time.RFC3339),
			InAppPurchaseStore:     publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
			Test:                   true,
			ProviderSubscriptionId: "play-token",
		},
		{
			Id:                     canceled.String(),
			PlanId:                 monthly.ID.String(),
			PlanName:               "All you can read",
			Status:                 publiratypesv1.SubscriptionStatus_SUBSCRIPTION_STATUS_CANCELED,
			CreatedAt:              now.AddDate(0, 0, -60).Format(time.RFC3339),
			CurrentPeriodEnd:       now.AddDate(0, 0, -30).Format(time.RFC3339),
			EndedAt:                endedAt.Format(time.RFC3339),
			Provider:               "stripe",
			ProviderSubscriptionId: "sub_canceled",
		},
	}
	if len(all.Subscriptions) != len(want) || all.NextToken != "" || all.PreviousToken != "" {
		t.Fatalf("listed %d subscriptions with tokens (%q, %q), want the reader's three", len(all.Subscriptions), all.PreviousToken, all.NextToken)
	}
	for i := range want {
		if !proto.Equal(all.Subscriptions[i], want[i]) {
			t.Errorf("subscription %d = %+v, want %+v", i, all.Subscriptions[i], want[i])
		}
	}

	page, err := env.listReaderSubscriptions(tenant, reader.ID.String(), 2, "")
	if err != nil || len(page.Subscriptions) != 2 || page.Subscriptions[1].Id != store.String() || page.NextToken == "" || page.PreviousToken != "" {
		t.Fatalf("first page = %+v, %v, want the two newest and a next token", page, err)
	}
	next, err := env.listReaderSubscriptions(tenant, reader.ID.String(), 2, page.NextToken)
	if err != nil || len(next.Subscriptions) != 1 || next.Subscriptions[0].Id != canceled.String() || next.NextToken != "" || next.PreviousToken == "" {
		t.Fatalf("second page = %+v, %v, want the oldest and a previous token", next, err)
	}
	back, err := env.listReaderSubscriptions(tenant, reader.ID.String(), 2, next.PreviousToken)
	if err != nil || len(back.Subscriptions) != 2 || back.Subscriptions[0].Id != live.String() || back.Subscriptions[1].Id != store.String() {
		t.Fatalf("page back = %+v, %v, want the first page", back, err)
	}
	if _, err := env.listReaderSubscriptions(tenant, neighbor.ID.String(), 2, page.NextToken); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("another reader's token: %v, want invalid_argument", err)
	}

	if _, err := env.listReaderSubscriptions(other, reader.ID.String(), 0, ""); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("another tenant's reader: %v, want not_found", err)
	}
	if _, err := env.listReaderSubscriptions(tenant, "", 0, ""); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("no reader: %v, want invalid_argument", err)
	}
	for role, user := range map[string]testutil.TenantUser{
		auth.RoleTenantEditor:  env.PG.SeedTenantUser(t, tenant.Tenant.ID, "RSUEDITOR001", "editor@reader-subscriptions.example.com", "Editor", auth.RoleTenantEditor),
		auth.RoleTenantAuditor: env.PG.SeedTenantUser(t, tenant.Tenant.ID, "RSUAUDITOR01", "auditor@reader-subscriptions.example.com", "Auditor", auth.RoleTenantAuditor),
	} {
		if _, err := env.listReaderSubscriptions(tenant.as(user), reader.ID.String(), 0, ""); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s: %v, want permission_denied", role, err)
		}
	}
}
