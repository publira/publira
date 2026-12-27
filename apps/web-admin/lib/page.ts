import type {
  Page,
  PageTranslation,
  PageVersion,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isMissingResourceRpcError,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { RpcErrorReason } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import { parseLocale, toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import { getAccessToken } from "./session";

export interface PageItem {
  id: string;
  slug: string;
  title: string;
  publishedVersionId: string;
  displayInFooter: boolean;
  /**
   * The locale of the translation the title and published version come from;
   * absent when the server names one this build does not serve.
   */
  locale?: Locale;
  createdAt: string;
  updatedAt: string;
}

/** One locale's title and published version of a page. */
export interface PageTranslationItem {
  id: string;
  locale: Locale;
  title: string;
  publishedVersionId: string;
}

/**
 * A version as the history lists it: everything but its body, which
 * {@link getPageVersion} reads one version at a time.
 */
export interface PageVersionSummary {
  /**
   * When the last publication of this version asked every reader to agree to
   * the page again, and empty where none did.
   */
  agreementRequiredAt: string;
  id: string;
  pageId: string;
  versionNumber: number;
  authorUserId: string;
  status: "draft" | "published";
  publishAt: string;
  createdAt: string;
  publishedAt: string;
}

export interface PageVersionItem extends PageVersionSummary {
  contentMarkdown: string;
}

export type ListPagesResult = CursorPageTokens &
  (
    | { ok: true; pages: PageItem[] }
    | {
        ok: false;
        message: string;
        pages: PageItem[];
        /** The API rejected the session — the page raises the login redirect. */
        requiresSignIn: boolean;
      }
  );

export type ListPublishedPagesResult =
  | { ok: true; pages: PageItem[] }
  | {
      ok: false;
      message: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

/**
 * `notFound: true` is the "there is nothing to show here" failure the edit
 * screen turns into `notFound()`. It carries no message: the screen is replaced
 * by `not-found.tsx`, and wording that distinguished a missing page from
 * another tenant's page would leak whether it exists.
 *
 * The flag exists because `getPage()` runs inside a `"use cache: private"`
 * scope, where a thrown `notFound()` is not observable by the caller.
 * The interrupt has to be raised by the caller, outside the cache scope.
 */
export type GetPageResult =
  | { ok: true; page: PageItem }
  | { notFound: true; ok: false }
  | {
      message: string;
      notFound?: false;
      ok: false;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn?: boolean;
    };

/** `notFound: true` means what it does in {@link GetPageResult}. */
export type ListPageTranslationsResult =
  | { ok: true; translations: PageTranslationItem[] }
  | { notFound: true; ok: false }
  | {
      message: string;
      notFound?: false;
      ok: false;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn?: boolean;
    };

export type ListPageVersionsResult = CursorPageTokens &
  (
    | { ok: true; versions: PageVersionSummary[] }
    | {
        ok: false;
        message: string;
        versions: PageVersionSummary[];
        /** The API rejected the session — the page raises the login redirect. */
        requiresSignIn: boolean;
      }
  );

/** `version` is `null` for a translation with no version yet. */
export type GetLatestPageVersionResult =
  | { ok: true; version: PageVersionItem | null }
  | {
      ok: false;
      message: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

export type GetPageVersionResult =
  | { ok: true; version: PageVersionItem }
  | { ok: false; message: string };

/**
 * `field` names the input a failure belongs to, so the form can show the
 * message beside it rather than above the save button.
 */
export type CreatePageResult =
  | { ok: true; page: PageItem }
  | { field?: "slug"; ok: false; message: string };

export type UpdatePageResult =
  | { ok: true; page: PageItem }
  | { ok: false; message: string };

export type CreatePageVersionResult =
  | { ok: true; version: PageVersionItem }
  | { ok: false; message: string };

export type PublishPageVersionResult =
  | { ok: true; version: PageVersionItem }
  | { ok: false; message: string };

export type UnpublishPageResult =
  | { ok: true; page: PageItem }
  | { ok: false; message: string };

export type RollbackPageVersionResult =
  | { ok: true; version: PageVersionItem }
  | { ok: false; message: string };

export type CreatePageTranslationResult =
  | { ok: true; translation: PageTranslationItem }
  | { ok: false; message: string };

export type DeletePageTranslationResult =
  | { ok: true }
  | { ok: false; message: string };

/**
 * What a staff member clears before a refused page can be deleted, for a
 * refusal the console can point to: the page's **Unpublish**, or the
 * terms and privacy policy under **Settings**.
 */
export type PageDeletionReference = "legal_pages" | "unpublish";

export type DeletePageResult =
  | { ok: true }
  | { ok: false; message: string; reference?: PageDeletionReference };

/** The tag every page read is filed under, and every write to the page list drops. */
export const pagesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-pages");

/** The tag one page's reads carry, for a write that changes that page alone. */
export const pageCacheTag = (tenantId: string, pageId: string): string =>
  tenantCacheTag(tenantId, "console-pages", pageId);

const slugInvalidMessage = (
  cause: unknown,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): string => {
  if (
    rpcErrorHasFieldViolation(
      cause,
      "slug",
      RPC_FIELD_VIOLATION_REASON.pageSlugReserved
    )
  ) {
    return t("admin.pages.errors.slug_reserved");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "slug",
      RPC_FIELD_VIOLATION_REASON.pageSlugUnreachable
    )
  ) {
    return t("admin.pages.errors.slug_unreachable");
  }

  return rpcErrorHasFieldViolation(cause, "slug")
    ? t("admin.pages.errors.slug_invalid")
    : t("errors.validation");
};

/** Whether a failed save is about the slug: its format, a reserved or unreachable path, or a duplicate. */
const isSlugError = (cause: unknown): boolean =>
  rpcErrorHasFieldViolation(cause, "slug") ||
  rpcErrorDisposition(cause) === "conflict";

const mapErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      conflict: t("admin.pages.errors.slug_conflict"),
      // A page form is slug + title + body; only the slug has rules worth
      // spelling out, and the server identifies it in BadRequest details.
      "invalid-argument": slugInvalidMessage(cause, t),
      "not-found": t("admin.pages.errors.not_found"),
      precondition: rpcErrorHasReason(cause, RPC_ERROR_REASON.pageLimit)
        ? t("admin.pages.errors.limit_reached")
        : undefined,
    },
  });
};

