package paymentrecord

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentrefund"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// RecordCheckoutExpiry records the checkout event reports closed unpaid, or
// answers the error the webhook answers, which is
// [connect.CodeInvalidArgument] for a checkout no retry makes the tenant's.
func (r *Recorder) RecordCheckoutExpiry(ctx context.Context, tenantID uuid.UUID, provider paymentprovider.Provider, event paymentprovider.CheckoutExpired) error {
	if provider.Declaration().StoredCheckouts {
		purchase, err := r.checkoutStoredFor(ctx, tenantID, provider.Declaration().ID, event.ID, event.CheckoutID, event.Purchase.Currency)
		if err != nil {
			return err
		}
		event.Purchase = purchase
	}
	if event.Purchase.TenantID != tenantID {
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	if err := r.RecordExpiredCheckout(ctx, tenantID, provider.Declaration().ID, event); err != nil {
		return r.internalError(ctx, "failed to record an expired checkout", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	}
	return nil
}

// RecordCompletedCheckout records the purchase of the checkout event reports
// paid, once however many times it is reported, or answers the error the
// webhook answers, which is [connect.CodeInvalidArgument] for a payment no
// retry makes one of the tenant's checkouts.
func (r *Recorder) RecordCompletedCheckout(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.PurchaseCompleted,
) error {
	if provider.Declaration().StoredCheckouts {
		purchase, err := r.checkoutStoredFor(ctx, tenantID, provider.Declaration().ID, event.ID, event.CheckoutID, event.Purchase.Currency)
		if err != nil {
			return err
		}
		// The provider took no promotion code of its own, so the payment
		// took the price the checkout charged, or it is not that checkout's.
		if event.AmountPaid != purchase.Price {
			r.logger.WarnContext(ctx, "a stored checkout was paid an amount other than its price",
				"tenant_id", tenantID.String(),
				"provider", provider.Declaration().ID,
				"event_id", event.ID,
				"checkout_id", event.CheckoutID,
				"amount_paid", event.AmountPaid,
				"price", purchase.Price,
			)
			return connect.NewError(connect.CodeInvalidArgument, "the payment does not match its checkout")
		}
		event.Purchase = purchase
	}
	if event.Purchase.TenantID != tenantID {
		return rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	// A checkout started before the tenant changed its currency completes
	// in the one it was started in. The reader has paid, so the purchase is
	// recorded in that currency rather than refused, and is no sale on a
	// royalty statement in the new one.
	currency, err := paymentsettings.TenantCurrency(ctx, r.queries, tenantID)
	if err != nil {
		return r.internalError(ctx, "failed to read the tenant currency", err, "tenant_id", tenantID.String())
	}
	if event.Purchase.Currency != currency {
		r.logger.WarnContext(ctx, "a completed checkout was paid in a currency other than the tenant's",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"checkout_id", event.CheckoutID,
			"checkout_currency", event.Purchase.Currency,
			"tenant_currency", currency,
		)
	}
	if err := r.createPurchase(ctx, tenantID, provider.Declaration().ID, event); err != nil {
		deleted, ok := deletedCheckoutReferences[dberr.ForeignKeyViolationConstraint(err)]
		if !ok {
			return r.internalError(ctx, "failed to create purchase from a completed checkout", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
		}
		if err := r.refundCheckoutOfDeleted(ctx, tenantID, provider, credentials, event, deleted); err != nil {
			return err
		}
		if provider.Declaration().ID == stripe.ID && event.Purchase.PromotionCodeID != uuid.Nil {
			if _, err := r.queries.RecordPromotionCodeCheckoutHold(ctx, PromotionCodeCheckoutHold(event.CheckoutID, event.Purchase, true)); err != nil {
				return r.internalError(ctx, "failed to close the refunded promotion code checkout hold", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
			}
		}
	}
	return nil
}

// RecordExpiredCheckout records the checkout the provider reports expired as
// the reader's latest on what it would have sold: the episode, the volume, the
// rest of the series, or the pack.
func (r *Recorder) RecordExpiredCheckout(ctx context.Context, tenantID uuid.UUID, providerID string, event paymentprovider.CheckoutExpired) error {
	if providerID != stripe.ID || event.Purchase.PromotionCodeID == uuid.Nil {
		return writeExpiredCheckout(ctx, r.queries, tenantID, providerID, event)
	}
	tx, err := r.begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	q := dbmodels.New(tx)
	closed, err := q.RecordPromotionCodeCheckoutHold(ctx, PromotionCodeCheckoutHold(event.CheckoutID, event.Purchase, true))
	if err != nil {
		return err
	}
	// A repeated terminal event must leave a newer checkout's retry key alone.
	if closed != 0 {
		if err := writeExpiredCheckout(ctx, q, tenantID, providerID, event); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func writeExpiredCheckout(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID, providerID string, event paymentprovider.CheckoutExpired) error {
	if event.Purchase.CoinPackID != uuid.Nil {
		return q.RecordExpiredCoinPackCheckout(ctx, dbmodels.RecordExpiredCoinPackCheckoutParams{
			TenantID:           tenantID,
			UserID:             event.Purchase.ReaderID,
			CoinPackID:         event.Purchase.CoinPackID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
	}
	if event.Purchase.SeriesBundleID != uuid.Nil {
		return q.RecordExpiredSeriesBundleCheckout(ctx, dbmodels.RecordExpiredSeriesBundleCheckoutParams{
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
			TenantID:           tenantID,
			ID:                 event.Purchase.SeriesBundleID,
			UserID:             event.Purchase.ReaderID,
		})
	}
	if event.Purchase.VolumeID != uuid.Nil {
		return q.RecordExpiredVolumeCheckout(ctx, dbmodels.RecordExpiredVolumeCheckoutParams{
			TenantID:           tenantID,
			UserID:             event.Purchase.ReaderID,
			VolumeID:           event.Purchase.VolumeID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
	}
	return q.RecordExpiredCheckout(ctx, dbmodels.RecordExpiredCheckoutParams{
		TenantID:           tenantID,
		UserID:             event.Purchase.ReaderID,
		EpisodeID:          event.Purchase.EpisodeID,
		Provider:           providerID,
		ProviderCheckoutID: event.CheckoutID,
	})
}

// checkoutStoredFor answers the purchase written down for the tenant's
// checkout checkoutID, which the notification eventID reports on, or the
// error the webhook answers when the tenant started no such checkout through
// the provider: one another tenant started, say, which no retry makes the
// tenant's.
func (r *Recorder) checkoutStoredFor(ctx context.Context, tenantID uuid.UUID, providerID, eventID, checkoutID, currency string) (paymentprovider.Purchase, error) {
	purchase, found, err := r.StoredCheckoutPurchase(ctx, tenantID, providerID, checkoutID, currency)
	if err != nil {
		return paymentprovider.Purchase{}, err
	}
	if !found {
		r.logger.WarnContext(ctx, "a notification names a checkout the tenant did not start",
			"tenant_id", tenantID.String(),
			"provider", providerID,
			"event_id", eventID,
			"checkout_id", checkoutID,
		)
		return paymentprovider.Purchase{}, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
	}
	return purchase, nil
}

// StoredCheckoutPurchase answers the purchase the checkout checkoutID names
// was started on through a provider that declares
// [paymentprovider.Declaration.StoredCheckouts], with the currency its
// notification reports the payment made in, and false when no checkout of the
// tenant's through the provider is under that id, as one another tenant
// started is not.
func (r *Recorder) StoredCheckoutPurchase(ctx context.Context, tenantID uuid.UUID, providerID, checkoutID, currency string) (paymentprovider.Purchase, bool, error) {
	encoded, err := r.queries.GetPaymentCheckoutPurchase(ctx, dbmodels.GetPaymentCheckoutPurchaseParams{
		TenantID:   tenantID,
		Provider:   providerID,
		CheckoutID: checkoutID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return paymentprovider.Purchase{}, false, nil
	}
	if err != nil {
		return paymentprovider.Purchase{}, false, r.internalError(ctx, "failed to read the purchase of a checkout", err, "tenant_id", tenantID.String(), "provider", providerID, "checkout_id", checkoutID)
	}
	// Written by the server, the purchase is read by the rules a provider
	// reads the one it carried by.
	purchase, err := r.DecodeStoredPurchase(ctx, encoded, "tenant_id", tenantID.String(), "provider", providerID, "checkout_id", checkoutID)
	if err != nil {
		return paymentprovider.Purchase{}, false, err
	}
	if currency != "" {
		purchase.Currency = currency
	}
	return purchase, true, nil
}

// DecodeStoredPurchase reads the purchase payment_checkouts.purchase holds,
// by the rules a provider reads the one it carried by, or answers the error
// the RPC answers, logged with keyvals.
func (r *Recorder) DecodeStoredPurchase(ctx context.Context, encoded json.RawMessage, keyvals ...any) (paymentprovider.Purchase, error) {
	var purchase paymentprovider.Purchase
	if err := json.Unmarshal(encoded, &purchase); err != nil {
		return paymentprovider.Purchase{}, r.internalError(ctx, "failed to decode the purchase of a checkout", err, keyvals...)
	}
	kind, err := paymentprovider.ParseKind(string(purchase.Kind), int64(purchase.ReadingPeriodHours))
	if err != nil {
		return paymentprovider.Purchase{}, r.internalError(ctx, "the purchase of a checkout names no kind it can be", err, keyvals...)
	}
	purchase.Kind = kind
	return purchase, nil
}

// deletedCheckoutReference is a reference a purchase makes that a deletion can
// take away while a checkout naming it is still unpaid: what the log calls it,
// and the id the checkout named.
type deletedCheckoutReference struct {
	name string
	id   func(paymentprovider.Purchase) uuid.UUID
}

// deletedCheckoutReferences are the foreign keys of purchases whose violation
// means the checkout's reader, or what it sold, was deleted before it was paid.
// A checkout leaves no row behind until it is paid, so none of these deletions
// could wait for it.
//
// A reader's payment is handed back rather than recorded without a buyer, as
// deleting an account leaves the purchases made before it. Those are sales the
// reader had, kept for the figures they are part of; this one would be a sale
// to nobody, with no library to read it in and no balance to hold its coins.
var deletedCheckoutReferences = map[string]deletedCheckoutReference{
	"purchases_tenant_user_id_fkey": {
		name: "reader",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.ReaderID },
	},
	"purchases_tenant_episode_id_fkey": {
		name: "episode",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.EpisodeID },
	},
	"purchases_tenant_volume_id_fkey": {
		name: "volume",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.VolumeID },
	},
	"purchases_tenant_series_bundle_id_fkey": {
		name: "series_bundle",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.SeriesBundleID },
	},
	"purchases_tenant_coin_pack_id_fkey": {
		name: "coin_pack",
		id:   func(p paymentprovider.Purchase) uuid.UUID { return p.CoinPackID },
	},
}

// refundCheckoutOfDeleted hands back the payment of a checkout whose purchase
// cannot be recorded, because deleted is gone. The refund is asked for under a
// key naming the checkout, so a redelivered notification refunds nothing
// twice, and the notification is acknowledged once the provider has answered.
func (r *Recorder) refundCheckoutOfDeleted(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.PurchaseCompleted,
	deleted deletedCheckoutReference,
) error {
	logArgs := []any{
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"checkout_id", event.CheckoutID,
		"payment_id", event.PaymentID,
		"deleted", deleted.name,
		"deleted_id", deleted.id(event.Purchase),
		"kind", event.Purchase.Kind,
		"amount_paid", event.AmountPaid,
	}
	// A promotion code can take off the whole price, which leaves nothing
	// taken and so nothing to hand back.
	if event.AmountPaid == 0 {
		r.logger.InfoContext(ctx, "a checkout of something deleted took no payment and records nothing", logArgs...)
		return nil
	}
	// Without the payment's id there is nothing to ask a refund of, and asking
	// again on a redelivery would not find one either. The payment stays in
	// the provider's records, where a reconciliation lists it as matching no
	// purchase.
	if event.PaymentID == "" {
		r.logger.ErrorContext(ctx, "a checkout of something deleted names no payment to refund", logArgs...)
		return nil
	}
	// Each redelivery of the notification asks again, and one that arrives
	// while an earlier one is still at the provider waits for its answer.
	refunded, err := paymentrefund.Send(ctx, r.begin, tenantID, provider, credentials, paymentprovider.RefundRequest{
		PaymentID:      event.PaymentID,
		IdempotencyKey: paymentprovider.UnrecordedCheckoutRefundKey(event.CheckoutID),
	})
	switch {
	case errors.Is(err, paymentrefund.ErrNotSent):
		return r.internalError(ctx, "failed to lock the payment of a checkout of something deleted", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	case errors.Is(err, paymentprovider.ErrRefundRefused):
		// A redelivery would be refused the same way. The payment is left for
		// staff to hand back in the provider's dashboard, and a reconciliation
		// lists it as matching no purchase.
		r.logger.ErrorContext(ctx, "the provider refused to refund a checkout of something deleted",
			append(logArgs, "error", err)...)
		return nil
	case err != nil:
		return r.internalError(ctx, "failed to refund a checkout of something deleted", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
	}
	r.logger.WarnContext(ctx, "refunded a checkout of something deleted",
		append(logArgs, "refunded", refunded)...)
	return nil
}
