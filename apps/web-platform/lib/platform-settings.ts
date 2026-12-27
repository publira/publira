import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { DEFAULT_TIME_ZONE } from "@publira/utils";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import {
  HELP_LINK_CUSTOM_BASE_URL_VIOLATION,
  toHelpLinkPolicy,
  toHelpLinkPolicyMessage,
} from "./help-link-policy";
import type { HelpLinkPolicy } from "./help-link-policy-shared";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";
import { platformSettingsFailureMessage } from "./settings-error";

export type GetPlatformSettingsResult =
  | {
      /** ISO 4217 code of the currency a tenant with no payment settings sells in. */
      defaultCurrency: string;
      /**
       * Whether a tenant that sells in `defaultCurrency` has a purchase, which
       * keeps the currency as it is.
       */
      defaultCurrencyLocked: boolean;
      defaultLocale: Locale;
      defaultTimezone: string;
      /**
       * Where the Platform Console's Help links lead. Absent when the response
       * carries no policy this build knows, which leaves the screen nothing to
       * start the choice on.
       */
      helpLinkPolicy?: HelpLinkPolicy;
      ok: true;
    }
  | {
      /**
       * No `defaultLocale` and no `defaultCurrency`. A read that failed has no
       * saved value to report, and naming one anyway is how the settings screen
       * would come to save a value nobody chose over the stored one.
       */
      defaultTimezone: string;
      message: string;
      ok: false;
    };

export type UpdatePlatformDefaultTimezoneResult =
  | { defaultTimezone: string; ok: true }
  | { message: string; ok: false };

export type UpdatePlatformDefaultLocaleResult =
  | { defaultLocale: Locale; ok: true }
  | { message: string; ok: false };

export type UpdatePlatformDefaultCurrencyResult =
  | { defaultCurrency: string; ok: true }
  | { message: string; ok: false };

export type UpdatePlatformHelpLinkPolicyResult =
  | { helpLinkPolicy: HelpLinkPolicy; ok: true }
  | {
      /** A message for the custom base field, when the server refused it. */
      customBaseUrlError?: string;
      message: string;
      ok: false;
    };

/**
 * Tag the shared settings reads carry, so `updateTag` in the Server Action
 * replaces the saved value for every operator — both on the settings screen and
 * on the console screens that format their timestamps with it.
 */
export const platformSettingsCacheTag = "platform:settings";

/**
 * The settings error helper uses field violations and stable reasons to choose
 * catalog copy, then falls back to the shared RPC wording.
 *
 * `conflictMessage` replaces the `precondition` wording for a save the server
 * refused because the settings row moved on. A read has no such category, so it
 * passes none.
 */
const parseErrorMessage = async (
  cause: unknown,
  fallback: string,
  locale: Locale,
  conflictMessage?: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return platformSettingsFailureMessage(cause, locale, fallback, {
    fields: [
      {
        field: "default_timezone",
        message: t("platform.settings.validation.timezone_invalid"),
      },
      {
        field: "default_locale",
        message: t("platform.settings.validation.locale_required"),
      },
      {
        field: "default_currency",
        message: t("platform.settings.errors.currency_invalid"),
      },
    ],
    preconditionMessage: conflictMessage,
  });
};

