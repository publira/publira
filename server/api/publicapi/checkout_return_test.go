package publicapi

import (
	"net/url"
	"testing"
)

// The URLs are compared whole: the storefront and the app read them, and a
// checkout's idempotency key is made from them.
func TestCheckoutReturnURL(t *testing.T) {
	origin, err := url.Parse("https://store.example")
	if err != nil {
		t.Fatal(err)
	}
	site := checkoutClient{origin: origin}
	app := checkoutClient{origin: origin, appLocale: "ja"}

	for _, tt := range []struct {
		name          string
		client        checkoutClient
		sold          checkoutReturn
		wantSuccess   string
		wantCancelled string
	}{
		{
			name:          "episode on the site",
			client:        site,
			sold:          checkoutReturn{kind: returnFromEpisode, seriesPublicID: "SERIES", episodePublicID: "EPISODE"},
			wantSuccess:   "https://store.example/series/SERIES/episodes/EPISODE?checkout=success",
			wantCancelled: "https://store.example/series/SERIES/episodes/EPISODE?checkout=cancelled",
		},
		{
			name:          "episode in the app",
			client:        app,
			sold:          checkoutReturn{kind: returnFromEpisode, seriesPublicID: "SERIES", episodePublicID: "EPISODE"},
			wantSuccess:   "https://store.example/ja/checkout/return?episode=EPISODE&status=success",
			wantCancelled: "https://store.example/ja/checkout/return?episode=EPISODE&status=cancelled",
		},
		{
			name:          "tip on the site",
			client:        site,
			sold:          checkoutReturn{kind: returnFromTip, seriesPublicID: "SERIES", episodePublicID: "EPISODE", tipAmount: 300},
			wantSuccess:   "https://store.example/series/SERIES/episodes/EPISODE?tip=success",
			wantCancelled: "https://store.example/series/SERIES/episodes/EPISODE?tip=cancelled",
		},
		{
			name:          "tip in the app",
			client:        app,
			sold:          checkoutReturn{kind: returnFromTip, seriesPublicID: "SERIES", episodePublicID: "EPISODE", tipAmount: 300},
			wantSuccess:   "https://store.example/ja/checkout/return?episode=EPISODE&status=success&tip=300",
			wantCancelled: "https://store.example/ja/checkout/return?episode=EPISODE&status=cancelled&tip=300",
		},
		{
			name:          "volume on the site",
			client:        site,
			sold:          checkoutReturn{kind: returnFromVolume, seriesPublicID: "SERIES", volumePublicID: "VOLUME"},
			wantSuccess:   "https://store.example/series/SERIES?checkout=success&volume=VOLUME",
			wantCancelled: "https://store.example/series/SERIES?checkout=cancelled&volume=VOLUME",
		},
		{
			name:          "volume in the app",
			client:        app,
			sold:          checkoutReturn{kind: returnFromVolume, seriesPublicID: "SERIES", volumePublicID: "VOLUME"},
			wantSuccess:   "https://store.example/ja/checkout/return?series=SERIES&status=success&volume=VOLUME",
			wantCancelled: "https://store.example/ja/checkout/return?series=SERIES&status=cancelled&volume=VOLUME",
		},
		{
			name:          "rest of a series on the site",
			client:        site,
			sold:          checkoutReturn{kind: returnFromSeriesRemainder, seriesPublicID: "SERIES"},
			wantSuccess:   "https://store.example/series/SERIES?checkout=success&remainder=1",
			wantCancelled: "https://store.example/series/SERIES?checkout=cancelled&remainder=1",
		},
		{
			name:          "rest of a series in the app",
			client:        app,
			sold:          checkoutReturn{kind: returnFromSeriesRemainder, seriesPublicID: "SERIES"},
			wantSuccess:   "https://store.example/ja/checkout/return?remainder=1&series=SERIES&status=success",
			wantCancelled: "https://store.example/ja/checkout/return?remainder=1&series=SERIES&status=cancelled",
		},
		{
			name:          "coin pack started from the coins page",
			client:        site,
			sold:          checkoutReturn{kind: returnFromCoinPack, packPublicID: "PACK"},
			wantSuccess:   "https://store.example/my/coins?checkout=success&coin_pack=PACK",
			wantCancelled: "https://store.example/my/coins?checkout=cancelled&coin_pack=PACK",
		},
		{
			name:          "coin pack started from an episode",
			client:        site,
			sold:          checkoutReturn{kind: returnFromCoinPack, seriesPublicID: "SERIES", episodePublicID: "EPISODE", packPublicID: "PACK"},
			wantSuccess:   "https://store.example/series/SERIES/episodes/EPISODE?checkout=success&coin_pack=PACK",
			wantCancelled: "https://store.example/series/SERIES/episodes/EPISODE?checkout=cancelled&coin_pack=PACK",
		},
		{
			name:          "subscription",
			client:        site,
			sold:          checkoutReturn{kind: returnFromSubscription},
			wantSuccess:   "https://store.example/my?subscription=success",
			wantCancelled: "https://store.example/plans?subscription=cancelled",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := checkoutReturnURL(tt.client, tt.sold, checkoutStatusSuccess); got != tt.wantSuccess {
				t.Errorf("after a success = %q, want %q", got, tt.wantSuccess)
			}
			if got := checkoutReturnURL(tt.client, tt.sold, checkoutStatusCancelled); got != tt.wantCancelled {
				t.Errorf("after a cancel = %q, want %q", got, tt.wantCancelled)
			}
		})
	}
}
