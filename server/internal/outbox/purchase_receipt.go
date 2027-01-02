package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/outboxevent"
	"github.com/publira/publira/server/internal/paymentprovider"
)

// EventTypePurchaseReceipt sends the reader the receipt of one purchase.
//
// It is queued in the transaction that records the purchase from the payment
// provider's notification, so a purchase that commits always has its receipt
// owed, and one that rolls back owes none.
const EventTypePurchaseReceipt = "purchase_receipt"

// PurchaseReceiptPayload names the purchase the receipt is for. The
// worker reloads it, so the receipt states what was stored rather than what
// the notification claimed.
type PurchaseReceiptPayload struct {
	TenantID   string `json:"tenant_id"`
	PurchaseID string `json:"purchase_id"`
}

// PurchaseReceiptIdempotencyKey is the outbox key for one purchase's
// receipt. It names the purchase, so however often the provider redelivers the
// notification that created it, one purchase is one receipt.
func PurchaseReceiptIdempotencyKey(purchaseID uuid.UUID) string {
	return EventTypePurchaseReceipt + ":" + purchaseID.String()
}

// QueuePurchaseReceipt queues the receipt of the purchase purchaseID names.
func QueuePurchaseReceipt(ctx context.Context, queries dbmodels.Querier, tenantID, purchaseID uuid.UUID) error {
	_, err := outboxevent.Queue(ctx, queries, outboxevent.Event{
		Type:     EventTypePurchaseReceipt,
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Payload: PurchaseReceiptPayload{
			TenantID:   tenantID.String(),
			PurchaseID: purchaseID.String(),
		},
		IdempotencyKey: PurchaseReceiptIdempotencyKey(purchaseID),
	})
	return err
}

// libraryPath is the storefront page that lists what the reader has bought.
const libraryPath = "/my/library"

// NewPurchaseReceiptEmailHandler sends the reader the receipt of a purchase,
// from the tenant's SMTP settings and in the tenant's language and time zone.
//
// A purchase whose reader's account is gone has nobody to send the receipt to,
// and the event is dropped rather than retried.
func NewPurchaseReceiptEmailHandler(cfg HandlerConfig) Handler {
	cfg = cfg.WithDefaults()
	queries := dbmodels.New(cfg.DB)
	return func(ctx context.Context, event dbmodels.OutboxEvent) error {
		if err := cfg.requireMail("purchase receipt email"); err != nil {
			return err
		}
		tenantID, purchaseID, err := purchaseReceiptEmailIDs(event)
		if err != nil {
			return Permanent(err)
		}

		delivery, err := resolveTenantDelivery(ctx, queries, tenantID, cfg.Encryptor)
		if err != nil {
			return err
		}
		receipt, err := queries.GetPurchaseReceiptForTenant(ctx, dbmodels.GetPurchaseReceiptForTenantParams{
			TenantID: tenantID,
			ID:       purchaseID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			logDroppedEvent(ctx, cfg.Logger, event, purchaseID.String(), "purchase_not_found")
			return nil
		}
		if err != nil {
			return fmt.Errorf("load purchase receipt: %w", err)
		}
		recipient := strings.TrimSpace(receipt.ReaderEmail.String)
		if recipient == "" {
			logDroppedEvent(ctx, cfg.Logger, event, purchaseID.String(), "reader_not_found")
			return nil
		}
		episodes, err := purchaseReceiptEpisodes(ctx, queries, delivery, receipt)
		if err != nil {
			return err
		}
		libraryURL, err := tenantSiteURL(cfg.TenantURLScheme, delivery.tenant, libraryPath)
		if err != nil {
			return fmt.Errorf("build library url: %w", err)
		}

		return deliverEmail(ctx, cfg, delivery.settings, recipient, purchaseReceiptEmailRequest(delivery, receipt, episodes, libraryURL))
	}
}

// purchaseReceiptEmailIDs takes the tenant from the event row and checks the
// payload agrees, as every tenant-scoped mail does.
func purchaseReceiptEmailIDs(event dbmodels.OutboxEvent) (uuid.UUID, uuid.UUID, error) {
	var payload PurchaseReceiptPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return uuid.Nil, uuid.Nil, fmt.Errorf("decode purchase receipt email payload: %w", err)
	}
	tenantID, err := eventTenant(event, payload.TenantID)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	purchaseID, err := uuid.Parse(payload.PurchaseID)
	if err != nil {
		return uuid.Nil, uuid.Nil, errors.New("purchase receipt email payload has an invalid purchase_id")
	}
	return tenantID, purchaseID, nil
}

