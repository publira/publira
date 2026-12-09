package publicapi

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seedAccessTicket grants a reader one episode the way the console issues a
// ticket, with an optional expiry and revocation.
func seedAccessTicket(t *testing.T, env *publicDBEnv, tenantID uuid.UUID, publicID string, episodeID, userID uuid.UUID, expiresAt, revokedAt *time.Time) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id, expires_at, revoked_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, uuid.Must(uuid.NewV7()), tenantID, publicID, episodeID, userID, expiresAt, revokedAt); err != nil {
		t.Fatalf("insert access ticket %s: %v", publicID, err)
	}
}

// execSQL runs one statement as the superuser, for the grant states no seed
// helper writes.
func execSQL(t *testing.T, env *publicDBEnv, query string, args ...any) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

func TestDBGetSeriesEpisodeAccessAgreesWithGetEpisodeDetail(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	other := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "other@tenant-a.example.com", "Other")

	now := time.Now()
	past := now.Add(-time.Hour)
	future := now.Add(time.Hour)

	seed := func(publicID string, orderIndex int32, price int32) testutil.Episode {
		episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:   publicID,
			Title:      publicID,
			OrderIndex: orderIndex,
			Status:     testutil.EpisodeStatusPublished,
			Price:      price,
		})
		env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
		return episode
	}

	free := seed("EPFREE000001", 1, 0)
	window := seed("EPWINDOW0001", 2, 500)
	env.PG.SeedEpisodeFreeWindow(t, tenant.ID, window.ID, past, future)
	purchased := seed("EPBOUGHT0001", 3, 500)
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, purchased.ID, 500)
	expiredPurchase := seed("EPEXPIRED001", 4, 500)
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, expiredPurchase.ID, 500)
	execSQL(t, env, `UPDATE purchases SET expires_at = $1 WHERE episode_id = $2`, past, expiredPurchase.ID)
	refunded := seed("EPREFUND0001", 5, 500)
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, refunded.ID, 500)
	execSQL(t, env, `UPDATE purchases SET refunded_amount = price_at_purchase, refunded_at = NOW(), revoked_at = NOW(), revocation_reason = 'refund' WHERE episode_id = $1`, refunded.ID)
	ticketed := seed("EPTICKET0001", 6, 500)
	seedAccessTicket(t, env, tenant.ID, "TICKETLIVE01", ticketed.ID, reader.ID, &future, nil)
	expiredTicket := seed("EPTICKEXP001", 7, 500)
	seedAccessTicket(t, env, tenant.ID, "TICKETEXPR01", expiredTicket.ID, reader.ID, &past, nil)
	revokedTicket := seed("EPTICKREV001", 8, 500)
	seedAccessTicket(t, env, tenant.ID, "TICKETREVK01", revokedTicket.ID, reader.ID, nil, &past)
	othersPurchase := seed("EPOTHERS0001", 9, 500)
	env.PG.SeedPurchase(t, tenant.ID, other.ID, othersPurchase.ID, 500)
	// A draft is no episode of the series to anyone.
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID:   "EPDRAFT00001",
		Title:      "Draft",
		OrderIndex: 10,
		Status:     testutil.EpisodeStatusDraft,
		Price:      500,
	})

	want := map[string]map[string]publirav1.EpisodeAccess{
		"guest": {
			free.PublicID:            publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
			window.PublicID:          publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
			purchased.PublicID:       publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			expiredPurchase.PublicID: publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			refunded.PublicID:        publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			ticketed.PublicID:        publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			expiredTicket.PublicID:   publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			revokedTicket.PublicID:   publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			othersPurchase.PublicID:  publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
		},
		"reader": {
			free.PublicID:            publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
			window.PublicID:          publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
			purchased.PublicID:       publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
			expiredPurchase.PublicID: publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			refunded.PublicID:        publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			ticketed.PublicID:        publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED,
			expiredTicket.PublicID:   publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			revokedTicket.PublicID:   publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
			othersPurchase.PublicID:  publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED,
		},
	}
	order := []string{
		free.PublicID, window.PublicID, purchased.PublicID, expiredPurchase.PublicID, refunded.PublicID,
		ticketed.PublicID, expiredTicket.PublicID, revokedTicket.PublicID, othersPurchase.PublicID,
	}

	catalog := env.catalogClient()
	for _, caller := range []string{"guest", "reader"} {
		t.Run(caller, func(t *testing.T) {
			ctx := context.Background()
			if caller == "reader" {
				ctx = testutil.WithBearer(ctx, tokenFor(t, tenant, reader))
			}
			respCtx, respCall := testutil.NewClientContext(ctx)
			resp, err := catalog.GetSeriesEpisodeAccess(respCtx, &publirav1.GetSeriesEpisodeAccessRequest{
				Tenant:   tenantContext(tenant),
				SeriesId: series.ID.String(),
			})
			if err != nil {
				t.Fatalf("GetSeriesEpisodeAccess: %v", err)
			}
			if got := respCall.ResponseHeader().Get("Cache-Control"); got != "private, no-store" {
				t.Errorf("Cache-Control = %q, want private, no-store", got)
			}
			if len(resp.Episodes) != len(order) {
				t.Fatalf("episodes = %d, want %d", len(resp.Episodes), len(order))
			}
			for i, entry := range resp.Episodes {
				if entry.EpisodePublicId != order[i] {
					t.Fatalf("episode %d = %s, want %s", i, entry.EpisodePublicId, order[i])
				}
				if entry.Access != want[caller][entry.EpisodePublicId] {
					t.Errorf("%s access = %v, want %v", entry.EpisodePublicId, entry.Access, want[caller][entry.EpisodePublicId])
				}

				detailReq := &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: entry.EpisodePublicId}
				detail, err := catalog.GetEpisodeDetail(ctx, detailReq)
				if err != nil {
					t.Fatalf("GetEpisodeDetail %s: %v", entry.EpisodePublicId, err)
				}
				if detail.Access != entry.Access {
					t.Errorf("%s: series access %v disagrees with episode detail %v", entry.EpisodePublicId, entry.Access, detail.Access)
				}
			}
		})
	}
}

