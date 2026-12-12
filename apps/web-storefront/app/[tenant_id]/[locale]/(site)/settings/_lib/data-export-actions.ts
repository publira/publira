"use server";

import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requestMyDataExport } from "#lib/data-export";
import type { DataExportRequestOutcome } from "#lib/data-export";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { withLocalePrefix } from "#lib/locale-path";
import { rpcDispositionNotice } from "#lib/rpc-notice";
import { settingsNoticePath, settingsNoticeQuery } from "#lib/settings-notice";
import type { SettingsNotice, SettingsScreen } from "#lib/settings-notice";

const SETTINGS_RETURN_TO = "/settings" satisfies SettingsScreen;

const requestDataExportFormSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * The notice a refused request for the archive is reported with. A refusal
 * the shared RPC copy words — a request past the platform's limit, an outage —
 * keeps that wording.
 */
const dataExportRefusalNotice = (
  refusal: Extract<DataExportRequestOutcome, { ok: false }>["refusal"]
): SettingsNotice => {
  switch (refusal) {
    case "in-progress": {
      return "data_export_in_progress";
    }

    case "storage-not-configured": {
      return "data_export_storage_unavailable";
    }

    default: {
      return rpcDispositionNotice(refusal, "data_export_request_failed");
    }
  }
};

/**
 * Ask for an archive of the signed-in reader's data. The settings screen then
 * shows it being prepared, until the worker has built it and the reader can
 * download it from the same section.
 */
export const requestDataExportAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const parsed = requestDataExportFormSchema.safeParse(
    toFormDataInput(formData, { locale: "value", tenantId: "value" })
  );

  // The form carries nothing a reader types, so a field that fails is one the
  // client tampered with. A tenant ID that failed names no tenant to read the
  // default locale of, so the locale prefix is kept, which the proxy drops
  // again where it names the default.
  if (!parsed.success) {
    const query = settingsNoticeQuery("data_export_request_failed");

    redirect(
      withLocalePrefix(
        submittedLocale,
        null,
        `${SETTINGS_RETURN_TO}?${query.toString()}`
      )
    );
  }

  const { locale, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_RETURN_TO,
    tenantId
  );

  const outcome = await withPublicSessionReauth(
    locale,
    SETTINGS_RETURN_TO,
    () => requestMyDataExport(tenantId, accessToken),
    tenantId
  );

  if (!outcome.ok) {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      SETTINGS_RETURN_TO,
      dataExportRefusalNotice(outcome.refusal)
    );

    redirect(errorPath);
  }

  const successPath = await settingsNoticePath(
    locale,
    tenantId,
    SETTINGS_RETURN_TO,
    "data_export_requested"
  );

  redirect(successPath);
};
