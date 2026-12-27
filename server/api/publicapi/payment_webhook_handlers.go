package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const maxPaymentWebhookPayload = 64 << 10

// ProcessPaymentWebhook records what a payment provider's notification
// reports. Every case below stands a redelivered notification and one that
// arrives out of order, since a provider promises neither to deliver once nor
// to keep the order: a repeat writes nothing more, and a refund or a dispute of
// a payment not recorded yet is held for the notification that records it.
//
// An event the server cannot record now is answered as an error rather than
// acknowledged, so that the provider sends it again.
func (s *apiServer) ProcessPaymentWebhook(
	ctx context.Context,
	req *publirav1.ProcessPaymentWebhookRequest,
) (*publirav1.ProcessPaymentWebhookResponse, error) {
	providerID := strings.TrimSpace(req.Provider)
	registered, ok := s.paymentProviders.Lookup(providerID)
	if !ok {
		return nil, connect.NewError(connect.CodeNotFound, "payment provider not found")
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	// A notification nothing signs is one anybody could have sent, and the
	// provider reads it back from its API on the tenant's credentials, so
	// the client that sends it spends an allowance first.
	unsigned := registered.Declaration().SignatureHeader == ""
	if unsigned {
		if err := s.chargeTenantClientAction(ctx, actionPaymentWebhookFromClient, tenant.ID); err != nil {
			return nil, err
		}
	}
	// A provider the tenant retired still reports on what it already took.
	provider, credentials, err := s.loadPaymentProvider(ctx, tenant.ID, providerID)
	if err != nil {
		return nil, err
	}
	if len(req.Payload) == 0 || len(req.Payload) > maxPaymentWebhookPayload {
		return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("invalid payment webhook payload"), rpcerrors.ReasonPaymentWebhookInvalidPayload)
	}
	if unsigned {
		if err := s.holdUnsignedNotification(ctx, tenant.ID, provider, req.Payload); err != nil {
			return nil, err
		}
	}
	headers := make(http.Header, len(req.Headers))
	for name, value := range req.Headers {
		headers.Set(name, value)
	}
	event, err := provider.ParseNotification(ctx, req.Payload, headers, credentials)
	switch {
	case errors.Is(err, paymentprovider.ErrInvalidSignature):
		s.logger.WarnContext(ctx, "invalid payment webhook signature", "tenant_id", tenant.ID.String(), "provider", providerID)
		return nil, rpcerrors.NewErrorInfoError(connect.CodeUnauthenticated, errors.New("invalid payment webhook signature"), rpcerrors.ReasonPaymentWebhookInvalidSignature)
	case errors.Is(err, paymentprovider.ErrMalformedNotification):
		s.logger.WarnContext(ctx, "malformed payment webhook", "tenant_id", tenant.ID.String(), "provider", providerID, "error", err)
		return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("invalid payment webhook"), rpcerrors.ReasonPaymentWebhookMalformedNotification)
	case err != nil:
		return nil, s.internalError(ctx, "payment webhook could not be processed", err, "tenant_id", tenant.ID.String(), "provider", providerID)
	}

	switch event := event.(type) {
	case paymentprovider.Refunded:
		if err := s.payments(ctx).RecordRefund(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.RefundFailed:
		if err := s.payments(ctx).RecordFailedRefund(ctx, tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.Disputed:
		if err := s.recordDispute(ctx, s.queriesFor(ctx), tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.DisputeLost:
		if err := s.recordLostDispute(ctx, s.queriesFor(ctx), tenant.ID, provider.Declaration().ID, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutExpired:
		if err := s.payments(ctx).RecordCheckoutExpiry(ctx, tenant.ID, provider, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutPaymentPending:
		if event.Purchase.TenantID != tenant.ID {
			return nil, rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("checkout tenant does not match webhook path"), rpcerrors.ReasonPaymentWebhookCheckoutTenantMismatch)
		}
		if err := s.bindPromotionCodeCheckout(ctx, event.CheckoutID, event.Purchase, uuid.Nil); err != nil {
			return nil, s.internalDBError(ctx, "failed to hold a promotion code for a pending payment", err, "event_id", event.ID, "checkout_id", event.CheckoutID)
		}
	case paymentprovider.PurchaseCompleted:
		if err := s.payments(ctx).RecordCompletedCheckout(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.CheckoutAuthorized:
		if err := s.recordAuthorizedCheckout(ctx, tenant.ID, provider, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionChanged:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscription(ctx, tenant.ID, subscriptions, credentials, event, nil); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionPaid:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscriptionPayment(ctx, tenant.ID, subscriptions, credentials, event); err != nil {
			return nil, err
		}
	case paymentprovider.SubscriptionPaymentFailed:
		subscriptions, err := s.subscriptionReporter(ctx, tenant.ID, provider, event)
		if err != nil {
			return nil, err
		}
		if err := s.recordSubscriptionPaymentFailure(ctx, tenant.ID, subscriptions, credentials, event); err != nil {
			return nil, err
		}
	}
	return &publirav1.ProcessPaymentWebhookResponse{}, nil
}

// holdUnsignedNotification answers the error the webhook answers for a
// notification of a provider that signs none, before the provider reads
// anything of it from its API, when it names nothing of the tenant's through
// the provider: neither a checkout the tenant started, nor a payment a
// purchase recorded or a checkout kept as its completion, nor, while some
// checkout of the tenant's can still be paid and keeps no payment, any
// payment at all. Such a notification is answered as one whose signature does
// not verify, as the provider answers a payment its API does not hold under
// the tenant's credentials, so the answer says nothing of which of the
// tenant's checkouts exist. A notification the provider reads nothing for,
// one it ignores or cannot read, is left to it.
func (s *apiServer) holdUnsignedNotification(ctx context.Context, tenantID uuid.UUID, provider paymentprovider.Provider, payload []byte) error {
	// NewRegistry admits no provider that signs nothing and is not one.
	subject, reads := provider.(paymentprovider.UnsignedNotifier).NotificationSubject(payload)
	if !reads {
		return nil
	}
	declaration := provider.Declaration()
	queries := s.queriesFor(ctx)
	keyvals := []any{"tenant_id", tenantID.String(), "provider", declaration.ID, "checkout_id", subject.CheckoutID, "payment_id", subject.PaymentID}
	var (
		known bool
		err   error
	)
	switch {
	case subject.CheckoutID != "":
		known, err = queries.PaymentCheckoutStarted(ctx, dbmodels.PaymentCheckoutStartedParams{
			TenantID:   tenantID,
			Provider:   declaration.ID,
			CheckoutID: subject.CheckoutID,
		})
	case subject.PaymentID != "":
		known, err = queries.ProviderPaymentMayBeTenants(ctx, dbmodels.ProviderPaymentMayBeTenantsParams{
			TenantID:        tenantID,
			Provider:        declaration.ID,
			PaymentID:       subject.PaymentID,
			LifetimeSeconds: declaration.CheckoutLifetime.Seconds(),
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to read the checkout an unsigned payment notification names", err, keyvals...)
	}
	if !known {
		s.logger.WarnContext(ctx, "an unsigned payment notification names nothing the tenant knows", keyvals...)
		return connect.NewError(connect.CodeUnauthenticated, "invalid payment webhook signature")
	}
	return nil
}

// recordDispute revokes the purchase of a disputed payment, and holds the
// dispute when no purchase or subscription payment is recorded for it yet. It
// records no refund, since whether the money goes back is for the reader's bank
// to decide, which [apiServer.recordLostDispute] records.
func (s *apiServer) recordDispute(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.Disputed,
) error {
	purchase, err := queries.RecordDisputeOnPurchase(ctx, dbmodels.RecordDisputeOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recordSubscriptionPayment takes, as a refund that
		// matches no purchase is. An open dispute of a subscription payment
		// changes the payment not at all: the subscription follows Stripe.
		return s.payments(ctx).WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
			paymentID, err := queries.GetSubscriptionPaymentIDByPaymentIntent(ctx, dbmodels.GetSubscriptionPaymentIDByPaymentIntentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
			})
			if err == nil {
				lost, err := s.applyHeldDisputeToSubscriptionPayment(ctx, queries, tenantID, providerID, event.PaymentID)
				if err != nil {
					return s.internalDBError(ctx, "failed to apply a held dispute to a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
				if !lost {
					s.logger.InfoContext(ctx, "an open dispute of a subscription payment changes nothing",
						"tenant_id", tenantID.String(),
						"event_id", event.ID,
						"subscription_payment_id", paymentID,
						"payment_id", event.PaymentID,
					)
				}
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to match a dispute to a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// Held for the same reason a refund is: the notification that
			// records the purchase or the subscription payment may still be on
			// its way.
			if err := queries.HoldUnappliedDispute(ctx, dbmodels.HoldUnappliedDisputeParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
			}); err != nil {
				return s.internalDBError(ctx, "failed to hold an unmatched dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "dispute matches no payment yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to record dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	s.logger.InfoContext(ctx, "revoked a disputed purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	// A dispute closes a pack's coins at once, as it closes an episode: the
	// reader's bank holds the money, whatever the dispute later decides.
	return s.payments(ctx).RevokeCoinPackGrant(ctx, purchase)
}

// recordLostDispute writes down that the reader's bank returned the money of a
// disputed payment to them, which takes the purchase off royalty statements.
func (s *apiServer) recordLostDispute(
	ctx context.Context,
	queries Querier,
	tenantID uuid.UUID,
	providerID string,
	event paymentprovider.DisputeLost,
) error {
	purchase, err := queries.RecordLostDisputeOnPurchase(ctx, dbmodels.RecordLostDisputeOnPurchaseParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: event.PaymentID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		// Under the lock recordSubscriptionPayment takes, as an open dispute
		// that matches no purchase is.
		return s.payments(ctx).WithPaymentLock(ctx, tenantID, providerID, event.PaymentID, func(queries dbmodels.Querier) error {
			payment, err := queries.RecordLostDisputeOnSubscriptionPayment(ctx, dbmodels.RecordLostDisputeOnSubscriptionPaymentParams{
				TenantID:              tenantID,
				Provider:              providerID,
				StripePaymentIntentID: event.PaymentID,
			})
			if err == nil {
				if err := queries.ReleaseUnappliedDispute(ctx, dbmodels.ReleaseUnappliedDisputeParams{
					TenantID:          tenantID,
					Provider:          providerID,
					ProviderPaymentID: event.PaymentID,
				}); err != nil {
					return s.internalDBError(ctx, "failed to release a held dispute of a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
				}
				s.logger.InfoContext(ctx, "recorded a lost dispute on a subscription payment",
					"tenant_id", tenantID.String(),
					"event_id", event.ID,
					"subscription_payment_id", payment.ID,
					"payment_id", event.PaymentID,
				)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return s.internalDBError(ctx, "failed to record a lost dispute on a subscription payment", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			// Held as an open dispute is, and for the same reason.
			if err := queries.HoldUnappliedDispute(ctx, dbmodels.HoldUnappliedDisputeParams{
				TenantID:          tenantID,
				Provider:          providerID,
				ProviderPaymentID: event.PaymentID,
				Lost:              true,
			}); err != nil {
				return s.internalDBError(ctx, "failed to hold an unmatched lost dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
			}
			s.logger.WarnContext(ctx, "lost dispute matches no payment yet and is held",
				"tenant_id", tenantID.String(),
				"event_id", event.ID,
				"payment_id", event.PaymentID,
			)
			return nil
		})
	}
	if err != nil {
		return s.internalDBError(ctx, "failed to record a lost dispute", err, "event_id", event.ID, "payment_id", event.PaymentID)
	}
	s.logger.InfoContext(ctx, "recorded a lost dispute on a purchase",
		"tenant_id", tenantID.String(),
		"event_id", event.ID,
		"purchase_id", purchase.ID,
		"revocation_reason", purchase.RevocationReason.String,
	)
	return s.payments(ctx).RevokeCoinPackGrant(ctx, purchase)
}
