package publicapi

import (
	"net/url"
	"strconv"
)

// checkoutClient is where a checkout returns the reader to: the tenant's site,
// or the app when appLocale is set, whose link is under that locale.
type checkoutClient struct {
	origin    *url.URL
	appLocale string
}

// checkoutReturnKind is what the checkout the reader returns from sold.
type checkoutReturnKind int

const (
	returnFromEpisode checkoutReturnKind = iota + 1
	returnFromTip
	returnFromVolume
	returnFromSeriesRemainder
	// Coin packs and subscriptions are sold through a checkout on the site
	// alone, so neither has a link into the app.
	returnFromCoinPack
	returnFromSubscription
)

// checkoutReturn names what the checkout the reader returns from sold. The
// fields its kind does not use are zero.
type checkoutReturn struct {
	kind           checkoutReturnKind
	seriesPublicID string
	// episodePublicID is, for a coin pack, the episode the reader was short of
	// coins for, empty for none.
	episodePublicID string
	volumePublicID  string
	packPublicID    string
	tipAmount       int32
}

const (
	checkoutStatusSuccess   = "success"
	checkoutStatusCancelled = "cancelled"
)

// checkoutReturnURL is where client takes the reader back to after a checkout
// of sold that ended with status. It is part of what a checkout's idempotency
// key is made from, so a URL that changes for the same sale starts the reader
// a second checkout beside the one they have open.
func checkoutReturnURL(client checkoutClient, sold checkoutReturn, status string) string {
	result := *client.origin
	var query url.Values
	if client.appLocale != "" {
		result.Path, _ = url.JoinPath("/", client.appLocale, "checkout", "return")
		query = sold.appQuery(status)
	} else {
		result.Path, query = sold.sitePage(status)
	}
	result.RawQuery = query.Encode()
	return result.String()
}

// sitePage is the storefront page the reader returns to, and the query that
// tells it what was sold and how the checkout ended.
func (r checkoutReturn) sitePage(status string) (string, url.Values) {
	seriesPage, _ := url.JoinPath("/", "series", r.seriesPublicID)
	episodePage, _ := url.JoinPath("/", "series", r.seriesPublicID, "episodes", r.episodePublicID)
	switch r.kind {
	case returnFromTip:
		return episodePage, url.Values{"tip": {status}}
	case returnFromVolume:
		return seriesPage, url.Values{"checkout": {status}, "volume": {r.volumePublicID}}
	case returnFromSeriesRemainder:
		return seriesPage, url.Values{"checkout": {status}, "remainder": {"1"}}
	case returnFromCoinPack:
		page := "/my/coins"
		if r.episodePublicID != "" {
			page = episodePage
		}
		return page, url.Values{"checkout": {status}, "coin_pack": {r.packPublicID}}
	case returnFromSubscription:
		page := "/plans"
		if status == checkoutStatusSuccess {
			page = "/my"
		}
		return page, url.Values{"subscription": {status}}
	default:
		return episodePage, url.Values{"checkout": {status}}
	}
}

// appQuery is the query of the app's return link, which names what the app
// opens, what was sold, and how the checkout ended.
func (r checkoutReturn) appQuery(status string) url.Values {
	switch r.kind {
	case returnFromTip:
		return url.Values{"status": {status}, "episode": {r.episodePublicID}, "tip": {strconv.FormatInt(int64(r.tipAmount), 10)}}
	case returnFromVolume:
		return url.Values{"status": {status}, "series": {r.seriesPublicID}, "volume": {r.volumePublicID}}
	case returnFromSeriesRemainder:
		return url.Values{"status": {status}, "series": {r.seriesPublicID}, "remainder": {"1"}}
	default:
		return url.Values{"status": {status}, "episode": {r.episodePublicID}}
	}
}
