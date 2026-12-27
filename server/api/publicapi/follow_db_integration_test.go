package publicapi

import (
	"context"
	"maps"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func episodeFollowTarget(id string) *publirav1.FollowTarget {
	return &publirav1.FollowTarget{
		Type: publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_EPISODE,
		Id:   id,
	}
}

func creatorFollowTarget(id string) *publirav1.FollowTarget {
	return &publirav1.FollowTarget{
		Type: publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_CREATOR,
		Id:   id,
	}
}

func seriesFollowTarget(id string) *publirav1.FollowTarget {
	return &publirav1.FollowTarget{
		Type: publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_SERIES,
		Id:   id,
	}
}

func TestDBFollowServiceLifecycleIsIdempotentAndPrivate(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTFOLA", "follow-a.example.com", "Follow A")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERFOLA", "member-follow-a@example.com", "Member A")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLA1", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLA", Title: "Public episode", Status: testutil.EpisodeStatusPublished})
	creator := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFOLA1", Name: "Public creator"})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, creator.ID, "")
	client := env.followClient()

	request := func(target *publirav1.FollowTarget) *publirav1.GetMyFollowStatusRequest {
		return &publirav1.GetMyFollowStatusRequest{Tenant: tenantContext(tenant), Target: target}
	}
	before, err := client.GetMyFollowStatus(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), request(episodeFollowTarget(episode.ID.String())))
	if err != nil {
		t.Fatalf("GetMyFollowStatus before follow: %v", err)
	}
	if before.IsFollowing {
		t.Fatal("is_following = true before follow")
	}

	follow := func(target *publirav1.FollowTarget) *publirav1.FollowResponse {
		responseCtx, responseCall := testutil.NewClientContext(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)))
		response, callErr := client.Follow(responseCtx, &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: target})
		if callErr != nil {
			t.Fatalf("Follow: %v", callErr)
		}
		if responseCall.ResponseHeader().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("Cache-Control = %q, want private, no-store", responseCall.ResponseHeader().Get("Cache-Control"))
		}
		return response
	}
	if !follow(episodeFollowTarget(episode.ID.String())).IsFollowing {
		t.Fatal("episode Follow is_following = false")
	}
	// A duplicate is successful but still produces one durable relation.
	follow(episodeFollowTarget(episode.ID.String()))
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_follows WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3", tenant.ID, member.ID, episode.ID); got != 1 {
		t.Fatalf("episode follow rows = %d, want 1", got)
	}
	otherMember := env.PG.SeedProvenEndUser(t, tenant.ID, "OTHERFOLA", "other-follow-a@example.com", "Other Member")
	otherStatus, err := client.GetMyFollowStatus(testutil.WithBearer(context.Background(), tokenFor(t, tenant, otherMember)), &publirav1.GetMyFollowStatusRequest{Tenant: tenantContext(tenant), Target: episodeFollowTarget(episode.ID.String())})
	if err != nil {
		t.Fatalf("other member GetMyFollowStatus: %v", err)
	}
	if otherStatus.IsFollowing {
		t.Fatal("other member can see the first member's follow")
	}
	if !follow(creatorFollowTarget(creator.ID.String())).IsFollowing {
		t.Fatal("creator Follow is_following = false")
	}
	if !follow(seriesFollowTarget(series.ID.String())).IsFollowing {
		t.Fatal("series Follow is_following = false")
	}
	follow(seriesFollowTarget(series.ID.String()))
	if got := env.countRows(t, "SELECT COUNT(*) FROM series_follows WHERE tenant_id = $1 AND user_id = $2 AND series_id = $3", tenant.ID, member.ID, series.ID); got != 1 {
		t.Fatalf("series follow rows = %d, want 1", got)
	}

	after, err := client.GetMyFollowStatus(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), request(episodeFollowTarget(episode.ID.String())))
	if err != nil {
		t.Fatalf("GetMyFollowStatus after follow: %v", err)
	}
	if !after.IsFollowing {
		t.Fatal("is_following = false after follow")
	}

	unfollow := func() {
		response, callErr := client.Unfollow(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.UnfollowRequest{Tenant: tenantContext(tenant), Target: episodeFollowTarget(episode.ID.String())})
		if callErr != nil {
			t.Fatalf("Unfollow: %v", callErr)
		}
		if response.IsFollowing {
			t.Fatal("Unfollow is_following = true")
		}
	}
	unfollow()
	unfollow()
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_follows WHERE tenant_id = $1 AND user_id = $2 AND episode_id = $3", tenant.ID, member.ID, episode.ID); got != 0 {
		t.Fatalf("episode follow rows after unfollow = %d, want 0", got)
	}
}

