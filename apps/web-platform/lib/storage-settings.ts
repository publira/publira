import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import {
  PlatformStorageBackend,
  PlatformStorageOperation,
} from "@publira/api-client/platform/storage";
import type {
  PlatformStorageCheck,
  PlatformStorageSettings as RawPlatformStorageSettingsMessage,
} from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { platformSettingsFailureMessage } from "./settings-error";
import { stepUpCallOptions } from "./step-up";
import type {
  PlatformStorageSettings,
  StorageBackend,
} from "./storage-settings-shared";

export type { PlatformStorageSettings } from "./storage-settings-shared";

const settingsFields = [
  "backend",
  "bucket",
  "region",
  "endpoint",
  "force_path_style",
  "public_base_url",
  "access_key_id",
  "secret_access_key",
  "service_account_key",
  "secret_access_key_update_mode",
  "service_account_key_update_mode",
  "expected_revision",
].map((field) => ({ field }));

/** What a save and a test both state: the values the form holds. */
export interface PlatformStorageInput {
  accessKeyId: string;
  backend: StorageBackend;
  bucket: string;
  endpoint: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  region: string;
  secretAccessKey: string;
  secretAccessKeyUpdateMode: number;
  serviceAccountKey: string;
  serviceAccountKeyUpdateMode: number;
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
  | "backend"
  | "bucket"
  | "endpoint"
  | "forcePathStyle"
  | "hasSecretAccessKey"
  | "hasServiceAccountKey"
  | "publicBaseUrl"
  | "region"
  | "revision"
>;

const STORAGE_BACKEND_ENUM: Record<StorageBackend, PlatformStorageBackend> = {
  gcs: PlatformStorageBackend.GCS,
  s3: PlatformStorageBackend.S3,
};

/**
 * Unspecified is what a server answers with no configuration saved, and what a
 * client that predates the choice sends; both read as S3.
 */
const toBackend = (
  backend: PlatformStorageBackend | undefined
): StorageBackend => findEnumValue(STORAGE_BACKEND_ENUM, backend) ?? "s3";

export const toPlatformStorageSettings = (
  settings?: RawPlatformStorageSettings
): PlatformStorageSettings => ({
  accessKeyId: settings?.accessKeyId ?? "",
  backend: toBackend(settings?.backend),
  bucket: settings?.bucket ?? "",
  endpoint: settings?.endpoint ?? "",
  forcePathStyle: settings?.forcePathStyle ?? false,
  hasSecretAccessKey: settings?.hasSecretAccessKey ?? false,
  hasServiceAccountKey: settings?.hasServiceAccountKey ?? false,
  publicBaseUrl: settings?.publicBaseUrl ?? "",
  region: settings?.region ?? "",
  revision: settings?.revision ?? 0n,
});

const toRequest = (input: PlatformStorageInput) => ({
  ...input,
  backend: STORAGE_BACKEND_ENUM[input.backend],
});

/**
 * The message for a `STORAGE_TEST_*` reason, which the connection test answers
 * with and the audit log records. Anything else is not a reason this console
 * knows, and answers `undefined`.
 *
 * A test names the backend it ran against, so the reasons that tell the
 * operator what to check name what that backend has: an access key, a region,
 * and an endpoint on S3, a service account on Cloud Storage. The audit log
 * records no backend, and reads the S3 copy.
 */
export const storageTestFailureMessage = async (
  reason: string,
  locale: Locale,
  backend: StorageBackend = "s3"
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);
  const gcs = backend === "gcs";

