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
import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, post, readBody } from "@publira/emulator-shared/stand-in";

import {
  answerError,
  isLiveKey,
  listOf,
  nowSeconds,
  randomId,
  secretKeyOf,
} from "./api.ts";

/**
 * The API version an endpoint registered without `api_version` renders its
 * events in. Stripe gives such an endpoint the account's default version, and
 * an account keeps the default it was opened on until its owner upgrades it,
 * so the stand-in's is a fixed one from an earlier release train than the one
 * stripe-go pins: what an account opened before the SDK moved sends.
 */
const DEFAULT_ENDPOINT_API_VERSION = "2025-03-31.basil";

interface WebhookEndpoint {
  /** The API version every event delivered to it is rendered in. */
  apiVersion: string;
  enabledEvents: string[];
  id: string;
  secret: string;
  url: string;
}

/** The endpoints each secret key registered, one per URL. */
const endpoints = new Map<string, WebhookEndpoint[]>();

export const createWebhookEndpoint = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const url = form.get("url") ?? "";

  if (!URL.canParse(url)) {
    answerError(response, 400, "Invalid URL: url must be an absolute URL.");

    return;
  }

  const secretKey = secretKeyOf(request);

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
  answerJSON(response, 200, {
    api_version: endpoint.apiVersion,
    enabled_events: endpoint.enabledEvents,
    id: endpoint.id,
    livemode: false,
    object: "webhook_endpoint",
    secret: endpoint.secret,
    status: "enabled",
    url: endpoint.url,
  });
};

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
  secretKey: string,
  type: string,
  object: Body
): Promise<{ body: string; status: number; url: string }[]> => {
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
