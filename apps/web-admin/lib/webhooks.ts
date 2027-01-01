import type {
  WebhookDelivery,
  WebhookEndpoint,
} from "@publira/api-client/admin/types";
import {
  WebhookDeliveryStatus,
  WebhookEventType,
} from "@publira/api-client/admin/webhook";
import {
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
import { cacheLife } from "next/cache";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import { cursorPageRequest, cursorPageTokens } from "./cursor-page";
import { getMessagesFor } from "./messages";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

/** How many endpoints a tenant keeps at most; the server refuses a sixth. */
export const MAX_WEBHOOK_ENDPOINTS = 5;

/** The events an endpoint can subscribe to, by the name a body carries. */
export const WEBHOOK_EVENT_TYPES = [
  "purchase.completed",
  "purchase.refunded",
  "reader.signed_up",
  "subscription.started",
  "subscription.ended",
  "episode.published",
  "episode.unpublished",
  "comment.posted",
  "contact_message.received",
  "coin_pack.purchased",
  "tip.received",
] as const;

export type WebhookEventTypeValue = (typeof WEBHOOK_EVENT_TYPES)[number];

/** What a delivery can be of: a subscribed event, or what a test sends. */
export type WebhookDeliveryEventValue = WebhookEventTypeValue | "webhook.test";

export const WEBHOOK_DELIVERY_STATUSES = [
  "pending",
  "failed",
  "delivered",
  "dead",
] as const;

export type WebhookDeliveryStatusValue =
  (typeof WEBHOOK_DELIVERY_STATUSES)[number];

const EVENT_TYPE_ENUM: Record<WebhookDeliveryEventValue, WebhookEventType> = {
  "coin_pack.purchased": WebhookEventType.COIN_PACK_PURCHASED,
  "comment.posted": WebhookEventType.COMMENT_POSTED,
  "contact_message.received": WebhookEventType.CONTACT_MESSAGE_RECEIVED,
  "episode.published": WebhookEventType.EPISODE_PUBLISHED,
  "episode.unpublished": WebhookEventType.EPISODE_UNPUBLISHED,
  "purchase.completed": WebhookEventType.PURCHASE_COMPLETED,
  "purchase.refunded": WebhookEventType.PURCHASE_REFUNDED,
  "reader.signed_up": WebhookEventType.READER_SIGNED_UP,
  "subscription.ended": WebhookEventType.SUBSCRIPTION_ENDED,
  "subscription.started": WebhookEventType.SUBSCRIPTION_STARTED,
  "tip.received": WebhookEventType.TIP_RECEIVED,
  "webhook.test": WebhookEventType.TEST,
};

const DELIVERY_STATUS_ENUM: Record<
  WebhookDeliveryStatusValue,
  WebhookDeliveryStatus
> = {
  dead: WebhookDeliveryStatus.DEAD,
  delivered: WebhookDeliveryStatus.DELIVERED,
  failed: WebhookDeliveryStatus.FAILED,
  pending: WebhookDeliveryStatus.PENDING,
};

const isSubscribableEvent = (
  value: WebhookDeliveryEventValue
): value is WebhookEventTypeValue => value !== "webhook.test";

/** Whether a newer server added `eventType` after this console was built. */
const isUnknownEventType = (eventType: WebhookEventType): boolean =>
  eventType !== WebhookEventType.UNSPECIFIED &&
  !findEnumValue(EVENT_TYPE_ENUM, eventType);

/** What the console shows of an endpoint: its secret only as a hint. */
export interface WebhookEndpointItem {
  createdAt: string;
  enabled: boolean;
  eventTypes: WebhookEventTypeValue[];
  id: string;
  /** The secret's start and its last four characters. */
  secretHint: string;
  /**
   * The events a newer server added that this console has no word for, by
   * number. `UpdateWebhookEndpoint` replaces the whole list, so they are sent
   * back as they are rather than dropped with every save.
   */
  unknownEventTypes: number[];
  updatedAt: string;
  url: string;
}

export interface WebhookDeliveryItem {
  attempts: number;
  createdAt: string;
  /** RFC 3339; empty until delivered. */
  deliveredAt: string;
  endpointId: string;
  endpointUrl: string;
  /** `null` for an event a newer server sends that this console has no word for. */
  eventType: WebhookDeliveryEventValue | null;
  id: string;
  /** Why the last attempt failed; empty once delivered. */
  lastError: string;
  /** The HTTP status of the last answer; 0 when the last attempt got none. */
  lastStatusCode: number;
  status: WebhookDeliveryStatusValue | null;
  updatedAt: string;
}

export type ListWebhookEndpointsResult = SettingsReadResult<{
  endpoints: WebhookEndpointItem[];
}>;

export type ListWebhookDeliveriesResult = SettingsReadResult<
  { deliveries: WebhookDeliveryItem[] } & CursorPageTokens
>;

export type SaveWebhookEndpointResult = SettingsRequestResult<{
  endpoint: WebhookEndpointItem;
}>;

/** An endpoint created or rotated, with the secret answered this once. */
export type WebhookSecretResult = SettingsRequestResult<{
  endpoint: WebhookEndpointItem;
  secret: string;
}>;

export type WebhookDeliveryResult = SettingsRequestResult<{
  delivery: WebhookDeliveryItem;
}>;

export type DeleteWebhookEndpointResult = SettingsRequestResult;

/** The tag the endpoint list carries; only this console changes it. */
export const webhookEndpointsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "webhook-endpoints");

