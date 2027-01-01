import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import type { ResolvedLocaleState } from "@publira/utils/resolved-locale";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildInitialSetupHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import {
  HELP_LINK_CUSTOM_BASE_URL_VIOLATION,
  toHelpLinkPolicyMessage,
} from "./help-link-policy";
import type { HelpLinkPolicy } from "./help-link-policy-shared";
import { getMessagesFor } from "./messages";
import { passwordRefusalMessage } from "./password-refusal";
import { platformSetupStatusCacheTag } from "./setup-status";

/**
 * Setup status is unknown rather than failed when the platform has not been
 * initialized yet: the RPC answers `not_found` before the first tenant exists
 * and `failed_precondition` while bootstrap is still running.
 */
const isSetupStatusUnknownError = (cause: unknown): boolean =>
  isRpcError(cause, Code.NotFound, Code.FailedPrecondition);

/**
 * What `CheckSetupStatus` answers, as the console uses it.
 *
 * `completed` is `null` while the platform has not been initialized yet, and
 * `defaultLocale` is `null` until a language has been saved — which is the same
 * moment, since `CreateInitialUser` writes the settings row.
 */
interface SetupStatusResponse {
  completed: boolean | null;
  defaultLocale: Locale | null;
}

const readSetupStatus = async (): Promise<SetupStatusResponse> => {
  try {
    const response = await apiClient.setup.checkSetupStatus({});

    return {
      completed: response.setupCompleted,
      defaultLocale: parseLocale(response.defaultLocale.trim()) ?? null,
    };
  } catch (error) {
    if (isSetupStatusUnknownError(error)) {
      return { completed: null, defaultLocale: null };
    }

    throw error;
  }
};

/**
 * The setup page needs to distinguish an uninitialized platform from a status
 * it could not read. `null` alone cannot represent both states.
 */
export type SetupStatus =
  | { available: false }
  | { available: true; completed: boolean | null };

