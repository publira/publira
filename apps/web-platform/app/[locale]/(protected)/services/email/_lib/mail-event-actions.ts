"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { toProviderCredentialUpdates } from "@publira/utils/provider-credential-form";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredTrimmedString, revisionFormSchema } from "#lib/form-schemas";
import { getPlatformLocale } from "#lib/locale";
import {
  getMailEventProvider,
  platformMailEventSettingsCacheTag,
  updatePlatformMailEventSettings,
} from "#lib/mail-event-settings";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";

export const updatePlatformMailEventSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const t = await getMessagesFor(locale);

  const parsed = z
    .object({
      // A checkbox posts "on" when ticked and nothing otherwise.
      enabled: z.preprocess((value) => value === "on", z.boolean()),
      provider: requiredTrimmedString(
        t("platform.settings.mail_events.validation.provider_invalid")
      ),
      revision: revisionFormSchema(
        t("platform.policy.validation.revision_invalid")
      ),
    })
    .safeParse(
      toFormDataInput(formData, {
        enabled: "value",
        provider: "value",
        revision: "value",
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { enabled, provider, revision } = parsed.data;

  const declared = await withPlatformSessionReauth(() =>
    getMailEventProvider(provider, locale)
  );

  if (!declared.ok) {
    return declared;
  }

  const credentials = toProviderCredentialUpdates(
    formData,
    declared.provider.fields,
    {
      enabled,
      requiredMessage: t(
        "platform.settings.mail_events.validation.field_required"
      ),
    }
  );

  if (!credentials.ok) {
    return {
      fieldErrors: credentials.fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformMailEventSettings(
        {
          enabled,
          expectedRevision: revision,
          fields: credentials.fields,
          provider: declared.provider.id,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result) || !result.ok) {
    return result;
  }

  updateTag(platformMailEventSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return { message: t("platform.settings.mail_events.saved"), ok: true };
};
