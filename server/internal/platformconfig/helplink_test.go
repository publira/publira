package platformconfig

import (
	"database/sql"
	"strings"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
)

func TestHelpLinkPolicyValidateAcceptsAUsableBase(t *testing.T) {
	for _, tc := range []struct {
		name  string
		given string
		want  string
	}{
		{name: "https URL", given: "https://docs.example.com", want: "https://docs.example.com"},
		{name: "http URL with a path", given: "http://docs.example.com/publira/", want: "http://docs.example.com/publira/"},
		{name: "URL with a port", given: "https://docs.example.com:8443/help", want: "https://docs.example.com:8443/help"},
		{name: "upper-case scheme", given: "HTTPS://docs.example.com", want: "HTTPS://docs.example.com"},
		{name: "same-origin path", given: "/help", want: "/help"},
		{name: "same-origin root", given: "/", want: "/"},
		{name: "surrounding space", given: "  /help/docs  ", want: "/help/docs"},
		{name: "escaped path", given: "/help%2Fdocs", want: "/help%2Fdocs"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: tc.given}.Validate()
			if err != nil {
				t.Fatalf("Validate(%q) error = %v", tc.given, err)
			}
			if got != (HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: tc.want}) {
				t.Fatalf("Validate(%q) = %+v, want base %q", tc.given, got, tc.want)
			}
		})
	}
}

// The console puts the base in an href on every screen, so nothing a browser
// could read as another origin, or that would sit between the base and the
// path the console appends, is saved.
func TestHelpLinkPolicyValidateRefusesAnAmbiguousOrUnsafeBase(t *testing.T) {
	for _, tc := range []struct {
		name  string
		given string
	}{
		{name: "empty", given: ""},
		{name: "blank", given: "   "},
		{name: "protocol-relative URL", given: "//docs.example.com"},
		{name: "protocol-relative with a backslash", given: `/\docs.example.com`},
		{name: "backslash in a URL", given: `https://docs.example.com\@evil.example`},
		{name: "credentials", given: "https://user:secret@docs.example.com"},
		{name: "user without a password", given: "https://user@docs.example.com"},
		{name: "query", given: "https://docs.example.com/?lang=en"},
		{name: "empty query", given: "https://docs.example.com/?"},
		{name: "fragment", given: "https://docs.example.com/#top"},
		{name: "empty fragment", given: "/help#"},
		{name: "query on a path", given: "/help?x=1"},
		{name: "javascript URL", given: "javascript:alert(1)"},
		{name: "data URL", given: "data:text/html,hi"},
		{name: "ftp URL", given: "ftp://docs.example.com"},
		{name: "relative path", given: "help"},
		{name: "host without a scheme", given: "docs.example.com/help"},
		{name: "opaque http URL", given: "http:docs.example.com"},
		{name: "no host", given: "https:///help"},
		{name: "port without a host", given: "https://:443/help"},
		{name: "inner space", given: "https://docs.example.com/my help"},
		{name: "tab", given: "/help\tdocs"},
		{name: "newline", given: "/help\ndocs"},
		{name: "no-break space", given: "/help\u00a0docs"},
		{name: "bad escape", given: "/help%zz"},
		{name: "too long", given: "https://docs.example.com/" + strings.Repeat("a", maxHelpLinkBaseURLLength)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: tc.given}.Validate()
			if fielderr.Field(err) != FieldHelpLinkBaseURL {
				t.Fatalf("Validate(%q) error = %v, want one on %s", tc.given, err, FieldHelpLinkBaseURL)
			}
		})
	}
}

