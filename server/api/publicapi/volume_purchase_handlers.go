package publicapi

import (
	"context"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentprovider"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

func (s *apiServer) StartVolumeCheckout(
	ctx context.Context,
	req *publirav1.StartVolumeCheckoutRequest,
) (*publirav1.StartVolumeCheckoutResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	volumeID, err := requestRecordID("volume_id", req.VolumeId)
	if err != nil {
		return nil, err
	}
	surface, err := checkoutSurface(req.Surface, req.Client) //nolint:staticcheck // read the deprecated field for requests from the previous release
	if err != nil {
		return nil, err
	}

	promotionCode := promotionCodeOf(req.PromotionCode)
	prepared, err := s.prepareCheckout(ctx, checkoutStart{
		tenant:        tenant,
		user:          user,
		action:        actionStartPurchaseCheckout,
		surface:       surface,
		promotionCode: promotionCode,
		provider:      req.Provider,
	})
	if err != nil {
		return nil, err
	}

	volume, err := s.resolveVolumeSale(ctx, tenant.ID, user.ID, volumeID, surface)
	if err != nil {
		return nil, err
	}
	promoted := promotionSale{volumeID: volume.ID, kind: paymentprovider.KindPurchase, price: volume.Price}
	var applied appliedPromotionCode
	if promotionCode != "" {
		if applied, err = s.applyPromotionCode(ctx, s.queriesFor(ctx), tenant.ID, user.ID, promotionCode, promoted); err != nil {
			return nil, err
		}
	}

	sold := checkoutReturn{kind: returnFromVolume, seriesPublicID: volume.SeriesPublicID, volumePublicID: volume.PublicID}
	successURL := checkoutReturnURL(prepared.client, sold, checkoutStatusSuccess)
	// A code that takes the whole price off leaves nothing for a provider to
	// charge, as on an episode's checkout.
	if applied.id != uuid.Nil && applied.price == 0 {
		if _, err := s.grantPurchaseWithPromotionCode(ctx, tenant.ID, user.ID, promotionCode, grantedSale{
			volumeID:  volume.ID,
			kind:      paymentprovider.KindPurchase,
			listPrice: volume.Price,
			currency:  prepared.currency,
		}); err != nil {
			return nil, err
		}
		return &publirav1.StartVolumeCheckoutResponse{CheckoutUrl: successURL}, nil
	}
	checkoutURL, err := s.startPromotedCheckout(ctx, prepared, promotionCode, applied, promoted, paymentprovider.CheckoutRequest{
		Purchase: paymentprovider.Purchase{
			TenantID: tenant.ID,
			ReaderID: user.ID,
			VolumeID: volume.ID,
			Kind:     paymentprovider.KindPurchase,
			Price:    volume.Price,
			Currency: prepared.currency,
		},
		LineItemName: volume.Title,
		SuccessURL:   successURL,
		CancelURL:    checkoutReturnURL(prepared.client, sold, checkoutStatusCancelled),
	})
	if err != nil {
		return nil, err
	}
	return &publirav1.StartVolumeCheckoutResponse{CheckoutUrl: checkoutURL}, nil
}
