package requestmeta

import (
	"net/http"
	"strings"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
)

// AccessTokenFromRequest extracts a Bearer access token from the request.
func AccessTokenFromRequest(r *http.Request) (string, bool) {
	if r == nil {
		return "", false
	}
	return auth.BearerToken(r.Header.Get("Authorization"))
}

// HostFromRequest returns the host the request names in the form a tenant's host
// is stored in: in lower case and without the trailing dot of a fully qualified
// name, since `shop.example.` names the same host as `shop.example`. The port is
// kept, since a port saved on a tenant's host is part of which tenant it is. It
// is empty when the request names no host.
//
// The host is the one [clientip.Resolver.Middleware] determined, which takes
// a forwarded host only from a trusted proxy. A request that did not pass
// through it names the host in Host alone.
func HostFromRequest(r *http.Request) string {
	host, ok := clientip.HostFromContext(r.Context())
	if !ok {
		host = r.Host
	}
	host = strings.ToLower(strings.TrimSpace(host))
	name, port := host, ""
	// The colon of a bracketed IPv6 address is not a port's.
	if i := strings.LastIndexByte(host, ':'); i >= 0 && !strings.Contains(host[i:], "]") {
		name, port = host[:i], host[i:]
	}
	if undotted := strings.TrimSuffix(name, "."); undotted != "" {
		return undotted + port
	}
	return host
}
