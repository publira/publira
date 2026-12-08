// Package clientip determines the address of the client a request came from,
// once per request, so that the access token log, the audit log, and every
// per-client limit count the same caller. The logs keep the address whole;
// the limits count an IPv6 client by the /64 it sends from.
//
// The forwarded headers are believed only as far as the hops that wrote them
// are trusted. The proxies in front of the server are the operator's, and a
// proxy that appends to X-Forwarded-For or Forwarded rather than replacing it
// keeps whatever the caller sent in front of the address it adds, so the
// first address in either header is the caller's choice. The address is found
// the way Rails' request.remote_ip finds it instead: the chain the header
// names, followed by the peer, is walked from the right past every trusted
// proxy, and the first address that is not one is the client.
//
// The host the request was sent to is read under the same trust: the edge
// names it in Forwarded's host= or in X-Forwarded-Host when it rewrites Host,
// and only a trusted peer's word for it is taken.
package clientip

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strconv"
	"strings"
)

// Env names the variable that replaces [DefaultTrustedProxies].
const Env = "PUBLIRA_TRUSTED_PROXIES"

// ForwardedEnv names the variable that turns the Forwarded header off, for an
// install whose proxies pass on a Forwarded header the caller sent. It turns
// off the host= that header carries as well as its for=.
const ForwardedEnv = "PUBLIRA_FORWARDED_HEADER_ENABLED"

// DefaultTrustedProxies are the ranges Rails trusts when
// config.action_dispatch.trusted_proxies is not set: loopback, private, and
// link-local. They cover the reverse proxy and the web apps of an install
// that keeps them on a private network, and no address on the internet.
var DefaultTrustedProxies = []netip.Prefix{
	netip.MustParsePrefix("127.0.0.0/8"),
	netip.MustParsePrefix("::1/128"),
	netip.MustParsePrefix("fc00::/7"),
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("172.16.0.0/12"),
	netip.MustParsePrefix("192.168.0.0/16"),
	netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("fe80::/10"),
}

// Config is what a [Resolver] believes.
type Config struct {
	// TrustedProxies are the addresses and ranges whose forwarded entries are
	// believed, and no others.
	TrustedProxies []netip.Prefix
	// IgnoreForwarded reads the chain from X-Forwarded-For alone, and the host
	// from X-Forwarded-Host and Host alone, for proxies that write the
	// X-Forwarded-* headers and pass on a Forwarded header the caller sent.
	IgnoreForwarded bool
}

// Resolver determines the client address of a request from the proxies it
// trusts.
type Resolver struct {
	config Config
}

// New returns a Resolver that believes what config says.
func New(config Config) *Resolver {
	return &Resolver{config: config}
}

// FromEnv returns a Resolver trusting the proxies [Env] lists, or
// [DefaultTrustedProxies] when it is unset or empty, and reading Forwarded
// unless [ForwardedEnv] is false. A value it cannot read is an error, so a
// typo stops the process rather than trusting less, or more, than the
// operator wrote.
func FromEnv() (*Resolver, error) {
	config := Config{TrustedProxies: DefaultTrustedProxies}
	if raw := strings.TrimSpace(os.Getenv(Env)); raw != "" {
		trusted, err := ParseTrustedProxies(raw)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", Env, err)
		}
		config.TrustedProxies = trusted
	}
	if raw := strings.TrimSpace(os.Getenv(ForwardedEnv)); raw != "" {
		enabled, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("%s: %q is not a boolean", ForwardedEnv, raw)
		}
		config.IgnoreForwarded = !enabled
	}
	return New(config), nil
}

// ParseTrustedProxies reads addresses and CIDR ranges separated by commas or
// white space. A bare address is the range holding that address alone.
//
// An IPv4-mapped IPv6 address or range is read as the IPv4 one it maps, since
// the hops it is matched against are unmapped first and would never fall in
// it. A range of length zero is refused: trusting every address makes the
// furthest address in the chain the client, which is the one the caller wrote.
func ParseTrustedProxies(raw string) ([]netip.Prefix, error) {
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ' ' || r == '\t' || r == '\n' || r == '\r'
	})
	trusted := make([]netip.Prefix, 0, len(fields))
	for _, field := range fields {
		var prefix netip.Prefix
		if strings.Contains(field, "/") {
			parsed, err := netip.ParsePrefix(field)
			if err != nil {
				return nil, fmt.Errorf("%q is not an address or a CIDR range", field)
			}
			prefix = parsed
		} else {
			addr, err := netip.ParseAddr(field)
			if err != nil || addr.Zone() != "" {
				return nil, fmt.Errorf("%q is not an address or a CIDR range", field)
			}
			prefix = netip.PrefixFrom(addr, addr.BitLen())
		}
		if prefix.Addr().Is4In6() {
			if prefix.Bits() < 96 {
				return nil, fmt.Errorf("%q is an IPv4-mapped range shorter than /96", field)
			}
			prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
		}
		if prefix.Bits() == 0 {
			return nil, fmt.Errorf("%q trusts every address", field)
		}
		trusted = append(trusted, prefix.Masked())
	}
	return trusted, nil
}

