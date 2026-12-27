import type {
  TenantLegalPage as RpcTenantLegalPage,
  TenantLegalPages as RpcTenantLegalPages,
} from "@publira/api-client/admin/types";
import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { AdminMessageAccessor } from "./messages";
import { pagesCacheTag } from "./page";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import type { TenantLegalPages } from "./tenant-legal-pages-shared";

export type GetTenantLegalPagesResult = SettingsReadResult<{
  pages: TenantLegalPages;
}>;

export type UpdateTenantLegalPagesResult = SettingsRequestResult<{
  pages: TenantLegalPages;
}>;

/**
 * Tag the settings screen's read carries. The read also carries the page list's
 * tag, because publishing, unpublishing, or renaming a page changes what it
 * reports about a nominated page.
 */
export const tenantLegalPagesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "legal-pages");

type RawTenantLegalPage = Pick<
  RpcTenantLegalPage,
  "pageId" | "published" | "slug" | "title"
>;

type RawTenantLegalPages = Pick<
  RpcTenantLegalPages,
  "privacyPage" | "termsPage"
>;

const toTenantLegalPage = (page: RawTenantLegalPage | undefined) =>
  page?.pageId
    ? {
        pageId: page.pageId,
        published: page.published === true,
        slug: page.slug ?? "",
        title: page.title ?? "",
      }
    : undefined;

const toTenantLegalPages = (
  pages: RawTenantLegalPages | undefined
): TenantLegalPages => ({
  privacyPage: toTenantLegalPage(pages?.privacyPage),
  termsPage: toTenantLegalPage(pages?.termsPage),
});

const getTenantLegalPagesForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantLegalPagesResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.legal_pages.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantLegalPages(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantLegalPagesCacheTag(tenantId), pagesCacheTag(tenantId)],
    toData: (response) => ({ pages: toTenantLegalPages(response.pages) }),
  });
};

export const getTenantLegalPages = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantLegalPagesResult> =>
  settleSettingsRead((sessionId) =>
    getTenantLegalPagesForSession(tenantId, locale, sessionId)
  );

/**
 * The server refuses a page that is not a published page of this tenant, which
 * happens when it was unpublished or deleted after the screen loaded.
 */
const refusedPageMessage = (
  cause: unknown,
  t: AdminMessageAccessor
): string | undefined => {
  if (rpcErrorHasFieldViolation(cause, "terms_page_id")) {
    return t("admin.settings.legal_pages.validation.terms_unavailable");
  }

  if (rpcErrorHasFieldViolation(cause, "privacy_page_id")) {
    return t("admin.settings.legal_pages.validation.privacy_unavailable");
  }

  return undefined;
};

/**
 * Writes both nominations. An empty id clears that nomination.
 */
export const updateTenantLegalPages = (
  input: { tenantId: string; termsPageId: string; privacyPageId: string },
  locale: Locale
): Promise<UpdateTenantLegalPagesResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.legal_pages.save_failed"),
    overrides: (error, t) => ({
      "invalid-argument": refusedPageMessage(error, t),
    }),
    request: (options) =>
      apiClient.tenantSettings.updateTenantLegalPages(
        {
          privacyPageId: input.privacyPageId,
          tenant: { tenantId: input.tenantId },
          termsPageId: input.termsPageId,
        },
        options
      ),
    toData: (response) => ({ pages: toTenantLegalPages(response.pages) }),
  });