  switch (reason) {
    case "STORAGE_TEST_BUCKET_NOT_FOUND": {
      return gcs
        ? t("platform.storage.test.reasons.bucket_not_found_gcs")
        : t("platform.storage.test.reasons.bucket_not_found");
    }

    case "STORAGE_TEST_CONNECTION": {
      return gcs
        ? t("platform.storage.test.reasons.connection_gcs")
        : t("platform.storage.test.reasons.connection");
    }

    case "STORAGE_TEST_CREDENTIALS": {
      return gcs
        ? t("platform.storage.test.reasons.credentials_gcs")
        : t("platform.storage.test.reasons.credentials");
    }

    case "STORAGE_TEST_OBJECT_ALTERED": {
      return gcs
        ? t("platform.storage.test.reasons.object_altered_gcs")
        : t("platform.storage.test.reasons.object_altered");
    }

    case "STORAGE_TEST_OBJECT_MISSING": {
      return t("platform.storage.test.reasons.object_missing");
    }

    case "STORAGE_TEST_PERMISSION": {
      return gcs
        ? t("platform.storage.test.reasons.permission_gcs")
        : t("platform.storage.test.reasons.permission");
    }

    case "STORAGE_TEST_TIMEOUT": {
      return gcs
        ? t("platform.storage.test.reasons.timeout_gcs")
        : t("platform.storage.test.reasons.timeout");
    }

    case "STORAGE_TEST_UNKNOWN": {
      return t("platform.storage.test.reasons.unknown");
    }

    default: {
      return undefined;
    }
  }
};

/** In the order the server performs them. */
const storageOperations = [
  PlatformStorageOperation.PUT_OBJECT,
  PlatformStorageOperation.GET_OBJECT,
  PlatformStorageOperation.LIST_OBJECTS,
  PlatformStorageOperation.DELETE_OBJECT,
] as const;

const toCheckResults = async (
  checks: Pick<PlatformStorageCheck, "operation" | "reason" | "succeeded">[],
  backend: StorageBackend,
  locale: Locale
): Promise<PlatformStorageCheckResult[]> => {
  const t = await getMessagesFor(locale);

  const operationLabels: Record<(typeof storageOperations)[number], string> = {
    [PlatformStorageOperation.PUT_OBJECT]: t(
      "platform.storage.test.operations.put_object"
    ),
    [PlatformStorageOperation.GET_OBJECT]: t(
      "platform.storage.test.operations.get_object"
    ),
    [PlatformStorageOperation.LIST_OBJECTS]: t(
      "platform.storage.test.operations.list_objects"
    ),
    [PlatformStorageOperation.DELETE_OBJECT]: t(
      "platform.storage.test.operations.delete_object"
    ),
  };

  return await Promise.all(
    storageOperations.map(async (operation) => {
      const label = operationLabels[operation];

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
          (await storageTestFailureMessage(check.reason, locale, backend)) ??
          t("platform.storage.test.reasons.unknown"),
        status: "failed" as const,
      };
    })
  );
};

const writeFailure = async (
  cause: unknown,
  locale: Locale,
  fallback: string
): Promise<{ message: string; ok: false }> => {
  rethrowReauthenticationRequiredRpcError(cause);
  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);
  const t = await getMessagesFor(locale);

  return {
    message: await platformSettingsFailureMessage(cause, locale, fallback, {
      fields: settingsFields,
      preconditionMessage: t("platform.storage.errors.save_conflict"),
    }),
    ok: false,
  };
};

const getPlatformStorageSettingsForLocale = async (
  locale: Locale
): Promise<CachedRead<GetPlatformStorageSettingsResult>> => {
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
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.storage.load_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The storage settings, for their screen and the setup checklist. The secret
 * access key and the service account key never leave the API: the answer says
 * only whether one is set.
 *
 * Read with the service credential: the settings are the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformStorageSettings =
  async (): Promise<GetPlatformStorageSettingsResult> => {
    await verifyPlatformSession();

    return settleCachedRead(
      await getPlatformStorageSettingsForLocale(await getLocale())
    );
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
        { ...toRequest(input), expectedRevision },
        await stepUpCallOptions(sessionId)
      );

    return { ok: true, settings: toPlatformStorageSettings(response.settings) };
  } catch (error) {
    const t = await getMessagesFor(locale);

    return writeFailure(error, locale, t("platform.storage.save_failed"));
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
        toRequest(input),
        buildSessionHeaders(sessionId)
      );

    return {
      checks: await toCheckResults(response.checks, input.backend, locale),
      ok: true,
      succeeded:
        response.checks.length === storageOperations.length &&
        response.checks.every((check) => check.succeeded),
    };
  } catch (error) {
    const t = await getMessagesFor(locale);

    return writeFailure(error, locale, t("platform.storage.test.failed"));
  }
};