/** The generated `Page` fields {@link mapPage} reads. */
type RawPage = Pick<
  Page,
  | "createdAt"
  | "displayInFooter"
  | "id"
  | "locale"
  | "publishedVersionId"
  | "slug"
  | "title"
  | "updatedAt"
>;

const mapPage = (page: RawPage): PageItem => ({
  createdAt: page.createdAt ?? "",
  displayInFooter: page.displayInFooter === true,
  id: page.id,
  locale: parseLocale(page.locale),
  publishedVersionId: page.publishedVersionId ?? "",
  slug: page.slug,
  title: page.title,
  updatedAt: page.updatedAt ?? "",
});

/** The generated `PageTranslation` fields {@link mapPageTranslations} reads. */
type RawPageTranslation = Pick<
  PageTranslation,
  "id" | "locale" | "publishedVersionId" | "title"
>;

const mapPageTranslation = (
  translation: RawPageTranslation
): PageTranslationItem | null => {
  const locale = parseLocale(translation.locale);

  return locale
    ? {
        locale,
        id: translation.id,
        publishedVersionId: translation.publishedVersionId ?? "",
        title: translation.title,
      }
    : null;
};

/** A translation in a locale this build no longer serves has no tab to show it in. */
const mapPageTranslations = (
  translations: RawPageTranslation[]
): PageTranslationItem[] =>
  translations.flatMap((translation) => {
    const item = mapPageTranslation(translation);

    return item ? [item] : [];
  });

/** The generated `PageVersion` fields {@link mapPageVersion} reads. */
type RawPageVersion = Pick<
  PageVersion,
  | "agreementRequiredAt"
  | "authorUserId"
  | "contentMarkdown"
  | "createdAt"
  | "id"
  | "pageId"
  | "publishAt"
  | "publishedAt"
  | "status"
  | "versionNumber"
>;

const mapPageVersionSummary = (
  version: Omit<RawPageVersion, "contentMarkdown">
): PageVersionSummary => ({
  agreementRequiredAt: version.agreementRequiredAt ?? "",
  authorUserId: version.authorUserId ?? "",
  createdAt: version.createdAt ?? "",
  id: version.id,
  pageId: version.pageId,
  publishAt: version.publishAt ?? "",
  publishedAt: version.publishedAt ?? "",
  status: version.status === "published" ? "published" : "draft",
  versionNumber: version.versionNumber,
});

const mapPageVersion = (version: RawPageVersion): PageVersionItem => ({
  ...mapPageVersionSummary(version),
  contentMarkdown: version.contentMarkdown,
});

const mapVersionReadErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: { "not-found": t("admin.pages.errors.not_found") },
  });
};

