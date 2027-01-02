"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  checkboxOnFormSchema,
  flagOneFormSchema,
  optionalTrimmedString,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  createPage,
  createPageTranslation,
  createPageVersion,
  deletePage,
  deletePageTranslation,
  getPageForTenant,
  getPageVersion,
  listPageTranslationsForTenant,
  pageCacheTag,
  pagesCacheTag,
  publishPageVersion,
  rollbackPageVersion,
  unpublishPage,
  updatePage,
} from "#lib/page";
import { refusedField, refusedForm } from "#lib/refused-form";
import { TENANT_LEGAL_PAGES_SECTION_ID } from "#lib/tenant-legal-pages-shared";
import { findTenantLocales } from "#lib/tenant-locales";

import {
  isPageSlugConfirmed,
  normalizePageSlugInput,
  pageEditPath,
} from "../page-types";
import type {
  PageDeleteActionState,
  PageFormState,
  ReadPageVersionState,
} from "../page-types";

/**
 * The language of the translation a request names, blank on a page whose
 * default one it means.
 */
const optionalTranslationLocale = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .enum(getLocales(), { error: t("admin.pages.validation.locale_invalid") })
      .optional()
  );
};

const requiredTranslationLocale = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.enum(getLocales(), {
    error: t("admin.pages.validation.locale_invalid"),
  });
};

const requiredTitle = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredTrimmedString(
    t("admin.pages.validation.title_required"),
    255,
    t("admin.pages.validation.title_too_long")
  );
};

/** A body as it was typed: Markdown gives a leading or trailing space meaning. */
const markdownFormSchema = z
  .string()
  .optional()
  .transform((value) => value ?? "");

const createPageSchema = async (locale: Locale) => {
  const [t, title, translationLocale] = await Promise.all([
    getMessagesFor(locale),
    requiredTitle(locale),
    optionalTranslationLocale(locale),
  ]);

  return z.object({
    contentMarkdown: markdownFormSchema,
    displayInFooter: checkboxOnFormSchema,
    slug: requiredTrimmedString(
      t("admin.pages.validation.slug_required"),
      255,
      t("admin.pages.validation.slug_too_long")
    )
      .transform((value) => normalizePageSlugInput(value))
      .refine((value) => value !== "", {
        error: t("admin.pages.validation.slug_required"),
      }),
    title,
    translationLocale,
  });
};

/** The page a request acts on, and the translation of it the screen shows. */
const pageSchema = async (locale: Locale) => {
  const [t, translationLocale] = await Promise.all([
    getMessagesFor(locale),
    optionalTranslationLocale(locale),
  ]);

  return z.object({
    pageId: requiredRecordId(t("admin.pages.validation.update_id_missing")),
    translationLocale,
  });
};

const pageFormFields = {
  pageId: { kind: "value", name: "page_id" },
  translationLocale: { kind: "value", name: "translation_locale" },
} as const;

/** {@link pageSchema}, and one version of that translation. */
const pageVersionSchema = async (locale: Locale) => {
  const [t, page] = await Promise.all([
    getMessagesFor(locale),
    pageSchema(locale),
  ]);

  return page.extend({
    versionId: requiredRecordId(t("admin.pages.validation.version_id_missing")),
  });
};

const pageVersionFormFields = {
  ...pageFormFields,
  versionId: { kind: "value", name: "version_id" },
} as const;

const savePageSchema = async (locale: Locale) => {
  const [page, title] = await Promise.all([
    pageSchema(locale),
    requiredTitle(locale),
  ]);

  return page.extend({
    contentMarkdown: markdownFormSchema,
    displayInFooter: checkboxOnFormSchema,
    // What the edit screen loaded, so the save can tell which half changed.
    initialContentMarkdown: markdownFormSchema,
    initialDisplayInFooter: flagOneFormSchema,
    initialTitle: optionalTrimmedString(),
    title,
  });
};

const toFailure = (message: string): NonNullable<PageFormState> => ({
  message,
  ok: false,
});

/**
 * Why a translation in `translationLocale` cannot be started, or `undefined`
 * when the site offers that language. The API stores a translation in any
 * language this build serves, so the console is what keeps a page from
 * gaining one in a language its readers are never shown. A set that cannot be
 * read refuses rather than guessing.
 */