/**
 * The tag the delivery list carries. The worker moves a delivery on without
 * this console, so the list also declares `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const webhookDeliveriesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "webhook-deliveries");

type RawWebhookEndpoint = Pick<
  WebhookEndpoint,
  | "createdAt"
  | "enabled"
  | "eventTypes"
  | "id"
  | "secretHint"
  | "updatedAt"
  | "url"
>;

type RawWebhookDelivery = Pick<
  WebhookDelivery,
  | "attempts"
  | "createdAt"
  | "deliveredAt"
  | "endpointId"
  | "endpointUrl"
  | "eventType"
  | "id"
  | "lastError"
  | "lastStatusCode"
  | "status"
  | "updatedAt"
>;

const toWebhookEndpointItem = (
  endpoint: RawWebhookEndpoint
): WebhookEndpointItem => ({
  createdAt: endpoint.createdAt ?? "",
  enabled: endpoint.enabled ?? false,
  eventTypes: (endpoint.eventTypes ?? []).flatMap((eventType) => {
    const value = findEnumValue(EVENT_TYPE_ENUM, eventType);

    return value && isSubscribableEvent(value) ? [value] : [];
  }),
  id: endpoint.id ?? "",
  secretHint: endpoint.secretHint ?? "",
  unknownEventTypes: (endpoint.eventTypes ?? []).filter(isUnknownEventType),
  updatedAt: endpoint.updatedAt ?? "",
  url: endpoint.url ?? "",
});

const toWebhookDeliveryItem = (
  delivery: RawWebhookDelivery
): WebhookDeliveryItem => ({
  attempts: delivery.attempts ?? 0,
  createdAt: delivery.createdAt ?? "",
  deliveredAt: delivery.deliveredAt ?? "",
  endpointId: delivery.endpointId ?? "",
  endpointUrl: delivery.endpointUrl ?? "",
  eventType: findEnumValue(EVENT_TYPE_ENUM, delivery.eventType) ?? null,
  id: delivery.id ?? "",
  lastError: delivery.lastError ?? "",
  lastStatusCode: delivery.lastStatusCode ?? 0,
  status: findEnumValue(DELIVERY_STATUS_ENUM, delivery.status) ?? null,
  updatedAt: delivery.updatedAt ?? "",
});

const listWebhookEndpointsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListWebhookEndpointsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.webhooks.load_failed"),
    request: (options) =>
      apiClient.webhooks.listWebhookEndpoints(
        { tenant: { tenantId } },
        options
      ),
    tags: [webhookEndpointsCacheTag(tenantId)],
    toData: (response) => ({
      endpoints: response.endpoints.map(toWebhookEndpointItem),
    }),
  });
};

/** Every endpoint of the tenant's, oldest first. */
export const listWebhookEndpoints = (
  tenantId: string,
  locale: Locale
): Promise<ListWebhookEndpointsResult> =>
  settleSettingsRead((sessionId) =>
    listWebhookEndpointsForSession(tenantId, locale, sessionId)
  );

