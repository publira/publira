import { CrawlerPurpose as RpcCrawlerPurpose } from "@publira/api-client/admin/tenant";
import type {
  KnownCrawler as RpcKnownCrawler,
  TenantCrawlerSettings as RpcTenantCrawlerSettings,
} from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { AdminMessageAccessor } from "./messages";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import type {
  CrawlerPurpose,
  KnownCrawler,
} from "./tenant-crawler-settings-shared";
import { MAX_CRAWLER_EXCLUDED_PATHS } from "./tenant-crawler-settings-shared";

/** What the tenant's robots.txt excludes. */
export interface TenantCrawlerSettings {
  /** Revision of the saved row, or zero when no row has been saved. */
  revision: bigint;
  /** Tokens of known crawlers, each refused every path, in the server's order. */
  excludedUserAgents: string[];
  /** Paths refused to every crawler, normalized by the server, in lexical order. */
  excludedPaths: string[];
}

export type TenantCrawlerSettingsResult = SettingsReadResult<{
  /** Every crawler the setting may name, grouped by purpose. */
  knownCrawlers: KnownCrawler[];
  settings: TenantCrawlerSettings;
}>;

/** Refusals worded for the part of the card each belongs to. */
export type TenantCrawlerSettingsFieldErrors = Partial<
  Record<"excludedPaths" | "excludedUserAgents", string>
>;

export type UpdateTenantCrawlerSettingsResult = SettingsRequestResult<
  { settings: TenantCrawlerSettings },
  {
    fieldErrors: TenantCrawlerSettingsFieldErrors;
  }
>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved exclusions visible in the same session instead of
 * leaving the previous ones in the private cache.
 */
export const tenantCrawlerSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-crawler-settings");

type RawTenantCrawlerSettings = Pick<
  RpcTenantCrawlerSettings,
  "excludedPaths" | "excludedUserAgents"
>;

type RawKnownCrawler = Pick<
  RpcKnownCrawler,
  "operator" | "purpose" | "userAgent"
>;

const CRAWLER_PURPOSE_ENUM: Record<
  Exclude<CrawlerPurpose, "other">,
  RpcCrawlerPurpose
> = {
  ai_assistant: RpcCrawlerPurpose.AI_ASSISTANT,
  ai_training: RpcCrawlerPurpose.AI_TRAINING,
  image_search: RpcCrawlerPurpose.IMAGE_SEARCH,
};

const toKnownCrawler = (crawler: RawKnownCrawler): KnownCrawler => ({
  operator: crawler.operator ?? "",
  purpose: findEnumValue(CRAWLER_PURPOSE_ENUM, crawler.purpose) ?? "other",
  userAgent: crawler.userAgent ?? "",
});

const toTenantCrawlerSettings = (
  settings?: RawTenantCrawlerSettings,
  revision = 0n
): TenantCrawlerSettings => ({
  excludedPaths: [...(settings?.excludedPaths ?? [])],
  excludedUserAgents: [...(settings?.excludedUserAgents ?? [])],
  revision,
});

const getTenantCrawlerSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantCrawlerSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.crawlers.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantCrawlerSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantCrawlerSettingsCacheTag(tenantId)],
    toData: (response) => ({
      knownCrawlers: (response.knownCrawlers ?? []).map(toKnownCrawler),
      settings: toTenantCrawlerSettings(response.settings, response.revision),
    }),
  });
};

/** Read by every role the console admits, and saved by a tenant admin alone. */
export const getTenantCrawlerSettings = (
  tenantId: string,
  locale: Locale
): Promise<TenantCrawlerSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantCrawlerSettingsForSession(tenantId, locale, sessionId)
  );

/**
 * Which entry the API refused, as the card names it. The Action checks each
 * path by the server's rule first, so a refused path is one the two rules read
 * differently, and a refused crawler is one the server stopped offering while
 * the page was open; the server's answer is the one that stands.
 */
const refusedField = (
  cause: unknown,
  input: Pick<TenantCrawlerSettings, "excludedPaths" | "excludedUserAgents">,
  t: AdminMessageAccessor
):
  | { field: keyof TenantCrawlerSettingsFieldErrors; message: string }
  | undefined => {
  if (rpcErrorHasFieldViolation(cause, "settings.excluded_paths")) {
    return {
      field: "excludedPaths",
      message: t("admin.settings.crawlers.validation.too_many", {
        max: MAX_CRAWLER_EXCLUDED_PATHS,
      }),
    };
  }

  const path = input.excludedPaths.find((_, index) =>
    rpcErrorHasFieldViolation(cause, `settings.excluded_paths[${index}]`)
  );

  if (path !== undefined) {
    return {
      field: "excludedPaths",
      message: t("admin.settings.crawlers.validation.path_refused", { path }),
    };
  }

  const crawler = input.excludedUserAgents.find((_, index) =>
    rpcErrorHasFieldViolation(cause, `settings.excluded_user_agents[${index}]`)
  );

  if (crawler !== undefined) {
    return {
      field: "excludedUserAgents",
      message: t("admin.settings.crawlers.validation.crawler_refused", {
        crawler,
      }),
    };
  }

  return undefined;
};

/** Replaces the whole setting: the lists sent are the lists stored. */
export const updateTenantCrawlerSettings = (
  input: { expectedRevision: bigint; tenantId: string } & Omit<
    TenantCrawlerSettings,
    "revision"
  >,
  locale: Locale
): Promise<UpdateTenantCrawlerSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.crawlers.save_failed"),
    refused: (error, t) => {
      if (rpcErrorHasReason(error, RPC_ERROR_REASON.tenantSettingsChanged)) {
        return {
          message: t("admin.settings.crawlers.conflict"),
        };
      }

      const refused = refusedField(error, input, t);

      if (refused) {
        return {
          fieldErrors: { [refused.field]: refused.message },
          message: refused.message,
        };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantCrawlerSettings(
        {
          expectedRevision: input.expectedRevision,
          settings: {
            excludedPaths: input.excludedPaths,
            excludedUserAgents: input.excludedUserAgents,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      settings: toTenantCrawlerSettings(response.settings, response.revision),
    }),
  });
