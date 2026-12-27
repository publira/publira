import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { PlatformWebPushSettings as RawPlatformWebPushSettingsMessage } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";

/** What the console shows of the Web Push identity; never the private key. */
export interface PlatformWebPushSettings {
  /** Whether a subject is saved, which is what turns Web Push on. */
  configured: boolean;
  subject: string;
  /** The revision the row was read at. */
  revision: bigint;
}

export type GetPlatformWebPushSettingsResult =
  | { ok: true; settings: PlatformWebPushSettings }
  | { message: string; ok: false; requiresSignIn: boolean };

export type UpdatePlatformWebPushSubjectResult =
  | { ok: true; settings: PlatformWebPushSettings }
  | { message: string; ok: false };

/**
 * The tag the Web Push settings read is filed under, and a save clears.
 * `publiractl` saves the subject without this console, so the read also
 * declares `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const platformWebPushSettingsCacheTag = "platform:webpush-settings";

export const toPlatformWebPushSettings = (
  settings?: Pick<
    RawPlatformWebPushSettingsMessage,
    "hasSubject" | "revision" | "subject"
  >
): PlatformWebPushSettings => ({
  configured: settings?.hasSubject ?? false,
  revision: settings?.revision ?? 0n,
  subject: settings?.subject ?? "",
});

const getPlatformWebPushSettingsForSession = async (
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetPlatformWebPushSettingsResult>> => {
  "use cache: private";
  cacheTag(platformWebPushSettingsCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!sessionId) {
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.webPushSettings.getPlatformWebPushSettings(
      {},
      buildSessionHeaders(sessionId)
    );

    return {
      ok: true,
      settings: toPlatformWebPushSettings(response.settings),
    };
  } catch (error) {
    // A failed read must not be cached: the client router would replay it
    // after the API recovers.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.webpush.load_failed"), {
        locale,
        overrides: {
          // While no key pair is stored, the read is refused when the API has
          // no key to seal the first save's private half with.
          precondition: t("platform.webpush.errors.encryption_unavailable"),
        },
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getPlatformWebPushSettings = async (
  locale: Locale
): Promise<GetPlatformWebPushSettingsResult> =>
  settleCachedRead(
    await getPlatformWebPushSettingsForSession(
      locale,
      await resolveAccessToken()
    )
  );

/**
 * Save the subject. `expectedRevision` is the revision the screen was rendered
 * at, so a save based on a subject another operator has since replaced is
 * refused instead of rolling their change back.
 */
export const updatePlatformWebPushSubject = async (
  subject: string,
  expectedRevision: bigint,
  locale: Locale
): Promise<UpdatePlatformWebPushSubjectResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.webPushSettings.updatePlatformWebPushSubject(
        { expectedRevision, subject },
        buildSessionHeaders(sessionId)
      );

    return {
      ok: true,
      settings: toPlatformWebPushSettings(response.settings),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.webpush.save_failed"), {
        locale,
        overrides: {
          "invalid-argument": t(
            "platform.webpush.form.validation.subject_invalid"
          ),
          precondition: t("platform.webpush.errors.save_conflict"),
        },
      }),
      ok: false,
    };
  }
};