export interface ListWebhookDeliveriesOptions extends CursorPageOptions {
  /** Only deliveries in this status; omitted for every delivery. */
  status?: WebhookDeliveryStatusValue;
}

const listWebhookDeliveriesForSession = async (
  tenantId: string,
  locale: Locale,
  options: ListWebhookDeliveriesOptions,
  sessionId: string
): Promise<CachedRead<ListWebhookDeliveriesResult>> => {
  "use cache: private";
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.webhooks.deliveries.load_failed"),
    request: (callOptions) =>
      apiClient.webhooks.listWebhookDeliveries(
        {
          ...cursorPageRequest(options),
          status: options.status
            ? DELIVERY_STATUS_ENUM[options.status]
            : WebhookDeliveryStatus.UNSPECIFIED,
          tenant: { tenantId },
        },
        callOptions
      ),
    tags: [webhookDeliveriesCacheTag(tenantId)],
    toData: (response) => ({
      ...cursorPageTokens(response),
      deliveries: response.deliveries.map(toWebhookDeliveryItem),
    }),
  });
};

/** One page of the tenant's deliveries, newest first. */
export const listWebhookDeliveries = (
  tenantId: string,
  locale: Locale,
  options: ListWebhookDeliveriesOptions = {}
): Promise<ListWebhookDeliveriesResult> =>
  settleSettingsRead((sessionId) =>
    listWebhookDeliveriesForSession(tenantId, locale, options, sessionId)
  );

export interface WebhookEndpointInput {
  enabled: boolean;
  eventTypes: readonly WebhookEventTypeValue[];
  tenantId: string;
  /** {@link WebhookEndpointItem.unknownEventTypes}, posted back unchanged. */
  unknownEventTypes: readonly number[];
  url: string;
}

const toRpcEventTypes = (input: WebhookEndpointInput): WebhookEventType[] => [
  ...new Set([
    ...input.eventTypes.map((value) => EVENT_TYPE_ENUM[value]),
    ...input.unknownEventTypes,
  ]),
];

/** The wording of an `invalid_argument`, by the field the server names. */
const endpointInvalidArgument = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "url")) {
    return t("admin.settings.webhooks.validation.url_https");
  }

  if (rpcErrorHasFieldViolation(cause, "event_types")) {
    return t("admin.settings.webhooks.validation.events_required");
  }

  return t("admin.settings.webhooks.validation.invalid");
};

/** Saves a new endpoint and answers its signing secret, this once. */
export const createWebhookEndpoint = async (
  input: WebhookEndpointInput,
  locale: Locale
): Promise<WebhookSecretResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.create_failed"),
    overrides: async (error) => ({
      "invalid-argument": await endpointInvalidArgument(error, locale),
      precondition: rpcErrorHasReason(
        error,
        RPC_ERROR_REASON.webhookEndpointLimit
      )
        ? t("admin.settings.webhooks.errors.limit_reached", {
            count: MAX_WEBHOOK_ENDPOINTS,
          })
        : t("admin.settings.webhooks.errors.encryption_unavailable"),
    }),
    request: (options) =>
      apiClient.webhooks.createWebhookEndpoint(
        {
          enabled: input.enabled,
          eventTypes: toRpcEventTypes(input),
          tenant: { tenantId: input.tenantId },
          url: input.url,
        },
        options
      ),
    stepUp: true,
    toData: (response) => {
      if (!response.endpoint || !response.secret) {
        return;
      }

      return {
        endpoint: toWebhookEndpointItem(response.endpoint),
        secret: response.secret,
      };
    },
  });
};

