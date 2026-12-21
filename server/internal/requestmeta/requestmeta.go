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

// HostCandidatesFromRequest returns the hosts the request names, port included,
// since a port saved on a tenant's host is part of which tenant it is.
//
// The host is the one [clientip.Resolver.Middleware] determined, which takes
// a forwarded host only from a trusted proxy. A request that did not pass
// through it names the host in Host alone.
//
// A fully qualified name such as `shop.example.` names the same host as
// `shop.example`, which is the form a tenant's host is stored in, so a host
// with a trailing dot is followed by the same host without it. The host as
// the request spelled it comes first: a row stored before hosts were
// normalized can still hold the dotted form, and that row is the one the
// request was sent to.
func HostCandidatesFromRequest(r *http.Request) []string {
	host, ok := clientip.HostFromContext(r.Context())
	if !ok {
		host = r.Host
	}
	host = strings.ToLower(strings.TrimSpace(host))
	if host == "" {
		return nil
	}
	name, port := host, ""
	// The colon of a bracketed IPv6 address is not a port's.
	if i := strings.LastIndexByte(host, ':'); i >= 0 && !strings.Contains(host[i:], "]") {
		name, port = host[:i], host[i:]
	}
	if undotted := strings.TrimSuffix(name, "."); undotted != name && undotted != "" {
		return []string{host, undotted + port}
	}
	return []string{host}
}
