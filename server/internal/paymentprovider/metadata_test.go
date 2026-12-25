package paymentprovider

import (
	"maps"
	"testing"

	"github.com/google/uuid"
)

var (
	metadataTenantID = uuid.MustParse("0198a000-0000-7000-8000-000000000001")
	metadataReaderID = uuid.MustParse("0198a000-0000-7000-8000-000000000002")
	metadataItemID   = uuid.MustParse("0198a000-0000-7000-8000-000000000003")
	metadataCodeID   = uuid.MustParse("0198a000-0000-7000-8000-000000000004")
)

// The keys and values are spelled out rather than taken from the constants,
// because a checkout is confirmed by whichever release is running when it is
// paid.
func TestPurchaseMetadataOfEachSale(t *testing.T) {
	tests := map[string]struct {
		purchase Purchase
		want     map[string]string
	}{
		"an episode": {
			Purchase{EpisodeID: metadataItemID, Kind: KindPurchase, Price: 500},
			map[string]string{"episode_id": metadataItemID.String(), "kind": "purchase", "price": "500"},
		},
		"an episode with a reading period": {
			Purchase{EpisodeID: metadataItemID, Kind: KindPurchase, Price: 500, ReadingPeriodHours: 72},
			map[string]string{"episode_id": metadataItemID.String(), "kind": "purchase", "price": "500", "reading_period_hours": "72"},
		},
		"a rental": {
			Purchase{EpisodeID: metadataItemID, Kind: KindRental, Price: 100, ReadingPeriodHours: 48},
			map[string]string{"episode_id": metadataItemID.String(), "kind": "rental", "price": "100", "reading_period_hours": "48"},
		},
		"a tip": {
			Purchase{EpisodeID: metadataItemID, Kind: KindTip, Price: 300},
			map[string]string{"episode_id": metadataItemID.String(), "kind": "tip", "price": "300"},
		},
		"an episode a promotion code discounted": {
			Purchase{EpisodeID: metadataItemID, Kind: KindPurchase, Price: 400, ListPrice: 500, PromotionCodeID: metadataCodeID},
			map[string]string{"episode_id": metadataItemID.String(), "kind": "purchase", "price": "400", "list_price": "500", "promotion_code_id": metadataCodeID.String()},
		},
		"a volume": {
			Purchase{VolumeID: metadataItemID, Kind: KindPurchase, Price: 800},
			map[string]string{"volume_id": metadataItemID.String(), "kind": "purchase", "price": "800"},
		},
		"a volume a promotion code discounted": {
			Purchase{VolumeID: metadataItemID, Kind: KindPurchase, Price: 700, ListPrice: 800, PromotionCodeID: metadataCodeID},
			map[string]string{"volume_id": metadataItemID.String(), "kind": "purchase", "price": "700", "list_price": "800", "promotion_code_id": metadataCodeID.String()},
		},
		"a series bundle": {
			Purchase{SeriesBundleID: metadataItemID, Kind: KindPurchase, Price: 2000},
			map[string]string{"series_bundle_id": metadataItemID.String(), "kind": "purchase", "price": "2000"},
		},
		"a coin pack": {
			Purchase{CoinPackID: metadataItemID, Kind: KindPurchase, Price: 1000, Coins: 1000, BonusCoins: 0, CoinExpiryDays: 180},
			map[string]string{"coin_pack_id": metadataItemID.String(), "kind": "purchase", "price": "1000", "coins": "1000", "bonus_coins": "0", "coin_expiry_days": "180"},
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			tc.purchase.TenantID, tc.purchase.ReaderID = metadataTenantID, metadataReaderID
			tc.want["tenant_id"], tc.want["user_id"] = metadataTenantID.String(), metadataReaderID.String()

			metadata := EncodePurchaseMetadata(tc.purchase)
			if !maps.Equal(metadata, tc.want) {
				t.Fatalf("metadata = %v, want %v", metadata, tc.want)
			}
			got, err := DecodePurchaseMetadata(metadata)
			if err != nil {
				t.Fatalf("DecodePurchaseMetadata: %v", err)
			}
			if got != tc.purchase {
				t.Fatalf("purchase = %+v, want %+v", got, tc.purchase)
			}
		})
	}
}

func TestPurchaseMetadataLeavesTheCurrencyToThePayment(t *testing.T) {
	purchase := Purchase{TenantID: metadataTenantID, ReaderID: metadataReaderID, EpisodeID: metadataItemID, Kind: KindPurchase, Price: 500, Currency: "JPY"}
	got, err := DecodePurchaseMetadata(EncodePurchaseMetadata(purchase))
	if err != nil {
		t.Fatalf("DecodePurchaseMetadata: %v", err)
	}
	purchase.Currency = ""
	if got != purchase {
		t.Fatalf("purchase = %+v, want %+v", got, purchase)
	}
}

func TestDecodePurchaseMetadataReadsACheckoutWithoutAKindAsThePermanentCopy(t *testing.T) {
	got, err := DecodePurchaseMetadata(map[string]string{
		MetadataTenantID:  metadataTenantID.String(),
		MetadataUserID:    metadataReaderID.String(),
		MetadataEpisodeID: metadataItemID.String(),
		MetadataPrice:     "500",
	})
	if err != nil {
		t.Fatalf("DecodePurchaseMetadata: %v", err)
	}
	if got.Kind != KindPurchase || got.EpisodeID != metadataItemID {
		t.Fatalf("purchase = %+v, want the permanent copy of the episode", got)
	}
}

