package publicapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/platformpolicy"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// spentAllowance is a limit of one call, so the second call a case makes is
// the one past it.
var spentAllowance = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}

func wantResourceExhausted(t *testing.T, rpc string, err error) {
	t.Helper()
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("%s past the allowance = %v, want resource_exhausted", rpc, err)
	}
}

// Following and unfollowing share one allowance, and a call past it writes
// nothing.
func TestDBFollowRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.Follow = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTFLIM", "follow-limit.example.com", "Follow limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERFLIM", "member@follow-limit.example.com", "Member")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESFLIM", Title: "Series", Published: true})
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	client := env.followClient()

	if _, err := client.Follow(ctx, &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: seriesFollowTarget(series.ID.String())}); err != nil {
		t.Fatalf("the first Follow: %v", err)
	}
	_, err := client.Unfollow(ctx, &publirav1.UnfollowRequest{Tenant: tenantContext(tenant), Target: seriesFollowTarget(series.ID.String())})
	wantResourceExhausted(t, "Unfollow", err)
	_, err = client.Follow(ctx, &publirav1.FollowRequest{Tenant: tenantContext(tenant), Target: seriesFollowTarget(series.ID.String())})
	wantResourceExhausted(t, "Follow", err)
	if got := env.countRows(t, "SELECT COUNT(*) FROM series_follows WHERE tenant_id = $1 AND user_id = $2", tenant.ID, member.ID); got != 1 {
		t.Fatalf("series follows = %d, want the first follow kept", got)
	}
}

func TestDBUpdateMeRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.ProfileUpdate = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTPLIM", "profile-limit.example.com", "Profile limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERPLIM", "member@profile-limit.example.com", "Member")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	client := env.authClient()

	if _, err := client.UpdateMe(ctx, &publirav1.UpdateMeRequest{Tenant: tenantContext(tenant), Name: "First name"}); err != nil {
		t.Fatalf("the first UpdateMe: %v", err)
	}
	_, err := client.UpdateMe(ctx, &publirav1.UpdateMeRequest{Tenant: tenantContext(tenant), Name: "Second name"})
	wantResourceExhausted(t, "UpdateMe", err)
	if got := env.countRows(t, "SELECT COUNT(*) FROM users WHERE id = $1 AND name = 'First name'", member.ID); got != 1 {
		t.Fatal("the name changed past the allowance, want the first one kept")
	}
}

// The announcements and the notifications share one allowance, so moving
// between the four buys a reader no more writes.
func TestDBMarkAsReadRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.MarkAsRead = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTMLIM", "mark-limit.example.com", "Mark limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERMLIM", "member@mark-limit.example.com", "Member")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	auth := env.authClient()
	notifications := env.notificationClient()

	if _, err := auth.MarkAllAnnouncementsAsRead(ctx, &publirav1.MarkAllAnnouncementsAsReadRequest{Tenant: tenantContext(tenant)}); err != nil {
		t.Fatalf("the first MarkAllAnnouncementsAsRead: %v", err)
	}
	_, err := auth.MarkAnnouncementAsRead(ctx, &publirav1.MarkAnnouncementAsReadRequest{Tenant: tenantContext(tenant), AnnouncementId: uuid.NewString()})
	wantResourceExhausted(t, "MarkAnnouncementAsRead", err)
	_, err = auth.MarkAllAnnouncementsAsRead(ctx, &publirav1.MarkAllAnnouncementsAsReadRequest{Tenant: tenantContext(tenant)})
	wantResourceExhausted(t, "MarkAllAnnouncementsAsRead", err)
	_, err = notifications.MarkNotificationAsRead(ctx, &publirav1.MarkNotificationAsReadRequest{Tenant: tenantContext(tenant), NotificationId: uuid.NewString()})
	wantResourceExhausted(t, "MarkNotificationAsRead", err)
	_, err = notifications.MarkAllNotificationsAsRead(ctx, &publirav1.MarkAllNotificationsAsReadRequest{Tenant: tenantContext(tenant)})
	wantResourceExhausted(t, "MarkAllNotificationsAsRead", err)
}