func TestDBFollowServiceListsOnlyPublicTargetsWithCursor(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTFOLB", "follow-b.example.com", "Follow B")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERFOLB", "member-follow-b@example.com", "Member B")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLB1", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLB", Title: "Public episode", Status: testutil.EpisodeStatusPublished})
	creator := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFOLB1", Name: "Public creator"})
	env.PG.SeedSeriesCreator(t, tenant.ID, series.ID, creator.ID, "")
	draftSeries := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESDRAFT", Title: "Draft series"})
	draftEpisode := env.PG.SeedEpisode(t, tenant.ID, draftSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODEDRFT", Title: "Draft episode", Status: testutil.EpisodeStatusPublished})

	// Seed the durable relations directly so a no-longer-public target exercises
	// the list filter without letting the public Follow RPC create it.
	ctx := context.Background()
	if _, err := env.PG.DB.ExecContext(ctx, "INSERT INTO episode_follows (tenant_id, user_id, episode_id, created_at) VALUES ($1, $2, $3, $4)", tenant.ID, member.ID, episode.ID, time.Now().Add(-2*time.Minute)); err != nil {
		t.Fatalf("insert public episode follow: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx, "INSERT INTO creator_follows (tenant_id, user_id, creator_id, created_at) VALUES ($1, $2, $3, $4)", tenant.ID, member.ID, creator.ID, time.Now().Add(-time.Minute)); err != nil {
		t.Fatalf("insert public creator follow: %v", err)
	}
	if _, err := env.PG.DB.ExecContext(ctx, "INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)", tenant.ID, member.ID, draftEpisode.ID); err != nil {
		t.Fatalf("insert draft episode follow: %v", err)
	}

	client := env.followClient()
	first, err := client.ListMyFollows(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant), Limit: 1})
	if err != nil {
		t.Fatalf("ListMyFollows page 1: %v", err)
	}
	if len(first.Follows) != 1 || first.Follows[0].TargetType != publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_CREATOR || first.Follows[0].TargetPublicId != creator.PublicID {
		t.Fatalf("page 1 = %#v, want creator follow only", first.Follows)
	}
	if first.NextToken == "" || first.PreviousToken != "" {
		t.Fatalf("page 1 tokens = (%q, %q), want empty previous and non-empty next", first.PreviousToken, first.NextToken)
	}

	second, err := client.ListMyFollows(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant), Limit: 1, Token: first.NextToken})
	if err != nil {
		t.Fatalf("ListMyFollows page 2: %v", err)
	}
	if len(second.Follows) != 1 || second.Follows[0].TargetType != publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_EPISODE || second.Follows[0].TargetPublicId != episode.PublicID {
		t.Fatalf("page 2 = %#v, want episode follow only", second.Follows)
	}
	if second.PreviousToken == "" || second.NextToken != "" {
		t.Fatalf("page 2 tokens = (%q, %q), want non-empty previous and empty next", second.PreviousToken, second.NextToken)
	}

	back, err := client.ListMyFollows(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant), Limit: 1, Token: second.PreviousToken})
	if err != nil {
		t.Fatalf("ListMyFollows previous page: %v", err)
	}
	if len(back.Follows) != 1 || back.Follows[0].TargetPublicId != creator.PublicID {
		t.Fatalf("previous page = %#v, want creator follow", back.Follows)
	}
}

