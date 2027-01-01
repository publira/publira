"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionContext } from "#lib/action-messages";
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
import { refusedField, refusedForm } from "#lib/refused-form";
import { checkServiceAccountKey } from "#lib/service-account-key";

import {
  fcmCredentialsFormFields,
  fcmCredentialsFormSchema,
} from "./fcm-form-schemas";

export const saveFcmCredentialsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    fcmCredentialsFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, fcmCredentialsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, fcmCredentialsFormFields, { locale });
  }

  const { projectId, serviceAccountFile } = parsed.data;
  const serviceAccountJson = await serviceAccountFile.text();
  const key = await checkServiceAccountKey(serviceAccountJson, locale);

  if (!key.ok) {
    return refusedField("service_account_file", key.message, locale);
  }

  // A key for another project is refused here, where the message can name both.
  if (key.projectId !== projectId) {
    return refusedField(
      "project_id",
      t("admin.settings.mobile_push.validation.project_mismatch", {
        entered: projectId,
        key: key.projectId,
      }),
      locale
    );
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
  const { locale, tenantId } = await getActionContext(formData);

  const result = await withAdminSessionReauth(() =>
    deleteTenantFcmCredentials(tenantId, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantFcmSettingsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  return { message: t("admin.settings.mobile_push.deleted"), ok: true };
};
