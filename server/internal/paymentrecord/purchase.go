package paymentrecord

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/coinledger"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

// createPurchase records the purchase a completed checkout paid for, of an
// episode, a volume, the rest of a series, or a pack of coins, and everything
// that follows from it, in one transaction: the coins of a pack, the refund or
// the dispute that may have overtaken it, its engagement event, and the
// receipt the reader is owed.
// A delivery that fails partway therefore leaves nothing behind, and the
// provider's retry starts again from the purchase.
func (r *Recorder) createPurchase(
	ctx context.Context,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.PurchaseCompleted,
) error {
	tx, err := r.begin(ctx)
	if err != nil {
		return fmt.Errorf("begin purchase transaction: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)

	purchase := event.Purchase
	var paymentID sql.NullString
	if event.PaymentID != "" {
		paymentID = sql.NullString{String: event.PaymentID, Valid: true}
		// Two deliveries of one payment at once, as the storefront page and
		// the notification of a checkout in the browser make, would otherwise
		// both insert, and the one that does not win the checkout's conflict
		// fails on the payment's unique index instead of inserting nothing.
		if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
			TenantID:          tenantID,
			Provider:          providerID,
			ProviderPaymentID: event.PaymentID,
		}); err != nil {
			return fmt.Errorf("lock the payment of the purchase: %w", err)
		}
	}
	if providerID == stripe.ID && purchase.PromotionCodeID != uuid.Nil {
		if _, err := queries.RecordPromotionCodeCheckoutHold(ctx, PromotionCodeCheckoutHold(event.CheckoutID, purchase, true)); err != nil {
			return fmt.Errorf("close the promotion code checkout hold: %w", err)
		}
	}
	// The purchase records what the reader paid rather than the price the
	// checkout was started at, so that a promotion code's discount is what a
	// refund of the whole payment is measured against.
	var promotionCodeID sql.NullString
	if event.PromotionCodeID != "" {
		promotionCodeID = sql.NullString{String: event.PromotionCodeID, Valid: true}
	}
	listPrice, tenantPromotionCodeID := purchaseListPrice(event)
	purchaseID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate purchase id: %w", err)
	}
	// A reader can pay two checkouts of the same episode: one started before an
	// editor changed its price or reading period, and one started after. Both
	// are recorded, because each took a payment. A redelivery of a checkout
	// already recorded inserts nothing here and queues no second receipt.
	var created dbmodels.Purchase
	switch {
	case purchase.CoinPackID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderCoinPackCheckout(ctx, dbmodels.CreatePurchaseFromProviderCoinPackCheckoutParams{
			ID:                 purchaseID,
			TenantID:           tenantID,
			UserID:             purchase.ReaderID,
			CoinPackID:         purchase.CoinPackID,
			PriceAtPurchase:    event.AmountPaid,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
			ProviderPaymentID:  paymentID,
			IsTest:             event.Test,
			Currency:           purchase.Currency,
		})
	case purchase.SeriesBundleID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderSeriesBundleCheckout(ctx, dbmodels.CreatePurchaseFromProviderSeriesBundleCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			SeriesBundleID:          purchase.SeriesBundleID,
			PriceAtPurchase:         event.AmountPaid,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
		})
	case purchase.VolumeID != uuid.Nil:
		created, err = queries.CreatePurchaseFromProviderVolumeCheckout(ctx, dbmodels.CreatePurchaseFromProviderVolumeCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			VolumeID:                purchase.VolumeID,
			PriceAtPurchase:         event.AmountPaid,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
			PromotionCodeID:         tenantPromotionCodeID,
		})
	default:
		expiresAt := ReadingPeriodExpiry(purchase.ReadingPeriodHours, time.Now().UTC())
		created, err = queries.CreatePurchaseFromProviderCheckout(ctx, dbmodels.CreatePurchaseFromProviderCheckoutParams{
			ID:                      purchaseID,
			TenantID:                tenantID,
			UserID:                  purchase.ReaderID,
			EpisodeID:               purchase.EpisodeID,
			Kind:                    string(purchase.Kind),
			PriceAtPurchase:         event.AmountPaid,
			ExpiresAt:               expiresAt,
			Provider:                providerID,
			ProviderCheckoutID:      event.CheckoutID,
			ProviderPaymentID:       paymentID,
			IsTest:                  event.Test,
			Currency:                purchase.Currency,
			ProviderPromotionCodeID: promotionCodeID,
			ListPrice:               listPrice,
			PromotionCodeID:         tenantPromotionCodeID,
		})
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return fmt.Errorf("create purchase: %w", err)
	default:
		// The code is redeemed with the purchase it discounted, in place of
		// the hold its checkout took, so a checkout the reader abandoned is
		// never a redemption.
		if err := RecordPromotionCodeRedemption(ctx, queries, created); err != nil {
			return fmt.Errorf("record the promotion code redemption: %w", err)
		}
		// What each episode of a volume accounts for is written down as the
		// purchase is, so that what a statement credits for the sale stays put
		// however the volume and its episodes' prices change afterwards.
		if created.VolumeID.Valid {
			if err := queries.CreateVolumePurchaseEpisodes(ctx, dbmodels.CreateVolumePurchaseEpisodesParams{
				TenantID:   tenantID,
				PurchaseID: created.ID,
			}); err != nil {
				return fmt.Errorf("record the episodes of the volume purchase: %w", err)
			}
		}
		// The coins are granted on the terms the checkout was started on, which
		// it carried to here, however the pack or the tenant's expiry has
		// changed since.
		if created.CoinPackID.Valid {
			if err := RecordCoinPackSale(ctx, queries, created, CoinPackTerms{
				Coins:      purchase.Coins,
				BonusCoins: purchase.BonusCoins,
				ExpiryDays: purchase.CoinExpiryDays,
			}); err != nil {
				return err
			}
		}
		if err := QueuePurchaseEvents(ctx, queries, tenantID, created.ID); err != nil {
			return err
		}
		if created.Kind == string(paymentprovider.KindTip) {
			if err := tenantwebhooks.QueueTipReceived(ctx, queries, tenantID, created.ID); err != nil {
				return err
			}
		}
	}

	if paymentID.Valid {
		if err := r.applyHeldRefund(ctx, queries, tenantID, providerID, paymentID.String); err != nil {
			return err
		}
		if err := r.applyHeldDispute(ctx, queries, tenantID, providerID, paymentID.String); err != nil {
			return err
		}
	}

	// The engagement events are an episode's, and a volume or the rest of a
	// series is not one, so a purchase of either projects none. A tip is no
	// purchase of the episode it names, so it projects none either.
	if purchase.EpisodeID != uuid.Nil && purchase.Kind != paymentprovider.KindTip {
		eventID, err := uuid.NewV7()
		if err != nil {
			return fmt.Errorf("generate purchase content event id: %w", err)
		}
		_, err = queries.ProjectPurchaseContentEvent(ctx, dbmodels.ProjectPurchaseContentEventParams{
			ID:                 eventID,
			TenantID:           tenantID,
			Provider:           providerID,
			ProviderCheckoutID: event.CheckoutID,
		})
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("project purchase content event: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit purchase: %w", err)
	}
	return nil
}