func TestDBGetSeriesEpisodeAccessAppliesTheTenantAgeRule(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvAt(t, ageGateNow)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Rated Series",
		Published: true,
		AgeRating: ageverification.RatingR18,
	})
	bought := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPBOUGHT0001",
		Title:    "Bought",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	young := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "young@tenant-a.example.com", "Young")
	setBirthDate(t, env, young.ID, birthDateForAge(t, tenant, ageGateNow, 18, true))
	env.PG.SeedPurchase(t, tenant.ID, young.ID, bought.ID, 500)
	adult := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "adult@tenant-a.example.com", "Adult")
	setBirthDate(t, env, adult.ID, birthDateForAge(t, tenant, ageGateNow, 18, false))
	env.PG.SeedPurchase(t, tenant.ID, adult.ID, bought.ID, 500)

	tests := []struct {
		name   string
		reader *testutil.TenantUser
		want   publirav1.EpisodeAccess
	}{
		{name: "a guest is stopped", want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED},
		{name: "a purchase does not prove an age", reader: &young, want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED},
		{name: "an old enough buyer is entitled", reader: &adult, want: publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := &publirav1.GetSeriesEpisodeAccessRequest{
				Tenant:   tenantContext(tenant),
				SeriesId: series.ID.String(),
			}
			ctx := context.Background()
			if tt.reader != nil {
				ctx = testutil.WithBearer(ctx, tokenFor(t, tenant, *tt.reader))
			}
			resp, err := env.catalogClient().GetSeriesEpisodeAccess(ctx, req)
			if err != nil {
				t.Fatalf("GetSeriesEpisodeAccess: %v", err)
			}
			if len(resp.Episodes) != 1 || resp.Episodes[0].Access != tt.want {
				t.Fatalf("episodes = %v, want one %v", resp.Episodes, tt.want)
			}
		})
	}
}

