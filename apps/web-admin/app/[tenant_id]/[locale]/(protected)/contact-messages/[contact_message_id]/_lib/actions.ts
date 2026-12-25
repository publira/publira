"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import {
  assignContactMessage,
  markContactMessageHandled,
  replyToContactMessage,
  updateContactMessageStaffNote,
} from "#lib/contact-message";
import { assertSameOrigin } from "#lib/csrf";
import {
  isFormText,
  optionalRecordId,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

import {
  CONTACT_MESSAGE_REPLY_MAX_LENGTH,
  CONTACT_MESSAGE_STAFF_NOTE_MAX_LENGTH,
} from "../../contact-message-types";

const contactMessageActionSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    contactMessageId: requiredRecordId(
      t("admin.contact_messages.validation.target_missing")
    ),
    publicId: requiredPublicId(
      t("admin.contact_messages.validation.target_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.contact_messages.validation.tenant_missing")
    ),
  });
};

/**
 * `contact_message_id` addresses the message in the API; `public_id` is only
 * the URL the Action redirects back to.
 */
const contactMessageActionFormFields = {
  contactMessageId: { kind: "value", name: "contact_message_id" },
  publicId: { kind: "value", name: "public_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

/**
 * States the message's new state and answers where to go next: the returned
 * state is a failure to show beside the button, and success is the message's
 * public id, for the caller to redirect with.
 *
 * The state is stated rather than toggled because the API takes it that way, so
 * two members of staff working the same inbox cannot undo each other by
 * pressing at once.
 */
const mark = async (
  handled: boolean,
  formData: FormData
): Promise<{ publicId: string } | { state: ActionForm.State }> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await contactMessageActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, contactMessageActionFormFields)
  );

  if (!parsed.success) {
    return {
      state: {
        message: toFormErrorMessage(parsed.error, { locale }),
        ok: false,
      },
    };
  }

  const result = await withAdminSessionReauth(() =>
    markContactMessageHandled(
      {
        handled,
        contactMessageId: parsed.data.contactMessageId,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { state: { message: result.message, ok: false } };
  }

  return { publicId: parsed.data.publicId };
};

// Both redirect back to the message rather than refreshing it: the flash flag
// is what raises the toast, since the button that was pressed is replaced by
// the other one once the state changes.
export const markContactMessageHandledAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  const outcome = await mark(true, formData);

  if ("state" in outcome) {
    return outcome.state;
  }

  redirect(`${encodePath("contact-messages", outcome.publicId)}?handled=1`);
};

export const reopenContactMessageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  const outcome = await mark(false, formData);

  if ("state" in outcome) {
    return outcome.state;
  }

  redirect(`${encodePath("contact-messages", outcome.publicId)}?reopened=1`);
};

const assignActionSchema = async (locale: Locale) => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    contactMessageActionSchema(locale),
  ]);

  return schema.extend({
    assigneeUserId: optionalRecordId(
      t("admin.contact_messages.validation.assignee_invalid")
    ),
  });
};

const assignActionFormFields = {
  ...contactMessageActionFormFields,
  assigneeUserId: { kind: "value", name: "assignee_user_id" },
} as const;

/**
 * States who the message is assigned to, and an empty assignee clears it. The
 * picker and "Assign to me" both post here, the latter with the signed-in
 * account's own id.
 *
 * Redirects back to the message like the handled flag does, so the status and
 * the controls are read again rather than patched in place.
 */
export const assignContactMessageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await assignActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, assignActionFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    assignContactMessage(
      {
        assigneeUserId: parsed.data.assigneeUserId,
        contactMessageId: parsed.data.contactMessageId,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  const flash = parsed.data.assigneeUserId ? "assigned" : "unassigned";
  redirect(
    `${encodePath("contact-messages", parsed.data.publicId)}?${flash}=1`
  );
};

const staffNoteActionSchema = async (locale: Locale) => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    contactMessageActionSchema(locale),
  ]);

  return schema.extend({
    // Counted in code points rather than by `.max()`, which counts UTF-16 code
    // units and would refuse a note full of emoji the API still accepts.
    staffNote: z.preprocess(
      (value) => (isFormText(value) ? value.trim() : ""),
      z.string().refine(
        (value) => [...value].length <= CONTACT_MESSAGE_STAFF_NOTE_MAX_LENGTH,
        t("admin.contact_messages.validation.staff_note_too_long", {
          count: String(CONTACT_MESSAGE_STAFF_NOTE_MAX_LENGTH),
        })
      )
    ),
  });
};

const staffNoteActionFormFields = {
  ...contactMessageActionFormFields,
  staffNote: { kind: "value", name: "staff_note" },
} as const;

/**
 * Replaces the message's staff note with the one posted, and an empty note
 * clears it: the API keeps one shared current note, not a history.
 *
 * Redirects back to the message like the other actions on it, so the note is
 * read again rather than kept as the field last held it.
 */
export const updateContactMessageStaffNoteAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await staffNoteActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, staffNoteActionFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    updateContactMessageStaffNote(
      {
        contactMessageId: parsed.data.contactMessageId,
        staffNote: parsed.data.staffNote,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  const flash = parsed.data.staffNote ? "note_saved" : "note_cleared";
  redirect(
    `${encodePath("contact-messages", parsed.data.publicId)}?${flash}=1`
  );
};

const replyActionSchema = async (locale: Locale) => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    contactMessageActionSchema(locale),
  ]);

  return schema.extend({
    // The reader's own form bounds the message the same way: required once
    // trimmed, and counted in code points as the API counts characters.
    body: z.preprocess(
      (value) => (isFormText(value) ? value.trim() : ""),
      z
        .string()
        .min(1, t("admin.contact_messages.reply.validation.body_required"))
        .refine(
          (value) => [...value].length <= CONTACT_MESSAGE_REPLY_MAX_LENGTH,
          t("admin.contact_messages.reply.validation.body_too_long", {
            count: String(CONTACT_MESSAGE_REPLY_MAX_LENGTH),
          })
        )
    ),
  });
};

const replyActionFormFields = {
  ...contactMessageActionFormFields,
  body: { kind: "value", name: "body" },
} as const;

/**
 * Sends the reader an answer: the API stores it under the message, marks the
 * message handled, and mails it afterwards.
 *
 * Redirects back to the message like the other actions on it, so the new entry
 * and the handled state are read again rather than drawn from what was typed.
 */
export const replyToContactMessageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await replyActionSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, replyActionFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    replyToContactMessage(
      {
        body: parsed.data.body,
        contactMessageId: parsed.data.contactMessageId,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect(`${encodePath("contact-messages", parsed.data.publicId)}?replied=1`);
};
