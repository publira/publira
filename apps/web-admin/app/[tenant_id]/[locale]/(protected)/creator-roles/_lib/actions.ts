"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import {
  createCreatorRole,
  creatorRolesCacheTag,
  deleteCreatorRole,
  reorderCreatorRoles,
  updateCreatorRole,
} from "#lib/creator-roles";
import { CREATOR_ROLE_NAME_MAX_LENGTH } from "#lib/creator-roles-shared";
import { assertSameOrigin } from "#lib/csrf";
import { requiredRecordId, requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { parseReorderForm } from "#lib/reorder-form";

import type { CreatorRoleReorderResult } from "../creator-role-types";

const nameSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredTrimmedString(
    t("admin.creator_roles.validation.name_required"),
    CREATOR_ROLE_NAME_MAX_LENGTH,
    t("admin.creator_roles.validation.name_too_long", {
      count: CREATOR_ROLE_NAME_MAX_LENGTH,
    })
  );
};

const idSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("admin.creator_roles.validation.id_missing"));
};

const createCreatorRoleSchema = async (locale: Locale) =>
  z.object({
    name: await nameSchema(locale),
  });

const renameCreatorRoleSchema = async (locale: Locale) =>
  z.object({
    id: await idSchema(locale),
    name: await nameSchema(locale),
  });

const deleteCreatorRoleSchema = async (locale: Locale) =>
  z.object({
    id: await idSchema(locale),
  });

const rowFormFields = {
  id: { kind: "value", name: "creator_role_id" },
} as const;

export const createCreatorRoleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    createCreatorRoleSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      name: "value",
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { name } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    createCreatorRole({ name, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorRolesCacheTag(tenantId));

  return {
    message: t("admin.creator_roles.created"),
    ok: true,
  };
};

export const renameCreatorRoleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    renameCreatorRoleSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, { ...rowFormFields, name: "value" })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { name, id } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateCreatorRole({ id, name, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorRolesCacheTag(tenantId));

  return {
    message: t("admin.creator_roles.updated"),
    ok: true,
  };
};

export const deleteCreatorRoleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    deleteCreatorRoleSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, rowFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    deleteCreatorRole({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorRolesCacheTag(tenantId));

  return {
    message: t("admin.creator_roles.deleted"),
    ok: true,
  };
};

export const reorderCreatorRolesAction = async (
  formData: FormData
): Promise<CreatorRoleReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = parseReorderForm(formData, {
    expectedIdsField: "expected_creator_role_ids",
    failedMessage: t("admin.creator_roles.reorder_failed"),
    idsField: "creator_role_ids",
  });

  if (!parsed.ok) {
    return { message: parsed.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    reorderCreatorRoles({ ...parsed.value, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorRolesCacheTag(tenantId));

  return { ok: true };
};
