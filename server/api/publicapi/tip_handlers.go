package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/paymentprovider"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/storeproduct"
)

// tenantTipAmounts answers the amounts the tenant takes tips in, empty while
// it takes none.
func (s *apiServer) tenantTipAmounts(ctx context.Context, tenantID uuid.UUID) ([]int32, error) {
	amounts, err := s.queriesFor(ctx).GetTenantTipAmounts(ctx, tenantID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the tenant's tip amounts", err, "tenant_id", tenantID.String())
	}
	return amounts, nil
}

// tippableEpisode answers the episode a reader asks to tip the Authors of, once
// the tenant takes tips in amount, the calling surface lists the episode as
// published, and the reader is not one of its Authors.
func (s *apiServer) tippableEpisode(
	ctx context.Context,
	tenantID, userID, episodeID uuid.UUID,
	amount int32,
	surface, readerLocale string,
) (dbmodels.GetTippableEpisodeForTenantRow, error) {
	amounts, err := s.tenantTipAmounts(ctx, tenantID)
	if err != nil {
		return dbmodels.GetTippableEpisodeForTenantRow{}, err
	}
	if len(amounts) == 0 {
		return dbmodels.GetTippableEpisodeForTenantRow{}, connect.NewError(connect.CodeFailedPrecondition, "the tenant takes no tips")
	}
	if !slices.Contains(amounts, amount) {
		return dbmodels.GetTippableEpisodeForTenantRow{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument,
			errors.New("amount is not one of the tenant's tip amounts"), "amount")
	}
	episode, err := s.queriesFor(ctx).GetTippableEpisodeForTenant(ctx, dbmodels.GetTippableEpisodeForTenantParams{
		TenantID: tenantID,
		ID:       episodeID,
		Surface:  surface,
		Locale:   readerLocale,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.GetTippableEpisodeForTenantRow{}, connect.NewError(connect.CodeNotFound, "episode not found")
	}
	if err != nil {
		return dbmodels.GetTippableEpisodeForTenantRow{}, s.internalDBError(ctx, "failed to get the episode to tip", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	if err := s.refuseCreditedReader(ctx, tenantID, userID, episode.ID); err != nil {
		return dbmodels.GetTippableEpisodeForTenantRow{}, err
	}
	return episode, nil
}

func (s *apiServer) StartTipCheckout(
	ctx context.Context,
	req *publirav1.StartTipCheckoutRequest,
) (*publirav1.StartTipCheckoutResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	episodeID, err := requestRecordID("episode_id", req.EpisodeId)
	if err != nil {
		return nil, err
	}
	surface, err := checkoutSurface(req.Surface, req.Client) //nolint:staticcheck // read the deprecated field for requests from the previous release
	if err != nil {
		return nil, err
	}
	// A tip asks the tenant's provider for a checkout as a purchase does, so it
	// spends the same allowance.
	prepared, err := s.prepareCheckout(ctx, checkoutStart{
		tenant:   tenant,
		user:     user,
		action:   actionStartPurchaseCheckout,
		surface:  surface,
		provider: req.Provider,
		locale:   req.Locale,
	})
	if err != nil {
		return nil, err
	}
	episode, err := s.tippableEpisode(ctx, tenant.ID, user.ID, episodeID, req.Amount, surface, prepared.readerLocale)
	if err != nil {
		return nil, err
	}
	code, err := locale.Resolve(prepared.readerLocale)
	if err != nil {
		return nil, s.internalError(ctx, "reader locale is not a supported locale", err, "tenant_id", tenant.ID.String())
	}
	lineItemName, err := locale.Message(code, "checkout.tip_line_item", map[string]any{"episode_title": episode.Title})
	if err != nil {
		return nil, s.internalError(ctx, "failed to name the tip line item", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	sold := checkoutReturn{kind: returnFromTip, seriesPublicID: episode.SeriesPublicID, episodePublicID: episode.PublicID, tipAmount: req.Amount}
	checkout := paymentprovider.CheckoutRequest{
		Purchase: paymentprovider.Purchase{
			TenantID:  tenant.ID,
			ReaderID:  user.ID,
			EpisodeID: episode.ID,
			Kind:      paymentprovider.KindTip,
			Price:     req.Amount,
			Currency:  prepared.currency,
		},
		LineItemName: lineItemName,
		SuccessURL:   checkoutReturnURL(prepared.client, sold, checkoutStatusSuccess),
		CancelURL:    checkoutReturnURL(prepared.client, sold, checkoutStatusCancelled),
	}
	// A tip is keyed by the episode's checkouts as a purchase of it is, so a
	// tip just paid, or one let expire, starts the next tip afresh, while a
	// tip of the same amount asked for again reuses the checkout still open.
	checkoutURL, err := s.startPreparedCheckout(ctx, prepared, checkoutItem{episodeID: episode.ID}, checkout, checkoutKeyOf(checkout), nil)
	if err != nil {
		return nil, err
	}
	return &publirav1.StartTipCheckoutResponse{CheckoutUrl: checkoutURL}, nil
}

func (s *apiServer) StartStoreTip(
	ctx context.Context,
	req *publirav1.StartStoreTipRequest,
) (*publirav1.StartStoreTipResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	episodeID, err := requestRecordID("episode_id", req.EpisodeId)
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(publiratypesv1.ClientSurface_CLIENT_SURFACE_APP)
	if err != nil {
		return nil, err
	}
	store := req.Store
	if store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_APP_STORE && store != publirav1.InAppPurchaseStore_IN_APP_PURCHASE_STORE_GOOGLE_PLAY {
		return nil, connect.NewError(connect.CodeInvalidArgument, "store is required")
	}
	// An intent is written again on every start, as a purchase's is, so a tip
	// spends the allowance a store purchase does.
	if err := s.chargeReaderAction(ctx, actionStartPurchaseCheckout, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.requireStoreSelling(ctx, tenant.ID, store); err != nil {
		return nil, err
	}
	episode, err := s.tippableEpisode(ctx, tenant.ID, user.ID, episodeID, req.Amount, surface, tenant.DefaultLocale)
	if err != nil {
		return nil, err
	}
	queries := s.queriesFor(ctx)
	currency, err := s.tenantCurrency(ctx, queries, tenant.ID)
	if err != nil {
		return nil, err
	}
	productID := storeproduct.TipProductID(req.Amount)
	if err := s.supersedeLapsedStorePurchaseIntent(ctx, queries, tenant.ID, user.ID, uuid.NullUUID{UUID: episode.ID, Valid: true}, uuid.NullUUID{}, productID); err != nil {
		return nil, err
	}
	intentID, err := s.newRowID(ctx, "failed to generate a store tip intent ID", "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	if err != nil {
		return nil, err
	}
	intent, err := queries.OpenStoreTipIntent(ctx, dbmodels.OpenStoreTipIntentParams{
		ID:        intentID,
		TenantID:  tenant.ID,
		UserID:    user.ID,
		EpisodeID: episode.ID,
		Price:     req.Amount,
		ProductID: productID,
		Currency:  currency,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to open a store tip intent", err, "tenant_id", tenant.ID.String(), "episode_id", episode.ID.String())
	}
	return noStorePrivateResponse(ctx, &publirav1.StartStoreTipResponse{
		IntentId:  intent.ID.String(),
		ProductId: intent.ProductID,
	}), nil
}
