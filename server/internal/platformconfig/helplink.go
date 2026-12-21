package platformconfig

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
)

// HelpLinkMode is where the Platform Console's Help links lead, spelled as
// platform_config.help_link_mode stores it.
type HelpLinkMode string

const (
	// HelpLinkOfficial leads to Publira's own documentation, and is the mode
	// of a platform that has saved no policy.
	HelpLinkOfficial HelpLinkMode = "official"
	// HelpLinkCustom leads to the documentation under [HelpLinkPolicy.BaseURL].
	HelpLinkCustom HelpLinkMode = "custom"
	// HelpLinkDisabled hides the Help links.
	HelpLinkDisabled HelpLinkMode = "disabled"
)

// The fields a refused Help link policy names, spelled as
// UpdatePlatformSettingsRequest and CreateInitialUserRequest spell them.
const (
	FieldHelpLinkMode    = "help_link_policy.mode"
	FieldHelpLinkBaseURL = "help_link_policy.custom_base_url"
)

// maxHelpLinkBaseURLLength bounds the base the console prefixes to every Help
// link, so a link it builds stays within what browsers and proxies take in a
// URL.
const maxHelpLinkBaseURLLength = 2048

var (
	errUnknownHelpLinkMode    = errors.New("help link mode must be official, custom, or disabled")
	errHelpLinkBaseRequired   = errors.New("a custom help link base is required in custom mode")
	errHelpLinkBaseNotAllowed = errors.New("a help link base is saved only in custom mode")
	errInvalidHelpLinkBase    = errors.New("the help link base must be an absolute http or https URL, or a path on this host, without credentials, a query, or a fragment")
)

// HelpLinkPolicy is the installation-wide choice of where the Platform
// Console's Help links lead.
type HelpLinkPolicy struct {
	Mode HelpLinkMode
	// BaseURL is the documentation base of [HelpLinkCustom], and empty in
	// every other mode.
	BaseURL string
}

// Validate normalizes p, or refuses it with a [*fielderr.Invalid], without
// reading anything.
func (p HelpLinkPolicy) Validate() (HelpLinkPolicy, error) {
	switch p.Mode {
	case HelpLinkOfficial, HelpLinkDisabled:
		if strings.TrimSpace(p.BaseURL) != "" {
			return HelpLinkPolicy{}, &fielderr.Invalid{Field: FieldHelpLinkBaseURL, Err: errHelpLinkBaseNotAllowed}
		}
		return HelpLinkPolicy{Mode: p.Mode}, nil
	case HelpLinkCustom:
		base, err := normalizeHelpLinkBaseURL(p.BaseURL)
		if err != nil {
			return HelpLinkPolicy{}, &fielderr.Invalid{Field: FieldHelpLinkBaseURL, Err: err}
		}
		return HelpLinkPolicy{Mode: p.Mode, BaseURL: base}, nil
	default:
		return HelpLinkPolicy{}, &fielderr.Invalid{Field: FieldHelpLinkMode, Err: errUnknownHelpLinkMode}
	}
}

// normalizeHelpLinkBaseURL answers value trimmed, once it is an absolute http
// or https URL or a path on the console's own host. The console puts the
// result in an href on every screen, so anything a browser could read as
// another origin than the one it shows is refused: a path starting with // or
// /\ is protocol-relative to a browser, a backslash anywhere is read as a
// slash, and credentials in the authority can disguise the host that
// follows them. A query or a fragment would end up between the base and the
// path the console appends to it.
func normalizeHelpLinkBaseURL(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", errHelpLinkBaseRequired
	}
	if len(value) > maxHelpLinkBaseURLLength {
		return "", errInvalidHelpLinkBase
	}
	for _, r := range value {
		if unicode.IsSpace(r) || unicode.IsControl(r) || r == '\\' {
			return "", errInvalidHelpLinkBase
		}
	}
	if strings.ContainsAny(value, "?#") {
		return "", errInvalidHelpLinkBase
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return "", errInvalidHelpLinkBase
	}
	if strings.HasPrefix(value, "/") {
		if strings.HasPrefix(value, "//") || parsed.Scheme != "" || parsed.Host != "" {
			return "", errInvalidHelpLinkBase
		}
		return value, nil
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", errInvalidHelpLinkBase
	}
	if parsed.Opaque != "" || parsed.User != nil || parsed.Hostname() == "" {
		return "", errInvalidHelpLinkBase
	}
	return value, nil
}

// HelpLink answers the Help link policy config stores. A mode the column's
// CHECK constraint lets through but this build does not know is an error, as
// a locale is: the console would otherwise be told to link somewhere nobody
// chose.
func HelpLink(config dbmodels.PlatformConfig) (HelpLinkPolicy, error) {
	switch mode := HelpLinkMode(config.HelpLinkMode); mode {
	case HelpLinkOfficial, HelpLinkDisabled:
		return HelpLinkPolicy{Mode: mode}, nil
	case HelpLinkCustom:
		if !config.HelpLinkBaseUrl.Valid || config.HelpLinkBaseUrl.String == "" {
			return HelpLinkPolicy{}, errors.New("platform_config holds custom help links without a base")
		}
		return HelpLinkPolicy{Mode: mode, BaseURL: config.HelpLinkBaseUrl.String}, nil
	default:
		return HelpLinkPolicy{}, fmt.Errorf("platform_config holds unknown help link mode %q", config.HelpLinkMode)
	}
}

// baseURLColumn is how p's base is stored: NULL outside [HelpLinkCustom].
func (p HelpLinkPolicy) baseURLColumn() sql.NullString {
	if p.Mode != HelpLinkCustom {
		return sql.NullString{}
	}
	return sql.NullString{String: p.BaseURL, Valid: true}
}
