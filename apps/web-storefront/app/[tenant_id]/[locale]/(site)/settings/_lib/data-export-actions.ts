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
import { rpcDispositionNotice } from "#lib/rpc-notice";
import { settingsNoticePath } from "#lib/settings-notice";
import type { SettingsNotice } from "#lib/settings-notice";
import { SETTINGS_RETURN_TO } from "#lib/settings-paths";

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
  // client tampered with. The locale has been read by now, which leaves the
  // tenant ID as the field that failed.
  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      null,
      SETTINGS_RETURN_TO,
      "data_export_request_failed"
    );

    redirect(errorPath);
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
