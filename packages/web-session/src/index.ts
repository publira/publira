import type { HostCookieAttributes } from "@publira/cookie-name";
import { hostCookieAttributes } from "@publira/cookie-name";
import { readSecretEnv } from "@publira/secret-env";
import { base64url, CompactEncrypt, compactDecrypt } from "jose";

export interface WebSessionPayload {
  accessToken: string;
  expiresAt: string;
  /** The tenant the session was issued on; absent in `web-platform`. */
  tenantId?: string;
}

/** A value `JSON.parse` can return. */
export type JsonValue =
  | boolean
  | number
  | string
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// A256GCM takes a 32-byte key, and the secret it is derived from is held to
// the same floor so the derived key never carries less entropy than it needs.
const AES_GCM_KEY_BYTES = 32;

/**
 * What a sealed value is for, and which app it is for. Each purpose has a key
 * of its own, so a value sealed for one cookie does not open as another,
 * neither within one app nor across apps that an install gives the same
 * `PUBLIRA_AUTH_SECRET`.
 */
export type SealPurpose =
  | "admin-mfa-challenge"
  | "admin-pending-link"
  | "admin-session"
  | "admin-sign-in-request"
  | "platform-mfa-challenge"
  | "platform-pending-link"
  | "platform-session"
  | "platform-sign-in-request"
  | "storefront-mfa-challenge"
  | "storefront-pending-passkey-registration"
  | "storefront-pending-sign-up"
  | "storefront-session"
  | "storefront-sign-in-request";

/**
 * Which app's session a cookie holds, and for a tenant's app, which tenant it
 * was issued on.
 *
 * A session cookie opens only for the audience it was sealed for. The tenant
 * is the one the request's host resolves to, never one the client names, so a
 * session issued on one tenant's host is no session on another's.
 */
export type SessionAudience =
  | { purpose: "admin-session" | "storefront-session"; tenantId: string }
  | { purpose: "platform-session" };

/** What a derived key is for: one per sealed value, and the rejection proof. */
type KeyPurpose = SealPurpose | "session-rejection";

// Synchronous, so an unusable secret throws at the call rather than as a
// rejected promise a caller could fold into "no payload".
const usableSecretBytes = (secret: string): Uint8Array<ArrayBuffer> => {
  const raw = textEncoder.encode(secret);

  if (raw.length < AES_GCM_KEY_BYTES) {
    throw new Error(
      `PUBLIRA_AUTH_SECRET must be at least ${AES_GCM_KEY_BYTES} bytes`
    );
  }

  return raw;
};

/**
 * The 32-byte key for one purpose, derived with HKDF-SHA-256 from every byte
 * of the secret, so changing any part of the secret changes every key.
 */
const deriveKey = async (
  secretBytes: Uint8Array<ArrayBuffer>,
  purpose: KeyPurpose
): Promise<Uint8Array<ArrayBuffer>> => {
  const material = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    "HKDF",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      hash: "SHA-256",
      info: textEncoder.encode(`publira web-session ${purpose}`),
      name: "HKDF",
      salt: new Uint8Array(0),
    },
    material,
    AES_GCM_KEY_BYTES * 8
  );

  return new Uint8Array(bits);
};

/**
 * Seal an arbitrary JSON payload with the deployment's session key.
 *
 * The session cookie is not the only thing a console hands back to itself
 * through the browser: web-admin also carries the half-finished login an MFA
 * challenge stands for. Both want the same "the browser may hold it but
 * neither read nor forge it" property, so the sealing lives here once and
 * each cookie owns the payload shape it needs and names its purpose.
 */
export const encryptPayload = <TPayload>(
  payload: TPayload,
  secret: string,
  purpose: SealPurpose
): Promise<string> => {
  const secretBytes = usableSecretBytes(secret);

  return deriveKey(secretBytes, purpose).then((key) =>
    new CompactEncrypt(textEncoder.encode(JSON.stringify(payload)))
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
      .encrypt(key)
  );
};

/**
 * Open a payload sealed by {@link encryptPayload} for the same purpose, or
 * `null` when the value is not one this deployment sealed for it.
 *
 * The result is any JSON value on purpose: a cookie is untrusted input even
 * once it decrypts, so the caller validates the shape it expects.
 */
