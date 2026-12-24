package paymentprovider

import (
	"errors"
	"fmt"
	"strconv"

	"github.com/google/uuid"
)

// The metadata keys a provider's checkout carries its [Purchase] in. A checkout
// the previous release started is confirmed under this one, and the other way
// round, so a key keeps its name and its meaning.
const (
	MetadataTenantID  = "tenant_id"
	MetadataUserID    = "user_id"
	MetadataEpisodeID = "episode_id"
	// MetadataVolumeID is present, in place of MetadataEpisodeID, on a
	// checkout of a volume.
	MetadataVolumeID = "volume_id"
	// MetadataSeriesBundleID is present, in place of MetadataEpisodeID, on a
	// checkout of the rest of a series.
	MetadataSeriesBundleID = "series_bundle_id"
	// MetadataCoinPackID is present, in place of MetadataEpisodeID, on a
	// checkout of a pack of coins, and so are MetadataCoins,
	// MetadataBonusCoins, and MetadataCoinExpiryDays, what the pack grants.
	MetadataCoinPackID         = "coin_pack_id"
	MetadataCoins              = "coins"
	MetadataBonusCoins         = "bonus_coins"
	MetadataCoinExpiryDays     = "coin_expiry_days"
	MetadataPrice              = "price"
	MetadataReadingPeriodHours = "reading_period_hours"
	// MetadataListPrice and MetadataPromotionCodeID are present together on a
	// checkout the tenant's own promotion code discounted: the price before
	// the discount, and the code. MetadataPrice is the discounted price the
	// checkout charges.
	MetadataListPrice       = "list_price"
	MetadataPromotionCodeID = "promotion_code_id"
	// MetadataKind is absent on a checkout started before an episode had
	// two sales, which sold the permanent copy.
	MetadataKind = "kind"
)

// MetadataRefundKey is the metadata key a refund carries the idempotency key it
// was requested under in.
const MetadataRefundKey = "publira_refund_key"

// EncodePurchaseMetadata answers the metadata a checkout of purchase carries,
// which [DecodePurchaseMetadata] reads back from the notification that confirms
// it. The currency is left out: a provider reads it from the payment.
func EncodePurchaseMetadata(purchase Purchase) map[string]string {
	metadata := map[string]string{
		MetadataTenantID: purchase.TenantID.String(),
		MetadataUserID:   purchase.ReaderID.String(),
		MetadataPrice:    formatCount(purchase.Price),
	}
	switch {
	case purchase.VolumeID != uuid.Nil:
		metadata[MetadataVolumeID] = purchase.VolumeID.String()
	case purchase.SeriesBundleID != uuid.Nil:
		metadata[MetadataSeriesBundleID] = purchase.SeriesBundleID.String()
	case purchase.CoinPackID != uuid.Nil:
		metadata[MetadataCoinPackID] = purchase.CoinPackID.String()
		metadata[MetadataCoins] = formatCount(purchase.Coins)
		metadata[MetadataBonusCoins] = formatCount(purchase.BonusCoins)
		metadata[MetadataCoinExpiryDays] = formatCount(purchase.CoinExpiryDays)
	default:
		metadata[MetadataEpisodeID] = purchase.EpisodeID.String()
	}
	if purchase.ReadingPeriodHours > 0 {
		metadata[MetadataReadingPeriodHours] = formatCount(purchase.ReadingPeriodHours)
	}
	if purchase.Kind != "" {
		metadata[MetadataKind] = string(purchase.Kind)
	}
	if purchase.PromotionCodeID != uuid.Nil {
		metadata[MetadataListPrice] = formatCount(purchase.ListPrice)
		metadata[MetadataPromotionCodeID] = purchase.PromotionCodeID.String()
	}
	return metadata
}

func formatCount(n int32) string {
	return strconv.FormatInt(int64(n), 10)
}

