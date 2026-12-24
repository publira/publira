package linkurl

import (
	"strings"
	"testing"
)

func TestCheck(t *testing.T) {
	const host = "https://example.com/"
	tests := []struct {
		name string
		link string
		// Which of the three functions accept the link.
		site, web, https bool
	}{
		{name: "https URL", link: "https://example.com/status?from=banner#top", site: true, web: true, https: true},
		{name: "http URL", link: "http://example.com/status", site: true, web: true},
		{name: "URL with a port", link: "https://example.com:8443/", site: true, web: true, https: true},
		{name: "URL with an internationalized host", link: "https://例え.jp/", site: true, web: true, https: true},
		{name: "URL at the length limit", link: host + strings.Repeat("a", MaxRunes-len(host)), site: true, web: true, https: true},
		{name: "URL at the length limit in multibyte characters", link: host + strings.Repeat("あ", MaxRunes-len(host)), site: true, web: true, https: true},
		{name: "URL over the length limit", link: host + strings.Repeat("a", MaxRunes-len(host)+1)},
		{name: "URL with whitespace", link: "https://example.com/my app"},
		{name: "URL with an ideographic space", link: "https://example.com/my\u3000app"},
		{name: "URL with a control character", link: "https://example.com/\u0085"},
		{name: "URL with user info", link: "https://example.com@evil.example/"},
		{name: "URL with no host", link: "https:///path"},
		{name: "URL with only a port", link: "https://:443/path"},
		{name: "URL that is only a scheme", link: "https://"},
		{name: "URL with one slash", link: "https:/example.com"},
		{name: "URL with its scheme in capitals", link: "HTTPS://example.com/"},
		{name: "URL that does not parse", link: "https://example.com/%zz"},
		{name: "another scheme", link: "mailto:ops@example.com"},
		{name: "script", link: "javascript:alert(1)"},
		{name: "host without a scheme", link: "example.com/status"},
		{name: "empty", link: ""},

		{name: "root path", link: "/", site: true},
		{name: "path", link: "/pages/maintenance?from=banner#top", site: true},
		{name: "path with a space", link: "/search?q=winter sale", site: true},
		{name: "path with a backslash in the query", link: `/search?q=a\b`, site: true},
		{name: "path with a backslash in the fragment", link: `/pages/about#a\b`, site: true},
		{name: "path at the length limit", link: "/" + strings.Repeat("a", MaxRunes-1), site: true},
		{name: "path over the length limit", link: "/" + strings.Repeat("a", MaxRunes)},
		{name: "path that starts with two slashes", link: "//evil.example"},
		{name: "path that starts with a slash and a backslash", link: `/\evil.example`},
		{name: "path with a backslash further in", link: `/series\S001`},
		{name: "path with a tab between slashes", link: "/\t/evil.example"},
		{name: "path with a line break between slashes", link: "/\n/evil.example"},
		{name: "path that does not parse", link: "/%zz"},
		{name: "relative path", link: "series/S001"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			for _, check := range []struct {
				name string
				fn   func(string) error
				want bool
			}{
				{"CheckSite", CheckSite, test.site},
				{"CheckWeb", CheckWeb, test.web},
				{"CheckHTTPS", CheckHTTPS, test.https},
			} {
				if err := check.fn(test.link); (err == nil) != check.want {
					t.Errorf("%s(%q) = %v, want accepted = %t", check.name, test.link, err, check.want)
				}
			}
		})
	}
}