const listPagesForSession = async (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions,
  sessionId: string
): Promise<CachedRead<ListPagesResult>> => {
  "use cache: private";
  cacheTag(pagesCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      pages: [],
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.pages.listPages(
      {
        ...cursorPageRequest(options),
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      pages: (response.pages ?? []).map((page) => mapPage(page)),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: await mapErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      pages: [],
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's fixed pages, oldest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` ascending).
 * Sorting them here would only sort the rows that happen to share a page, which
 * reads as a broken order as soon as the list spans more than one page.
 */
export const listPages = async (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions = {}
): Promise<ListPagesResult> =>
  settleCachedRead(
    await listPagesForSession(tenantId, locale, options, await getAccessToken())
  );

const listPublishedPagesForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListPublishedPagesResult>> => {
  "use cache: private";
  cacheTag(pagesCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const pages: PageItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.pages.listPages(
          { limit, token, tenant: { tenantId } },
          withSessionHeaders(sessionId)
        );

        return {
          items: response.pages ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          const page = mapPage(item);

          if (page.publishedVersionId) {
            pages.push(page);
          }
        }
      }
    );

    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        message: t("admin.pages.list_failed"),
        ok: false,
        requiresSignIn: false,
      };
    }

    return {
      ok: true,
      pages: pages.toSorted((a, b) =>
        a.title.localeCompare(b.title, toIntlLocale(locale))
      ),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every published page of the tenant, sorted by title, for pickers that may
 * only name a page the storefront serves.
 *
 * An incomplete walk fails rather than handing the picker a partial list that
 * looks complete.
 */
export const listPublishedPages = async (
  tenantId: string,
  locale: Locale
): Promise<ListPublishedPagesResult> =>
  settleCachedRead(
    await listPublishedPagesForSession(tenantId, locale, await getAccessToken())
  );

const getPageForSession = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
  },
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetPageResult>> => {
  "use cache: private";
  cacheTag(pagesCacheTag(input.tenantId));
  cacheTag(pageCacheTag(input.tenantId, input.pageId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.pages.getPage(
      {
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.page?.id?.trim()) {
      return { notFound: true, ok: false };
    }

    return {
      ok: true,
      page: mapPage(response.page),
    };
  } catch (error) {
    // `invalid_argument` counts as missing here. This endpoint takes only the
    // tenant and the `[page_id]` segment, and the tenant is always a UUID
    // written by `proxy.ts`, so the only input the server can reject is the id
    // in the URL — "that is not a page id" and "there is no such page" are the
    // same answer to the operator. (`server/api/adminapi/page_handlers.go`
    // `parsePageID`.)
    if (
      isMissingResourceRpcError(error) ||
      isRpcError(error, Code.InvalidArgument)
    ) {
      return { notFound: true, ok: false };
    }

    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getPage = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<GetPageResult> =>
  settleCachedRead(
    await getPageForSession(input, locale, await getAccessToken())
  );

interface PageTranslationInput {
  tenantId: string;
  pageId: string;
  translationLocale?: Locale;
}

const listPageVersionsForSession = async (
  input: PageTranslationInput & { token: string },
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListPageVersionsResult>> => {
  "use cache: private";
  cacheTag(pageCacheTag(input.tenantId, input.pageId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      versions: [],
    };
  }

  try {
    const response = await apiClient.pages.listVersions(
      {
        ...cursorPageRequest({ token: input.token }),
        locale: input.translationLocale ?? "",
        omitContentMarkdown: true,
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      versions: (response.versions ?? []).map((version) =>
        mapPageVersionSummary(version)
      ),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: await mapVersionReadErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
      versions: [],
    };
  }
};

/**
 * One page of a translation's versions, newest first, without their bodies.
 * The server of the release before pages nothing and answers every version on
 * one page with no token, which reads here as a history with one page.
 */
export const listPageVersions = async (
  input: PageTranslationInput & { token?: string },
  locale: Locale
): Promise<ListPageVersionsResult> =>
  settleCachedRead(
    await listPageVersionsForSession(
      { ...input, token: input.token ?? "" },
      locale,
      await getAccessToken()
    )
  );

const getLatestPageVersionForSession = async (
  input: PageTranslationInput,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetLatestPageVersionResult>> => {
  "use cache: private";
  cacheTag(pageCacheTag(input.tenantId, input.pageId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    // A page of one version, body included. The server of the release before
    // ignores the limit and answers every version, newest first all the same.
    const response = await apiClient.pages.listVersions(
      {
        limit: 1,
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const [latest] = response.versions ?? [];

    return { ok: true, version: latest ? mapPageVersion(latest) : null };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: await mapVersionReadErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The newest version of a translation with its body: the one the editor starts from. */
export const getLatestPageVersion = async (
  input: PageTranslationInput,
  locale: Locale
): Promise<GetLatestPageVersionResult> =>
  settleCachedRead(
    await getLatestPageVersionForSession(input, locale, await getAccessToken())
  );

/**
 * Reads one version with its body through `GetVersion`. The server of the
 * release before has no such RPC, and answers every version with its body from
 * `ListVersions` instead, so an `unimplemented` reads the version from there.
 */
const readPageVersion = async (
  input: PageTranslationInput & { versionId: string },
  sessionId: string
): Promise<RawPageVersion | undefined> => {
  const translation = {
    locale: input.translationLocale ?? "",
    pageId: input.pageId,
    tenant: { tenantId: input.tenantId },
  };

  try {
    const response = await apiClient.pages.getVersion(
      { ...translation, versionId: input.versionId },
      withSessionHeaders(sessionId)
    );

    return response.version;
  } catch (error) {
    if (!isRpcError(error, Code.Unimplemented)) {
      throw error;
    }

    const response = await apiClient.pages.listVersions(
      translation,
      withSessionHeaders(sessionId)
    );

    return response.versions?.find((version) => version.id === input.versionId);
  }
};

/**
 * One version of a translation with its body, for the editor to load or the
 * comparison to show. Called from a Server Action, so a rejected session is
 * rethrown for {@link withAdminSessionReauth} rather than worded here.
 */
export const getPageVersion = async (
  input: PageTranslationInput & { versionId: string },
  locale: Locale
): Promise<GetPageVersionResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const version = await readPageVersion(input, sessionId);

    if (!version?.id?.trim()) {
      return { message: t("admin.pages.errors.not_found"), ok: false };
    }

    return { ok: true, version: mapPageVersion(version) };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapVersionReadErrorToMessage(
        error,
        t("admin.pages.workspace.version_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const createPage = async (
  input: {
    tenantId: string;
    slug: string;
    title: string;
    displayInFooter?: boolean;
  },
  locale: Locale
): Promise<CreatePageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.createPage(
      {
        displayInFooter: input.displayInFooter === true,
        slug: input.slug,
        tenant: { tenantId: input.tenantId },
        title: input.title,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.page?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      page: mapPage(response.page),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const failure: CreatePageResult = {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };

    if (isSlugError(error)) {
      failure.field = "slug";
    }

    return failure;
  }
};

export const updatePage = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
    title?: string;
    displayInFooter?: boolean;
  },
  locale: Locale
): Promise<UpdatePageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const request: Parameters<typeof apiClient.pages.updatePage>[0] = {
      locale: input.translationLocale ?? "",
      pageId: input.pageId,
      tenant: { tenantId: input.tenantId },
    };

    // Omit each half when unset so the server keeps its stored value: a
    // title-only update keeps displayInFooter, and a footer-only one keeps a
    // title someone else may have changed since this screen loaded.
    if (input.displayInFooter !== undefined) {
      request.displayInFooter = input.displayInFooter;
    }

    if (input.title !== undefined) {
      request.title = input.title;
    }

    const response = await apiClient.pages.updatePage(
      request,
      withSessionHeaders(sessionId)
    );

    if (!response.page?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      page: mapPage(response.page),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const createPageVersion = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
    contentMarkdown: string;
  },
  locale: Locale
): Promise<CreatePageVersionResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.createVersion(
      {
        contentMarkdown: input.contentMarkdown,
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.version?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      version: mapPageVersion(response.version),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const publishPageVersion = async (
  input: {
    tenantId: string;
    pageId: string;
    /**
     * Asks every reader to agree to the page again. Only a tenant admin may,
     * and only on the tenant's terms of service or privacy policy.
     */
    requireAgreement?: boolean;
    translationLocale?: Locale;
    versionId: string;
  },
  locale: Locale
): Promise<PublishPageVersionResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.publishVersion(
      {
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        requireAgreement: input.requireAgreement === true,
        tenant: { tenantId: input.tenantId },
        versionId: input.versionId,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.version?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      version: mapPageVersion(response.version),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const unpublishPage = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<UnpublishPageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.unpublishPage(
      {
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.page?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      page: mapPage(response.page),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const rollbackPageVersion = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale?: Locale;
    versionId: string;
  },
  locale: Locale
): Promise<RollbackPageVersionResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.rollbackToVersion(
      {
        locale: input.translationLocale ?? "",
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
        versionId: input.versionId,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.version?.id?.trim()) {
      return {
        message: t("admin.pages.save_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      version: mapPageVersion(response.version),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

const listPageTranslationsForSession = async (
  input: {
    tenantId: string;
    pageId: string;
  },
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListPageTranslationsResult>> => {
  "use cache: private";
  cacheTag(pagesCacheTag(input.tenantId));
  cacheTag(pageCacheTag(input.tenantId, input.pageId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.pages.listPageTranslations(
      {
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ok: true,
      translations: mapPageTranslations(response.translations ?? []),
    };
  } catch (error) {
    // The same reading of `invalid_argument` as `getPage`: the id in the URL
    // is the only input the server can reject.
    if (
      isMissingResourceRpcError(error) ||
      isRpcError(error, Code.InvalidArgument)
    ) {
      return { notFound: true, ok: false };
    }

    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.pages.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** Every translation of a page, oldest first. A page always has one. */
export const listPageTranslations = async (
  input: {
    tenantId: string;
    pageId: string;
  },
  locale: Locale
): Promise<ListPageTranslationsResult> =>
  settleCachedRead(
    await listPageTranslationsForSession(input, locale, await getAccessToken())
  );

const mapTranslationErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      conflict: t("admin.pages.translations.errors.already_exists"),
      "not-found": t("admin.pages.errors.not_found"),
      precondition: t("admin.pages.translations.errors.last_translation"),
    },
  });
};

export const createPageTranslation = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale: Locale;
    title: string;
  },
  locale: Locale
): Promise<CreatePageTranslationResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.pages.createPageTranslation(
      {
        locale: input.translationLocale,
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
        title: input.title,
      },
      withSessionHeaders(sessionId)
    );

    const translation = response.translation
      ? mapPageTranslation(response.translation)
      : null;

    if (!translation?.id.trim()) {
      return {
        message: t("admin.pages.translations.add_failed"),
        ok: false,
      };
    }

    return { ok: true, translation };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapTranslationErrorToMessage(
        error,
        t("admin.pages.translations.add_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/** Deletes one translation with its versions. The server refuses the last one. */
export const deletePageTranslation = async (
  input: {
    tenantId: string;
    pageId: string;
    translationLocale: Locale;
  },
  locale: Locale
): Promise<DeletePageTranslationResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.pages.deletePageTranslation(
      {
        locale: input.translationLocale,
        pageId: input.pageId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapTranslationErrorToMessage(
        error,
        t("admin.pages.translations.delete_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * What `DeletePage` refuses a page for, in the order the API checks them, with
 * the sentence each is worded in and, where there is one, what clears it. A
 * reader's agreement to a version is the record of what they agreed to, so
 * nothing clears it.
 */
const pageDeletionRefusals = (
  t: AdminMessageAccessor
): readonly {
  message: string;
  reason: RpcErrorReason;
  reference?: PageDeletionReference;
}[] => [
  {
    message: t("admin.pages.delete.errors.published"),
    reason: RPC_ERROR_REASON.pagePublished,
    reference: "unpublish",
  },
  {
    message: t("admin.pages.delete.errors.legal_page"),
    reason: RPC_ERROR_REASON.pageIsLegalPage,
    reference: "legal_pages",
  },
  {
    message: t("admin.pages.delete.errors.agreed_to"),
    reason: RPC_ERROR_REASON.pageAgreedTo,
  },
];

/**
 * Deletes a page with every translation and version of it. Tenant admins
 * only. A refusal is worded from its ErrorInfo reason rather than the server's
 * English message, and one with no reason this console knows is still worded
 * as a refusal rather than a failure.
 */
export const deletePage = async (
  input: { tenantId: string; pageId: string },
  locale: Locale
): Promise<DeletePageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.pages.deletePage(
      { pageId: input.pageId, tenant: { tenantId: input.tenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const refusal = pageDeletionRefusals(t).find(({ reason }) =>
      rpcErrorHasReason(error, reason)
    );

    if (refusal) {
      return {
        message: refusal.message,
        ok: false,
        reference: refusal.reference,
      };
    }

    return {
      message: rpcErrorMessage(error, t("admin.pages.delete.failed"), {
        locale,
        overrides: {
          "not-found": t("admin.pages.delete.errors.not_found"),
          precondition: t("admin.pages.delete.errors.kept"),
        },
      }),
      ok: false,
    };
  }
};
