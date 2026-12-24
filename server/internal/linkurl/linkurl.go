// Package linkurl checks a link a tenant enters for its readers to follow.
//
// Every function takes the value already trimmed and refuses an empty one, so
// that whether a link is required stays with the caller. The error says what
// the value must be without naming the request field, which the caller reports
// as the field violation.
package linkurl

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"
)

// MaxRunes is the longest link the site and the app follow, and what the CHECK
// constraints of campaign_banners.link_url and volume_bookstore_links.url hold
// their columns to.
const MaxRunes = 2048

var (
	errTooLong = fmt.Errorf("must be at most %d characters", MaxRunes)
	errSite    = errors.New("must be a path starting with / or an absolute http(s) URL")
	errWeb     = errors.New("must be an absolute http or https URL")
	errHTTPS   = errors.New("must be an absolute https URL")
)

// CheckSite accepts a path on the tenant's own site or an absolute http(s)
// URL. A path stays a path, so the link keeps working on every host name the
// site is served from.
func CheckSite(link string) error {
	if utf8.RuneCountInString(link) > MaxRunes {
		return errTooLong
	}
	if isSitePath(link) || isAbsolute(link, "https://", "http://") {
		return nil
	}
	return errSite
}

// CheckWeb accepts an absolute http or https URL.
func CheckWeb(link string) error {
	if utf8.RuneCountInString(link) > MaxRunes {
		return errTooLong
	}
	if !isAbsolute(link, "https://", "http://") {
		return errWeb
	}
	return nil
}

// CheckHTTPS accepts an absolute https URL.
func CheckHTTPS(link string) error {
	if utf8.RuneCountInString(link) > MaxRunes {
		return errTooLong
	}
	if !isAbsolute(link, "https://") {
		return errHTTPS
	}
	return nil
}

// isSitePath reports whether link is a path that stays on the site. A browser
// reads a backslash in a path as a slash and drops a tab or a line break
// wherever it stands, so a path holding either could turn into "//host" and
// open another site. A backslash in the query or the fragment is literal, so
// it stays.
func isSitePath(link string) bool {
	if !strings.HasPrefix(link, "/") || strings.ContainsFunc(link, unicode.IsControl) {
		return false
	}
	path, _, _ := strings.Cut(link, "?")
	path, _, _ = strings.Cut(path, "#")
	if strings.HasPrefix(path, "//") || strings.Contains(path, `\`) {
		return false
	}
	_, err := url.Parse(link)
	return err == nil
}

// isAbsolute reports whether link is a URL with a host that starts with one of
// prefixes. The prefix is compared as written, because the columns' CHECK
// constraints and the site compare it so, while a parser would also accept
// HTTPS:// in capitals. User info is refused: "https://shop.example@evil.example/"
// reads as one host to a person and opens another.
func isAbsolute(link string, prefixes ...string) bool {
	if strings.ContainsFunc(link, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return false
	}
	parsed, err := url.Parse(link)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil {
		return false
	}
	for _, prefix := range prefixes {
		if strings.HasPrefix(link, prefix) {
			return true
		}
	}
	return false
}
