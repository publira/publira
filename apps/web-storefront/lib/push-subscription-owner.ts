import { createHash } from "node:crypto";

/**
 * What the browser records about the reader its push subscription was
 * registered for: a digest of the tenant and the account's public ID, not the
 * ID itself.
 *
 * The record sits in `localStorage` on a browser more than one reader may sign
 * in on, and it only ever has to be compared with the reader signed in now, so
 * it is kept to what that comparison needs. The next reader can tell that the
 * record is not theirs and nothing about whose it is.
 */
export const pushSubscriptionOwnerKey = (
  tenantId: string,
  publicId: string
): string =>
  createHash("sha256").update(`${tenantId}\n${publicId}`).digest("base64url");
