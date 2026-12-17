package adminapi

import (
	"context"
	"errors"
	"slices"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// subscriptionPlanChangeAuditFixture is a tenant that sells through a fake of
// Stripe's API holding a monthly and a yearly Price, served over a recorder
// that drops everything, with two plans: one on the monthly Price to edit, and
// one to delete. A new plan takes the yearly Price, which no plan bills yet.
type subscriptionPlanChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	edited  testutil.SubscriptionPlan
	deleted testutil.SubscriptionPlan
}

func newSubscriptionPlanChangeAuditFixture(t *testing.T) *subscriptionPlanChangeAuditFixture {
	t.Helper()

	api := stripetest.NewAPI(t)
	registry := paymentprovider.NewRegistry(stripe.New(stripe.WithAPIURL(api.URL())))
	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.paymentProviders = registry
		server.recorder = discardRecorder{}
		server.requestScopedRecorder = false
	})
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	api.SetPrice(subscriptionPlanTestSecretKey, stripetest.Price{ID: "price_monthly", Active: true, Amount: 980, Currency: "JPY", Type: "recurring", Interval: "month", IntervalCount: 1})
	api.SetPrice(subscriptionPlanTestSecretKey, stripetest.Price{ID: "price_yearly", Active: true, Amount: 9800, Currency: "JPY", Type: "recurring", Interval: "year", IntervalCount: 1})
	if _, err := env.paymentClient().UpsertTenantPaymentProvider(testutil.WithBearer(context.Background(), admin.token()), &publiraadminv1.UpsertTenantPaymentProviderRequest{
		Tenant:   admin.tenantContext(),
		Provider: stripe.ID,
		Enabled:  true,
		Currency: "JPY",
		Fields: []*publiraadminv1.PaymentCredentialFieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: subscriptionPlanTestSecretKey},
			{Name: stripe.FieldWebhookSecret, Mode: publiraadminv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, Value: "whsec_SubscriptionPlanAAAA"},
		},
	}); err != nil {
		t.Fatalf("save the Stripe settings: %v", err)
	}
	return &subscriptionPlanChangeAuditFixture{
		env:     env,
		admin:   admin,
		edited:  env.PG.SeedSubscriptionPlan(t, admin.Tenant.ID, testutil.SubscriptionPlanSeed{Name: "Monthly plan", StripePriceID: "price_monthly", Published: true}),
		deleted: env.PG.SeedSubscriptionPlan(t, admin.Tenant.ID, testutil.SubscriptionPlanSeed{Name: "Retired plan", StripePriceID: "price_retired"}),
	}
}

// changeAll makes every plan write once, and answers each RPC's error by its
// name and the public ID of the plan the create made.
func (f *subscriptionPlanChangeAuditFixture) changeAll() (map[string]error, string) {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	client := publiraadminv1connect.NewAdminSubscriptionPlanServiceClient(connect.NewClient(connecthttp.NewTransport(f.env.Server.Client(), f.env.Server.URL)))
	plan := func(name, stripePriceID string) *publiraadminv1.SubscriptionPlanInput {
		return &publiraadminv1.SubscriptionPlanInput{
			Name:          name,
			StripePriceId: stripePriceID,
			Scope:         publirattypesv1.SubscriptionPlanScope_SUBSCRIPTION_PLAN_SCOPE_ALL,
			Published:     true,
		}
	}
	errs := map[string]error{}

	created, err := client.CreateSubscriptionPlan(ctx, &publiraadminv1.CreateSubscriptionPlanRequest{Tenant: tenant, Plan: plan("New plan", "price_yearly")})
	errs["CreateSubscriptionPlan"] = err
	_, errs["UpdateSubscriptionPlan"] = client.UpdateSubscriptionPlan(ctx, &publiraadminv1.UpdateSubscriptionPlanRequest{Tenant: tenant, SubscriptionPlanId: f.edited.ID.String(), Plan: plan("Monthly plan, renamed", "price_monthly")})
	_, errs["DeleteSubscriptionPlan"] = client.DeleteSubscriptionPlan(ctx, &publiraadminv1.DeleteSubscriptionPlanRequest{Tenant: tenant, SubscriptionPlanId: f.deleted.ID.String()})
	return errs, created.GetPlan().GetPublicId()
}

// plans is the tenant's plans by public ID and name, in the order they are
// stored.
func (f *subscriptionPlanChangeAuditFixture) plans(t *testing.T) []string {
	t.Helper()

	rows, err := f.env.PG.DB.QueryContext(context.Background(), "SELECT public_id || ' ' || name FROM subscription_plans WHERE tenant_id = $1 ORDER BY id", f.admin.Tenant.ID)
	if err != nil {
		t.Fatalf("list subscription plans: %v", err)
	}
	var plans []string
	for rows.Next() {
		var plan string
		if err := rows.Scan(&plan); err != nil {
			t.Fatalf("scan subscription plan: %v", err)
		}
		plans = append(plans, plan)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatalf("list subscription plans: %v", err)
	}
	return plans
}

// Every plan write lands its entry with nothing from the recorder.
func TestDBSubscriptionPlanWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newSubscriptionPlanChangeAuditFixture(t)
	errs, created := f.changeAll()
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "subscription_plan_created", created)
	f.env.wantChangeAuditEntry(t, f.admin, "subscription_plan_updated", f.edited.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "subscription_plan_deleted", f.deleted.PublicID)
}

// A plan write whose entry cannot be written changes nothing.
func TestDBSubscriptionPlanWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newSubscriptionPlanChangeAuditFixture(t)
	before := f.plans(t)
	f.env.refuseAuditEntries(t)
	errs, _ := f.changeAll()
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
	}

	if after := f.plans(t); !slices.Equal(after, before) {
		t.Errorf("plans = %v, want them as they were: %v", after, before)
	}
}
