"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import {
  platformStorageSettingsCacheTag,
  testPlatformStorageConnection,
  updatePlatformStorageSettings,
} from "#lib/storage-settings";
import type {
  PlatformStorageCheckResult,
  PlatformStorageInput,
} from "#lib/storage-settings";

import {
  readServiceAccountKey,
  storageFormFields,
  storageFormSchema,
} from "./form-schemas";
import type { StorageFormValues } from "./form-schemas";

/**
 * A test that ran carries its checks whichever way they went; one the API
 * refused to run carries only the message.
 */
export type PlatformStorageTestState = {
  checks?: PlatformStorageCheckResult[];
  message: string;
  ok: boolean;
} | null;

/**
 * The values a save or a test sends, with the chosen service account key file
 * read into the key it holds. A file that is not a service account key is
 * refused here, where the message can say so in the operator's language.
 */
const toStorageInput = async (
  data: StorageFormValues,
  locale: Locale
): Promise<
  { input: PlatformStorageInput; ok: true } | { message: string; ok: false }
> => {
  const key = data.serviceAccountKeyFile
    ? await readServiceAccountKey(data.serviceAccountKeyFile, locale)
    : { key: "", ok: true as const };

  if (!key.ok) {
    return key;
  }

  return {
    input: {
      accessKeyId: data.accessKeyId,
      backend: data.backend,
      bucket: data.bucket,
      endpoint: data.endpoint,
      forcePathStyle: data.forcePathStyle,
      publicBaseUrl: data.publicBaseUrl,
      region: data.region,
      secretAccessKey: data.secretAccessKey,
      secretAccessKeyUpdateMode: data.secretAccessKeyUpdateMode,
      serviceAccountKey: key.key,
      serviceAccountKeyUpdateMode: data.serviceAccountKeyUpdateMode,
    },
    ok: true,
  };
};

const parseStorageForm = async (formData: FormData) => {
  const locale = await getPlatformLocale();
  const schema = await storageFormSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, storageFormFields));

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false as const,
    };
  }

  const input = await toStorageInput(parsed.data, locale);

  if (!input.ok) {
    return input;
  }

  return {
    locale,
    input: input.input,
    ok: true as const,
    revision: parsed.data.revision,
  };
};

export const updatePlatformStorageSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const form = await parseStorageForm(formData);

  if (!form.ok) {
    return { message: form.message, ok: false };
  }

  const { input, locale, revision } = form;

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformStorageSettings(input, revision, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformStorageSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  const t = await getMessagesFor(locale);

  return { message: t("platform.storage.saved"), ok: true };
};

export const testPlatformStorageConnectionAction = async (
  _prevState: PlatformStorageTestState,
  formData: FormData
): Promise<PlatformStorageTestState> => {
  await assertSameOrigin();
  const form = await parseStorageForm(formData);

  if (!form.ok) {
    return { message: form.message, ok: false };
  }

  const { input, locale } = form;

  const result = await withPlatformSessionReauth(() =>
    testPlatformStorageConnection(input, locale)
  );

  // The API records a failed test as well as a passing one.
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  const t = await getMessagesFor(locale);

  return {
    checks: result.checks,
    message: result.succeeded
      ? t("platform.storage.test.succeeded")
      : t("platform.storage.test.failed_checks"),
    ok: result.succeeded,
  };
};
