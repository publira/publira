/**
 * What the calls of Stripe's API share: the account a call is made under, the
 * form encoding of its body, the shape of an error, and the replay of a
 * request that repeats its idempotency key.
 */
import { randomBytes } from "node:crypto";

import type { Context, HonoRequest } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { State } from "./state.ts";

export interface StripeEnv {
  Variables: {
    /** The secret key a call is made under, which {@link underSecretKey} sets. */
    secretKey: string;
    state: State;
  };
}

export const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(12).toString("hex")}`;

/** Now, in the Unix seconds Stripe dates its objects in. */
export const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/**
 * Stripe's error shape, which the client in publira server decodes. The code
 * is what the provider tells a refund already made from a refused one by.
 */
export const answerError = <AppEnv extends StripeEnv>(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  message: string,
  code = "",
  type = "invalid_request_error"
) =>
  c.json({ error: code ? { code, message, type } : { message, type } }, status);

/** Take the secret key a call is made under, and refuse a call without one. */
export const underSecretKey = createMiddleware<StripeEnv>(async (c, next) => {
  const secretKey = (c.req.header("authorization") ?? "")
    .replace(/^Bearer /u, "")
    .trim();

  if (!secretKey) {
    return answerError(c, 401, "You did not provide an API key.");
  }

  c.set("secretKey", secretKey);

  return await next();
});

/** The form-encoded body every call under `/v1/` carries. */
export const formOf = async (request: HonoRequest): Promise<URLSearchParams> =>
  new URLSearchParams(await request.text());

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
export interface CreatedObject {
  object: string;
  /** The payment intent a refund was made from, or a checkout paid. */
  payment_intent?: string | null;
}

/**
 * The key a request's `Idempotency-Key` is answered under, which is the secret
 * key's own: empty when the request carries none.
 */
export const replayKeyOf = (
  request: HonoRequest,
  secretKey: string
): string => {
  const idempotencyKey = request.header("idempotency-key");

  return idempotencyKey === undefined ? "" : `${secretKey}\n${idempotencyKey}`;
};