// purchaseReceiptEpisodes reads the episodes a purchase of the rest of a series
// covered, titled in the mail's language. Any other purchase has none.
func purchaseReceiptEpisodes(
	ctx context.Context,
	queries dbmodels.Querier,
	delivery tenantDelivery,
	receipt dbmodels.GetPurchaseReceiptForTenantRow,
) ([]dbmodels.ListPurchaseReceiptEpisodesForTenantRow, error) {
	if receipt.SeriesBundleEpisodeCount == 0 {
		return nil, nil
	}
	episodes, err := queries.ListPurchaseReceiptEpisodesForTenant(ctx, dbmodels.ListPurchaseReceiptEpisodesForTenantParams{
		Locale:   delivery.locale,
		TenantID: delivery.tenant.ID,
		ID:       receipt.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("load the episodes of the purchase: %w", err)
	}
	return episodes, nil
}

// seriesBundleEpisodesData is episodes as the mail's data carries them: lists
// and objects of `any`, the only ones the renderer's request can hold.
func seriesBundleEpisodesData(episodes []dbmodels.ListPurchaseReceiptEpisodesForTenantRow) []any {
	data := make([]any, 0, len(episodes))
	for _, episode := range episodes {
		data = append(data, map[string]any{
			"number": int64(episode.OrderIndex),
			"title":  episode.Title,
		})
	}
	return data
}

// purchaseReceiptEmailRequest fills the receipt in. The amount travels in the
// minor unit with its currency, and the instants as RFC 3339, so the HTML part
// and the plain-text part each write them in the tenant's locale and zone. A
// purchase with no reading period reaches the mail with an empty expires_at,
// which is what the copy leaves the line out on, and a purchase paid in the
// provider's test mode with is_test, which the copy says took no money. A
// purchase of a pack carries its coins, the tenant's word for them in its
// default locale, and when they stop being spendable, and every other purchase
// 0 and empty there. A purchase of the rest of a series carries the number and
// the title of each of its episodes beside how many they are, and every other
// purchase none.
//
// A purchase that recorded a tax rate carries it and the tax its price
// includes, and one made without a rate 0 for both, which the copy leaves the
// tax line out on. The tenant's legal name and registration number travel as
// they stand when the receipt is sent, empty where it has entered none.
func purchaseReceiptEmailRequest(
	delivery tenantDelivery,
	receipt dbmodels.GetPurchaseReceiptForTenantRow,
	episodes []dbmodels.ListPurchaseReceiptEpisodesForTenantRow,
	libraryURL string,
) emailrenderer.Request {
	expiresAt := ""
	if receipt.ExpiresAt.Valid {
		expiresAt = receipt.ExpiresAt.Time.UTC().Format(time.RFC3339Nano)
	}
	coinsExpireAt := ""
	if receipt.CoinsExpireAt.Valid {
		coinsExpireAt = receipt.CoinsExpireAt.Time.UTC().Format(time.RFC3339Nano)
	}
	return emailrenderer.Request{
		Template: "purchase_receipt",
		Locale:   delivery.locale,
		Data: map[string]any{
			"amount":                      int64(receipt.PriceAtPurchase),
			"currency":                    receipt.Currency,
			"episode_title":               receipt.EpisodeTitle,
			"volume_title":                receipt.VolumeTitle,
			"series_bundle_episode_count": int64(receipt.SeriesBundleEpisodeCount),
			"series_bundle_episodes":      seriesBundleEpisodesData(episodes),
			"coin_pack_coins":             int64(receipt.CoinPackCoins),
			"coin_pack_bonus_coins":       int64(receipt.CoinPackBonusCoins),
			"coin_name":                   receipt.CoinName,
			"coins_expire_at":             coinsExpireAt,
			"expires_at":                  expiresAt,
			"is_test":                     receipt.IsTest,
			"is_tip":                      receipt.Kind == string(paymentprovider.KindTip),
			"library_url":                 libraryURL,
			"purchased_at":                receipt.PurchasedAt.UTC().Format(time.RFC3339Nano),
			"series_title":                receipt.SeriesTitle,
			"tenant_name":                 delivery.tenantName,
			"tax_rate_bps":                int64(receipt.TaxRateBps.Int32),
			"tax_amount":                  int64(receipt.TaxAmount.Int32),
			"invoice_legal_name":          receipt.InvoiceLegalName.String,
			"invoice_registration_number": receipt.InvoiceRegistrationNumber.String,
		},
		TimeZone: delivery.timeZone,
	}
}
