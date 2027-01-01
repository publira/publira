import { ApiKeyScope } from "@publira/api-client/admin/api-key";
import type { ApiKey } from "@publira/api-client/admin/types";
import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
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

/**
 * What a key may call: the catalog's reads, the purchases and their buyers, or
 * the catalog's writes.
 */
export const API_KEY_SCOPES = [
  "catalog",
  "purchases",
  "catalog_write",
] as const;

export type ApiKeyScopeValue = (typeof API_KEY_SCOPES)[number];

const SCOPE_ENUM: Record<ApiKeyScopeValue, ApiKeyScope> = {
  catalog: ApiKeyScope.CATALOG_READ,
  catalog_write: ApiKeyScope.CATALOG_WRITE,
  purchases: ApiKeyScope.PURCHASES_READ,
};

/** What the console shows of a key once it is created: never the key itself. */
export interface ApiKeyItem {
  createdAt: string;
  id: string;
  /** RFC 3339, to the minute; empty for a key never used. */
  lastUsedAt: string;
  name: string;
  /** `pbk_` and the twelve characters after it. */
  prefix: string;
  /** RFC 3339; empty while the key is in use. */
  revokedAt: string;
  scopes: ApiKeyScopeValue[];
  /**
   * The scopes a newer server added that this console has no word for, by
   * number: listed as unknown rather than left off, which would show the key
   * as one that may do less than it may.
   */
  unknownScopes: number[];
}

export type ListApiKeysResult = SettingsReadResult<
  { apiKeys: ApiKeyItem[] } & CursorPageTokens
>;

export type CreateApiKeyResult = SettingsRequestResult<{
  apiKey: ApiKeyItem;
  key: string;
}>;

export type RevokeApiKeyResult = SettingsRequestResult<{ apiKey: ApiKeyItem }>;

/**
 * The tag the key list carries. A request made with a key moves its
 * `last_used_at` without this console, so the list also declares
 * `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const apiKeysCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "api-keys");

type RawApiKey = Pick<
  ApiKey,
  "createdAt" | "id" | "lastUsedAt" | "name" | "prefix" | "revokedAt" | "scopes"
>;

const toApiKeyItem = (key: RawApiKey): ApiKeyItem => ({
  createdAt: key.createdAt ?? "",
  id: key.id ?? "",
  lastUsedAt: key.lastUsedAt ?? "",
  name: key.name ?? "",
  prefix: key.prefix ?? "",
  revokedAt: key.revokedAt ?? "",
  scopes: (key.scopes ?? []).flatMap((scope) => {
    const value = findEnumValue(SCOPE_ENUM, scope);

    return value ? [value] : [];
  }),
  unknownScopes: (key.scopes ?? []).filter(
    (scope) =>
      scope !== ApiKeyScope.UNSPECIFIED && !findEnumValue(SCOPE_ENUM, scope)
  ),
});

const listApiKeysForSession = async (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions,
  sessionId: string
): Promise<CachedRead<ListApiKeysResult>> => {
  "use cache: private";
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.api_keys.load_failed"),
    request: (callOptions) =>
      apiClient.apiKeys.listApiKeys(
        {
          ...cursorPageRequest(options),
          tenant: { tenantId },
        },
        callOptions
      ),
    tags: [apiKeysCacheTag(tenantId)],
    toData: (response) => ({
      ...cursorPageTokens(response),
      apiKeys: response.apiKeys.map(toApiKeyItem),
    }),
  });
};

/** One page of the tenant's keys, revoked ones included, newest first. */
export const listApiKeys = (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions = {}
): Promise<ListApiKeysResult> =>
  settleSettingsRead((sessionId) =>
    listApiKeysForSession(tenantId, locale, options, sessionId)
  );

export interface CreateApiKeyInput {
  name: string;
  scopes: readonly ApiKeyScopeValue[];
  tenantId: string;
}

/** The wording of an `invalid_argument`, by the field the server names. */
const createInvalidArgument = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "name")) {
    return t("admin.settings.api_keys.validation.name_length");
  }

  if (rpcErrorHasFieldViolation(cause, "scopes")) {
    return t("admin.settings.api_keys.validation.scopes_required");
  }

  return t("admin.settings.api_keys.errors.invalid");
};

/**
 * Creates a key and answers it whole, the one time it exists outside the
 * server: only its hash is kept there.
 */
export const createApiKey = async (
  input: CreateApiKeyInput,
  locale: Locale
): Promise<CreateApiKeyResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.api_keys.create_failed"),
    overrides: async (error) => ({
      "invalid-argument": await createInvalidArgument(error, locale),
    }),
    request: (options) =>
      apiClient.apiKeys.createApiKey(
        {
          name: input.name,
          scopes: input.scopes.map((scope) => SCOPE_ENUM[scope]),
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => {
      if (!response.apiKey || !response.key) {
        return;
      }

      return {
        apiKey: toApiKeyItem(response.apiKey),
        key: response.key,
      };
    },
  });
};

/** Refuses the key from now on. One already revoked is answered as it stands. */
export const revokeApiKey = async (
  tenantId: string,
  apiKeyId: string,
  locale: Locale
): Promise<RevokeApiKeyResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.api_keys.revoke_failed"),
    overrides: () => ({
      "not-found": t("admin.settings.api_keys.errors.already_gone"),
    }),
    request: (options) =>
      apiClient.apiKeys.revokeApiKey(
        { apiKeyId, tenant: { tenantId } },
        options
      ),
    toData: (response) => {
      if (!response.apiKey) {
        return;
      }

      return { apiKey: toApiKeyItem(response.apiKey) };
    },
  });
};