export const decryptPayload = async (
  token: string,
  secret: string,
  purpose: SealPurpose
): Promise<JsonValue> => {
  // Outside the try: an unusable key is a misconfigured deployment, and
  // reporting it as "no session" would send every visitor to the login screen.
  const key = await deriveKey(usableSecretBytes(secret), purpose);

  try {
    const { plaintext } = await compactDecrypt(token, key);
    const payload: JsonValue = JSON.parse(textDecoder.decode(plaintext));

    return payload;
  } catch {
    return null;
  }
};

const audienceTenantId = (audience: SessionAudience): string | undefined =>
  "tenantId" in audience ? audience.tenantId : undefined;

/** Seal the session the API issued for `audience`. */
export const encryptSessionPayload = (
  session: Pick<WebSessionPayload, "accessToken" | "expiresAt">,
  secret: string,
  audience: SessionAudience
): Promise<string> => {
  const payload: WebSessionPayload = {
    accessToken: session.accessToken,
    expiresAt: session.expiresAt,
  };

  const tenantId = audienceTenantId(audience);

  if (tenantId !== undefined) {
    payload.tenantId = tenantId;
  }

  return encryptPayload(payload, secret, audience.purpose);
};

const isWebSessionPayload = (
  payload: JsonValue
): payload is WebSessionPayload & { [key: string]: JsonValue } =>
  payload !== null &&
  typeof payload === "object" &&
  !Array.isArray(payload) &&
  typeof payload.accessToken === "string" &&
  payload.accessToken !== "" &&
  typeof payload.expiresAt === "string" &&
  payload.expiresAt !== "" &&
  (payload.tenantId === undefined || typeof payload.tenantId === "string");

/**
 * Open a session cookie sealed for `audience`, or `null` when it is not one:
 * unreadable, not a session, sealed for another app, or issued on a tenant
 * other than `audience.tenantId`.
 */
export const decryptSessionPayload = async (
  token: string,
  secret: string,
  audience: SessionAudience
): Promise<WebSessionPayload | null> => {
  const payload = await decryptPayload(token, secret, audience.purpose);

  if (!isWebSessionPayload(payload)) {
    return null;
  }

  const tenantId = audienceTenantId(audience);

  // An empty tenant is one the host did not resolve, which no session matches.
  if (tenantId === "" || payload.tenantId !== tenantId) {
    return null;
  }

  return payload;
};

const sessionRejectionKey = async (
  secretBytes: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    "raw",
    await deriveKey(secretBytes, "session-rejection"),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign", "verify"]
  );

/**
 * Proof that the API rejected the session the cookie value `cookieValue`
 * carries: an HMAC-SHA-256 of that value under a key of its own.
 *
 * A page that finds its session rejected cannot delete the cookie while it
 * renders, so it sends the browser to the login page and the proxy deletes the
 * cookie there. The proof is what the proxy deletes on. It takes the secret and
 * the cookie, which only the server and the browser hold, so a link from
 * anywhere else cannot end a session that still stands, and it stops matching
 * once a new sign-in replaces the cookie.
 */
export const proveSessionRejection = async (
  cookieValue: string,
  secret: string
): Promise<string> => {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await sessionRejectionKey(usableSecretBytes(secret)),
    textEncoder.encode(cookieValue)
  );

  return base64url.encode(new Uint8Array(mac));
};

/**
 * Whether `proof` is the {@link proveSessionRejection} of `cookieValue`. An
 * empty cookie value, or a proof that is not base64url, never matches.
 */
export const verifySessionRejection = async (
  proof: string,
  cookieValue: string,
  secret: string
): Promise<boolean> => {
  // Before anything else, as in `decryptPayload`: an unusable secret is a
  // misconfigured deployment, not a proof that does not match.
  const secretBytes = usableSecretBytes(secret);

  if (!(proof && cookieValue)) {
    return false;
  }

  let mac: Uint8Array<ArrayBuffer>;

  try {
    mac = new Uint8Array(base64url.decode(proof));
  } catch {
    return false;
  }

  return crypto.subtle.verify(
    "HMAC",
    await sessionRejectionKey(secretBytes),
    mac,
    textEncoder.encode(cookieValue)
  );
};

/**
 * Whether `expiresAt`, an RFC 3339 instant, has been reached. A value that is
 * not one counts as expired, a date-time without an offset included: it would
 * end the session at a different moment in each host's time zone.
 */