// Finishing an episode, saving a page, and removing either from the history
// share one allowance, and a call past it writes nothing.
func TestDBReadingProgressRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.ReadingProgress = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTRLIM", "reading-limit.example.com", "Reading limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERRLIM", "member@reading-limit.example.com", "Member")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESRLIM", Title: "Series", Published: true})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODERLIM", Title: "Free episode", Status: testutil.EpisodeStatusPublished})
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	client := env.episodeReadClient()

	if _, err := client.MarkEpisodeAsRead(ctx, episodeReadRequest(tenant, episode.ID.String())); err != nil {
		t.Fatalf("the first MarkEpisodeAsRead: %v", err)
	}
	_, err := client.SaveReadingPosition(ctx, &publirav1.SaveReadingPositionRequest{Tenant: tenantContext(tenant), EpisodeId: episode.ID.String(), PageIndex: 2})
	wantResourceExhausted(t, "SaveReadingPosition", err)
	_, err = client.MarkEpisodeAsRead(ctx, episodeReadRequest(tenant, episode.ID.String()))
	wantResourceExhausted(t, "MarkEpisodeAsRead", err)
	_, err = client.DeleteMyReadingHistoryEntry(ctx, &publirav1.DeleteMyReadingHistoryEntryRequest{Tenant: tenantContext(tenant), EpisodeId: episode.ID.String()})
	wantResourceExhausted(t, "DeleteMyReadingHistoryEntry", err)
	_, err = client.ClearMyReadingHistory(ctx, &publirav1.ClearMyReadingHistoryRequest{Tenant: tenantContext(tenant)})
	wantResourceExhausted(t, "ClearMyReadingHistory", err)
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_reads WHERE tenant_id = $1 AND user_id = $2", tenant.ID, member.ID); got != 1 {
		t.Fatalf("episode reads = %d, want the 1 recorded inside the allowance", got)
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_reading_positions WHERE tenant_id = $1 AND user_id = $2", tenant.ID, member.ID); got != 0 {
		t.Fatalf("reading positions = %d, want none saved past the allowance", got)
	}
}

// A withdrawal that finds nothing to take down spends the allowance too, so
// guessing at comment ids is bounded as well.
func TestDBWithdrawEpisodeCommentRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.CommentWithdrawal = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTWLIM", "withdraw-limit.example.com", "Withdraw limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERWLIM", "member@withdraw-limit.example.com", "Member")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	client := env.commentClient()

	_, err := client.WithdrawEpisodeComment(ctx, &publirav1.WithdrawEpisodeCommentRequest{Tenant: tenantContext(tenant), CommentId: uuid.NewString()})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("the first WithdrawEpisodeComment = %v, want not_found", err)
	}
	_, err = client.WithdrawEpisodeComment(ctx, &publirav1.WithdrawEpisodeCommentRequest{Tenant: tenantContext(tenant), CommentId: uuid.NewString()})
	wantResourceExhausted(t, "WithdrawEpisodeComment", err)
}

// Unlinking shares the allowance a link spends, so unlinking and linking again
// is no way around it.
func TestDBUnlinkIdentityRefusesAReaderPastTheLinkAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.IdentityLink = spentAllowance }))
	tenant := env.seedTenant(t, "TENANTULIM", "unlink-limit.example.com", "Unlink limit")
	member := env.PG.SeedEndUser(t, tenant.ID, "MEMBERULIM", "member@unlink-limit.example.com", "Member")
	ctx := testutil.WithBearer(context.Background(), tokenFor(t, tenant, member))
	client := env.authClient()

	unlink := func() error {
		_, err := client.UnlinkIdentity(ctx, &publirav1.UnlinkIdentityRequest{
			Tenant:   tenantContext(tenant),
			Provider: publirav1.IdentityProvider_IDENTITY_PROVIDER_GOOGLE,
			Password: "not-checked-before-the-link-is-found",
		})
		return err
	}
	if err := unlink(); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("the first UnlinkIdentity = %v, want not_found", err)
	}
	wantResourceExhausted(t, "UnlinkIdentity", unlink())
}

// Opening the billing portal asks the payment provider for one on the
// tenant's credentials, so it spends the subscription checkout allowance, and
// a call past it asks the provider for nothing.
func TestDBCreateBillingPortalSessionRefusesAReaderPastTheAllowance(t *testing.T) {
	t.Parallel()

	f := newSubscriptionFixtureWithGuards(t, guardsWith(func(p *platformpolicy.Policy) { p.SubscriptionCheckout = spentAllowance }))
	plan := f.pg.SeedSubscriptionPlan(t, f.tenant.ID, testutil.SubscriptionPlanSeed{Published: true})
	f.pg.SeedSubscription(t, f.tenant.ID, f.reader.ID, plan.ID, testutil.SubscriptionSeed{StripeCustomerID: "cus_portal_limit"})

	if _, err := f.subscriptions.CreateBillingPortalSession(f.readerCtx(t), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(f.tenant)}); err != nil {
		t.Fatalf("the first CreateBillingPortalSession: %v", err)
	}
	_, err := f.subscriptions.CreateBillingPortalSession(f.readerCtx(t), &publirav1.CreateBillingPortalSessionRequest{Tenant: tenantContext(f.tenant)})
	wantResourceExhausted(t, "CreateBillingPortalSession", err)
	if got := len(f.stripe.API.BillingPortalSessions()); got != 1 {
		t.Fatalf("billing portal sessions = %d, want only the first asked for", got)
	}
}