// Resolve returns the client address of a request carrying header that
// arrived from remoteAddr, the peer's host and port.
//
// The chain comes from the for= parameters of Forwarded when the request
// carries any, and from X-Forwarded-For otherwise, which is the order Rack
// reads them in by default. [Config.IgnoreForwarded] drops the first: a proxy
// that writes only X-Forwarded-For and passes on a Forwarded header the caller
// sent would otherwise let any caller name their own address.
//
// Entries that are not an address, such as Forwarded's "unknown" and its
// obfuscated identifiers, are skipped, as Rails skips them. When every address
// in the chain is trusted, the one furthest from the server is the client.
func (r *Resolver) Resolve(header http.Header, remoteAddr string) string {
	client, _ := r.resolve(header, remoteAddr)
	return client
}

// resolve is [Resolver.Resolve], and also reports whether every address the
// chain names, the peer included, is a trusted proxy.
func (r *Resolver) resolve(header http.Header, remoteAddr string) (string, bool) {
	host := remoteAddr
	if h, _, err := net.SplitHostPort(remoteAddr); err == nil {
		host = h
	}
	peer, ok := parseNode(host)
	if !ok {
		// A peer that is not an address cannot be a trusted proxy, so what it
		// forwarded is not believed either.
		return host, false
	}

	var chain []netip.Addr
	found := false
	if !r.config.IgnoreForwarded {
		chain, found = forwardedChain(header.Values("Forwarded"))
	}
	if !found {
		chain = forwardedForChain(header.Values("X-Forwarded-For"))
	}
	chain = append(chain, peer)

	for i := len(chain) - 1; i >= 0; i-- {
		if !r.trusts(chain[i]) {
			return chain[i].String(), false
		}
	}
	return chain[0].String(), true
}

// Host returns the host a request was sent to, port included, as the browser
// named it.
//
// That is the rightmost host= of Forwarded unless [Config.IgnoreForwarded] is
// set, then the rightmost value of X-Forwarded-Host, and then Host. The
// rightmost value is the one the nearest hop wrote: a proxy that appends
// rather than replaces keeps whatever the caller sent to its left. Either
// header is read only from a trusted peer, since from anyone else it is
// whatever the caller wrote. A trusted proxy that passes on a caller's header
// untouched is beyond what this can tell, which is why the edge sets them.
//
// The web apps read the host in the same order, so that a request is served
// as the same tenant by every process it reaches.
func (r *Resolver) Host(req *http.Request) string {
	if r.trustsPeer(req.RemoteAddr) {
		if !r.config.IgnoreForwarded {
			if host, ok := forwardedHost(req.Header.Values("Forwarded")); ok {
				return host
			}
		}
		if host, ok := lastValue(req.Header.Values("X-Forwarded-Host")); ok {
			return host
		}
	}
	return strings.TrimSpace(req.Host)
}

// trustsPeer reports whether remoteAddr, the peer's host and port, belongs to
// a trusted proxy.
func (r *Resolver) trustsPeer(remoteAddr string) bool {
	host := remoteAddr
	if h, _, err := net.SplitHostPort(remoteAddr); err == nil {
		host = h
	}
	peer, ok := parseNode(host)
	return ok && r.trusts(peer)
}

func (r *Resolver) trusts(addr netip.Addr) bool {
	for _, prefix := range r.config.TrustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// Middleware stores the client address and the host of every request in its
// context, for [FromContext], [InternalFromContext], and [HostFromContext] to
// read.
func (r *Resolver) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		client, internal := r.resolve(req.Header, req.RemoteAddr)
		ctx := NewContext(req.Context(), client)
		ctx = context.WithValue(ctx, internalContextKey{}, internal)
		ctx = context.WithValue(ctx, hostContextKey{}, r.Host(req))
		next.ServeHTTP(w, req.WithContext(ctx))
	})
}

type contextKey struct{}

type hostContextKey struct{}

type internalContextKey struct{}

// InternalFromContext reports whether every address the request ctx belongs
// to passed through, the client's included, is a trusted proxy: no client
// outside the install sent it, and it is one of the install's own processes,
// such as a web app calling as itself for every reader at once. It is false
// for a context that did not pass through [Resolver.Middleware].
func InternalFromContext(ctx context.Context) bool {
	internal, _ := ctx.Value(internalContextKey{}).(bool)
	return internal
}

// HostFromContext returns the host [Resolver.Middleware] determined for the
// request ctx belongs to, and false for a context that did not pass through
// it.
func HostFromContext(ctx context.Context) (string, bool) {
	host, ok := ctx.Value(hostContextKey{}).(string)
	return host, ok
}

// NewContext returns a copy of ctx carrying ip as the client address.
func NewContext(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, contextKey{}, ip)
}

