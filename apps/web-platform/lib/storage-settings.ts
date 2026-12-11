import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnclassifiedRpcError,
  rpcErrorRawMessage,
} from "@publira/api-client/errors";
import type {
  PlatformStorageCheck,
  PlatformStorageSettings as RawPlatformStorageSettingsMessage,
} from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  resolveAccessToken,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { rethrowUnauthenticatedRpcError } from "./auth-shared";
import { getLocale } from "./locale";
import type { PlatformMessageKey } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { stepUpCallOptions } from "./step-up";
import type { PlatformStorageSettings } from "./storage-settings-shared";

export type { PlatformStorageSettings } from "./storage-settings-shared";

/** What a save and a test both state: the values the form holds. */
export interface PlatformStorageInput {
  accessKeyId: string;
  bucket: string;
  endpoint: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  region: string;
  secretAccessKey: string;
  secretAccessKeyUpdateMode: number;
}

export type GetPlatformStorageSettingsResult =
  | { ok: true; settings: PlatformStorageSettings }
  | { message: string; ok: false };

export type UpdatePlatformStorageSettingsResult =
  | { ok: true; settings: PlatformStorageSettings }
  | { message: string; ok: false };

/** One of the four operations, in the order the test performs them. */
export interface PlatformStorageCheckResult {
  label: string;
  /** Why it failed, or that it was not reached; empty when it succeeded. */
  detail: string;
  status: "failed" | "skipped" | "succeeded";
}

export type TestPlatformStorageConnectionResult =
  | { checks: PlatformStorageCheckResult[]; ok: true; succeeded: boolean }
  | { message: string; ok: false };

/** The tag the storage settings read is filed under, and their save clears. */
export const platformStorageSettingsCacheTag = "platform:storage-settings";

type RawPlatformStorageSettings = Pick<
  RawPlatformStorageSettingsMessage,
  | "accessKeyId"
  | "bucket"
  | "endpoint"
  | "forcePathStyle"
  | "hasSecretAccessKey"
  | "publicBaseUrl"
  | "region"
  | "revision"
>;

export const toPlatformStorageSettings = (
  settings?: RawPlatformStorageSettings
): PlatformStorageSettings => ({
  accessKeyId: settings?.accessKeyId ?? "",
  bucket: settings?.bucket ?? "",
  endpoint: settings?.endpoint ?? "",
  forcePathStyle: settings?.forcePathStyle ?? false,
  hasSecretAccessKey: settings?.hasSecretAccessKey ?? false,
  publicBaseUrl: settings?.publicBaseUrl ?? "",
  region: settings?.region ?? "",
  revision: settings?.revision ?? 0n,
});

/**
 * The message for a `STORAGE_TEST_*` reason, which the connection test answers
 * with and the audit log records. Anything else is not a reason this console
 * knows, and answers `undefined`.
 */
export const storageTestFailureMessage = async (
  reason: string,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  switch (reason) {
    case "STORAGE_TEST_BUCKET_NOT_FOUND": {
      return t("platform.storage.test.reasons.bucket_not_found");
    }

    case "STORAGE_TEST_CONNECTION": {
      return t("platform.storage.test.reasons.connection");
    }

    case "STORAGE_TEST_CREDENTIALS": {
      return t("platform.storage.test.reasons.credentials");
    }

    case "STORAGE_TEST_OBJECT_ALTERED": {
      return t("platform.storage.test.reasons.object_altered");
    }

    case "STORAGE_TEST_OBJECT_MISSING": {
      return t("platform.storage.test.reasons.object_missing");
    }

    case "STORAGE_TEST_PERMISSION": {
      return t("platform.storage.test.reasons.permission");
    }

    case "STORAGE_TEST_TIMEOUT": {
      return t("platform.storage.test.reasons.timeout");
    }

    case "STORAGE_TEST_UNKNOWN": {
      return t("platform.storage.test.reasons.unknown");
    }

    default: {
      return undefined;
    }
  }
};

/**
 * The generated enum numbers `PlatformStorageOperation`, listed in the order
 * the server performs them.
 */
const storageOperations = [1, 2, 3, 4] as const;