const getPlatformSettingsForLocale = async (
  locale: Locale
): Promise<CachedRead<GetPlatformSettingsResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformSettingsCacheTag);

  try {
    const response = await apiClient.settings.getPlatformSettings(
      {},
      withServiceHeaders()
    );

    const defaultLocale = parseLocale(response.settings?.defaultLocale.trim());
    const defaultCurrency = response.settings?.defaultCurrency.trim();

    if (defaultLocale === undefined || !defaultCurrency) {
      // `default_locale` is documented as never empty and already resolved
      // against the platform default, so a code that fails to parse is one
      // this build has no catalog for. `default_currency` is never empty
      // either, and an empty one is no currency to show or keep.
      dropFailedCacheEntry();
      const t = await getMessagesFor(locale);

      return {
        defaultTimezone: DEFAULT_TIME_ZONE,
        message: t("platform.settings.load_failed"),
        ok: false,
      };
    }

    return {
      defaultCurrency,
      defaultLocale,
      defaultCurrencyLocked: response.settings?.defaultCurrencyLocked ?? false,
      defaultTimezone:
        response.settings?.defaultTimezone.trim() || DEFAULT_TIME_ZONE,
      helpLinkPolicy: toHelpLinkPolicy(response.settings?.helpLinkPolicy),
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. A failed read stands in with the fallback zone, so the entry is
    // dropped too: the console would keep formatting timestamps with the
    // stand-in after the API recovers, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      defaultTimezone: DEFAULT_TIME_ZONE,
      message: await parseErrorMessage(
        error,
        t("platform.settings.load_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The saved platform settings, for the General settings screen and the setup
 * checklist.
 *
 * Read with the service credential: the settings are the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformSettings =
  async (): Promise<GetPlatformSettingsResult> => {
    await verifyPlatformSession();

    return settleCachedRead(
      await getPlatformSettingsForLocale(await getLocale())
    );
  };

/**
 * The saved display zone, with no copy attached so reading it needs no locale.
 *
 * {@link getPlatformSettings} words its failures, which a caller after the
 * zone alone has no use for: this read answers the stored zone or `null`, and
 * {@link getPlatformDisplayTimeZone} decides what a missing answer means.
 */
const readPlatformDefaultTimezone = async (): Promise<string | null> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformSettingsCacheTag);

  try {
    const response = await apiClient.settings.getPlatformSettings(
      {},
      withServiceHeaders()
    );

    return response.settings?.defaultTimezone.trim() || DEFAULT_TIME_ZONE;
  } catch {
    dropFailedCacheEntry();

    return null;
  }
};

/**
 * Display zone for the platform console itself (dashboard, audit log, user
 * filters). A failed read degrades to {@link DEFAULT_TIME_ZONE} rather than to
 * the host's zone, so the wall clock never depends on where the container runs.
 */
export const getPlatformDisplayTimeZone = async (): Promise<string> => {
  await verifyPlatformSession();

  return (await readPlatformDefaultTimezone()) ?? DEFAULT_TIME_ZONE;
};

interface StoredPlatformSettings {
  defaultCurrency: string;
  defaultCurrencyLocked: boolean;
  defaultLocale: Locale;
  defaultTimezone: string;
  /** Version of the row these values came from, sent back with the save. */
  revision: bigint;
}

/**
 * The saved settings row, read straight from the API instead of through the
 * cached {@link getPlatformSettings}.
 *
 * `UpdatePlatformSettings` writes the whole row and requires both fields, so a
 * save that changes one of them has to name the other. The stored value is the
 * one to send back: the settings screen's copy can be minutes old, and posting
 * that back would revert what another session saved in the meantime.
 *
 * The currency is the exception: the API keeps the stored one when a save names
 * none, so only {@link updatePlatformDefaultCurrency} sends it, and a locale or
 * time zone save cannot write back a currency this read is already behind on.
 *
 * The revision comes along for the window this read cannot close by itself —
 * another session saving between it and the write. The server compares it
 * against the locked row and refuses the save instead of writing the value read
 * here over the newer one.
 */
const readStoredPlatformSettings = async (
  sessionId: string
): Promise<StoredPlatformSettings | null> => {
  const current = await apiClient.settings.getPlatformSettings(
    {},
    buildSessionHeaders(sessionId)
  );

  const defaultTimezone = current.settings?.defaultTimezone.trim();
  const defaultLocale = current.settings?.defaultLocale.trim();
  const defaultCurrency = current.settings?.defaultCurrency.trim();
  const revision = current.settings?.revision;

  if (!(defaultTimezone && defaultLocale && defaultCurrency && revision)) {
    return null;
  }

  const parsedLocale = parseLocale(defaultLocale);

  if (parsedLocale === undefined) {
    return null;
  }

  return {
    defaultCurrencyLocked: current.settings?.defaultCurrencyLocked ?? false,
    defaultLocale: parsedLocale,
    defaultCurrency,
    defaultTimezone,
    revision,
  };
};

export const updatePlatformDefaultTimezone = async (
  defaultTimezone: string,
  locale: Locale
): Promise<UpdatePlatformDefaultTimezoneResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const stored = await readStoredPlatformSettings(sessionId);

    if (!stored) {
      return {
        message: t("platform.settings.timezone_save_failed"),
        ok: false,
      };
    }

    const response = await apiClient.settings.updatePlatformSettings(
      {
        defaultTimezone,
        defaultLocale: stored.defaultLocale,
        expectedRevision: stored.revision,
      },
      buildSessionHeaders(sessionId)
    );

    return {
      defaultTimezone:
        response.settings?.defaultTimezone.trim() || DEFAULT_TIME_ZONE,
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await parseErrorMessage(
        error,
        t("platform.settings.timezone_save_failed"),
        locale,
        t("platform.settings.errors.save_conflict")
      ),
      ok: false,
    };
  }
};

/**
 * Save the platform-wide default locale.
 *
 * `UpdatePlatformSettings` writes the whole settings row and rejects a blank
 * `default_timezone`, so a locale-only save still has to name a zone —
 * {@link readStoredPlatformSettings} supplies the stored one.
 */