export const isSessionExpired = (
  expiresAt: string,
  now: Temporal.Instant = Temporal.Now.instant()
): boolean => {
  try {
    return Temporal.Instant.compare(Temporal.Instant.from(expiresAt), now) <= 0;
  } catch {
    return true;
  }
};

/**
 * The key every app's session cookie is sealed with: `PUBLIRA_AUTH_SECRET`, or
 * the file `PUBLIRA_AUTH_SECRET_FILE` names.
 *
 * There is deliberately no fallback: a built-in value would be published in
 * this repository, and it keys a JWE whose payload carries the API access
 * token. Anyone holding it could forge a session cookie or read one. So the
 * variable is required, and a value shorter than the A256GCM key derived from
 * it is rejected rather than quietly stretched — a secret that was set but
 * does not take effect is the failure mode that is hardest to notice.
 */
export const resolveAuthSecret = (): string => {
  const secret = readSecretEnv("PUBLIRA_AUTH_SECRET");

  if (textEncoder.encode(secret).length < AES_GCM_KEY_BYTES) {
    throw new Error(
      `PUBLIRA_AUTH_SECRET is required and must be at least ${AES_GCM_KEY_BYTES} bytes`
    );
  }

  return secret;
};

export const buildBearerHeaders = (accessToken: string) => ({
  headers: { Authorization: `Bearer ${accessToken}` },
});

/**
 * Whether a session cookie's `value` decrypts for `audience` and has not
 * reached its local expiry: the checks an app makes before it hands the token
 * to an RPC, so its proxy never admits a request the page behind it rejects.
 */
export const hasActiveSessionCookie = async (
  value: string | null | undefined,
  audience: SessionAudience
): Promise<boolean> => {
  const raw = value?.trim();

  if (!raw) {
    return false;
  }

  const payload = await decryptSessionPayload(
    raw,
    resolveAuthSecret(),
    audience
  );

  return payload !== null && !isSessionExpired(payload.expiresAt);
};

/**
 * An expiry as the `Date` the Next.js cookie API takes, which accepts nothing
 * else. Every value upstream of it is a `Temporal.Instant`.
 */
export const toCookieExpires = (expiresAt: Temporal.Instant): Date =>
  new Date(expiresAt.epochMilliseconds);

/** The attributes {@link sessionCookieOptions} writes a session cookie with. */
interface SessionCookieOptions extends HostCookieAttributes {
  expires: Date;
  httpOnly: true;
  sameSite: "lax";
}

/**
 * The attributes of a session cookie, which is named with `hostCookieName`
 * from `@publira/cookie-name`.
 */
export const sessionCookieOptions = (
  expiresAt: Date
): SessionCookieOptions => ({
  ...hostCookieAttributes(),
  expires: expiresAt,
  httpOnly: true,
  sameSite: "lax",
});

/**
 * The login device token the API issues on every sign-in whose password was
 * right. A later password sign-in that presents it counts against an allowance
 * of this browser's own, so strangers failing against the same address cannot
 * lock its owner out of a browser they have signed in from before.
 */
export interface LoginDevice {
  expiresAt: Temporal.Instant;
  token: string;
}

/**
 * The device a `Login` response carries, or `null` when there is none to keep:
 * a server that issues none, an empty token, or an expiry that is not an
 * instant.
 */
export const toLoginDevice = (
  device: { expiresAt: string; token: string } | undefined
): LoginDevice | null => {
  const token = device?.token.trim() ?? "";
  const expiresAt = device?.expiresAt.trim() ?? "";

  if (!(token && expiresAt)) {
    return null;
  }

  try {
    return { expiresAt: Temporal.Instant.from(expiresAt), token };
  } catch {
    return null;
  }
};

/** What {@link loginDeviceCookie} hands to `cookies().set()`. */
interface LoginDeviceCookie extends SessionCookieOptions {
  name: string;
  value: string;
}

/**
 * The cookie a browser keeps its login device token in, with the session
 * cookie's attributes and the device's own expiry.
 *
 * The token goes in as the API issued it: the API verifies it and treats one
 * it cannot as absent, so there is nothing to seal. It is a cookie of its own
 * because it has to outlive the session — signing out, and a session that
 * expires, leave it in place.
 */
export const loginDeviceCookie = (
  name: string,
  device: LoginDevice
): LoginDeviceCookie => ({
  ...sessionCookieOptions(toCookieExpires(device.expiresAt)),
  name,
  value: device.token,
});
