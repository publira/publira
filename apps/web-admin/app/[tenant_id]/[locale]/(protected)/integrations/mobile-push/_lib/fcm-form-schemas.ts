import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  MAX_SERVICE_ACCOUNT_KEY_BYTES,
  SERVICE_ACCOUNT_KEY_TOO_LARGE,
} from "#lib/service-account-key";

export const fcmCredentialsFormFields = {
  projectId: { kind: "value", name: "project_id" },
  serviceAccountFile: { kind: "file", name: "service_account_file" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

export const fcmCredentialsFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    projectId: requiredTrimmedString(
      t("admin.settings.mobile_push.validation.project_id_required")
    ),
    serviceAccountFile: z
      .custom<File>((value) => value instanceof File, {
        error: t("admin.settings.mobile_push.validation.file_required"),
      })
      .refine(
        (file) => file.size <= MAX_SERVICE_ACCOUNT_KEY_BYTES,
        t(SERVICE_ACCOUNT_KEY_TOO_LARGE)
      ),
    tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
  });
};

export const fcmDeleteFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
  });
};