// FromContext returns the client address [Resolver.Middleware] determined for
// the request ctx belongs to, or an empty string for a context that did not
// pass through it.
func FromContext(ctx context.Context) string {
	ip, _ := ctx.Value(contextKey{}).(string)
	return ip
}

// rateKeyPrefixBits is the length of the IPv6 prefix [RateKeyFromContext]
// counts as one client. An IPv6 client is handed at least a /64 and can send
// from any address in it, so a key per address would give it 2^64 allowances.
const rateKeyPrefixBits = 64

// RateKeyFromContext returns what every per-client limit counts the request
// ctx belongs to under: the address [FromContext] returns when it is IPv4, and
// the /64 holding it, written as a prefix, when it is IPv6. The audit and
// access logs keep the whole address from [FromContext]; this is for limits
// alone.
func RateKeyFromContext(ctx context.Context) string {
	return rateKey(FromContext(ctx))
}

// rateKey is [RateKeyFromContext] for one client address. A value that is not
// an address, such as a peer that is not on IP, is its own key.
func rateKey(client string) string {
	addr, err := netip.ParseAddr(client)
	if err != nil {
		return client
	}
	addr = addr.WithZone("").Unmap()
	if addr.Is4() {
		return addr.String()
	}
	return netip.PrefixFrom(addr, rateKeyPrefixBits).Masked().String()
}

// forwardedForChain reads every X-Forwarded-For line in order, as one list.
func forwardedForChain(values []string) []netip.Addr {
	var chain []netip.Addr
	for _, value := range values {
		for entry := range strings.SplitSeq(value, ",") {
			if addr, ok := parseNode(entry); ok {
				chain = append(chain, addr)
			}
		}
	}
	return chain
}

// forwardedChain reads the for= parameter of every element of the Forwarded
// lines in order (RFC 7239), and reports whether there was any.
func forwardedChain(values []string) (chain []netip.Addr, found bool) {
	for _, value := range values {
		for _, element := range splitUnquoted(value, ',') {
			for _, pair := range splitUnquoted(element, ';') {
				name, node, ok := strings.Cut(pair, "=")
				if !ok || !strings.EqualFold(strings.TrimSpace(name), "for") {
					continue
				}
				found = true
				if addr, ok := parseNode(node); ok {
					chain = append(chain, addr)
				}
			}
		}
	}
	return chain, found
}

// forwardedHost reads the rightmost host= of the Forwarded lines (RFC 7239),
// across every element as [forwardedChain] reads for=, and reports whether
// there was any.
func forwardedHost(values []string) (host string, found bool) {
	for _, value := range values {
		for _, element := range splitUnquoted(value, ',') {
			for _, pair := range splitUnquoted(element, ';') {
				name, node, ok := strings.Cut(pair, "=")
				if !ok || !strings.EqualFold(strings.TrimSpace(name), "host") {
					continue
				}
				if node := unquote(node); node != "" {
					host, found = node, true
				}
			}
		}
	}
	return host, found
}

// lastValue returns the rightmost non-empty entry of a comma-separated header
// that may arrive on several lines.
func lastValue(values []string) (string, bool) {
	for i := len(values) - 1; i >= 0; i-- {
		entries := strings.Split(values[i], ",")
		for j := len(entries) - 1; j >= 0; j-- {
			if entry := strings.TrimSpace(entries[j]); entry != "" {
				return entry, true
			}
		}
	}
	return "", false
}

// splitUnquoted splits s at every sep outside a quoted string.
func splitUnquoted(s string, sep byte) []string {
	var parts []string
	quoted, escaped, start := false, false, 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; {
		case escaped:
			escaped = false
		case quoted && c == '\\':
			escaped = true
		case c == '"':
			quoted = !quoted
		case !quoted && c == sep:
			parts = append(parts, s[start:i])
			start = i + 1
		}
	}
	return append(parts, s[start:])
}

// parseNode reads one hop of a chain: an address, optionally quoted, with an
// optional port, and an IPv6 address in brackets when it carries one.
func parseNode(raw string) (netip.Addr, bool) {
	node := unquote(raw)
	var (
		addr netip.Addr
		err  error
	)
	if addrPort, portErr := netip.ParseAddrPort(node); portErr == nil {
		addr = addrPort.Addr()
	} else if inner, ok := strings.CutPrefix(node, "["); ok && strings.HasSuffix(inner, "]") {
		addr, err = netip.ParseAddr(strings.TrimSuffix(inner, "]"))
	} else {
		addr, err = netip.ParseAddr(node)
	}
	if err != nil {
		return netip.Addr{}, false
	}
	return addr.WithZone("").Unmap(), true
}

// unquote trims a Forwarded value and strips the quotes and escapes of a
// quoted string.
func unquote(raw string) string {
	value := strings.TrimSpace(raw)
	if len(value) >= 2 && value[0] == '"' && value[len(value)-1] == '"' {
		value = strings.ReplaceAll(value[1:len(value)-1], `\`, "")
	}
	return value
}
