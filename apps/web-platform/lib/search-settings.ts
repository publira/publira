import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import {
  PlatformSearchAnalysisUpdateMode,
  PlatformSearchLocaleAnalysisUpdateMode,
  PlatformSearchBuildState as RpcPlatformSearchBuildState,
  PlatformSearchEngine as RpcPlatformSearchEngine,
} from "@publira/api-client/platform/search";
import type {
  PlatformSearchBuildFailure,
  PlatformSearchLocaleAnalysis,
  PlatformSearchServing as RawPlatformSearchServingMessage,
  PlatformSearchSettings as RawPlatformSearchSettingsMessage,
  TestPlatformSearchConnectionResponse,
} from "@publira/api-client/platform/types";
import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
import { SECRET_UPDATE_MODE_UNCHANGED } from "@publira/utils/secret-update";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { getLocale, getPlatformLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import type {
  PlatformSearchBuildState,
  PlatformSearchEngine,
  PlatformSearchServing,
  PlatformSearchSettings,
} from "./search-settings-shared";
import { resolveAccessToken } from "./session";
import { platformSettingsFailureMessage } from "./settings-error";
import { stepUpCallOptions } from "./step-up";

export type { PlatformSearchSettings } from "./search-settings-shared";

const settingsFields = [
  "engine",
  "url",
  "index",
  "username",
  "password",
  "password_update_mode",
  "expected_revision",
  "analysis",
  "analysis_update_mode",
].map((field) => ({ field }));

/**
 * What a save does to the text analysis: saves `definition`, or goes back to
 * the default. A save that states none keeps the saved one.
 */
export type PlatformSearchAnalysisInput =
  | { definition: string; mode: "replace" }
  | { mode: "default" };

/**
 * What a save does to the text analysis of one language's index: saves
 * `definition` as the language's own, or builds the language from the shared
 * definition again. A language a save names no change for keeps what it has.
 */
export type PlatformSearchLocaleAnalysisInput =
  | { definition: string; locale: Locale; mode: "replace" }
  | { locale: Locale; mode: "shared" };

/** What a save states: the values the form holds. */
export interface PlatformSearchInput {
  analysis?: PlatformSearchAnalysisInput;
  engine: PlatformSearchEngine;
  index: string;
  localeAnalyses?: readonly PlatformSearchLocaleAnalysisInput[];
  password: string;
  passwordUpdateMode: number;
  url: string;
  username: string;
}

export type GetPlatformSearchSettingsResult =
  | { ok: true; settings: PlatformSearchSettings }
  | { message: string; ok: false };

export type UpdatePlatformSearchSettingsResult =
  | { ok: true; settings: PlatformSearchSettings }
  | {
      /** A localized validation message for the refused text analysis. */
      fieldErrors?: { analysis?: string; password?: string };
      message: string;
      ok: false;
    };

/** What the engine answered to a connection test, worded for the screen. */
export interface PlatformSearchTestResult {
  /** Why the test failed, empty when it passed. */
  failure: string;
  /** The plugins every node has, in name order. */
  plugins: string[];
  /** Whether the engine listed its plugins to the user the test signed in as. */
  pluginsListed: boolean;
  /** The product the engine reported, empty when it did not answer. */
  product: string;
  succeeded: boolean;
  version: string;
}

export type TestPlatformSearchConnectionResult =
  | { ok: true; result: PlatformSearchTestResult }
  | { message: string; ok: false };

/** The tag the search settings read is filed under, and their save clears. */
export const platformSearchSettingsCacheTag = "platform:search-settings";

const SEARCH_ENGINE_ENUM: Record<
  PlatformSearchEngine,
  RpcPlatformSearchEngine
> = {
  elasticsearch: RpcPlatformSearchEngine.ELASTICSEARCH,
  opensearch: RpcPlatformSearchEngine.OPENSEARCH,
  sql: RpcPlatformSearchEngine.SQL,
};

/**
 * Unspecified is what the server answers when no engine is saved, which is the
 * SQL engine.
 */
const toEngine = (
  engine: RpcPlatformSearchEngine | undefined
): PlatformSearchEngine => findEnumValue(SEARCH_ENGINE_ENUM, engine) ?? "sql";

const ANALYSIS_MODE_ENUM: Record<
  PlatformSearchAnalysisInput["mode"],
  PlatformSearchAnalysisUpdateMode
> = {
  default: PlatformSearchAnalysisUpdateMode.DEFAULT,
  replace: PlatformSearchAnalysisUpdateMode.REPLACE,
};

/** The update request's analysis fields; none keeps the saved definition. */
const toAnalysisRequest = (analysis?: PlatformSearchAnalysisInput) => {
  if (!analysis) {
    return {};
  }

  return {
    analysis: analysis.mode === "replace" ? analysis.definition : "",
    analysisUpdateMode: ANALYSIS_MODE_ENUM[analysis.mode],
  };
};

const LOCALE_ANALYSIS_MODE_ENUM: Record<
  PlatformSearchLocaleAnalysisInput["mode"],
  PlatformSearchLocaleAnalysisUpdateMode
> = {
  replace: PlatformSearchLocaleAnalysisUpdateMode.REPLACE,
  shared: PlatformSearchLocaleAnalysisUpdateMode.SHARED,
};

const toLocaleAnalysesRequest = (
  localeAnalyses: readonly PlatformSearchLocaleAnalysisInput[] = []
) =>
  localeAnalyses.map((change) => ({
    analysis: change.mode === "replace" ? change.definition : "",
    locale: change.locale,
    mode: LOCALE_ANALYSIS_MODE_ENUM[change.mode],
  }));

const WHITESPACE_RE = /\s/u;

/**
 * `json` laid out two spaces to a level, for the definition to be read and
 * edited. The server answers it compacted. Only the whitespace between tokens
 * changes, so every number keeps the spelling it was saved with, which a
 * round trip through `JSON.parse` would not promise for a large integer.
 */
const indentJson = (json: string): string => {
  let out = "";
  let depth = 0;
  let inString = false;
  let escaped = false;
  const newline = () => `\n${"  ".repeat(depth)}`;

  for (const [index, char] of [...json].entries()) {
    if (inString) {
      out += char;

      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }

      continue;
    }

    switch (char) {
      case '"': {
        inString = true;
        out += char;
        break;
      }

      case "{":
      case "[": {
        const close = char === "{" ? "}" : "]";

        // An empty object or array stays on one line.
        if (
          json
            .slice(index + 1)
            .trimStart()
            .startsWith(close)
        ) {
          out += char;
        } else {
          depth += 1;
          out += char + newline();
        }

        break;
      }

      case "}":
      case "]": {
        if (out.endsWith("{") || out.endsWith("[")) {
          out += char;
        } else {
          depth -= 1;
          out += newline() + char;
        }

        break;
      }

      case ",": {
        out += char + newline();
        break;
      }

      case ":": {
        out += ": ";
        break;
      }

      default: {
        if (!WHITESPACE_RE.test(char)) {
          out += char;
        }
      }
    }
  }

  return out;
};