func TestDBListMyFollowsNamesEachTargetInTheReadersLocale(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTFOLN", "follow-n.example.com", "Follow N")
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERFOLN", "member-follow-n@example.com", "Member N")
	translated := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLN1", Title: "Hoshi no Toshokan", Published: true})
	env.PG.SeedSeriesTranslation(t, tenant.ID, translated.ID, "en", "Starlit Library", "")
	untranslated := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLN2", Title: "Umi no Tegami", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, translated.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLN", Title: "Daiichiya", Status: testutil.EpisodeStatusPublished})
	env.PG.SeedEpisodeTranslation(t, tenant.ID, episode.ID, "en", "The First Night")
	creator := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFOLN1", Name: "Public creator"})
	env.PG.SeedSeriesCreator(t, tenant.ID, translated.ID, creator.ID, "")

	client := env.followClient()
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	for _, target := range []*publirav1.FollowTarget{
		seriesFollowTarget(translated.ID.String()),
		seriesFollowTarget(untranslated.ID.String()),
		episodeFollowTarget(episode.ID.String()),
		creatorFollowTarget(creator.ID.String()),
	} {
		if _, err := client.Follow(ctx, &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: target}); err != nil {
			t.Fatalf("Follow %v: %v", target.Type, err)
		}
	}

	type targetName struct{ name, locale string }
	for _, tc := range []struct {
		name   string
		locale string
		want   map[string]targetName
	}{
		{"a translated locale", "en", map[string]targetName{
			translated.PublicID:   {"Starlit Library", "en"},
			untranslated.PublicID: {"Umi no Tegami", "ja"},
			episode.PublicID:      {"The First Night", "en"},
			creator.PublicID:      {"Public creator", ""},
		}},
		{"no locale", "", map[string]targetName{
			translated.PublicID:   {"Hoshi no Toshokan", "ja"},
			untranslated.PublicID: {"Umi no Tegami", "ja"},
			episode.PublicID:      {"Daiichiya", "ja"},
			creator.PublicID:      {"Public creator", ""},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response, err := client.ListMyFollows(ctx, &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant), Locale: tc.locale})
			if err != nil {
				t.Fatalf("ListMyFollows: %v", err)
			}
			got := make(map[string]targetName, len(response.Follows))
			for _, follow := range response.Follows {
				got[follow.TargetPublicId] = targetName{follow.TargetName, follow.TargetNameLocale}
			}
			if !maps.Equal(got, tc.want) {
				t.Fatalf("names = %v, want %v", got, tc.want)
			}
		})
	}

	_, err := client.ListMyFollows(ctx, &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant), Locale: "xx"})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("ListMyFollows in an unsupported locale code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBFollowServiceDoesNotRevealUnavailableTargets(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	member := env.PG.SeedProvenEndUser(t, tenant.ID, "MEMBERFOLC", "member-follow-c@example.com", "Member C")
	draftSeries := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLC1", Title: "Draft series"})
	draftEpisode := env.PG.SeedEpisode(t, tenant.ID, draftSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLC", Title: "Draft episode", Status: testutil.EpisodeStatusPublished})
	// The Author is credited on a series, so only the series being a draft
	// keeps them out of the catalog.
	draftCreator := env.PG.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "CREATORFOLC1", Name: "Draft creator"})
	env.PG.SeedSeriesCreator(t, tenant.ID, draftSeries.ID, draftCreator.ID, "")
	foreignSeries := env.PG.SeedSeries(t, otherTenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLC2", Title: "Foreign series", Published: true})
	foreignEpisode := env.PG.SeedEpisode(t, otherTenant.ID, foreignSeries.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLD", Title: "Foreign episode", Status: testutil.EpisodeStatusPublished})
	foreignCreator := env.PG.SeedCreator(t, otherTenant.ID, testutil.CreatorSeed{PublicID: "CREATORFOLC2", Name: "Foreign creator"})
	env.PG.SeedSeriesCreator(t, otherTenant.ID, foreignSeries.ID, foreignCreator.ID, "")
	client := env.followClient()

	for _, target := range []*publirav1.FollowTarget{
		episodeFollowTarget(draftEpisode.ID.String()),
		episodeFollowTarget(foreignEpisode.ID.String()),
		episodeFollowTarget(uuid.NewString()),
		seriesFollowTarget(draftSeries.ID.String()),
		seriesFollowTarget(foreignSeries.ID.String()),
		seriesFollowTarget(uuid.NewString()),
		creatorFollowTarget(draftCreator.ID.String()),
		creatorFollowTarget(foreignCreator.ID.String()),
		creatorFollowTarget(uuid.NewString()),
	} {
		_, err := client.Follow(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: target})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("Follow %v %q code = %v, want not_found (err=%v)", target.Type, target.Id, connect.CodeOf(err), err)
		}
	}
}

func TestDBFollowServiceRequiresSession(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTFOLE", "follow-e.example.com", "Follow E")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFOLE1", Title: "Public series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEFOLE", Title: "Public episode", Status: testutil.EpisodeStatusPublished})
	client := env.followClient()
	// A target a reader can see, so the only thing refused is the missing session.
	target := episodeFollowTarget(episode.ID.String())
	ctx := context.Background()

	for _, call := range []struct {
		name string
		do   func() error
	}{
		{"Follow", func() error {
			_, err := client.Follow(ctx, &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: target})
			return err
		}},
		{"Unfollow", func() error {
			_, err := client.Unfollow(ctx, &publirav1.UnfollowRequest{Tenant: tenantContext(tenant), Target: target})
			return err
		}},
		{"GetMyFollowStatus", func() error {
			_, err := client.GetMyFollowStatus(ctx, &publirav1.GetMyFollowStatusRequest{Tenant: tenantContext(tenant), Target: target})
			return err
		}},
		{"ListMyFollows", func() error {
			_, err := client.ListMyFollows(ctx, &publirav1.ListMyFollowsRequest{Tenant: tenantContext(tenant)})
			return err
		}},
	} {
		if err := call.do(); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("anonymous %s code = %v, want unauthenticated (err=%v)", call.name, connect.CodeOf(err), err)
		}
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_follows WHERE tenant_id = $1", tenant.ID); got != 0 {
		t.Fatalf("episode follow rows after anonymous Follow = %d, want 0", got)
	}
}