const unofferedLocaleMessage = async (
  tenantId: string,
  translationLocale: Locale,
  locale: Locale
): Promise<string | undefined> => {
  const [t, locales] = await Promise.all([
    getMessagesFor(locale),
    findTenantLocales(tenantId),
  ]);

  if (!locales) {
    return t("admin.pages.validation.locales_unavailable");
  }

  return locales.supportedLocales.includes(translationLocale)
    ? undefined
    : t("admin.pages.validation.locale_not_offered");
};

export const createPageAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const fields = {
    contentMarkdown: { kind: "value", name: "content_markdown" },
    displayInFooter: { kind: "value", name: "display_in_footer" },
    slug: "value",
    title: "value",
    translationLocale: { kind: "value", name: "translation_locale" },
  } as const;

  const schema = await createPageSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["translationLocale"],
      locale,
    });
  }

  // The page starts in the default language, which the site always offers;
  // a form that names another one was not sent by the create screen.
  if (parsed.data.translationLocale) {
    const unoffered = await unofferedLocaleMessage(
      tenantId,
      parsed.data.translationLocale,
      locale
    );

    if (unoffered) {
      return toFailure(unoffered);
    }
  }

  const result = await withAdminSessionReauth(() =>
    createPage(
      {
        tenantId,
        displayInFooter: parsed.data.displayInFooter,
        slug: parsed.data.slug,
        title: parsed.data.title,
      },
      locale
    )
  );

  if (!result.ok) {
    return result.field === "slug"
      ? refusedField("slug", result.message, locale)
      : toFailure(result.message);
  }

  updateTag(pagesCacheTag(tenantId));

  let flash = "created";

  if (parsed.data.contentMarkdown.trim()) {
    const versionResult = await withAdminSessionReauth(() =>
      createPageVersion(
        {
          tenantId,
          contentMarkdown: parsed.data.contentMarkdown,
          pageId: result.page.id,
          translationLocale: result.page.locale,
        },
        locale
      )
    );

    // The page exists by now, so staying on the create form would offer a
    // second createPage with the same slug. The editor goes to the page all
    // the same, told that its content still has to be saved there.
    if (versionResult.ok) {
      updateTag(pageCacheTag(tenantId, result.page.id));
    } else {
      flash = "created_content_unsaved";
    }
  }

  redirect(pageEditPath(result.page.id, result.page.locale, flash));
};

/**
 * The edit screen's one save, within the translation the screen is showing. The
 * title lives on the translation, Show in footer on the page, and the body on a
 * version. The first two go out in one RPC and the body in another, so each half
 * is written only where the editor changed it and a failure names the half it
 * belongs to — the first can be written before the second fails. The title and
 * Show in footer are each sent only when they changed, so a save never puts back
 * a value someone else changed since this screen loaded.
 */
