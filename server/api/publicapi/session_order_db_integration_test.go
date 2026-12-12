package publicapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
)

// A guest whose request also carries a malformed field is told to sign in, on
// every RPC that requires a session: the session is checked before the request
// is read, so a client sees one answer for one caller whatever it sent.
func TestDBGuestWithAMalformedRequestIsUnauthenticated(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "SESSORDTENNT", "sessord.example.com", "Session order tenant")
	tc := tenantContext(tenant)
	ctx := context.Background()
	transport := connecthttp.NewTransport(env.Server.Client(), env.Server.URL)
	coins := publirav1connect.NewCoinServiceClient(connect.NewClient(transport))
	subscriptions := publirav1connect.NewSubscriptionServiceClient(connect.NewClient(transport))
	purchases := env.purchaseClient()
	waitFree := env.waitFreeClient()
	const malformed = "not-an-id"

	calls := map[string]func() error{
		"StartEpisodeCheckout": func() error {
			_, err := purchases.StartEpisodeCheckout(ctx, &publirav1.StartEpisodeCheckoutRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"StartVolumeCheckout": func() error {
			_, err := purchases.StartVolumeCheckout(ctx, &publirav1.StartVolumeCheckoutRequest{Tenant: tc, VolumeId: malformed})
			return err
		},
		"StartSeriesRemainderCheckout": func() error {
			_, err := purchases.StartSeriesRemainderCheckout(ctx, &publirav1.StartSeriesRemainderCheckoutRequest{Tenant: tc, SeriesId: malformed})
			return err
		},
		"PreviewPromotionCode": func() error {
			_, err := purchases.PreviewPromotionCode(ctx, &publirav1.PreviewPromotionCodeRequest{Tenant: tc})
			return err
		},
		"StartTipCheckout": func() error {
			_, err := purchases.StartTipCheckout(ctx, &publirav1.StartTipCheckoutRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"StartStoreTip": func() error {
			_, err := purchases.StartStoreTip(ctx, &publirav1.StartStoreTipRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"StartStorePurchase": func() error {
			_, err := purchases.StartStorePurchase(ctx, &publirav1.StartStorePurchaseRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"ConfirmStorePurchase": func() error {
			_, err := purchases.ConfirmStorePurchase(ctx, &publirav1.ConfirmStorePurchaseRequest{Tenant: tc})
			return err
		},
		"PayEpisodeWithCoins": func() error {
			_, err := coins.PayEpisodeWithCoins(ctx, &publirav1.PayEpisodeWithCoinsRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"StartCoinPackCheckout": func() error {
			_, err := coins.StartCoinPackCheckout(ctx, &publirav1.StartCoinPackCheckoutRequest{Tenant: tc, CoinPackId: malformed})
			return err
		},
		"StartSubscriptionCheckout": func() error {
			_, err := subscriptions.StartSubscriptionCheckout(ctx, &publirav1.StartSubscriptionCheckoutRequest{Tenant: tc, PlanId: malformed})
			return err
		},
		"StartStoreSubscription": func() error {
			_, err := subscriptions.StartStoreSubscription(ctx, &publirav1.StartStoreSubscriptionRequest{Tenant: tc, PlanId: malformed})
			return err
		},
		"ConfirmStoreSubscription": func() error {
			_, err := subscriptions.ConfirmStoreSubscription(ctx, &publirav1.ConfirmStoreSubscriptionRequest{Tenant: tc})
			return err
		},
		"GetMyTicketState": func() error {
			_, err := waitFree.GetMyTicketState(ctx, &publirav1.GetMyTicketStateRequest{Tenant: tc, SeriesId: malformed})
			return err
		},
		"UseTicket": func() error {
			_, err := waitFree.UseTicket(ctx, &publirav1.UseTicketRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
		"ReportEpisodeComment": func() error {
			_, err := env.commentClient().ReportEpisodeComment(ctx, &publirav1.ReportEpisodeCommentRequest{Tenant: tc, CommentId: malformed})
			return err
		},
		"MarkEpisodeAsRead": func() error {
			_, err := env.episodeReadClient().MarkEpisodeAsRead(ctx, &publirav1.MarkEpisodeAsReadRequest{Tenant: tc, EpisodeId: malformed})
			return err
		},
	}
	for name, call := range calls {
		t.Run(name, func(t *testing.T) {
			assertConnectCode(t, call(), connect.CodeUnauthenticated)
		})
	}
}
