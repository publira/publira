/**
 * What the calls of Stripe's API share: the account a call is made under, the
 * form encoding of its body, the shape of an error, and the replay of a
 * request that repeats its idempotency key.
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, portFromEnv } from "@publira/emulator-shared/stand-in";

export const port = portFromEnv("PUBLIRA_E2E_STRIPE_PORT");

export const origin = `http://127.0.0.1:${port}`;

export const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(12).toString("hex")}`;

/** Now, in the Unix seconds Stripe dates its objects in. */
export const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/**
 * Stripe's error shape, which the client in publira server decodes. The code
 * is what the provider tells a refund already made from a refused one by.
 */
export const answerError = (
  response: ServerResponse,
  status: number,
  message: string,
  code = "",
  type = "invalid_request_error"
): void =>
  answerJSON(response, status, {
    error: code ? { code, message, type } : { message, type },
  });

export const secretKeyOf = (request: IncomingMessage): string =>
  (request.headers.authorization ?? "").replace(/^Bearer /u, "").trim();

/**
 * Whether `secretKey` is a live-mode key, which is what Stripe sets
 * `livemode` on a session, its payment, and its events from: a purchase the
 * server records from one is a sale, and one from a test key a test purchase.
 */
export const isLiveKey = (secretKey: string): boolean =>
  secretKey.startsWith("sk_live_");

/** The values of a form-encoded list such as `enabled_events[0]`. */
export const listOf = (form: URLSearchParams, name: string): string[] =>
  [...form.entries()].flatMap(([key, value]) =>
    key === `${name}[]` || key.startsWith(`${name}[`) ? [value] : []
  );

/** The entries of a form-encoded hash such as `metadata[tenant_id]`. */
export const hashOf = (
  form: URLSearchParams,
  name: string
): Record<string, string> =>
  Object.fromEntries(
    [...form.entries()].flatMap(([key, value]) => {
      const field = new RegExp(`^${name}\\[(?<field>[^\\]]+)\\]$`, "u").exec(
        key
      )?.groups?.field;

      return field ? [[field, value]] : [];
    })
  );

/** An object a create request answered, as Stripe's API names its kind. */
interface CreatedObject {
  object: string;
  /** The payment intent a refund was made from, or a checkout paid. */
  payment_intent?: string | null;
}

/**
 * What each secret key's idempotency key was first answered, which Stripe
 * answers again however the session has moved on since.
 */
export const idempotent = new Map<string, CreatedObject>();

/**
 * The key a request's `Idempotency-Key` is answered under, which is the secret
 * key's own: empty when the request carries none.
 */
export const replayKeyOf = (
  request: IncomingMessage,
  secretKey: string
): string => {
  const idempotencyKey = request.headers["idempotency-key"];

  return idempotencyKey === undefined || Array.isArray(idempotencyKey)
    ? ""
    : `${secretKey}\n${idempotencyKey}`;
};
