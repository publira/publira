// Package pageslug holds the paths of the public site a published page may not
// take.
//
// Two kinds of path are refused. The site serves a published page in place of
// its own screen at the same path, so a page at a reserved one would stand
// between readers and a screen they cannot use the site without: signing in
// and up, the links a mail carries, and the account settings. An unreachable
// one is answered before any page is looked up — a locale prefix, the API, a
// health probe, a sitemap file, an Open Graph card — so a page there would
// never be served at its own path.
//
// It also holds how many pages, and so how many of these paths, one tenant may
// have.
package pageslug

import (
	"maps"
	"slices"
	"strings"

	"github.com/publira/publira/server/internal/locale"
)

// MaxPagesPerTenant is how many pages one tenant may hold, drafts included.
// The admin API refuses to create another, and the public API's page lists,
// which are not paged because the site routes by the whole set, read no more
// rows than this.
const MaxPagesPerTenant = 1000

var reservedFirstSegments = map[string]struct{}{
	"confirm-email":       {},
	"confirm-password":    {},
	"login":               {},
	"resend-verification": {},
	"reset-password":      {},
	"settings":            {},
	"signup":              {},
	"verify":              {},
}

var unreachableFirstSegments = map[string]struct{}{
	"api":     {},
	"livez":   {},
	"og":      {},
	"readyz":  {},
	"rpc":     {},
	"sitemap": {},
}

// ReservedFirstSegment returns the first segment of a slug in storage form
// ("/settings/help" → "settings") and whether the public site keeps it.
func ReservedFirstSegment(slug string) (string, bool) {
	first := firstSegment(slug)
	_, reserved := reservedFirstSegments[first]
	return first, reserved
}

// UnreachableFirstSegment returns the first segment of a slug in storage form
// ("/ja/about" → "ja") and whether the public site answers it before looking
// at pages.
func UnreachableFirstSegment(slug string) (string, bool) {
	first := firstSegment(slug)
	_, unreachable := unreachableFirstSegments[first]
	return first, unreachable || slices.Contains(locale.Supported, first)
}

// RefusedFirstSegments returns every first segment ReservedFirstSegment or
// UnreachableFirstSegment reports, sorted, for a query that has to leave out
// the pages at those paths before it counts its rows.
func RefusedFirstSegments() []string {
	segments := slices.Concat(
		slices.Collect(maps.Keys(reservedFirstSegments)),
		slices.Collect(maps.Keys(unreachableFirstSegments)),
		locale.Supported,
	)
	slices.Sort(segments)
	return slices.Compact(segments)
}

func firstSegment(slug string) string {
	first, _, _ := strings.Cut(strings.TrimPrefix(slug, "/"), "/")
	return first
}
