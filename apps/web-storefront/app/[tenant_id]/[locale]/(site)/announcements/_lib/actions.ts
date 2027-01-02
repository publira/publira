"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { validationErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  announcementsCacheTag,
  getMyAnnouncement,
  markAllAnnouncementsAsRead,
  markAnnouncementAsRead,
} from "#lib/announcements";
import { tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { notificationsCacheTag } from "#lib/notification";
import { toSafeOperatorLinkUrl } from "#lib/operator-link";
import { tenantLocalePath } from "#lib/tenant-locale-path";

const ANNOUNCEMENTS_RETURN_TO = "/announcements";

/** No copy: the page's unread marks and count show the write went through. */
const MARKED_AS_READ: ActionForm.State = { message: "", ok: true };

/** The API marks the announcement's notification read too, which the bell counts. */
const dropReadStateCaches = (tenantId: string): void => {
  updateTag(announcementsCacheTag(tenantId));
  updateTag(notificationsCacheTag(tenantId));
};

const announcementIdFormSchema = z.string().trim().min(1).max(64);

const markAnnouncementAsReadFormSchema = z.object({
  announcementId: announcementIdFormSchema,
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

const markAllAnnouncementsAsReadFormSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

const markAnnouncementAsReadAndNavigateFormSchema = z.object({
  announcementId: announcementIdFormSchema,
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

export const markAnnouncementAsReadAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = markAnnouncementAsReadFormSchema.safeParse(
    toFormDataInput(formData, {
      announcementId: "value",
      locale: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return { message: validationErrorMessage(submittedLocale), ok: false };
  }

  const { announcementId, locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    tenantId
  );

  const result = await withPublicSessionReauth(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    () => markAnnouncementAsRead(tenantId, announcementId, locale, accessToken),
    tenantId
  );

  if (!result.ok) {
    return result;
  }

  dropReadStateCaches(tenantId);

  return MARKED_AS_READ;
};

export const markAllAnnouncementsAsReadAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = markAllAnnouncementsAsReadFormSchema.safeParse(
    toFormDataInput(formData, { locale: "value", tenantId: "value" })
  );

  if (!parsed.success) {
    return { message: validationErrorMessage(submittedLocale), ok: false };
  }

  const { locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    tenantId
  );

  const result = await withPublicSessionReauth(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    () => markAllAnnouncementsAsRead(tenantId, locale, accessToken),
    tenantId
  );

  if (!result.ok) {
    return result;
  }

  dropReadStateCaches(tenantId);

  return MARKED_AS_READ;
};

export const markAnnouncementAsReadAndNavigateAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = markAnnouncementAsReadAndNavigateFormSchema.safeParse(
    toFormDataInput(formData, {
      announcementId: "value",
      locale: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return { message: validationErrorMessage(submittedLocale), ok: false };
  }

  const { announcementId, locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    tenantId
  );

  const read = await withPublicSessionReauth(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    () => getMyAnnouncement(tenantId, announcementId, locale, accessToken),
    tenantId
  );

  if (!read.ok) {
    return read;
  }

  const announcement = read.value;

  if (!announcement) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.not_found"), ok: false };
  }

  const result = await withPublicSessionReauth(
    locale,
    ANNOUNCEMENTS_RETURN_TO,
    () => markAnnouncementAsRead(tenantId, announcementId, locale, accessToken),
    tenantId
  );

  if (!result.ok) {
    return result;
  }

  dropReadStateCaches(tenantId);

  const linkUrl = toSafeOperatorLinkUrl(announcement.linkUrl);

  if (!linkUrl) {
    return MARKED_AS_READ;
  }

  // An operator writes `/series/SR01`, not `/ja/series/SR01`: the destination
  // is the same page in whichever language the reader is already in. An
  // external URL passes through unchanged.
  const destination = await tenantLocalePath(tenantId, locale, linkUrl);
  redirect(destination);
};
