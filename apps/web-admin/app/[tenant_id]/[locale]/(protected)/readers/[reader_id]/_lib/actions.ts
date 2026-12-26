"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionLocale } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  optionalPlainDate,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { purchasesCacheTag } from "#lib/purchase";
import {
  moderateReader,
  removeReaderIcon,
  resetReaderMfa,
  setReaderBirthDate,
} from "#lib/reader";
import type { ReaderModerationAction } from "#lib/reader";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { tenantMembersCacheTag } from "#lib/tenant-members";

/**
 * The reader an action addresses (`reader_id`), and the public ID its page is
 * found at (`public_id`), which the action redirects back to.
 */
const readerActionSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    publicId: requiredPublicId(t("admin.readers.validation.target_missing")),
    readerId: requiredRecordId(t("admin.readers.validation.target_missing")),
    tenantId: requiredTrimmedString(
      t("admin.readers.validation.tenant_missing")
    ),
  });
};

const readerActionFormFields = {
  publicId: { kind: "value", name: "public_id" },
  readerId: { kind: "value", name: "reader_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

/** The reader's page, with the flash flag that raises its toast. */
const readerPage = (publicId: string, flash: string): string =>
  `${encodePath("readers", publicId)}?${flash}=1`;

/**
 * Runs one moderation action and answers where to go next: the returned state
 * is a failure to show beside the button, and success is the reader's public
 * id, for the caller to redirect with.
 */
const moderate = async (
  action: ReaderModerationAction,
  formData: FormData
): Promise<{ publicId: string } | { state: ActionForm.State }> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await readerActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, readerActionFormFields)
  );

  if (!parsed.success) {
    return {
      state: {
        message: toFormErrorMessage(parsed.error, { locale }),
        ok: false,
      },
    };
  }

  const { readerId, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      moderateReader({ action, readerId, tenantId }, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return { state: result };
  }

  if (!result.ok) {
    return { state: { message: result.message, ok: false } };
  }

  // The account may be a staff member's, whose state and presence the members
  // screen lists.
  updateTag(tenantMembersCacheTag(tenantId));

  // A deletion keeps the reader's purchases, code redemptions, and access
  // tickets but drops who they were, so the reads that name the reader on
  // them are cleared too.
  if (action === "delete") {
    updateTag(purchasesCacheTag(tenantId));
    updateTag(promotionCodesCacheTag(tenantId));
    updateTag(accessTicketsCacheTag(tenantId));
  }

  return { publicId: parsed.data.publicId };
};

// Suspend and unsuspend redirect back to the page rather than refreshing it:
// the flash flag is what raises the toast, since the button that was pressed
// is replaced by the other one once the status changes.
export const suspendReaderAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  const outcome = await moderate("suspend", formData);

  if ("state" in outcome) {
    return outcome.state;
  }

  redirect(readerPage(outcome.publicId, "suspended"));
};

export const unsuspendReaderAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  const outcome = await moderate("unsuspend", formData);

  if ("state" in outcome) {
    return outcome.state;
  }

  redirect(readerPage(outcome.publicId, "unsuspended"));
};

const birthDateFormFields = {
  ...readerActionFormFields,
  birthDate: { kind: "value", name: "birth_date" },
} as const;

/** An empty date clears the stored one; the API refuses one not yet past. */
export const setReaderBirthDateAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, readerSchema] = await Promise.all([
    getMessagesFor(locale),
    readerActionSchema(locale),
  ]);

  const schema = readerSchema.extend({
    birthDate: optionalPlainDate(t("admin.readers.birth_date_invalid")),
  });

  const parsed = schema.safeParse(
    toFormDataInput(formData, birthDateFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { birthDate, publicId, readerId, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    setReaderBirthDate({ birthDate, readerId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect(readerPage(publicId, "birth_date_updated"));
};

/**
 * Takes down the reader's icon. Every console screen reads the account afresh,
 * so the redirect is all it takes for each of them to draw the stand-in.
 */
export const removeReaderIconAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await readerActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, readerActionFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { publicId, readerId, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    removeReaderIcon({ readerId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect(readerPage(publicId, "icon_removed"));
};

/**
 * Removes the reader's two-step verification, for one who has lost their
 * authenticator and every recovery code.
 */
export const resetReaderMfaAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await readerActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, readerActionFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { publicId, readerId, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      resetReaderMfa({ readerId, tenantId }, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect(readerPage(publicId, "mfa_removed"));
};

export const deleteReaderAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  const outcome = await moderate("delete", formData);

  if ("state" in outcome) {
    return outcome.state;
  }

  // The detail page is gone with the account, so the list confirms it.
  redirect("/readers?deleted=1");
};
