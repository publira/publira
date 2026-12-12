/// Whether [a] and [b] are on the same origin: the same scheme, host, and
/// port, with a port left out read as the scheme's default one.
///
/// A URL with no host is on no origin, so it shares one with nothing.
bool sameOrigin(Uri a, Uri b) =>
    a.host.isNotEmpty &&
    a.scheme.toLowerCase() == b.scheme.toLowerCase() &&
    a.host.toLowerCase() == b.host.toLowerCase() &&
    a.port == b.port;