export const updatePlatformDefaultLocale = async (
  defaultLocale: Locale,
  locale: Locale
): Promise<UpdatePlatformDefaultLocaleResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const stored = await readStoredPlatformSettings(sessionId);

    if (!stored) {
      return {
        message: t("platform.settings.locale_save_failed"),
        ok: false,
      };
    }

    const response = await apiClient.settings.updatePlatformSettings(
      {
        defaultLocale,
        defaultTimezone: stored.defaultTimezone,
        expectedRevision: stored.revision,
      },
      buildSessionHeaders(sessionId)
    );

    const saved = parseLocale(response.settings?.defaultLocale.trim());

    if (saved === undefined) {
      return {
        message: t("platform.settings.locale_save_failed"),
        ok: false,
      };
    }

    return { defaultLocale: saved, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // The form offers exactly the supported codes, so an `invalid-argument`
    // here is a forged request rather than something the operator can act on:
    // the shared copy says more than the server's field message would.
    return {
      message: await platformSettingsFailureMessage(
        error,
        locale,
        t("platform.settings.locale_save_failed"),
        {
          fields: [
            {
              field: "default_locale",
              message: t("platform.settings.validation.locale_required"),
            },
          ],
          preconditionMessage: t("platform.settings.errors.save_conflict"),
        }
      ),
      ok: false,
    };
  }
};

/**
 * Save the currency every tenant with no payment settings of its own sells in.
 *
 * The lock is checked against the stored settings before the write, so an
 * operator whose screen predates the first purchase is told why instead of
 * being shown a refusal. The server checks it again as it writes, and refuses
 * a save the lock or another session got to first with the same
 * `failed_precondition` it answers a stale revision with; both mean the screen
 * is behind, so both ask for a reload, which then shows which one it was.
 */
export const updatePlatformDefaultCurrency = async (
  defaultCurrency: string,
  locale: Locale
): Promise<UpdatePlatformDefaultCurrencyResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const stored = await readStoredPlatformSettings(sessionId);

    if (!stored) {
      return {
        message: t("platform.settings.currency_save_failed"),
        ok: false,
      };
    }

    if (
      stored.defaultCurrencyLocked &&
      stored.defaultCurrency !== defaultCurrency
    ) {
      return {
        message: t("platform.settings.errors.default_currency_locked"),
        ok: false,
      };
    }

    const response = await apiClient.settings.updatePlatformSettings(
      {
        defaultCurrency,
        defaultLocale: stored.defaultLocale,
        defaultTimezone: stored.defaultTimezone,
        expectedRevision: stored.revision,
      },
      buildSessionHeaders(sessionId)
    );

    return {
      defaultCurrency:
        response.settings?.defaultCurrency.trim() || defaultCurrency,
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await platformSettingsFailureMessage(
        error,
        locale,
        t("platform.settings.currency_save_failed"),
        {
          fields: [
            {
              field: "default_currency",
              message: t("platform.settings.errors.currency_invalid"),
            },
          ],
          preconditionMessage: t(
            "platform.settings.errors.currency_save_conflict"
          ),
        }
      ),
      ok: false,
    };
  }
};

/**
 * Save where the Platform Console's Help links lead.
 *
 * `UpdatePlatformSettings` requires the language and the time zone, so the
 * stored ones are sent back with the policy, as the other saves on the screen
 * do; the currency is left out, which keeps the stored one.
 *
 * A response that carries no policy is a server that did not save one, as a
 * release before the policy existed answers, so it is reported as a failure
 * rather than as the choice the operator made.
 */
export const updatePlatformHelpLinkPolicy = async (
  helpLinkPolicy: HelpLinkPolicy,
  locale: Locale
): Promise<UpdatePlatformHelpLinkPolicyResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const stored = await readStoredPlatformSettings(sessionId);

    if (!stored) {
      return {
        message: t("platform.settings.help_links_save_failed"),
        ok: false,
      };
    }

    const response = await apiClient.settings.updatePlatformSettings(
      {
        defaultLocale: stored.defaultLocale,
        defaultTimezone: stored.defaultTimezone,
        expectedRevision: stored.revision,
        helpLinkPolicy: toHelpLinkPolicyMessage(helpLinkPolicy),
      },
      buildSessionHeaders(sessionId)
    );

    const saved = toHelpLinkPolicy(response.settings?.helpLinkPolicy);

    if (saved === undefined) {
      return {
        message: t("platform.settings.help_links_save_failed"),
        ok: false,
      };
    }

    return { helpLinkPolicy: saved, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const message = await platformSettingsFailureMessage(
      error,
      locale,
      t("platform.settings.help_links_save_failed"),
      {
        fields: [
          {
            field: HELP_LINK_CUSTOM_BASE_URL_VIOLATION,
            message: t(
              "platform.help_links.validation.custom_base_url_invalid"
            ),
          },
          { field: "help_link_policy.mode" },
        ],
        preconditionMessage: t("platform.settings.errors.save_conflict"),
      }
    );

    return rpcErrorHasFieldViolation(error, HELP_LINK_CUSTOM_BASE_URL_VIOLATION)
      ? { customBaseUrlError: message, ok: false, message }
      : { message, ok: false };
  }
};

