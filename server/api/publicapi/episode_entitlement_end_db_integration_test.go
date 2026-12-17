package publicapi

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// GetEpisodeDetail says when the reader stops being entitled to the episode,
// which a client keeping the body for offline reading stops opening it at: the
// last end among the grants the reader holds, and none while one of them has
// no end.
func TestDBGetEpisodeDetailReportsWhenTheEntitlementEnds(t *testing.T) {
	t.Parallel()

	f := newSubscriptionAccessFixture(t)
	env, tenant := f.env, f.tenant
	episode := f.episodeOf[f.labelled.ID]
	plan := env.PG.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{Scope: "all"})

	inTwoDays := time.Now().Add(48 * time.Hour).Truncate(time.Second)
	inAWeek := time.Now().Add(7 * 24 * time.Hour).Truncate(time.Second)
	inAMonth := time.Now().AddDate(0, 1, 0).Truncate(time.Second)

	rent := func(t *testing.T, reader testutil.TenantUser, expiresAt time.Time) {
		t.Helper()
		if _, err := env.PG.DB.ExecContext(context.Background(), `
			INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, kind, expires_at)
			VALUES ($1, $2, $3, $4, 200, $5, 'rental', $6)
		`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, episode.ID, env.PG.TenantCurrency(t, tenant.ID), expiresAt); err != nil {
			t.Fatalf("seed rental: %v", err)
		}
	}
	ticket := func(t *testing.T, reader testutil.TenantUser, expiresAt time.Time) {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		if _, err := env.PG.DB.ExecContext(context.Background(), `
			INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6)
		`, id, tenant.ID, "TICKET"+id.String()[30:], episode.ID, reader.ID, expiresAt); err != nil {
			t.Fatalf("seed access ticket: %v", err)
		}
	}
	subscribe := func(t *testing.T, reader testutil.TenantUser, cancelling bool) {
		t.Helper()
		id := env.PG.SeedSubscription(t, tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{CurrentPeriodEnd: inAMonth})
		if _, err := env.PG.DB.ExecContext(context.Background(), "UPDATE subscriptions SET cancel_at_period_end = $2 WHERE id = $1", id, cancelling); err != nil {
			t.Fatalf("set cancel_at_period_end: %v", err)
		}
	}
	buy := func(t *testing.T, reader testutil.TenantUser) {
		t.Helper()
		env.PG.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)
	}

	for _, tt := range []struct {
		name string
		hold func(t *testing.T, reader testutil.TenantUser)
		want time.Time
	}{
		{
			name: "a rental",
			hold: func(t *testing.T, reader testutil.TenantUser) { rent(t, reader, inTwoDays) },
			want: inTwoDays,
		},
		{
			name: "an access ticket",
			hold: func(t *testing.T, reader testutil.TenantUser) { ticket(t, reader, inTwoDays) },
			want: inTwoDays,
		},
		{
			name: "a subscription set to cancel",
			hold: func(t *testing.T, reader testutil.TenantUser) { subscribe(t, reader, true) },
			want: inAMonth,
		},
		{
			name: "a rental and a ticket that ends later",
			hold: func(t *testing.T, reader testutil.TenantUser) {
				rent(t, reader, inTwoDays)
				ticket(t, reader, inAWeek)
			},
			want: inAWeek,
		},
		{
			name: "a permanent purchase",
			hold: buy,
		},
		{
			name: "a subscription that renews",
			hold: func(t *testing.T, reader testutil.TenantUser) { subscribe(t, reader, false) },
		},
		{
			name: "a rental beside a permanent purchase",
			hold: func(t *testing.T, reader testutil.TenantUser) {
				rent(t, reader, inTwoDays)
				buy(t, reader)
			},
		},
		{
			name: "a subscription set to cancel beside a renewing one",
			hold: func(t *testing.T, reader testutil.TenantUser) {
				subscribe(t, reader, true)
				subscribe(t, reader, false)
			},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			reader := f.newReader(t)
			tt.hold(t, reader)

			detail, _ := f.read(t, reader, f.labelled)
			if detail.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
				t.Fatalf("access = %v, want entitled", detail.Access)
			}
			if tt.want.IsZero() {
				if detail.EntitlementEndsAt != "" {
					t.Fatalf("entitlement_ends_at = %q, want empty", detail.EntitlementEndsAt)
				}
				return
			}
			got, err := time.Parse(time.RFC3339, detail.EntitlementEndsAt)
			if err != nil {
				t.Fatalf("entitlement_ends_at = %q: %v", detail.EntitlementEndsAt, err)
			}
			if !got.Equal(tt.want) {
				t.Fatalf("entitlement_ends_at = %v, want %v", got, tt.want)
			}
		})
	}
}

// A reader who holds nothing, and a body that is free to everyone, carry no
// end: the field speaks only of an entitlement.
func TestDBGetEpisodeDetailReportsNoEntitlementEndWithoutAnEntitlement(t *testing.T) {
	t.Parallel()

	f := newSubscriptionAccessFixture(t)
	env, tenant := f.env, f.tenant
	reader := f.newReader(t)

	detail, _ := f.read(t, reader, f.labelled)
	if detail.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED || detail.EntitlementEndsAt != "" {
		t.Fatalf("locked episode = %v ending %q, want locked with no end", detail.Access, detail.EntitlementEndsAt)
	}

	free := env.PG.SeedEpisode(t, tenant.ID, f.labelled.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEFREE1",
		Title:    "Free",
		Status:   testutil.EpisodeStatusPublished,
	})
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader))
	freeDetail, err := env.catalogClient().GetEpisodeDetail(ctx, &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: free.PublicID})
	if err != nil {
		t.Fatalf("GetEpisodeDetail of the free episode: %v", err)
	}
	if freeDetail.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE || freeDetail.EntitlementEndsAt != "" {
		t.Fatalf("free episode = %v ending %q, want free with no end", freeDetail.Access, freeDetail.EntitlementEndsAt)
	}
}
