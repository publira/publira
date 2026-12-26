// Package tenantorigin turns a tenant's configured host into the origin a link
// to it is built on. The scheme is the install's, read from the environment
// once when a process starts and handed to whatever builds an origin.
package tenantorigin

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// SchemeEnv names the scheme every tenant host is served on: `https` or
// `http`.
const SchemeEnv = "PUBLIRA_TENANT_URL_SCHEME"

// Scheme is the scheme every tenant host of an install is served on. Its zero
// value is [HTTPS], as an unset [SchemeEnv] is.
type Scheme string

const (
	HTTPS Scheme = "https"
	HTTP  Scheme = "http"
)

// SchemeFromEnv reads [SchemeEnv], and refuses a value no origin can be built
// on.
func SchemeFromEnv() (Scheme, error) {
	scheme, err := parseScheme(os.Getenv(SchemeEnv))
	if err != nil {
		return "", fmt.Errorf("%s %w", SchemeEnv, err)
	}
	return scheme, nil
}

func parseScheme(value string) (Scheme, error) {
	switch scheme := Scheme(strings.ToLower(strings.TrimSpace(value))); scheme {
	case "":
		return HTTPS, nil
	case HTTP, HTTPS:
		return scheme, nil
	default:
		return "", fmt.Errorf("must be http or https, not %q", scheme)
	}
}

var (
	// ErrDomainNotConfigured reports a tenant with no storefront domain.
	ErrDomainNotConfigured = errors.New("tenant domain is not configured")
	// ErrAdminDomainNotConfigured reports a tenant with neither an admin
	// domain nor a storefront domain to derive one from.
	ErrAdminDomainNotConfigured = errors.New("tenant admin domain is not configured")
	// ErrImageDomainNotConfigured reports a tenant with no image domain, whose
	// storefront images are served on its storefront domain.
	ErrImageDomainNotConfigured = errors.New("tenant image domain is not configured")
)

// Site is the origin of the tenant's storefront.
func (s Scheme) Site(tenant dbmodels.Tenant) (*url.URL, error) {
	host := normalizeHost(tenant.Domain)
	if host == "" {
		return nil, ErrDomainNotConfigured
	}
	return s.origin(host), nil
}

// AdminConsole is the origin of the tenant's admin console: its saved admin
// domain, or the `admin.` host under its storefront domain when none is saved.
func (s Scheme) AdminConsole(tenant dbmodels.Tenant) (*url.URL, error) {
	host := ""
	if tenant.AdminDomain.Valid {
		host = normalizeHost(tenant.AdminDomain.String)
	}
	if host == "" {
		if site := normalizeHost(tenant.Domain); site != "" {
			host = "admin." + site
		}
	}
	if host == "" {
		return nil, ErrAdminDomainNotConfigured
	}
	return s.origin(host), nil
}

// Images is the origin the tenant's storefront images are served on: its saved
// image domain. A tenant with none reports [ErrImageDomainNotConfigured], and
// its images are served on [Scheme.Site].
func (s Scheme) Images(tenant dbmodels.Tenant) (*url.URL, error) {
	host := ""
	if tenant.ImageDomain.Valid {
		host = normalizeHost(tenant.ImageDomain.String)
	}
	if host == "" {
		return nil, ErrImageDomainNotConfigured
	}
	return s.origin(host), nil
}

// normalizeHost drops a scheme or a trailing slash saved with a domain.
func normalizeHost(domain string) string {
	domain = strings.TrimSpace(domain)
	domain = strings.TrimPrefix(domain, "https://")
	domain = strings.TrimPrefix(domain, "http://")
	return strings.TrimSuffix(domain, "/")
}

func (s Scheme) origin(host string) *url.URL {
	if s == "" {
		s = HTTPS
	}
	return &url.URL{Scheme: string(s), Host: host}
}