// A base belongs to the custom mode alone: kept beside another mode, it would
// be a value nobody sees until switching back silently restores it.
func TestHelpLinkPolicyValidateRefusesABaseOutsideTheCustomMode(t *testing.T) {
	for _, mode := range []HelpLinkMode{HelpLinkOfficial, HelpLinkDisabled} {
		t.Run(string(mode), func(t *testing.T) {
			if got, err := (HelpLinkPolicy{Mode: mode, BaseURL: "  "}).Validate(); err != nil || got != (HelpLinkPolicy{Mode: mode}) {
				t.Fatalf("Validate(%s with a blank base) = %+v, %v; want the mode alone", mode, got, err)
			}
			_, err := HelpLinkPolicy{Mode: mode, BaseURL: "/help"}.Validate()
			if fielderr.Field(err) != FieldHelpLinkBaseURL {
				t.Fatalf("Validate(%s with a base) error = %v, want one on %s", mode, err, FieldHelpLinkBaseURL)
			}
		})
	}
}

func TestHelpLinkPolicyValidateRefusesAnUnknownMode(t *testing.T) {
	for _, mode := range []HelpLinkMode{"", "external", "OFFICIAL"} {
		_, err := HelpLinkPolicy{Mode: mode}.Validate()
		if fielderr.Field(err) != FieldHelpLinkMode {
			t.Fatalf("Validate(mode %q) error = %v, want one on %s", mode, err, FieldHelpLinkMode)
		}
	}
}

// A save that names no policy keeps the stored one, and one that names a
// policy it cannot use is refused before anything is read.
func TestValidateCarriesTheHelpLinkPolicy(t *testing.T) {
	got, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en"}.Validate()
	if err != nil || got.HelpLink != nil {
		t.Fatalf("Validate(no policy) = %+v, %v; want no policy", got.HelpLink, err)
	}
	got, err = SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", HelpLink: &HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: " /help "}}.Validate()
	if err != nil || got.HelpLink == nil || *got.HelpLink != (HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: "/help"}) {
		t.Fatalf("Validate(custom /help) = %+v, %v; want the trimmed base", got.HelpLink, err)
	}
	if _, err := (SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", HelpLink: &HelpLinkPolicy{Mode: HelpLinkCustom}}).Validate(); fielderr.Field(err) != FieldHelpLinkBaseURL {
		t.Fatalf("Validate(custom without a base) error = %v, want one on %s", err, FieldHelpLinkBaseURL)
	}
	if _, err := (InitialParams{DefaultLocale: "en", HelpLink: &HelpLinkPolicy{Mode: "external"}}).Validate(); fielderr.Field(err) != FieldHelpLinkMode {
		t.Fatalf("InitialParams.Validate(unknown mode) error = %v, want one on %s", err, FieldHelpLinkMode)
	}
}

func TestHelpLinkReadsTheStoredPolicy(t *testing.T) {
	for _, tc := range []struct {
		name   string
		config dbmodels.PlatformConfig
		want   HelpLinkPolicy
	}{
		{name: "official", config: dbmodels.PlatformConfig{HelpLinkMode: "official"}, want: HelpLinkPolicy{Mode: HelpLinkOfficial}},
		{name: "disabled", config: dbmodels.PlatformConfig{HelpLinkMode: "disabled"}, want: HelpLinkPolicy{Mode: HelpLinkDisabled}},
		{
			name:   "custom",
			config: dbmodels.PlatformConfig{HelpLinkMode: "custom", HelpLinkBaseUrl: sql.NullString{String: "/help", Valid: true}},
			want:   HelpLinkPolicy{Mode: HelpLinkCustom, BaseURL: "/help"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := HelpLink(tc.config)
			if err != nil || got != tc.want {
				t.Fatalf("HelpLink() = %+v, %v; want %+v", got, err, tc.want)
			}
		})
	}
}

// A mode this build does not know is a data fault to report, not a policy to
// guess at: the console would link somewhere nobody chose.
func TestHelpLinkReportsAnUnusableRow(t *testing.T) {
	for _, config := range []dbmodels.PlatformConfig{
		{HelpLinkMode: "external"},
		{HelpLinkMode: "custom"},
	} {
		if _, err := HelpLink(config); err == nil {
			t.Fatalf("HelpLink(%+v) error = nil, want one", config)
		}
	}
}