/**
 * What the initial setup screen knows about the stored default currency:
 *
 * - `saved`: the currency `publiractl setup` saved, and whether it is locked
 * - `none`: the platform has saved no settings at all, so there is nothing to
 *   keep and the operator chooses one
 * - `failed`: settings are saved but could not be read, so the screen cannot
 *   say which currency it would be replacing
 */
export type PlatformCurrencyForSetup =
  | { defaultCurrency: string; defaultCurrencyLocked: boolean; state: "saved" }
  | { state: "failed" }
  | { state: "none" };

const readStoredCurrency = async (): Promise<{
  defaultCurrency: string;
  defaultCurrencyLocked: boolean;
} | null> => {
  try {
    const response = await apiClient.settings.getPlatformSettings(
      {},
      withServiceHeaders()
    );

    const defaultCurrency = response.settings?.defaultCurrency.trim();

    return defaultCurrency
      ? {
          defaultCurrency,
          defaultCurrencyLocked:
            response.settings?.defaultCurrencyLocked ?? false,
        }
      : null;
  } catch {
    // Called inside a `"use cache"` scope, which cannot rethrow; the caller
    // works out what a missing answer means.
    return null;
  }
};

/**
 * Whether the platform has a settings row, as `CheckSetupStatus` tells it: it
 * answers no language only when there is none. `null` when it cannot be asked.
 */
const hasSavedSettings = async (): Promise<boolean | null> => {
  try {
    const status = await apiClient.setup.checkSetupStatus({});

    return status.defaultLocale.trim() !== "";
  } catch {
    // Inside a `"use cache"` scope, as above.
    return null;
  }
};

/**
 * The stored default currency, for the initial setup screen to start on.
 *
 * `CreateInitialUser` saves the currency it is sent over the stored one, and a
 * tenant that has saved no payment settings has its prices read in it, so a
 * screen that started on a currency of its own would reprice that tenant for
 * an operator who only confirmed the form. A locked one is sent as nothing,
 * which keeps it, and so is one that could not be read.
 *
 * `GetPlatformSettings` fails both on a platform that has saved no settings,
 * which is the ordinary state before setup, and on an outage, so a failure is
 * told apart by `CheckSetupStatus` before it is taken for the first.
 *
 * Read without a session, since the screen has none: it renders only while the
 * platform has no operator, and the currency is no secret — every tenant's
 * public site prices in it.
 */
export const getPlatformCurrencyForSetup =
  async (): Promise<PlatformCurrencyForSetup> => {
    "use cache";
    cacheLife(SHARED_READ_CACHE_LIFE);
    cacheTag(platformSettingsCacheTag);

    const stored = await readStoredCurrency();

    if (stored) {
      return { ...stored, state: "saved" };
    }

    if ((await hasSavedSettings()) === false) {
      return { state: "none" };
    }

    dropFailedCacheEntry();

    return { state: "failed" };
  };

/**
 * What the initial setup screen knows about the stored Help link policy:
 *
 * - `saved`: the policy the platform has stored, which is the official
 *   documentation on one that has chosen none
 * - `none`: the platform has saved no settings at all, so the operator chooses
 * - `failed`: settings are saved but their policy could not be read, so the
 *   screen cannot say which choice it would be replacing
 */
export type PlatformHelpLinkPolicyForSetup =
  | { helpLinkPolicy: HelpLinkPolicy; state: "saved" }
  | { state: "failed" }
  | { state: "none" };

/**
 * The stored Help link policy, for the initial setup screen to start on, so
 * confirming the form keeps it. One that could not be read is not offered for
 * change: the fields post nothing, which keeps what is stored.
 *
 * `CheckSetupStatus` carries the policy once a settings row exists and answers
 * no language before that, and it needs no session, which the screen has none
 * of.
 */
export const getPlatformHelpLinkPolicyForSetup =
  async (): Promise<PlatformHelpLinkPolicyForSetup> => {
    "use cache";
    cacheLife(SHARED_READ_CACHE_LIFE);
    cacheTag(platformSettingsCacheTag);

    try {
      const status = await apiClient.setup.checkSetupStatus({});

      if (status.defaultLocale.trim() === "") {
        return { state: "none" };
      }

      const helpLinkPolicy = toHelpLinkPolicy(status.helpLinkPolicy);

      if (helpLinkPolicy !== undefined) {
        return { helpLinkPolicy, state: "saved" };
      }
    } catch {
      // A `"use cache"` scope cannot rethrow; a failed read is the `failed`
      // state below.
    }

    dropFailedCacheEntry();

    return { state: "failed" };
  };