// purchaseListPrice answers what a completed checkout records as the price
// before a promotion code's discount, and the tenant's code that took it.
// A checkout the tenant's own code discounted carries both; one discounted by
// a code entered on the provider's page was started at its list price, which
// it records too, so that its royalties are paid on that price as well. A
// checkout no code discounted records neither.
func purchaseListPrice(event paymentprovider.PurchaseCompleted) (sql.NullInt32, uuid.NullUUID) {
	purchase := event.Purchase
	if purchase.PromotionCodeID != uuid.Nil {
		return sql.NullInt32{Int32: purchase.ListPrice, Valid: true}, uuid.NullUUID{UUID: purchase.PromotionCodeID, Valid: true}
	}
	if event.AmountPaid != purchase.Price {
		return sql.NullInt32{Int32: purchase.Price, Valid: true}, uuid.NullUUID{}
	}
	return sql.NullInt32{}, uuid.NullUUID{}
}

// QueuePurchaseEvents queues the receipt of a purchase just recorded, and
// owes the tenant's webhook endpoints its purchase.completed. The keys name the
// purchase, so neither is queued twice.
func QueuePurchaseEvents(ctx context.Context, queries *dbmodels.Queries, tenantID, purchaseID uuid.UUID) error {
	if err := tenantwebhooks.QueuePurchaseCompleted(ctx, queries, tenantID, purchaseID); err != nil {
		return err
	}
	if err := outbox.QueuePurchaseReceipt(ctx, queries, tenantID, purchaseID); err != nil {
		return fmt.Errorf("enqueue purchase receipt: %w", err)
	}
	return nil
}

// ReadingPeriodExpiry is when a purchase made at now with a reading period of
// hours stops opening its episode. No reading period is no expiry.
func ReadingPeriodExpiry(hours int32, now time.Time) sql.NullTime {
	if hours <= 0 {
		return sql.NullTime{}
	}
	return sql.NullTime{Time: now.AddDate(0, 0, int(hours/24)).Add(time.Duration(hours%24) * time.Hour), Valid: true}
}