func TestDecodePurchaseMetadataRefusals(t *testing.T) {
	id := metadataItemID.String()
	code := metadataCodeID.String()
	episode := map[string]string{MetadataEpisodeID: id}
	volume := map[string]string{MetadataVolumeID: id}
	bundle := map[string]string{MetadataSeriesBundleID: id}
	pack := map[string]string{MetadataCoinPackID: id, MetadataCoins: "100", MetadataBonusCoins: "10", MetadataCoinExpiryDays: "180"}

	// absent stands for a key the metadata does not have.
	const absent = "\x00"
	tests := map[string]struct {
		sale   map[string]string
		change map[string]string
	}{
		"no tenant":                                   {episode, map[string]string{MetadataTenantID: absent}},
		"a tenant that is not an id":                  {episode, map[string]string{MetadataTenantID: "tenant"}},
		"no reader":                                   {episode, map[string]string{MetadataUserID: absent}},
		"a reader that is not an id":                  {episode, map[string]string{MetadataUserID: "reader"}},
		"nothing sold":                                {nil, nil},
		"an episode that is not an id":                {episode, map[string]string{MetadataEpisodeID: "episode"}},
		"a volume that is not an id":                  {volume, map[string]string{MetadataVolumeID: "volume"}},
		"a series bundle that is not an id":           {bundle, map[string]string{MetadataSeriesBundleID: "bundle"}},
		"a coin pack that is not an id":               {pack, map[string]string{MetadataCoinPackID: "pack"}},
		"an episode and a volume":                     {episode, map[string]string{MetadataVolumeID: id}},
		"a series bundle and a coin pack":             {pack, map[string]string{MetadataSeriesBundleID: id}},
		"no price":                                    {episode, map[string]string{MetadataPrice: absent}},
		"a price that is not a number":                {episode, map[string]string{MetadataPrice: "free"}},
		"a price of nothing":                          {episode, map[string]string{MetadataPrice: "0"}},
		"a price past an int32":                       {episode, map[string]string{MetadataPrice: "2147483648"}},
		"an empty reading period":                     {episode, map[string]string{MetadataReadingPeriodHours: ""}},
		"a negative reading period":                   {episode, map[string]string{MetadataReadingPeriodHours: "-1"}},
		"an empty kind":                               {episode, map[string]string{MetadataKind: ""}},
		"an unknown kind":                             {episode, map[string]string{MetadataKind: "loan"}},
		"a rental without a reading period":           {episode, map[string]string{MetadataKind: "rental"}},
		"a tip with a reading period":                 {episode, map[string]string{MetadataKind: "tip", MetadataReadingPeriodHours: "72"}},
		"a rented volume":                             {volume, map[string]string{MetadataKind: "rental", MetadataReadingPeriodHours: "72"}},
		"a volume with a reading period":              {volume, map[string]string{MetadataReadingPeriodHours: "72"}},
		"a rented series bundle":                      {bundle, map[string]string{MetadataKind: "rental", MetadataReadingPeriodHours: "72"}},
		"a series bundle with a reading period":       {bundle, map[string]string{MetadataReadingPeriodHours: "72"}},
		"a rented coin pack":                          {pack, map[string]string{MetadataKind: "rental", MetadataReadingPeriodHours: "72"}},
		"a coin pack with a reading period":           {pack, map[string]string{MetadataReadingPeriodHours: "72"}},
		"a coin pack without coins":                   {pack, map[string]string{MetadataCoins: absent}},
		"a coin pack of no coins":                     {pack, map[string]string{MetadataCoins: "0"}},
		"a coin pack without bonus coins":             {pack, map[string]string{MetadataBonusCoins: absent}},
		"a coin pack of negative bonus coins":         {pack, map[string]string{MetadataBonusCoins: "-1"}},
		"a coin pack without an expiry":               {pack, map[string]string{MetadataCoinExpiryDays: absent}},
		"a coin pack whose coins expire at once":      {pack, map[string]string{MetadataCoinExpiryDays: "0"}},
		"a promotion code without a list price":       {episode, map[string]string{MetadataPromotionCodeID: code}},
		"a list price without a promotion code":       {episode, map[string]string{MetadataListPrice: "600"}},
		"a promotion code that is not an id":          {episode, map[string]string{MetadataPromotionCodeID: "code", MetadataListPrice: "600"}},
		"a promotion code of the nil id":              {episode, map[string]string{MetadataPromotionCodeID: uuid.Nil.String(), MetadataListPrice: "600"}},
		"a list price that is not a number":           {episode, map[string]string{MetadataPromotionCodeID: code, MetadataListPrice: "more"}},
		"a list price below the price":                {episode, map[string]string{MetadataPromotionCodeID: code, MetadataListPrice: "499"}},
		"a tip a promotion code discounted":           {episode, map[string]string{MetadataKind: "tip", MetadataPromotionCodeID: code, MetadataListPrice: "600"}},
		"a series bundle a promotion code discounted": {bundle, map[string]string{MetadataPromotionCodeID: code, MetadataListPrice: "600"}},
		"a coin pack a promotion code discounted":     {pack, map[string]string{MetadataPromotionCodeID: code, MetadataListPrice: "600"}},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			metadata := map[string]string{
				MetadataTenantID: metadataTenantID.String(),
				MetadataUserID:   metadataReaderID.String(),
				MetadataPrice:    "500",
			}
			maps.Copy(metadata, tc.sale)
			for key, value := range tc.change {
				if value == absent {
					delete(metadata, key)
					continue
				}
				metadata[key] = value
			}
			if purchase, err := DecodePurchaseMetadata(metadata); err == nil {
				t.Fatalf("DecodePurchaseMetadata(%v) = %+v, want an error", metadata, purchase)
			}
		})
	}
}
