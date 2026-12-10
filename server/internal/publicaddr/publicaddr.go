// Package publicaddr dials the hosts a tenant or a reader chooses — a webhook
// endpoint, an SMTP server, a Web Push endpoint — only at a public address or
// one the operator allowed. The processes that dial them run inside the
// operator's network, so a host that resolves to a private or loopback address
// would let them reach what the operator never exposed.
package publicaddr

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strings"
	"time"
	"unicode"
)

// ErrRestricted is a connection refused because its host resolves to an
// address that is neither public nor allowed.
var ErrRestricted = errors.New("the host resolves to a private, loopback, or otherwise restricted address")

// ParseAllowed reads addresses and CIDR ranges separated by commas or white
// space. A bare address is the range holding that address alone. A range of
// length zero is refused: allowing every address is switching the check off,
// which no list of hosts needs.
func ParseAllowed(raw string) ([]netip.Prefix, error) {
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || unicode.IsSpace(r)
	})
	allowed := make([]netip.Prefix, 0, len(fields))
	for _, field := range fields {
		var prefix netip.Prefix
		var err error
		if strings.Contains(field, "/") {
			prefix, err = netip.ParsePrefix(field)
		} else {
			var addr netip.Addr
			if addr, err = netip.ParseAddr(field); err == nil && addr.Zone() == "" {
				prefix = netip.PrefixFrom(addr, addr.BitLen())
			}
		}
		if err != nil || !prefix.IsValid() {
			return nil, fmt.Errorf("%q is not an address or a CIDR range", field)
		}
		if prefix.Addr().Is4In6() {
			if prefix.Bits() < 96 {
				return nil, fmt.Errorf("%q is an IPv4-mapped range shorter than /96", field)
			}
			prefix = netip.PrefixFrom(prefix.Addr().Unmap(), prefix.Bits()-96)
		}
		if prefix.Bits() == 0 {
			return nil, fmt.Errorf("%q allows every address", field)
		}
		allowed = append(allowed, prefix.Masked())
	}
	return allowed, nil
}

// Dial connects to address, a host and a port, at the addresses the host
// resolves to that are public or in allowed, and at no other: a host with
// none is [ErrRestricted]. Each address is dialled as the IP it was checked
// as, so a name that resolves elsewhere between a check and the dial cannot
// slip past it. The rest follows net.Dialer: its timeout and deadline bound
// the resolution and the connection together, the time is shared between the
// addresses, the other address family is raced after its fallback delay, and
// the error of a host whose permitted addresses all fail is theirs.
func Dial(ctx context.Context, dialer *net.Dialer, network, address string, allowed []netip.Prefix) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, fmt.Errorf("split the address: %w", err)
	}
	if deadline, ok := dialDeadline(dialer); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, deadline)
		defer cancel()
	}
	resolver := net.DefaultResolver
	if dialer.Resolver != nil {
		resolver = dialer.Resolver
	}
	resolved, err := resolver.LookupNetIP(ctx, lookupNetwork(network), host)
	if err != nil {
		return nil, fmt.Errorf("resolve the host: %w", err)
	}
	var primaries, fallbacks []netip.Addr
	for _, addr := range resolved {
		addr = addr.Unmap()
		if !Public(addr) && !inAllowed(addr, allowed) {
			continue
		}
		if len(primaries) == 0 || addr.Is4() == primaries[0].Is4() {
			primaries = append(primaries, addr)
		} else {
			fallbacks = append(fallbacks, addr)
		}
	}
	if len(primaries) == 0 {
		return nil, ErrRestricted
	}

	single := *dialer
	single.Timeout, single.Deadline = 0, time.Time{}
	if len(fallbacks) == 0 || dialer.FallbackDelay < 0 {
		return dialSerial(ctx, &single, network, port, append(primaries, fallbacks...))
	}
	delay := dialer.FallbackDelay
	if delay == 0 {
		delay = defaultFallbackDelay
	}
	return dialParallel(ctx, &single, network, port, primaries, fallbacks, delay)
}

// defaultFallbackDelay is net.Dialer's wait before it races the other address
// family, RFC 8305's recommended value.
const defaultFallbackDelay = 300 * time.Millisecond

// minimumAttempt is the least time net.Dialer gives one address while others
// wait, unless less than that is left in all.
const minimumAttempt = 2 * time.Second

// dialDeadline is the earlier of dialer's Deadline and its Timeout from now,
// the bound net.Dialer puts on a whole dial.
func dialDeadline(dialer *net.Dialer) (time.Time, bool) {
	deadline := dialer.Deadline
	if dialer.Timeout > 0 {
		if byTimeout := time.Now().Add(dialer.Timeout); deadline.IsZero() || byTimeout.Before(deadline) {
			deadline = byTimeout
		}
	}
	return deadline, !deadline.IsZero()
}

func lookupNetwork(network string) string {
	switch network {
	case "tcp4", "udp4":
		return "ip4"
	case "tcp6", "udp6":
		return "ip6"
	default:
		return "ip"
	}
}

// dialSerial tries addrs in order, giving each its share of the time left, and
// answers the first address's error when all of them fail.
func dialSerial(ctx context.Context, dialer *net.Dialer, network, port string, addrs []netip.Addr) (net.Conn, error) {
	var firstErr error
	for i, addr := range addrs {
		conn, err := dialOne(ctx, dialer, network, net.JoinHostPort(addr.String(), port), len(addrs)-i)
		if err == nil {
			return conn, nil
		}
		if firstErr == nil {
			firstErr = err
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil, firstErr
}

func dialOne(ctx context.Context, dialer *net.Dialer, network, address string, remaining int) (net.Conn, error) {
	if deadline, ok := ctx.Deadline(); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, partialDeadline(time.Now(), deadline, remaining))
		defer cancel()
	}
	return dialer.DialContext(ctx, network, address)
}