// CoinPackTerms is what a purchase of a pack grants: the pack's coins and
// bonus coins and the tenant's expiry_days, as the reader was shown them when
// the checkout or the payment sheet opened.
type CoinPackTerms struct {
	Coins      int32
	BonusCoins int32
	ExpiryDays int32
}

// RecordCoinPackSale writes down what a purchase of a pack just recorded
// bought and grants its coins, in the transaction that recorded it: the pack
// as the reader was shown it, the pack's first sale, which fixes its terms
// from then on, and the grant, which expires terms.ExpiryDays after the
// purchase. It owes the tenant's webhook endpoints the coin_pack.purchased of
// the purchase too, which carries the coins it records.
func RecordCoinPackSale(ctx context.Context, queries *dbmodels.Queries, purchase dbmodels.Purchase, terms CoinPackTerms) error {
	if err := queries.CreateCoinPackPurchase(ctx, dbmodels.CreateCoinPackPurchaseParams{
		TenantID:   purchase.TenantID,
		PurchaseID: purchase.ID,
		Coins:      terms.Coins,
		BonusCoins: terms.BonusCoins,
	}); err != nil {
		return fmt.Errorf("record the pack a purchase bought: %w", err)
	}
	if err := queries.MarkCoinPackSold(ctx, dbmodels.MarkCoinPackSoldParams{
		TenantID: purchase.TenantID,
		ID:       purchase.CoinPackID.UUID,
	}); err != nil {
		return fmt.Errorf("record the first sale of a coin pack: %w", err)
	}
	if _, err := coinledger.GrantPack(ctx, queries, coinledger.Grant{
		TenantID:   purchase.TenantID,
		UserID:     purchase.UserID.UUID,
		PurchaseID: purchase.ID,
		Coins:      terms.Coins + terms.BonusCoins,
		ExpiresAt:  coinledger.ExpiresAt(purchase.PurchasedAt, terms.ExpiryDays),
	}); err != nil {
		return fmt.Errorf("grant the coins of a pack purchase: %w", err)
	}
	if err := tenantwebhooks.QueueCoinPackPurchased(ctx, queries, purchase.TenantID, purchase.ID); err != nil {
		return fmt.Errorf("queue the webhook events of a pack purchase: %w", err)
	}
	return nil
}

// RecordPromotionCodeRedemption records that purchase redeemed the tenant's
// promotion code it names, and lets go of the code's hold of the sale, which
// the redemption counts in its place. It does nothing for a purchase that
// names no code. A purchase redeems once, so writing it again writes nothing.
func RecordPromotionCodeRedemption(ctx context.Context, q *dbmodels.Queries, purchase dbmodels.Purchase) error {
	if !purchase.PromotionCodeID.Valid {
		return nil
	}
	redemptionID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("generate promotion code redemption id: %w", err)
	}
	if err := q.CreatePromotionCodeRedemption(ctx, dbmodels.CreatePromotionCodeRedemptionParams{
		ID:              redemptionID,
		TenantID:        purchase.TenantID,
		PromotionCodeID: purchase.PromotionCodeID.UUID,
		UserID:          purchase.UserID,
		PurchaseID:      purchase.ID,
	}); err != nil {
		return err
	}
	if !purchase.UserID.Valid {
		return nil
	}
	return q.ReleasePromotionCodeHold(ctx, dbmodels.ReleasePromotionCodeHoldParams{
		TenantID:        purchase.TenantID,
		UserID:          purchase.UserID.UUID,
		PromotionCodeID: purchase.PromotionCodeID.UUID,
		EpisodeID:       purchase.EpisodeID,
		VolumeID:        purchase.VolumeID,
		Kind:            purchase.Kind,
	})
}

func PromotionCodeCheckoutHold(checkoutID string, purchase paymentprovider.Purchase, closed bool) dbmodels.RecordPromotionCodeCheckoutHoldParams {
	return dbmodels.RecordPromotionCodeCheckoutHoldParams{
		TenantID:        purchase.TenantID,
		CheckoutID:      checkoutID,
		UserID:          purchase.ReaderID,
		PromotionCodeID: purchase.PromotionCodeID,
		EpisodeID:       uuid.NullUUID{UUID: purchase.EpisodeID, Valid: purchase.EpisodeID != uuid.Nil},
		VolumeID:        uuid.NullUUID{UUID: purchase.VolumeID, Valid: purchase.VolumeID != uuid.Nil},
		Kind:            string(purchase.Kind),
		Closed:          closed,
	}
}