export const savePageAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const t = await getMessagesFor(locale);

  const fields = {
    ...pageFormFields,
    contentMarkdown: { kind: "value", name: "content_markdown" },
    displayInFooter: { kind: "value", name: "display_in_footer" },
    initialContentMarkdown: {
      kind: "value",
      name: "initial_content_markdown",
    },
    initialDisplayInFooter: {
      kind: "value",
      name: "initial_display_in_footer",
    },
    initialTitle: { kind: "value", name: "initial_title" },
    title: "value",
  } as const;

  const schema = await savePageSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["pageId", "translationLocale"],
      locale,
    });
  }

  const titleChanged = parsed.data.title !== parsed.data.initialTitle;

  const footerChanged =
    parsed.data.displayInFooter !== parsed.data.initialDisplayInFooter;

  const detailsChanged = titleChanged || footerChanged;

  const contentChanged =
    parsed.data.contentMarkdown !== parsed.data.initialContentMarkdown;

  if (detailsChanged) {
    const result = await withAdminSessionReauth(() =>
      updatePage(
        {
          tenantId,
          displayInFooter: footerChanged
            ? parsed.data.displayInFooter
            : undefined,
          pageId: parsed.data.pageId,
          title: titleChanged ? parsed.data.title : undefined,
          translationLocale: parsed.data.translationLocale,
        },
        locale
      )
    );

    if (!result.ok) {
      return toFailure(
        t("admin.pages.workspace.save_failed_details", {
          message: result.message,
        })
      );
    }

    // Also re-renders the screen with this Action's answer, so when the body
    // fails below, the hidden initial_* baseline already holds what was just
    // written and a retry does not send it again.
    updateTag(pagesCacheTag(tenantId));
    updateTag(pageCacheTag(tenantId, parsed.data.pageId));
  }

  if (contentChanged) {
    const result = await withAdminSessionReauth(() =>
      createPageVersion(
        {
          tenantId,
          contentMarkdown: parsed.data.contentMarkdown,
          pageId: parsed.data.pageId,
          translationLocale: parsed.data.translationLocale,
        },
        locale
      )
    );

    if (!result.ok) {
      return toFailure(
        detailsChanged
          ? t("admin.pages.workspace.save_failed_content_after_details", {
              message: result.message,
            })
          : t("admin.pages.workspace.save_failed_content", {
              message: result.message,
            })
      );
    }

    updateTag(pageCacheTag(tenantId, parsed.data.pageId));
  }

  redirect(
    pageEditPath(parsed.data.pageId, parsed.data.translationLocale, "saved")
  );
};

/**
 * Publishes a version. On the tenant's terms of service or privacy policy, a
 * tenant admin's form also says whether readers have to agree to it again
 * (`require_agreement`); every other form leaves the field out, which publishes
 * a correction.
 */
