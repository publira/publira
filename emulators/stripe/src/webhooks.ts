/**
 * Webhook endpoints, and the signed events delivered to them.
 *
 * As on Stripe, an event is rendered in the API version of the endpoint it is
 * delivered to, which the endpoint keeps from its registration, and never in
 * the `Stripe-Version` of the request that caused it: the version the server's
 * client sends is not the one its notifications arrive in. An endpoint
 * registered without `api_version` is on {@link DEFAULT_ENDPOINT_API_VERSION}.
 */
import { createHmac } from "node:crypto";

import { post } from "@publira/emulator-shared/stand-in";
import type { Delivery } from "@publira/emulator-shared/stand-in";
import { Hono } from "hono";

import {
  answerError,
  formOf,
  isLiveKey,
  listOf,
  nowSeconds,
  randomId,
} from "./api.ts";
import type { StripeEnv } from "./api.ts";
import type { State } from "./state.ts";

/**
 * The API version an endpoint registered without `api_version` renders its
 * events in. Stripe gives such an endpoint the account's default version, and
 * an account keeps the default it was opened on until its owner upgrades it,
 * so the stand-in's is a fixed one from an earlier release train than the one
 * stripe-go pins: what an account opened before the SDK moved sends.
 */
const DEFAULT_ENDPOINT_API_VERSION = "2025-03-31.basil";

export interface WebhookEndpoint {
  /** The API version every event delivered to it is rendered in. */
  apiVersion: string;
  enabledEvents: string[];
  id: string;
  secret: string;
  url: string;
}

export const webhookRoutes = new Hono<StripeEnv>().post(
  "/v1/webhook_endpoints",
  async (c) => {
    const {
      secretKey,
      state: { endpoints },
    } = c.var;

    const form = await formOf(c.req);
    const url = form.get("url") ?? "";

    if (!URL.canParse(url)) {
      return answerError(c, 400, "Invalid URL: url must be an absolute URL.");
    }

    const endpoint: WebhookEndpoint = {
      apiVersion: form.get("api_version") || DEFAULT_ENDPOINT_API_VERSION,
      enabledEvents: listOf(form, "enabled_events"),
      id: randomId("we_test_"),
      secret: randomId("whsec_"),
      url,
    };

    // A suite that starts over registers its URL again under a secret key it
    // stored again, so the newer endpoint replaces the one it left behind
    // rather than delivering a second time with a secret nobody holds.
    endpoints.set(secretKey, [
      ...(endpoints.get(secretKey) ?? []).filter((other) => other.url !== url),
      endpoint,
    ]);

    return c.json({
      api_version: endpoint.apiVersion,
      enabled_events: endpoint.enabledEvents,
      id: endpoint.id,
      livemode: false,
      object: "webhook_endpoint",
      secret: endpoint.secret,
      status: "enabled",
      url: endpoint.url,
    });
  }
);

/** What Stripe puts in `Stripe-Signature`: a timestamp and its HMAC. */
const signature = (payload: string, secret: string): string => {
  const timestamp = nowSeconds();

  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");

  return `t=${timestamp},v1=${digest}`;
};

/**
 * Sign an event of `type` about `object` and deliver it to every endpoint the
 * secret key registered for it, answering what each one answered. It is one
 * event, under one id, rendered for each endpoint in that endpoint's API
 * version.
 */
export const deliverEvent = async <Body>(
  { endpoints }: State,
  secretKey: string,
  type: string,
  object: Body
): Promise<(Delivery & { url: string })[]> => {
  const event = {
    created: nowSeconds(),
    data: { object },
    id: randomId("evt_test_"),
    livemode: isLiveKey(secretKey),
    object: "event",
    pending_webhooks: 1,
    type,
  };

  const subscribed = (endpoints.get(secretKey) ?? []).filter(
    ({ enabledEvents }) =>
      enabledEvents.includes("*") || enabledEvents.includes(type)
  );

  return await Promise.all(
    subscribed.map(async ({ apiVersion, secret, url }) => {
      const payload = JSON.stringify({ ...event, api_version: apiVersion });

      const delivery = await post(url, payload, {
        "stripe-signature": signature(payload, secret),
      });

      return { ...delivery, url };
    })
  );
};