const BUILD_STATE_ENUM: Record<
  PlatformSearchBuildState,
  RpcPlatformSearchBuildState
> = {
  building: RpcPlatformSearchBuildState.BUILDING,
  failed: RpcPlatformSearchBuildState.FAILED,
  serving: RpcPlatformSearchBuildState.SERVING,
};

const toBuildState = (
  state: RpcPlatformSearchBuildState | undefined
): PlatformSearchBuildState =>
  findEnumValue(BUILD_STATE_ENUM, state) ?? "serving";

type RawPlatformSearchServing = Pick<
  RawPlatformSearchServingMessage,
  "engine" | "index" | "revision" | "since" | "url"
>;

type RawPlatformSearchSettings = Pick<
  RawPlatformSearchSettingsMessage,
  | "analysis"
  | "buildState"
  | "defaultAnalysis"
  | "engine"
  | "hasPassword"
  | "index"
  | "revision"
  | "url"
  | "username"
> & {
  buildFailure?: Pick<PlatformSearchBuildFailure, "error" | "failedAt">;
  localeAnalyses?: Pick<PlatformSearchLocaleAnalysis, "analysis" | "locale">[];
  serving?: RawPlatformSearchServing;
};

const toServing = (
  serving?: RawPlatformSearchServing
): PlatformSearchServing => ({
  engine: toEngine(serving?.engine),
  index: serving?.index ?? "",
  revision: serving?.revision ?? 0n,
  since: serving?.since ?? "",
  url: serving?.url ?? "",
});

/**
 * The languages' own definitions by language. A locale this console does not
 * know, which a newer server could list, has no tab to show it in.
 */
