"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantCommunityLimitsCacheTag,
  updateTenantCommunityLimitSettings,
} from "#lib/tenant-community-limits";
import {
  tenantRetentionSettingsCacheTag,
  updateTenantRetentionSettings,
} from "#lib/tenant-retention-settings";

import {
  communityLimitsFormFields,
  communityLimitsFormSchema,
  retentionSettingsFormFields,
  retentionSettingsFormSchema,
} from "./policy-form-schemas";

export const updateTenantCommunityLimitsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    communityLimitsFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, communityLimitsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, communityLimitsFormFields, {
      hidden: ["revision"],
      locale,
    });
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantCommunityLimitSettings({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // Read through a shared cache: without this the screen keeps the previous
  // limits, and the revision the next save is checked against, until the entry
  // expires.
  updateTag(tenantCommunityLimitsCacheTag(tenantId));

  return {
    message: t("admin.settings.policy.community.saved"),
    ok: true,
  };
};

export const updateTenantRetentionSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    retentionSettingsFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, retentionSettingsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, retentionSettingsFormFields, {
      hidden: ["revision"],
      locale,
    });
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantRetentionSettings({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantRetentionSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.policy.retention.saved"),
    ok: true,
  };
};