func TestDBGetSeriesEpisodeAccessHidesSeriesTheStorefrontDoesNot(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenantA, tenantB := env.seedTwoTenants(t)
	draft := env.PG.SeedSeries(t, tenantA.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT1", Title: "Draft", Published: false})
	foreign := env.PG.SeedSeries(t, tenantB.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Foreign", Published: true})

	for _, seriesID := range []string{draft.ID.String(), foreign.ID.String(), uuid.NewString()} {
		_, err := env.catalogClient().GetSeriesEpisodeAccess(context.Background(), &publirav1.GetSeriesEpisodeAccessRequest{
			Tenant:   tenantContext(tenantA),
			SeriesId: seriesID,
		})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Errorf("%s: code = %v, want not_found", seriesID, connect.CodeOf(err))
		}
	}
}

func TestDBGetSeriesEpisodeAccessAnswersAnUnverifiableBearerAsAGuest(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPPAID000001",
		Title:    "Paid",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})

	resp, err := env.catalogClient().GetSeriesEpisodeAccess(testutil.WithBearer(context.Background(), "not-a-valid-jwt"), &publirav1.GetSeriesEpisodeAccessRequest{
		Tenant:   tenantContext(tenant),
		SeriesId: series.ID.String(),
	})
	if err != nil {
		t.Fatalf("GetSeriesEpisodeAccess: %v", err)
	}
	if len(resp.Episodes) != 1 || resp.Episodes[0].Access != publirav1.EpisodeAccess_EPISODE_ACCESS_LOCKED {
		t.Fatalf("episodes = %v, want one locked", resp.Episodes)
	}
}

func TestDBGetSeriesEpisodeAccessSaysWhichEpisodesTheReaderOwns(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")

	future := time.Now().Add(time.Hour)
	seed := func(publicID string, orderIndex int32) testutil.Episode {
		return env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
			PublicID:   publicID,
			Title:      publicID,
			OrderIndex: orderIndex,
			Status:     testutil.EpisodeStatusPublished,
			Price:      500,
		})
	}

	bought := seed("EPBOUGHT0001", 1)
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, bought.ID, 500)
	rented := seed("EPRENTED0001", 2)
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, rented.ID, 100)
	execSQL(t, env, `UPDATE purchases SET kind = 'rental', expires_at = $1 WHERE episode_id = $2`, future, rented.ID)
	ticketed := seed("EPTICKET0001", 3)
	seedAccessTicket(t, env, tenant.ID, "TICKETLIVE01", ticketed.ID, reader.ID, &future, nil)
	inVolume := seed("EPVOLUME0001", 4)
	volume := env.PG.SeedVolume(t, tenant.ID, series.ID, testutil.VolumeSeed{
		Published:  true,
		EpisodeIDs: []uuid.UUID{inVolume.ID},
	})
	execSQL(t, env, `
		INSERT INTO purchases (id, tenant_id, user_id, volume_id, price_at_purchase, currency)
		VALUES ($1, $2, $3, $4, 900, $5)
	`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, volume.ID, env.PG.TenantCurrency(t, tenant.ID))
	locked := seed("EPLOCKED0001", 5)

	want := map[string]map[string]bool{
		"guest": {},
		"reader": {
			bought.PublicID:   true,
			inVolume.PublicID: true,
		},
	}
	order := []string{bought.PublicID, rented.PublicID, ticketed.PublicID, inVolume.PublicID, locked.PublicID}

	for _, caller := range []string{"guest", "reader"} {
		t.Run(caller, func(t *testing.T) {
			ctx := context.Background()
			if caller == "reader" {
				ctx = testutil.WithBearer(ctx, tokenFor(t, tenant, reader))
			}
			resp, err := env.catalogClient().GetSeriesEpisodeAccess(ctx, &publirav1.GetSeriesEpisodeAccessRequest{
				Tenant:   tenantContext(tenant),
				SeriesId: series.ID.String(),
			})
			if err != nil {
				t.Fatalf("GetSeriesEpisodeAccess: %v", err)
			}
			if len(resp.Episodes) != len(order) {
				t.Fatalf("episodes = %d, want %d", len(resp.Episodes), len(order))
			}
			for i, entry := range resp.Episodes {
				if entry.EpisodePublicId != order[i] {
					t.Fatalf("episode %d = %s, want %s", i, entry.EpisodePublicId, order[i])
				}
				if entry.Owned != want[caller][entry.EpisodePublicId] {
					t.Errorf("%s owned = %t, want %t", entry.EpisodePublicId, entry.Owned, want[caller][entry.EpisodePublicId])
				}
			}
		})
	}
}