const toLocaleAnalyses = (
  settings?: Pick<RawPlatformSearchSettings, "localeAnalyses">
): PlatformSearchSettings["localeAnalyses"] => {
  const byLocale: PlatformSearchSettings["localeAnalyses"] = {};

  for (const { analysis, locale } of settings?.localeAnalyses ?? []) {
    const code = parseLocale(locale);

    if (code) {
      byLocale[code] = indentJson(analysis);
    }
  }

  return byLocale;
};

const toBuildFailure = (
  failure?: Pick<PlatformSearchBuildFailure, "error" | "failedAt">
): PlatformSearchSettings["buildFailure"] => ({
  error: failure?.error ?? "",
  failedAt: failure?.failedAt ?? "",
});

export const toPlatformSearchSettings = (
  settings?: RawPlatformSearchSettings
): PlatformSearchSettings => {
  const buildState = toBuildState(settings?.buildState);

  return {
    buildState,
    analysis: indentJson(settings?.analysis ?? ""),
    buildFailure:
      buildState === "failed" ? toBuildFailure(settings?.buildFailure) : null,
    defaultAnalysis: settings?.defaultAnalysis ?? false,
    engine: toEngine(settings?.engine),
    hasPassword: settings?.hasPassword ?? false,
    index: settings?.index ?? "",
    localeAnalyses: toLocaleAnalyses(settings),
    revision: settings?.revision ?? 0n,
    serving: toServing(settings?.serving),
    url: settings?.url ?? "",
    username: settings?.username ?? "",
  };
};

/**
 * The message for a `SEARCH_TEST_*` reason, which the connection test answers
 * with and the audit log records. Anything else is not a reason this console
 * knows, and answers `undefined`.
 */
export const searchTestFailureMessage = async (
  reason: string,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  switch (reason) {
    case "SEARCH_TEST_NOT_A_SEARCH_ENGINE": {
      return t("platform.search.test.reasons.not_a_search_engine");
    }

    // No test fails for it any more, but the audit log keeps the entries of
    // the tests that did while the default analysis needed both plugins.
    case "SEARCH_TEST_PLUGIN_MISSING": {
      return t("platform.search.test.reasons.plugin_missing");
    }

    case "SEARCH_TEST_UNAUTHORIZED": {
      return t("platform.search.test.reasons.unauthorized");
    }

    case "SEARCH_TEST_UNREACHABLE": {
      return t("platform.search.test.reasons.unreachable");
    }

    case "SEARCH_TEST_WRONG_PRODUCT": {
      return t("platform.search.test.reasons.wrong_product");
    }

    default: {
      return undefined;
    }
  }
};

const toTestResult = async (
  response: Pick<
    TestPlatformSearchConnectionResponse,
    "plugins" | "pluginsListed" | "product" | "reason" | "succeeded" | "version"
  >,
  locale: Locale
): Promise<PlatformSearchTestResult> => {
  const result = {
    plugins: response.plugins,
    pluginsListed: response.pluginsListed,
    product: response.product,
    succeeded: response.succeeded,
    version: response.version,
  };

  if (response.succeeded) {
    return { ...result, failure: "" };
  }

  const t = await getMessagesFor(locale);

  return {
    ...result,
    failure:
      (await searchTestFailureMessage(response.reason, locale)) ??
      t("platform.search.test.reasons.unknown"),
  };
};

/** A refused write, with the analysis error when the definition was refused. */
interface SearchSettingsWriteFailure {
  fieldErrors?: { analysis?: string };
  message: string;
  ok: false;
}

const writeFailure = async (
  cause: unknown,
  locale: Locale,
  fallback: string,
  analysisFields: readonly string[] = ["analysis"]
): Promise<SearchSettingsWriteFailure> => {
  rethrowReauthenticationRequiredRpcError(cause);
  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);
  const t = await getMessagesFor(locale);

  const failure: SearchSettingsWriteFailure = {
    message: await platformSettingsFailureMessage(cause, locale, fallback, {
      fields: [
        ...settingsFields,
        ...analysisFields.map((field) => ({ field })),
      ],
      preconditionMessage: t("platform.search.errors.save_conflict"),
    }),
    ok: false,
  };

  if (analysisFields.some((field) => rpcErrorHasFieldViolation(cause, field))) {
    failure.fieldErrors = { analysis: t("errors.validation") };
  }

  return failure;
};