/** Replaces an endpoint's URL, events, and whether it is enabled. */
export const updateWebhookEndpoint = async (
  endpointId: string,
  input: WebhookEndpointInput,
  locale: Locale
): Promise<SaveWebhookEndpointResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.save_failed"),
    overrides: async (error) => ({
      "invalid-argument": await endpointInvalidArgument(error, locale),
      "not-found": t("admin.settings.webhooks.errors.already_gone"),
    }),
    request: (options) =>
      apiClient.webhooks.updateWebhookEndpoint(
        {
          endpointId,
          enabled: input.enabled,
          eventTypes: toRpcEventTypes(input),
          tenant: { tenantId: input.tenantId },
          url: input.url,
        },
        options
      ),
    stepUp: true,
    toData: (response) => {
      if (!response.endpoint) {
        return;
      }

      return { endpoint: toWebhookEndpointItem(response.endpoint) };
    },
  });
};

/** Replaces an endpoint's signing secret and answers the new one, this once. */
export const rotateWebhookSecret = async (
  tenantId: string,
  endpointId: string,
  locale: Locale
): Promise<WebhookSecretResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.rotate_failed"),
    overrides: () => ({
      "not-found": t("admin.settings.webhooks.errors.already_gone"),
      precondition: t("admin.settings.webhooks.errors.encryption_unavailable"),
    }),
    request: (options) =>
      apiClient.webhooks.rotateWebhookSecret(
        { endpointId, tenant: { tenantId } },
        options
      ),
    stepUp: true,
    toData: (response) => {
      if (!response.endpoint || !response.secret) {
        return;
      }

      return {
        endpoint: toWebhookEndpointItem(response.endpoint),
        secret: response.secret,
      };
    },
  });
};

/** Deletes an endpoint and every delivery owed to it. */
export const deleteWebhookEndpoint = async (
  tenantId: string,
  endpointId: string,
  locale: Locale
): Promise<DeleteWebhookEndpointResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.delete_failed"),
    overrides: () => ({
      "not-found": t("admin.settings.webhooks.errors.already_gone"),
    }),
    request: (options) =>
      apiClient.webhooks.deleteWebhookEndpoint(
        { endpointId, tenant: { tenantId } },
        options
      ),
    toData: () => ({}),
  });
};

/** Owes the endpoint a `webhook.test` event, listed with the other deliveries. */
export const sendTestWebhook = async (
  tenantId: string,
  endpointId: string,
  locale: Locale
): Promise<WebhookDeliveryResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.test_failed"),
    overrides: () => ({
      "not-found": t("admin.settings.webhooks.errors.already_gone"),
    }),
    request: (options) =>
      apiClient.webhooks.sendTestWebhook(
        { endpointId, tenant: { tenantId } },
        options
      ),
    toData: (response) => {
      if (!response.delivery) {
        return;
      }

      return { delivery: toWebhookDeliveryItem(response.delivery) };
    },
  });
};

/** Owes a dead delivery again, with a budget of attempts of its own. */
export const resendWebhookDelivery = async (
  tenantId: string,
  deliveryId: string,
  locale: Locale
): Promise<WebhookDeliveryResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.webhooks.deliveries.resend_failed"),
    overrides: () => ({
      "not-found": t("admin.settings.webhooks.deliveries.errors.already_gone"),
      precondition: t("admin.settings.webhooks.deliveries.errors.not_dead"),
    }),
    request: (options) =>
      apiClient.webhooks.resendWebhookDelivery(
        { deliveryId, tenant: { tenantId } },
        options
      ),
    toData: (response) => {
      if (!response.delivery) {
        return;
      }

      return { delivery: toWebhookDeliveryItem(response.delivery) };
    },
  });
};
