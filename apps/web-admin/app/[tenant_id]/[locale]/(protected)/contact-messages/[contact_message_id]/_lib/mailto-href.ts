/**
 * The `mailto:` URL that opens a draft to `address` and nothing else.
 *
 * The reply-to address is typed by a reader, and a local part may legally
 * hold `?`, `&`, `=`, `%`, or `#`, each of which a `mailto:` URL reads as
 * syntax (RFC 6068). Both halves are percent-encoded on their own so that the
 * whole address stays the recipient; the `@` between them is left as is,
 * because a mail client that does not decode `%40` would otherwise see an
 * address without a domain. The last `@` is the separator, since a quoted
 * local part may contain one of its own.
 */
export const mailtoHref = (address: string): string => {
  const at = address.lastIndexOf("@");

  if (at === -1) {
    return `mailto:${encodeURIComponent(address)}`;
  }

  const localPart = encodeURIComponent(address.slice(0, at));
  const domain = encodeURIComponent(address.slice(at + 1));

  return `mailto:${localPart}@${domain}`;
};
