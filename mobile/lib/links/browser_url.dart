/// The URL [raw] names, or `null` when it is not one the app hands the system
/// browser: an absolute `https` URL, or an `http` one too with [allowHttp].
///
/// The API sends most of these as `https` alone, and a page the reader pays on
/// is never opened over anything else. [allowHttp] is for a link the console
/// lets a tenant enter with either scheme.
Uri? browserUrlOf(String raw, {bool allowHttp = false}) {
  final url = Uri.tryParse(raw.trim());
  if (url == null || url.host.isEmpty) {
    return null;
  }
  return url.isScheme('https') || (allowHttp && url.isScheme('http'))
      ? url
      : null;
}
