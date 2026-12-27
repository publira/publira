"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { SECRET_UPDATE_MODE_UNCHANGED } from "@publira/utils/secret-update";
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
  getPlatformSearchSettingsForCookieLocale,
  platformSearchSettingsCacheTag,
  testPlatformSearchConnection,
  updatePlatformSearchSettings,
} from "#lib/search-settings";
import type {
  PlatformSearchInput,
  PlatformSearchTestResult,
} from "#lib/search-settings";

import {
  searchAnalysisFormFields,
  searchAnalysisFormSchema,
  searchFormFields,
  searchFormSchema,
} from "./form-schemas";

/**
 * A test that ran carries what the engine answered whichever way it went; one
 * the API refused to run carries only the message.
 */
export type PlatformSearchTestState = {
  message: string;
  ok: boolean;
  result?: PlatformSearchTestResult;
} | null;

const toSearchInput = (
  data: PlatformSearchInput & { revision: bigint }
): PlatformSearchInput => ({
  engine: data.engine,
  index: data.index,
  password: data.password,
  passwordUpdateMode: data.passwordUpdateMode,
  url: data.url,
  username: data.username,
});

const parseSearchForm = async (formData: FormData) => {
  const locale = await getPlatformLocale();
  const schema = await searchFormSchema(locale);

  return {
    locale,
    parsed: schema.safeParse(toFormDataInput(formData, searchFormFields)),
  };
};

export const updatePlatformSearchSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, parsed } = await parseSearchForm(formData);

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformSearchSettings(
        toSearchInput(parsed.data),
        parsed.data.revision,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  updateTag(platformSearchSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  const t = await getMessagesFor(locale);

  return {
    message:
      result.settings.buildState === "building"
        ? t("platform.search.saved_building")
        : t("platform.search.saved"),
    ok: true,
  };
};

/**
 * Save the text analysis the editor holds, or reset it: the shared definition
 * to the default, a language's own to the shared one. The engine, URL, alias,
 * and credential are sent again as they are saved, read at the revision the
 * screen was rendered at, so this form changes the one analysis it is for and
 * nothing else.
 */
export const updatePlatformSearchAnalysisAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [schema, t] = await Promise.all([
    searchAnalysisFormSchema(locale),
    getMessagesFor(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, searchAnalysisFormFields)
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const current = await getPlatformSearchSettingsForCookieLocale();

  if (!current.ok) {
    return { message: current.message, ok: false };
  }

  // The saved values are the ones the request restates, so they have to be
  // the ones the editor was rendered beside: a newer save would otherwise be
  // restated under the old revision, which the API refuses anyway.
  if (current.settings.revision !== parsed.data.revision) {
    return { message: t("platform.search.errors.save_conflict"), ok: false };
  }

  if (current.settings.engine === "sql") {
    return {
      message: t("platform.search.analysis.errors.sql_engine"),
      ok: false,
    };
  }

  const { settings } = current;
  const { analysis, analysisLocale, intent } = parsed.data;

  const change: Pick<PlatformSearchInput, "analysis" | "localeAnalyses"> =
    analysisLocale
      ? {
          localeAnalyses: [
            intent === "replace"
              ? {
                  definition: analysis,
                  locale: analysisLocale,
                  mode: "replace",
                }
              : { locale: analysisLocale, mode: "shared" },
          ],
        }
      : {
          analysis:
            intent === "replace"
              ? { definition: analysis, mode: "replace" }
              : { mode: "default" },
        };

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformSearchSettings(
        {
          ...change,
          engine: settings.engine,
          index: settings.index,
          password: "",
          passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
          url: settings.url,
          username: settings.username,
        },
        parsed.data.revision,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    // The reason sits next to the editor; the form's own message says only
    // that nothing was saved, rather than repeating it.
    return result.fieldErrors?.analysis
      ? {
          fieldErrors: result.fieldErrors,
          message: t("platform.search.analysis.errors.refused"),
          ok: false,
        }
      : { message: result.message, ok: false };
  }

  updateTag(platformSearchSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    message:
      result.settings.buildState === "building"
        ? t("platform.search.analysis.saved_building")
        : t("platform.search.analysis.saved"),
    ok: true,
  };
};

export const testPlatformSearchConnectionAction = async (
  _prevState: PlatformSearchTestState,
  formData: FormData
): Promise<PlatformSearchTestState> => {
  await assertSameOrigin();
  const { locale, parsed } = await parseSearchForm(formData);

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    testPlatformSearchConnection(toSearchInput(parsed.data), locale)
  );

  // The API records a failed test as well as a passing one.
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  const t = await getMessagesFor(locale);
  const { failure, succeeded } = result.result;

  return {
    message: succeeded ? t("platform.search.test.succeeded") : failure,
    ok: succeeded,
    result: result.result,
  };
};