export const isSetupCompleted = async (): Promise<SetupStatus> => {
  "use cache: private";
  cacheTag(platformSetupStatusCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  try {
    const { completed } = await readSetupStatus();

    return { available: true, completed };
  } catch {
    // A cache fill must not throw: the page can render its API-unavailable
    // message, while a successful read on the next request replaces it.
    dropFailedCacheEntry();

    return { available: false };
  }
};

/**
 * The last setup state the platform API answered with, for this server process.
 * `undefined` while it has never answered one — a freshly started instance, or
 * one that has only ever seen the API down.
 */
let lastKnownSetupState: boolean | null | undefined;

/**
 * The last answer the platform API gave about the saved default locale, for
 * this server process. It starts `"unknown"` — a freshly started instance, or
 * one that has only ever seen the API down, knows nothing about the saved
 * language and must leave whatever the browser holds alone.
 */
let lastKnownDefaultLocale: ResolvedLocaleState = "unknown";

/**
 * What {@link resolveSetupState} answers.
 *
 * `defaultLocale` is the browser-facing state rather than the raw setting:
 * `"none"` and `"unknown"` are different instructions to
 * `applyResolvedLocaleCookie`, and this module is the only place that knows
 * which of the two an empty answer was.
 */
export interface SetupState {
  completed: boolean | null;
  defaultLocale: ResolvedLocaleState;
}

/**
 * Setup state for `proxy.ts`, which has to keep routing while the platform API
 * is unreachable, so it falls back to the last state the API confirmed.
 *
 * A process that has never had an answer falls back to "completed", so the
 * outage sends the operator to `/login` rather than re-opening the setup form
 * on a platform that was bootstrapped long ago. There is deliberately no TTL on
 * the fallback: the API is asked on every request and only a failure reads the
 * stored value, so a platform that finishes setup is routed on the new state at
 * once.
 *
 * `defaultLocale` rides along because this is the one platform read that
 * happens on every request without a session: the proxy hands it to the browser
 * (`@publira/utils/resolved-locale`), which is how `<html lang>` and the client
 * error boundary come to name the saved language instead of the visitor's. It
 * follows the same rule as the routing state — an outage keeps the last
 * confirmed language rather than dropping to none, because the outage did not
 * change what the platform saved, and a process that has never had an answer
 * says `"unknown"` so the browser keeps what an earlier one published.
 *
 * Only an outage. An answer that names no supported language is an answer, and
 * it replaces the remembered one with `"none"`: a platform whose saved code this
 * build has no catalog for must not have the previous language published on its
 * behalf, and the cookie a previous answer left behind is expired.
 */
export const resolveSetupState = async (): Promise<SetupState> => {
  try {
    const { completed, defaultLocale } = await readSetupStatus();
    lastKnownSetupState = completed;
    lastKnownDefaultLocale = defaultLocale ?? "none";

    return { completed, defaultLocale: lastKnownDefaultLocale };
  } catch (error) {
    // The proxy routes every request on this answer, so a throw would be a
    // bare 500 for the whole console.
    console.warn("[web-platform] checkSetupStatus failed", error);

    return {
      completed: lastKnownSetupState === undefined ? true : lastKnownSetupState,
      defaultLocale: lastKnownDefaultLocale,
    };
  }
};

export type SetupResult =
  | { ok: true }
  | {
      ok: false;
      message: string;
      /** Setup already ran; the caller sends the operator to login instead. */
      alreadyCompleted: boolean;
      /** A message for the Help links base field, when the server refused it. */
      helpLinkCustomBaseUrlError?: string;
    };

export interface CreateInitialUserInput {
  /**
   * ISO 4217 code of the platform default currency the operator chose on the
   * setup form. Absent keeps the stored one, which is how a locked currency is
   * left as it is.
   */
  defaultCurrency?: string;
  /** Platform default language the operator chose on the setup form. */
  defaultLocale: Locale;
  /** IANA zone every tenant created without one starts on. */
  defaultTimezone: string;
  email: string;
  /**
   * Where the Platform Console's Help links lead. Absent keeps the stored
   * policy, which is how one that could not be read is left as it is.
   */
  helpLinkPolicy?: HelpLinkPolicy;
  /** Locale the failure copy is rendered in, not the value being saved. */
  locale: Locale;
  name: string;
  password: string;
}

export const createInitialUser = async ({
  defaultCurrency,
  defaultLocale,
  defaultTimezone,
  email,
  helpLinkPolicy,
  locale,
  name,
  password,
}: CreateInitialUserInput): Promise<SetupResult> => {
  try {
    await apiClient.setup.createInitialUser(
      {
        defaultLocale,
        defaultTimezone,
        email,
        name,
        password,
        defaultCurrency: defaultCurrency ?? "",
        helpLinkPolicy:
          helpLinkPolicy === undefined
            ? undefined
            : toHelpLinkPolicyMessage(helpLinkPolicy),
      },
      await buildInitialSetupHeaders()
    );

    return { ok: true };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    const t = await getMessagesFor(locale);

    const overrides: RpcErrorMessageOverrides = {
      conflict: t("platform.auth.errors.setup_already_completed"),
      // `failed_precondition` is only ever the currency lock: a tenant that
      // sells in the stored currency had a purchase after the screen offered
      // it as changeable.
      precondition: t("platform.auth.errors.setup_currency_locked"),
    };

    // The list offers the runtime's currencies, which the server's table can
    // lag behind; every other field it refuses keeps the shared copy.
    if (rpcErrorHasFieldViolation(error, "default_currency")) {
      overrides["invalid-argument"] = t(
        "platform.settings.errors.currency_invalid"
      );
    }

    // The browser's tz database can name a zone the server's cannot load, and
    // the operator can pick another from the same list.
    if (rpcErrorHasFieldViolation(error, "default_timezone")) {
      overrides["invalid-argument"] = t(
        "platform.auth.setup.validation.timezone_invalid"
      );
    }

    const helpLinkBaseRefused = rpcErrorHasFieldViolation(
      error,
      HELP_LINK_CUSTOM_BASE_URL_VIOLATION
    );

    if (helpLinkBaseRefused) {
      overrides["invalid-argument"] = t(
        "platform.help_links.validation.custom_base_url_invalid"
      );
    }

    const passwordRefusal = await passwordRefusalMessage(
      error,
      "password",
      locale
    );

    if (passwordRefusal) {
      overrides["invalid-argument"] = passwordRefusal;
    }

    const message = rpcErrorMessage(error, t("platform.auth.setup_failed"), {
      locale,
      overrides,
    });

    return {
      // `already_exists` is only ever raised here for "setup already completed"
      // (`server/api/platformapi/setup_handlers.go`).
      alreadyCompleted: rpcErrorDisposition(error) === "conflict",
      helpLinkCustomBaseUrlError: helpLinkBaseRefused ? message : undefined,
      ok: false,
      message,
    };
  }
};
