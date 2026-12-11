"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionLocale } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  deleteTenantFcmCredentials,
  saveTenantFcmCredentials,
  tenantFcmSettingsCacheTag,
} from "#lib/fcm-settings";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import { checkServiceAccountKey } from "#lib/service-account-key";

import {
  fcmCredentialsFormFields,
  fcmCredentialsFormSchema,
  fcmDeleteFormSchema,
} from "./fcm-form-schemas";

export const saveFcmCredentialsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    fcmCredentialsFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, fcmCredentialsFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { projectId, serviceAccountFile, tenantId } = parsed.data;
  const serviceAccountJson = await serviceAccountFile.text();
  const key = checkServiceAccountKey(serviceAccountJson);

  if (!key.ok) {
    return { message: t(key.message), ok: false };
  }

  // A key for another project is refused here, where the message can name both.
  if (key.projectId !== projectId) {
    return {
      message: t("admin.settings.mobile_push.validation.project_mismatch", {
        entered: projectId,
        key: key.projectId,
      }),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    withReauthentication(tenantId, locale, () =>
      saveTenantFcmCredentials(
        { projectId, serviceAccountJson, tenantId },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantFcmSettingsCacheTag(tenantId));

  return { message: t("admin.settings.mobile_push.saved"), ok: true };
};

export const deleteFcmCredentialsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    fcmDeleteFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, fcmCredentialsFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    deleteTenantFcmCredentials(tenantId, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantFcmSettingsCacheTag(tenantId));

  return { message: t("admin.settings.mobile_push.deleted"), ok: true };
};