// partialDeadline is the deadline of one of remaining attempts sharing the
// time until deadline, as net.Dialer divides it.
func partialDeadline(now, deadline time.Time, remaining int) time.Time {
	left := deadline.Sub(now)
	if left <= 0 {
		return deadline
	}
	share := left / time.Duration(remaining)
	if share < minimumAttempt {
		share = min(left, minimumAttempt)
	}
	return now.Add(share)
}

// dialParallel races fallbacks against primaries once delay has passed, or as
// soon as the primaries have all failed, and answers the first connection.
// When both fail it answers the primaries' error, as net.Dialer does.
func dialParallel(ctx context.Context, dialer *net.Dialer, network, port string, primaries, fallbacks []netip.Addr, delay time.Duration) (net.Conn, error) {
	type result struct {
		conn    net.Conn
		err     error
		primary bool
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// A racer stops waiting to be heard only once dialParallel has returned,
	// never at ctx's end: the loop below counts on hearing from every racer
	// it started, and a racer that gave up at the deadline would leave it
	// waiting for good.
	results := make(chan result)
	returned := make(chan struct{})
	defer close(returned)
	race := func(primary bool, addrs []netip.Addr) {
		conn, err := dialSerial(ctx, dialer, network, port, addrs)
		select {
		case results <- result{conn: conn, err: err, primary: primary}:
		case <-returned:
			if conn != nil {
				_ = conn.Close()
			}
		}
	}

	go race(true, primaries)
	timer := time.NewTimer(delay)
	defer timer.Stop()
	var primaryErr, fallbackErr error
	pending, fallbackStarted := 1, false
	startFallback := func() {
		if !fallbackStarted {
			fallbackStarted = true
			pending++
			go race(false, fallbacks)
		}
	}
	for {
		select {
		case <-timer.C:
			startFallback()
		case r := <-results:
			pending--
			if r.err == nil {
				return r.conn, nil
			}
			if r.primary {
				primaryErr = r.err
				startFallback()
			} else {
				fallbackErr = r.err
			}
			if pending == 0 {
				if primaryErr != nil {
					return nil, primaryErr
				}
				return nil, fallbackErr
			}
		}
	}
}

func inAllowed(addr netip.Addr, allowed []netip.Prefix) bool {
	addr = addr.Unmap()
	return slices.ContainsFunc(allowed, func(prefix netip.Prefix) bool {
		return prefix.Contains(addr)
	})
}

// globalUnicast6 is the only IPv6 block IANA allocates for global unicast.
// Everything outside it is unspecified, loopback, link-local, unique local,
// multicast, reserved, or a prefix that carries an IPv4 address — the NAT64
// prefixes 64:ff9b::/96 (RFC 6052) and 64:ff9b:1::/48 (RFC 8215) among them,
// which a translator on the operator's network would deliver to whatever
// IPv4 address they embed.
var globalUnicast6 = netip.MustParsePrefix("2000::/3")

// restricted holds the ranges of the IANA IPv4 and IPv6 Special-Purpose
// Address Registries that are not globally reachable, the IPv4 multicast
// block, and the blocks inside globalUnicast6 that are not ordinary unicast.
// A block is refused whole even where the registry marks a few addresses in
// it reachable, since no webhook receiver, SMTP server, or push service sits
// at an anycast address of 192.0.0.0/24 or 2001::/23.
var restricted = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),       // "this network", RFC 791
	netip.MustParsePrefix("10.0.0.0/8"),      // private, RFC 1918
	netip.MustParsePrefix("100.64.0.0/10"),   // shared address space, RFC 6598
	netip.MustParsePrefix("127.0.0.0/8"),     // loopback, RFC 1122
	netip.MustParsePrefix("169.254.0.0/16"),  // link-local, RFC 3927
	netip.MustParsePrefix("172.16.0.0/12"),   // private, RFC 1918
	netip.MustParsePrefix("192.0.0.0/24"),    // IETF protocol assignments, RFC 6890
	netip.MustParsePrefix("192.0.2.0/24"),    // documentation, RFC 5737
	netip.MustParsePrefix("192.88.99.0/24"),  // 6to4 relay anycast, RFC 7526
	netip.MustParsePrefix("192.168.0.0/16"),  // private, RFC 1918
	netip.MustParsePrefix("198.18.0.0/15"),   // benchmarking, RFC 2544
	netip.MustParsePrefix("198.51.100.0/24"), // documentation, RFC 5737
	netip.MustParsePrefix("203.0.113.0/24"),  // documentation, RFC 5737
	netip.MustParsePrefix("224.0.0.0/4"),     // multicast, RFC 5771
	netip.MustParsePrefix("240.0.0.0/4"),     // reserved and broadcast, RFC 1112, RFC 919
	netip.MustParsePrefix("2001::/23"),       // IETF protocol assignments, Teredo among them, RFC 2928
	netip.MustParsePrefix("2001:db8::/32"),   // documentation, RFC 3849
	netip.MustParsePrefix("2002::/16"),       // 6to4, which embeds an IPv4 address, RFC 3056
	netip.MustParsePrefix("3fff::/20"),       // documentation, RFC 9637
}

// Public reports whether addr may be dialled without being allowed: an
// IPv4-mapped address is judged as the IPv4 address it maps, an IPv6 address
// must be in globalUnicast6, and neither may be in restricted.
func Public(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsValid() || (addr.Is6() && !globalUnicast6.Contains(addr)) {
		return false
	}
	return !slices.ContainsFunc(restricted, func(prefix netip.Prefix) bool {
		return prefix.Contains(addr)
	})
}
