package publicapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentsettings"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// An app whose tenant sells through the stores may send a reader to no
// external checkout, whatever the checkout is of. Each request names a record
// that does not exist, which is not_found once the tenant sells through
// checkouts, so the refusal is of the route and not of the sale.
func TestDBNoCheckoutStartsFromTheAppOfATenantSellingThroughTheStore(t *testing.T) {
	t.Parallel()

	env := newTipEnv(t, "CHKRTE")
	ctx := testutil.WithBearer(context.Background(), env.token)
	setRoute := func(route string) {
		t.Helper()
		if _, err := env.pg.DB.ExecContext(context.Background(), "UPDATE tenant_config SET app_purchase_route = $2 WHERE tenant_id = $1", env.tenant.ID, route); err != nil {
			t.Fatalf("set the app purchase route: %v", err)
		}
	}
	app := publiratypesv1.ClientSurface_CLIENT_SURFACE_APP
	missing := uuid.Must(uuid.NewV7()).String()
	checkouts := map[string]func() error{
		"episode": func() error {
			_, err := env.client.StartEpisodeCheckout(ctx, &publirav1.StartEpisodeCheckoutRequest{Tenant: tenantContext(env.tenant), EpisodeId: missing, Surface: &app})
			return err
		},
		"tip": func() error {
			_, err := env.client.StartTipCheckout(ctx, &publirav1.StartTipCheckoutRequest{Tenant: tenantContext(env.tenant), EpisodeId: missing, Amount: 300, Surface: &app})
			return err
		},
		"volume": func() error {
			_, err := env.client.StartVolumeCheckout(ctx, &publirav1.StartVolumeCheckoutRequest{Tenant: tenantContext(env.tenant), VolumeId: missing, Surface: &app})
			return err
		},
		"rest of a series": func() error {
			_, err := env.client.StartSeriesRemainderCheckout(ctx, &publirav1.StartSeriesRemainderCheckoutRequest{Tenant: tenantContext(env.tenant), SeriesId: missing, Surface: &app})
			return err
		},
	}
	for route, want := range map[string]connect.Code{
		paymentsettings.RouteStore:            connect.CodeFailedPrecondition,
		paymentsettings.RouteExternalCheckout: connect.CodeNotFound,
	} {
		setRoute(route)
		for name, start := range checkouts {
			if err := start(); connect.CodeOf(err) != want {
				t.Errorf("a checkout of the %s while the app sells through %s = %v, want %v", name, route, err, want)
			}
		}
	}
	if len(env.checkout.sent) != 0 {
		t.Fatalf("checkouts started = %d, want none", len(env.checkout.sent))
	}
}