export const publishVersionAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const schema = await pageVersionSchema(locale);

  const parsed = schema
    .extend({ requireAgreement: flagOneFormSchema })
    .safeParse(
      toFormDataInput(formData, {
        ...pageVersionFormFields,
        requireAgreement: { kind: "value", name: "require_agreement" },
      })
    );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { pageId, requireAgreement, translationLocale, versionId } =
    parsed.data;

  const result = await withAdminSessionReauth(() =>
    publishPageVersion(
      {
        pageId,
        requireAgreement,
        tenantId,
        translationLocale,
        versionId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(pagesCacheTag(tenantId));
  updateTag(pageCacheTag(tenantId, pageId));

  redirect(pageEditPath(pageId, translationLocale, "published"));
};

export const unpublishPageAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const schema = await pageSchema(locale);

  const parsed = schema.safeParse(toFormDataInput(formData, pageFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { pageId, translationLocale } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    unpublishPage({ pageId, tenantId, translationLocale }, locale)
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(pagesCacheTag(tenantId));
  updateTag(pageCacheTag(tenantId, pageId));

  redirect(pageEditPath(pageId, translationLocale, "unpublished"));
};

export const rollbackVersionAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const schema = await pageVersionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, pageVersionFormFields)
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { pageId, translationLocale, versionId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    rollbackPageVersion(
      { pageId, tenantId, translationLocale, versionId },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(pageCacheTag(tenantId, pageId));

  redirect(pageEditPath(pageId, translationLocale, "rolled_back"));
};

/**
 * The body of one version, for the editor to load or the comparison to show:
 * the history lists versions without theirs. This Server Action only reads;
 * the same-origin check applies to mutations.
 *
 * The answer is worded in the operator's language, resolved here from the
 * tenant rather than taken from the caller.
 */
export const readPageVersionAction = async (input: {
  pageId: string;
  tenantId: string;
  translationLocale: string;
  versionId: string;
}): Promise<ReadPageVersionState> => {
  const { locale, tenantId } = await getActionContext(input.tenantId);
  const schema = await pageVersionSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const result = await withAdminSessionReauth(() =>
    getPageVersion({ ...parsed.data, tenantId }, locale)
  );

  return result.ok
    ? { contentMarkdown: result.version.contentMarkdown, ok: true }
    : toFailure(result.message);
};

/** Adds a translation of a page in a locale it has none in yet, titled as submitted. */
export const addPageTranslationAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [schema, requiredTitleSchema, requiredLocaleSchema] = await Promise.all(
    [
      pageSchema(locale),
      requiredTitle(locale),
      requiredTranslationLocale(locale),
    ]
  );

  const parsed = schema
    .extend({
      title: requiredTitleSchema,
      translationLocale: requiredLocaleSchema,
    })
    .safeParse(
      toFormDataInput(formData, { ...pageFormFields, title: "value" })
    );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { pageId, title, translationLocale } = parsed.data;

  const unoffered = await unofferedLocaleMessage(
    tenantId,
    translationLocale,
    locale
  );

  if (unoffered) {
    return toFailure(unoffered);
  }

  const result = await withAdminSessionReauth(() =>
    createPageTranslation(
      { pageId, tenantId, title, translationLocale },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(pagesCacheTag(tenantId));
  updateTag(pageCacheTag(tenantId, pageId));

  redirect(pageEditPath(pageId, translationLocale, "translation_added"));
};

/**
 * Deletes the translation the screen is showing, with its versions, and returns
 * to the page's default one. The server refuses to delete a page's last
 * translation, and that refusal is what the form reports.
 */
export const deletePageTranslationAction = async (
  _prevState: PageFormState,
  formData: FormData
): Promise<PageFormState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [schema, requiredLocaleSchema] = await Promise.all([
    pageSchema(locale),
    requiredTranslationLocale(locale),
  ]);

  const parsed = schema
    .extend({ translationLocale: requiredLocaleSchema })
    .safeParse(toFormDataInput(formData, pageFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { pageId, translationLocale } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    deletePageTranslation({ pageId, tenantId, translationLocale }, locale)
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(pagesCacheTag(tenantId));
  updateTag(pageCacheTag(tenantId, pageId));

  redirect(pageEditPath(pageId, undefined, "translation_deleted"));
};

const deletePageSchema = async (locale: Locale) => {
  const page = await pageSchema(locale);

  return page
    .omit({ translationLocale: true })
    .extend({ slugConfirmation: z.string().catch("") });
};

/**
 * The editor of a translation that is published, where its **Unpublish** is.
 * The refusal names no translation, so this one is read again; when that read
 * fails or finds none published any more, the page's default one is opened.
 */
const publishedTranslationPath = async (
  input: { pageId: string; tenantId: string },
  locale: Locale
): Promise<string> => {
  const translations = await listPageTranslationsForTenant(input, locale);

  const published = translations.ok
    ? translations.translations.find(
        (translation) => translation.publishedVersionId
      )
    : undefined;

  return pageEditPath(input.pageId, published?.locale);
};

/**
 * Deletes the page once the slug typed into the dialog is the one it has, then
 * leaves for the page list. The list names the page in its toast from the
 * query string, since no page is left to read its title from.
 */
export const deletePageAction = async (
  _prevState: PageDeleteActionState,
  formData: FormData
): Promise<PageDeleteActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    deletePageSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      pageId: { kind: "value", name: "page_id" },
      slugConfirmation: { kind: "value", name: "slug_confirmation" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { pageId, slugConfirmation } = parsed.data;

  // The tenant comes from the client, and the page is read with the service
  // credential, which answers for any tenant.
  await verifyAdminSession(tenantId);

  const target = await getPageForTenant({ pageId, tenantId }, locale);

  if (!target.ok) {
    return {
      message: target.notFound
        ? t("admin.pages.delete.errors.not_found")
        : target.message,
      ok: false,
    };
  }

  if (!isPageSlugConfirmed(slugConfirmation, target.page.slug)) {
    return {
      message: t("admin.pages.delete.validation.slug_mismatch"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    deletePage({ pageId, tenantId }, locale)
  );

  if (!result.ok) {
    if (!result.reference) {
      return { message: result.message, ok: false };
    }

    const href =
      result.reference === "unpublish"
        ? await publishedTranslationPath({ pageId, tenantId }, locale)
        : `/settings#${TENANT_LEGAL_PAGES_SECTION_ID}`;

    return {
      link: { href, reference: result.reference },
      message: result.message,
      ok: false,
    };
  }

  updateTag(pagesCacheTag(tenantId));
  updateTag(pageCacheTag(tenantId, pageId));

  redirect("/pages?deleted=1");
};