const toCheckResults = async (
  checks: Pick<PlatformStorageCheck, "operation" | "reason" | "succeeded">[],
  locale: Locale
): Promise<PlatformStorageCheckResult[]> => {
  const t = await getMessagesFor(locale);

  const operationLabel = (operation: (typeof storageOperations)[number]) => {
    switch (operation) {
      case 1: {
        return t("platform.storage.test.operations.put_object");
      }

      case 2: {
        return t("platform.storage.test.operations.get_object");
      }

      case 3: {
        return t("platform.storage.test.operations.list_objects");
      }

      case 4: {
        return t("platform.storage.test.operations.delete_object");
      }

      default: {
        return String(operation);
      }
    }
  };

  return await Promise.all(
    storageOperations.map(async (operation) => {
      const label = operationLabel(operation);

      const check = checks.find(
        (candidate) => candidate.operation === operation
      );

      if (!check) {
        return {
          label,
          detail: t("platform.storage.test.skipped"),
          status: "skipped" as const,
        };
      }

      if (check.succeeded) {
        return { label, detail: "", status: "succeeded" as const };
      }

      return {
        label,
        detail:
          (await storageTestFailureMessage(check.reason, locale)) ??
          t("platform.storage.test.reasons.unknown"),
        status: "failed" as const,
      };
    })
  );
};

/**
 * The server's validation text names the field it refused and nothing else —
 * never a credential — so it passes through as the actionable detail. Other
 * categories take the shared copy.
 */
const writeFailure = async (
  cause: unknown,
  locale: Locale,
  fallbackKey: PlatformMessageKey
): Promise<{ message: string; ok: false }> => {
  rethrowReauthenticationRequiredRpcError(cause);
  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);
  const t = await getMessagesFor(locale);
  const fallback = t(fallbackKey);

  return {
    message: rpcErrorMessage(cause, fallback, {
      locale,
      overrides: {
        "invalid-argument": rpcErrorRawMessage(cause)?.trim() || fallback,
        precondition: t("platform.storage.save_conflict"),
      },
    }),
    ok: false,
  };
};

const getPlatformStorageSettingsForLocale = async (
  locale: Locale
): Promise<GetPlatformStorageSettingsResult> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformStorageSettingsCacheTag);

  try {
    const response = await apiClient.storageSettings.getPlatformStorageSettings(
      {},
      withServiceHeaders()
    );

    return { ok: true, settings: toPlatformStorageSettings(response.settings) };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the settings come back as
    // soon as the API does.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.storage.load_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};

/**
 * The storage settings, for their screen and the setup checklist. The secret
 * access key never leaves the API: the answer says only whether one is set.
 *
 * Read with the service credential: the settings are the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformStorageSettings =
  async (): Promise<GetPlatformStorageSettingsResult> => {
    await verifyPlatformSession();

    return getPlatformStorageSettingsForLocale(await getLocale());
  };

/**
 * Save the storage settings. `expectedRevision` is the revision the screen was
 * rendered at, so a save based on values another operator has since replaced
 * is refused instead of rolling their change back.
 */
export const updatePlatformStorageSettings = async (
  input: PlatformStorageInput,
  expectedRevision: bigint,
  locale: Locale
): Promise<UpdatePlatformStorageSettingsResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.storageSettings.updatePlatformStorageSettings(
        { ...input, expectedRevision },
        await stepUpCallOptions(sessionId)
      );

    return { ok: true, settings: toPlatformStorageSettings(response.settings) };
  } catch (error) {
    return writeFailure(error, locale, "platform.storage.save_failed");
  }
};

export const testPlatformStorageConnection = async (
  input: PlatformStorageInput,
  locale: Locale
): Promise<TestPlatformStorageConnectionResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.storageSettings.testPlatformStorageConnection(
        input,
        buildSessionHeaders(sessionId)
      );

    return {
      checks: await toCheckResults(response.checks, locale),
      ok: true,
      succeeded:
        response.checks.length === storageOperations.length &&
        response.checks.every((check) => check.succeeded),
    };
  } catch (error) {
    return writeFailure(error, locale, "platform.storage.test.failed");
  }
};