// DecodePurchaseMetadata reads the purchase [EncodePurchaseMetadata] wrote into
// a checkout's metadata, without its currency, and refuses metadata that names
// no sale the server makes. No key it reads takes an empty value, so a provider
// whose metadata holds more than strings hands it one for a value that is not a
// string.
func DecodePurchaseMetadata(metadata map[string]string) (Purchase, error) {
	parseID := func(key string) (uuid.UUID, error) {
		id, err := uuid.Parse(metadata[key])
		if err != nil {
			return uuid.Nil, fmt.Errorf("invalid %s metadata: %w", key, err)
		}
		return id, nil
	}
	tenantID, err := parseID(MetadataTenantID)
	if err != nil {
		return Purchase{}, err
	}
	userID, err := parseID(MetadataUserID)
	if err != nil {
		return Purchase{}, err
	}
	// A checkout sells one of an episode, a volume, a series bundle, and a
	// pack of coins, and one started before volumes existed names an episode.
	var episodeID, volumeID, seriesBundleID, coinPackID uuid.UUID
	_, sellsVolume := metadata[MetadataVolumeID]
	_, sellsSeriesBundle := metadata[MetadataSeriesBundleID]
	_, sellsCoinPack := metadata[MetadataCoinPackID]
	_, sellsEpisode := metadata[MetadataEpisodeID]
	switch {
	case countTrue(sellsVolume, sellsSeriesBundle, sellsCoinPack, sellsEpisode) > 1:
		return Purchase{}, errors.New("metadata names more than one of an episode, a volume, a series bundle, and a coin pack")
	case sellsVolume:
		volumeID, err = parseID(MetadataVolumeID)
	case sellsSeriesBundle:
		seriesBundleID, err = parseID(MetadataSeriesBundleID)
	case sellsCoinPack:
		coinPackID, err = parseID(MetadataCoinPackID)
	default:
		episodeID, err = parseID(MetadataEpisodeID)
	}
	if err != nil {
		return Purchase{}, err
	}
	price, err := strconv.ParseInt(metadata[MetadataPrice], 10, 32)
	if err != nil || price <= 0 {
		return Purchase{}, errors.New("invalid price metadata")
	}
	readingPeriodHours := int64(0)
	if value, ok := metadata[MetadataReadingPeriodHours]; ok {
		readingPeriodHours, err = strconv.ParseInt(value, 10, 32)
		if err != nil || readingPeriodHours < 0 {
			return Purchase{}, errors.New("invalid reading period metadata")
		}
	}
	kindValue, namesKind := metadata[MetadataKind]
	if namesKind && kindValue == "" {
		return Purchase{}, errors.New("invalid kind metadata")
	}
	kind, err := ParseKind(kindValue, readingPeriodHours)
	if err != nil {
		return Purchase{}, fmt.Errorf("invalid kind metadata: %w", err)
	}
	if sellsVolume {
		if err := CheckVolumeSale(kind, readingPeriodHours); err != nil {
			return Purchase{}, fmt.Errorf("invalid volume metadata: %w", err)
		}
	}
	if sellsSeriesBundle {
		if err := CheckSeriesBundleSale(kind, readingPeriodHours); err != nil {
			return Purchase{}, fmt.Errorf("invalid series bundle metadata: %w", err)
		}
	}
	listPrice, promotionCodeID, err := decodePromotionCodeMetadata(metadata, price, (sellsVolume || sellsEpisode) && kind != KindTip)
	if err != nil {
		return Purchase{}, err
	}
	var coins, bonusCoins, expiryDays int64
	if sellsCoinPack {
		parseCount := func(key string) (int64, error) {
			n, err := strconv.ParseInt(metadata[key], 10, 32)
			if err != nil {
				return 0, fmt.Errorf("invalid %s metadata: %w", key, err)
			}
			return n, nil
		}
		if coins, err = parseCount(MetadataCoins); err != nil {
			return Purchase{}, err
		}
		if bonusCoins, err = parseCount(MetadataBonusCoins); err != nil {
			return Purchase{}, err
		}
		if expiryDays, err = parseCount(MetadataCoinExpiryDays); err != nil {
			return Purchase{}, err
		}
		if err := CheckCoinPackSale(kind, readingPeriodHours, coins, bonusCoins, expiryDays); err != nil {
			return Purchase{}, fmt.Errorf("invalid coin pack metadata: %w", err)
		}
	}
	return Purchase{
		TenantID:           tenantID,
		ReaderID:           userID,
		EpisodeID:          episodeID,
		VolumeID:           volumeID,
		SeriesBundleID:     seriesBundleID,
		CoinPackID:         coinPackID,
		Coins:              int32(coins),
		BonusCoins:         int32(bonusCoins),
		CoinExpiryDays:     int32(expiryDays),
		Kind:               kind,
		Price:              int32(price),
		ListPrice:          listPrice,
		PromotionCodeID:    promotionCodeID,
		ReadingPeriodHours: int32(readingPeriodHours),
	}, nil
}

// decodePromotionCodeMetadata reads the tenant's promotion code a checkout was
// discounted by, and the price before it, which a checkout carries together
// or not at all. A code applies to the sale of an episode or a volume alone,
// never to a tip, and never raises a price.
func decodePromotionCodeMetadata(metadata map[string]string, price int64, takesCodes bool) (int32, uuid.UUID, error) {
	codeValue, hasCode := metadata[MetadataPromotionCodeID]
	listValue, hasList := metadata[MetadataListPrice]
	if !hasCode && !hasList {
		return 0, uuid.Nil, nil
	}
	if !hasCode || !hasList || !takesCodes {
		return 0, uuid.Nil, errors.New("invalid promotion code metadata")
	}
	codeID, err := uuid.Parse(codeValue)
	if err != nil || codeID == uuid.Nil {
		return 0, uuid.Nil, errors.New("invalid promotion code metadata")
	}
	listPrice, err := strconv.ParseInt(listValue, 10, 32)
	if err != nil || listPrice < price {
		return 0, uuid.Nil, errors.New("invalid list price metadata")
	}
	return int32(listPrice), codeID, nil
}

func countTrue(values ...bool) int {
	n := 0
	for _, value := range values {
		if value {
			n++
		}
	}
	return n
}
