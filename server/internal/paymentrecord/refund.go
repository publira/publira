package paymentrecord

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/coinledger"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

// RecordRefund records the refund event reports on the purchase or the
// subscription payment it names, or holds it until one of them is recorded.
func (r *Recorder) RecordRefund(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.Refunded,
) error {
	providerID := provider.Declaration().ID
	// A refund of nothing is not a refund, and one that names no currency is
	// comparable to no price. Either way the purchase is recorded as refunded
	// in full, which is what a refund notification means when it says nothing
	// more precise; the queries do the same with an amount in a currency other
	// than the purchase's.
	var (
		refundedAmount sql.NullInt32
		currency       sql.NullString
	)
	if event.Currency != "" && event.AmountRefunded > 0 && event.AmountRefunded <= math.MaxInt32 {
		refundedAmount = sql.NullInt32{Int32: int32(event.AmountRefunded), Valid: true}
		currency = sql.NullString{String: event.Currency, Valid: true}
	} else {
		r.logger.WarnContext(ctx, "refund reported no comparable amount and is recorded as a full refund",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"payment_id", event.PaymentID,
			"currency", event.Currency,
			"amount_refunded", event.AmountRefunded,
		)
	}

	purchase, recorded, err := r.recordRefundOnPurchase(ctx, tenantID, providerID, event, refundedAmount, currency)
	if err != nil {
		return err
	}
	if !recorded {
		// Matched against a subscription payment, or held, under the lock
		// recording a subscription payment takes, so a payment being recorded
		// at the same moment either is seen here or sees what is held.
		return r.WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
			// A payment of a subscription plan is refunded through the same
			// notification as a purchase is.
			payment, err := queries.RecordRefundOnSubscriptionPayment(ctx, dbmodels.RecordRefundOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
				RefundedAmount:        refundedAmount,
				Currency:              currency,
			})
			if err == nil {
				r.logger.InfoContext(ctx, "recorded a refund on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"refunded_amount", payment.RefundedAmount.Int32,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return r.internalError(ctx, "failed to record a refund on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// The sale may simply not exist yet: a provider need order
			// neither its notifications nor its retries, so a refund can
			// overtake the one that creates the sale. Holding it lets that
			// notification apply it, and a refund that belongs to no sale of
			// ours costs one row instead of days of retries.
			if err := queries.HoldUnappliedRefund(ctx, dbmodels.HoldUnappliedRefundParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				RefundedAmount:    refundedAmount,
				Currency:          currency,
			}); err != nil {
				return r.internalError(ctx, "failed to hold an unmatched refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			r.logger.WarnContext(ctx, "refund matches no purchase yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if currency.Valid && currency.String != purchase.Currency {
		r.logger.WarnContext(ctx, "refund was reported in a currency other than its purchase's and is recorded as a full refund",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"purchase_id", purchase.ID,
			"currency", event.Currency,
			"purchase_currency", purchase.Currency,
		)
	}
	r.logger.InfoContext(ctx, "recorded a refund on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"fully_refunded", purchase.RefundedAt.Valid,
	)
	if purchase.StaffRefundRequestedAmount.Valid {
		if err := r.settleStaffRefundInPart(ctx, tenantID, provider, credentials, event, purchase); err != nil {
			return err
		}
	}
	// A pack refunded in part keeps its coins: they are what the reader still
	// pays for. Refunded in full, it grants nothing more.
	if purchase.RefundedAt.Valid {
		return r.RevokeCoinPackGrant(ctx, purchase)
	}
	return nil
}

// recordRefundOnPurchase writes the refund onto the purchase whose payment it
// names, and queues what the refund owes the reader and the tenant's webhook
// endpoints, in one transaction. The reader's mail says how much this refund
// added, which only the write that added it can tell, so a mail that failed
// to be queued takes the write back with it and leaves the redelivery to make
// both again; a redelivery of a refund that committed adds nothing and queues
// no mail. Two notifications of the same payment wait for each other on
// the payment's lock, so the second reads the total the first recorded rather
// than the one both started from. It answers false when no purchase here has
// the payment.
func (r *Recorder) recordRefundOnPurchase(
	ctx context.Context,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.Refunded,
	refundedAmount sql.NullInt32,
	currency sql.NullString,
) (dbmodels.Purchase, bool, error) {
	tx, err := r.begin(ctx)
	if err != nil {
		return dbmodels.Purchase{}, false, r.internalError(ctx, "failed to begin the refund transaction", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)
	if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	}); err != nil {
		return dbmodels.Purchase{}, false, r.internalError(ctx, "failed to lock a payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	row, err := queries.RecordRefundOnPurchase(ctx, dbmodels.RecordRefundOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
		RefundedAmount:    refundedAmount,
		Currency:          currency,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.Purchase{}, false, nil
	}
	if err != nil {
		return dbmodels.Purchase{}, false, r.internalError(ctx, "failed to record refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	if err := queueRefundEvents(ctx, queries, row.Purchase, row.PreviousAmount); err != nil {
		return dbmodels.Purchase{}, false, r.internalError(ctx, "failed to queue the events of a refund", err, "tenant_id", tenantID.String(), "purchase_id", row.Purchase.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.Purchase{}, false, r.internalError(ctx, "failed to commit the refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	return row.Purchase, true, nil
}

// queueRefundEvents owes the tenant's webhook endpoints the purchase.refunded
// of a refund just recorded on purchase, and the reader its mail. The write
// answered with the total the purchase had before it, and a write that added
// nothing to it is a delivery of a refund already recorded, or one a later
// total overtook, which has nothing new to tell the reader.
func queueRefundEvents(ctx context.Context, queries *dbmodels.Queries, purchase dbmodels.Purchase, previousAmount int32) error {
	if err := tenantwebhooks.QueuePurchaseRefunded(ctx, queries, purchase); err != nil {
		return err
	}
	refunded := purchase.RefundedAmount.Int32 - previousAmount
	if refunded <= 0 {
		return nil
	}
	if err := outbox.QueuePurchaseRefundNotice(ctx, queries, purchase, refunded); err != nil {
		return fmt.Errorf("enqueue purchase refund notice: %w", err)
	}
	return nil
}

// settleStaffRefundInPart ends the wait of the refund in part staff asked for
// on purchase once the provider has made it. The notification reports the
// total of every refund of the payment, one made in the provider's dashboard
// among them, so the provider is asked whether the refund made under the key
// of the attempt waiting is one of them.
func (r *Recorder) settleStaffRefundInPart(
	ctx context.Context,
	tenantID uuid.UUID,
	provider paymentprovider.Provider,
	credentials paymentprovider.Credentials,
	event paymentprovider.Refunded,
	purchase dbmodels.Purchase,
) error {
	made, err := provider.RefundMade(ctx, credentials, event.PaymentID, paymentprovider.StaffRefundKey(purchase.ID, purchase.StaffRefundAttempt))
	if err != nil {
		return r.internalError(ctx, "failed to look up the refund in part a purchase waits for", err, "event_id", event.ID, "purchase_id", purchase.ID.String())
	}
	if !made {
		return nil
	}
	if _, err := r.queries.SettleStaffRefundInPart(ctx, dbmodels.SettleStaffRefundInPartParams{
		TenantID: tenantID,
		ID:       purchase.ID,
		Attempt:  purchase.StaffRefundAttempt,
	}); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return r.internalError(ctx, "failed to settle a refund in part", err, "event_id", event.ID, "purchase_id", purchase.ID.String())
	}
	return nil
}

// RecordFailedRefund writes down that a refund of a payment failed, which can
// reopen the purchase a refund closed.
func (r *Recorder) RecordFailedRefund(
	ctx context.Context,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.RefundFailed,
) error {
	if event.Currency == "" || event.AmountRefunded < 0 || event.AmountRefunded > math.MaxInt32 {
		r.logger.WarnContext(ctx, "a failed refund reported no comparable amount that stays refunded and is not recorded",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"payment_id", event.PaymentID,
			"currency", event.Currency,
			"amount_refunded", event.AmountRefunded,
		)
		return nil
	}
	purchase, err := r.queries.RecordFailedRefundOnPurchase(ctx, dbmodels.RecordFailedRefundOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
		Currency:          event.Currency,
		RefundedAmount:    int32(event.AmountRefunded),
		RefundKey:         event.RefundKey,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recording a subscription payment takes, as a refund
		// that matches no purchase is.
		return r.WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
			payment, err := queries.RecordFailedRefundOnSubscriptionPayment(ctx, dbmodels.RecordFailedRefundOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
				RefundedAmount:        int32(event.AmountRefunded),
				Currency:              event.Currency,
			})
			if err == nil {
				r.logger.InfoContext(ctx, "recorded a failed refund on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"refunded_amount", payment.RefundedAmount.Int32,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return r.internalError(ctx, "failed to record a failed refund on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// A refund held for a purchase that is not here yet is all that
			// remains to correct: it is set to what stays refunded, or released
			// when that is nothing, so the purchase it is applied to later is not
			// refunded by the failed one.
			if event.AmountRefunded == 0 {
				if err := queries.ReleaseUnappliedRefund(ctx, dbmodels.ReleaseUnappliedRefundParams{
					TenantID:          tenantID,
					Provider:          providerID,
					ProviderPaymentID: event.PaymentID,
				}); err != nil {
					return r.internalError(ctx, "failed to release a held refund that failed", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
			} else if err := queries.ReplaceUnappliedRefund(ctx, dbmodels.ReplaceUnappliedRefundParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				RefundedAmount:    int32(event.AmountRefunded),
				Currency:          event.Currency,
			}); err != nil {
				return r.internalError(ctx, "failed to correct a held refund one of whose refunds failed", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			r.logger.WarnContext(ctx, "a failed refund matches no purchase",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
				"currency", event.Currency,
			)
			return nil
		})
	}
	if err != nil {
		return r.internalError(ctx, "failed to record a failed refund", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	r.logger.InfoContext(ctx, "recorded a failed refund on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"revoked", purchase.RevokedAt.Valid,
	)
	// The coins a pack's refund took back stay taken back: the reader may have
	// bought another pack since, which paid the shortfall the refund left, and
	// giving the coins back would count those coins twice. The warning is what
	// tells staff the reader paid for coins they no longer hold.
	if purchase.CoinPackID.Valid && !purchase.RevokedAt.Valid {
		r.logger.WarnContext(ctx, "a failed refund reopened a pack purchase whose coins were taken back",
			"tenant_id", tenantID.String(),
			"event_id", event.ID,
			"purchase_id", purchase.ID,
		)
	}
	return nil
}

// applyHeldRefund writes onto the purchase any refund that reached us before it
// existed. Ordinarily nothing is held and this costs one lookup.
func (r *Recorder) applyHeldRefund(
	ctx context.Context,
	queries *dbmodels.Queries,
	tenantID uuid.UUID,
	providerID string,
	paymentID string,
) error {
	row, err := queries.ApplyUnappliedRefundToPurchase(ctx, dbmodels.ApplyUnappliedRefundToPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("apply held refund: %w", err)
	}
	purchase := row.Purchase
	if err := queries.ReleaseUnappliedRefund(ctx, dbmodels.ReleaseUnappliedRefundParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return fmt.Errorf("release held refund: %w", err)
	}
	if purchase.CoinPackID.Valid && purchase.RefundedAt.Valid {
		revocation, err := coinledger.RevokePackGrant(ctx, queries, tenantID, purchase.ID)
		if err != nil {
			return fmt.Errorf("revoke the coins of a refunded pack: %w", err)
		}
		r.logRevokedCoins(ctx, purchase, revocation)
	}
	if err := queueRefundEvents(ctx, queries, purchase, row.PreviousAmount); err != nil {
		return err
	}
	r.logger.InfoContext(ctx, "applied a refund that arrived before its purchase",
		"tenant_id", tenantID.String(),
		"purchase_id", purchase.ID,
		"payment_id", paymentID,
		"refunded_amount", purchase.RefundedAmount.Int32,
		"fully_refunded", purchase.RefundedAt.Valid,
	)
	return nil
}

// applyHeldDispute revokes the purchase for any dispute that reached us before
// it existed, and records it lost if it was reported lost by then. Ordinarily
// nothing is held and this costs one lookup.
func (r *Recorder) applyHeldDispute(
	ctx context.Context,
	queries dbmodels.Querier,
	tenantID uuid.UUID,
	providerID string,
	paymentID string,
) error {
	purchase, err := queries.ApplyUnappliedDisputeToPurchase(ctx, dbmodels.ApplyUnappliedDisputeToPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("apply held dispute: %w", err)
	}
	if err := queries.ReleaseUnappliedDispute(ctx, dbmodels.ReleaseUnappliedDisputeParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return fmt.Errorf("release held dispute: %w", err)
	}
	if purchase.CoinPackID.Valid {
		revocation, err := coinledger.RevokePackGrant(ctx, queries, tenantID, purchase.ID)
		if err != nil {
			return fmt.Errorf("revoke the coins of a disputed pack: %w", err)
		}
		r.logRevokedCoins(ctx, purchase, revocation)
	}
	r.logger.InfoContext(ctx, "revoked a purchase for a dispute that arrived before it",
		"tenant_id", tenantID.String(),
		"purchase_id", purchase.ID,
		"payment_id", paymentID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	return nil
}

// RevokeCoinPackGrant closes the coins a pack purchase granted, in a
// transaction of its own, once a refund in full or a dispute has been recorded
// on the purchase. Any other purchase grants no coins and is left alone. A
// failure leaves the refund or the dispute recorded and the coins in place,
// and the provider's retry of the notification closes them: both writes are
// repeatable.
func (r *Recorder) RevokeCoinPackGrant(ctx context.Context, purchase dbmodels.Purchase) error {
	if !purchase.CoinPackID.Valid {
		return nil
	}
	tx, err := r.begin(ctx)
	if err != nil {
		return r.internalError(ctx, "failed to begin the revocation of a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	revocation, err := coinledger.RevokePackGrant(ctx, dbmodels.New(tx), purchase.TenantID, purchase.ID)
	if err != nil {
		return r.internalError(ctx, "failed to revoke a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return r.internalError(ctx, "failed to commit the revocation of a pack's coins", err, "tenant_id", purchase.TenantID.String(), "purchase_id", purchase.ID.String())
	}
	r.logRevokedCoins(ctx, purchase, revocation)
	return nil
}

func (r *Recorder) logRevokedCoins(ctx context.Context, purchase dbmodels.Purchase, revocation coinledger.Revocation) {
	if !revocation.Closed {
		return
	}
	r.logger.InfoContext(ctx, "revoked the coins of a pack purchase",
		"tenant_id", purchase.TenantID.String(),
		"purchase_id", purchase.ID,
		"revoked_coins", revocation.Revoked,
		"shortfall_coins", revocation.Shortfall,
		"refunded_spend_amount", revocation.RefundedAmount,
	)
}