const getPlatformSearchSettingsForLocale = async (
  locale: Locale
): Promise<CachedRead<GetPlatformSearchSettingsResult>> => {
  "use cache";
  cacheTag(platformSearchSettingsCacheTag);

  try {
    const response = await apiClient.searchSettings.getPlatformSearchSettings(
      {},
      withServiceHeaders()
    );

    const settings = toPlatformSearchSettings(response.settings);

    // The worker finishes a build without a write through this console, and
    // retries a failed one on its next pass, so while either is pending the
    // entry is kept no longer than the screen's own refresh asks it again.
    if (settings.buildState === "serving") {
      cacheLife(SHARED_READ_CACHE_LIFE);
    } else {
      cacheLife("seconds");
    }

    return { ok: true, settings };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the settings come back as
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.search.load_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The session check shared by {@link getPlatformSearchSettings} and
 * {@link getPlatformSearchSettingsForCookieLocale}.
 */
const readPlatformSearchSettings = async (
  locale: Locale
): Promise<GetPlatformSearchSettingsResult> => {
  await verifyPlatformSession();

  return settleCachedRead(await getPlatformSearchSettingsForLocale(locale));
};

/**
 * The search settings, for their screen and the setup checklist, together
 * with the configuration the search answers from and where a build of the
 * saved one stands. The password never leaves the API: the answer says only
 * whether one is set.
 *
 * Read with the service credential: the settings are the same for every
 * operator, so one entry serves all of them. The locale is the `[locale]`
 * root segment, which keys the cached error copy.
 */
export const getPlatformSearchSettings =
  async (): Promise<GetPlatformSearchSettingsResult> =>
    readPlatformSearchSettings(await getLocale());

/**
 * {@link getPlatformSearchSettings} for a Server Action.
 *
 * A Server Action cannot read the `[locale]` root parameter, so the cached
 * error copy follows the cookie.
 */
export const getPlatformSearchSettingsForCookieLocale =
  async (): Promise<GetPlatformSearchSettingsResult> =>
    readPlatformSearchSettings(await getPlatformLocale());

/**
 * Save the search settings. `expectedRevision` is the revision the screen was
 * rendered at, so a save based on values another operator has since replaced
 * is refused instead of rolling their change back. The text analysis is kept
 * unless `input.analysis` states it, and each language's unless
 * `input.localeAnalyses` names that language.
 */
export const updatePlatformSearchSettings = async (
  input: PlatformSearchInput,
  expectedRevision: bigint,
  locale: Locale
): Promise<UpdatePlatformSearchSettingsResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.searchSettings.updatePlatformSearchSettings(
        {
          ...toAnalysisRequest(input.analysis),
          engine: SEARCH_ENGINE_ENUM[input.engine],
          expectedRevision,
          index: input.index,
          localeAnalyses: toLocaleAnalysesRequest(input.localeAnalyses),
          password: input.password,
          passwordUpdateMode: input.passwordUpdateMode,
          url: input.url,
          username: input.username,
        },
        await stepUpCallOptions(sessionId)
      );

    return { ok: true, settings: toPlatformSearchSettings(response.settings) };
  } catch (error) {
    const t = await getMessagesFor(locale);

    // The form keeps the stored credential only as it was saved, and the
    // server keeps the password only for the URL it was saved for, so a kept
    // password refused is one saved for another URL.
    if (
      input.passwordUpdateMode === SECRET_UPDATE_MODE_UNCHANGED &&
      rpcErrorHasFieldViolation(error, "password")
    ) {
      return {
        fieldErrors: {
          password: t(
            "platform.search.credentials.errors.password_url_changed"
          ),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return writeFailure(error, locale, t("platform.search.save_failed"), [
      "analysis",
      ...(input.localeAnalyses ?? []).map(
        (_, index) => `locale_analyses[${index}].analysis`
      ),
    ]);
  }
};

/**
 * Ask the engine the form names what it is, with the password the form states
 * or the stored one. The test saves nothing.
 */
export const testPlatformSearchConnection = async (
  input: PlatformSearchInput,
  locale: Locale
): Promise<TestPlatformSearchConnectionResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.searchSettings.testPlatformSearchConnection(
        {
          engine: SEARCH_ENGINE_ENUM[input.engine],
          password: input.password,
          passwordUpdateMode: input.passwordUpdateMode,
          url: input.url,
          username: input.username,
        },
        buildSessionHeaders(sessionId)
      );

    return { ok: true, result: await toTestResult(response, locale) };
  } catch (error) {
    const t = await getMessagesFor(locale);

    return writeFailure(error, locale, t("platform.search.test.failed"));
  }
};
