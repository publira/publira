import type { Locale } from "@publira/i18n";
import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { z } from "zod";

import {
  isFormText,
  optionalTrimmedString,
  revisionFormSchema,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { isStorageBackend } from "#lib/storage-settings-shared";

/** Mirrors `storagesettings.validateBucketName`, which holds S3's own rules. */
const BUCKET_NAME_RE = /^[a-z0-9](?:[a-z0-9.-]{1,61})[a-z0-9]$/u;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

const isBucketName = (value: string): boolean =>
  BUCKET_NAME_RE.test(value) && !value.includes("..") && !IPV4_RE.test(value);

const GCS_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]*[a-z0-9]$/u;
const MAX_BUCKET_NAME_PART_LENGTH = 63;
const MAX_DOTTED_GCS_BUCKET_NAME_LENGTH = 222;

/**
 * Mirrors `storagesettings.validateGCSBucketName`: Cloud Storage also takes
 * underscores, and a name split by dots may run to 222 characters as long as
 * each part stays within 63.
 */
const isGcsBucketName = (value: string): boolean => {
  const limit = value.includes(".")
    ? MAX_DOTTED_GCS_BUCKET_NAME_LENGTH
    : MAX_BUCKET_NAME_PART_LENGTH;

  return (
    value.length >= 3 &&
    value.length <= limit &&
    GCS_BUCKET_NAME_RE.test(value) &&
    value
      .split(".")
      .every(
        (part) => part !== "" && part.length <= MAX_BUCKET_NAME_PART_LENGTH
      ) &&
    !IPV4_RE.test(value)
  );
};

/**
 * Mirrors `storagesettings.MaxServiceAccountKeyBytes`. A key Google issues is
 * about 2.3 KiB, so anything near this is not one.
 */
export const MAX_SERVICE_ACCOUNT_KEY_BYTES = 16 * 1024;

/**
 * An `@` anywhere in the authority. Go's `url.Parse` takes even an empty
 * userinfo (`https://@host`) as one, while the WHATWG parser drops it and
 * reports no username, so the raw text is what both agree on.
 */
const USERINFO_RE = /^[^:/?#]+:\/\/[^/?#]*@/u;

/**
 * Mirrors `storagesettings.validateAbsoluteURL`: empty, or http(s) with a host
 * and no username or password.
 */
const isStoreUrl = (value: string): boolean => {
  if (!value) {
    return true;
  }

  if (!URL.canParse(value)) {
    return false;
  }

  const url = new URL(value);

  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.host !== "" &&
    !value.includes("?") &&
    !value.includes("#") &&
    !USERINFO_RE.test(value)
  );
};

export const storageFormFields = {
  accessKeyId: { kind: "value", name: "access_key_id" },
  backend: "value",
  bucket: "value",
  credentialMode: { kind: "value", name: "credential_mode" },
  endpoint: "value",
  forcePathStyle: { kind: "value", name: "force_path_style" },
  publicBaseUrl: { kind: "value", name: "public_base_url" },
  region: "value",
  revision: "value",
  secretAccessKey: { kind: "value", name: "secret_access_key" },
  secretAccessKeyUpdateMode: {
    kind: "value",
    name: "secret_access_key_update_mode",
  },
  serviceAccountKeyFile: { kind: "file", name: "service_account_key" },
  serviceAccountKeyUpdateMode: {
    kind: "value",
    name: "service_account_key_update_mode",
  },
} as const;

/** A stored secret is replaced only when the form says so, and kept otherwise. */
const updateModeSchema = z.preprocess(
  (value) =>
    value === String(SECRET_UPDATE_MODE_REPLACE)
      ? SECRET_UPDATE_MODE_REPLACE
      : SECRET_UPDATE_MODE_UNCHANGED,
  z.number()
);

/**
 * The storage form as the API takes it. The backend decides which values the
 * save carries: Cloud Storage takes none of the S3-only ones, and a save of
 * either drops the other's credential.
 *
 * The credential is one choice. The ambient credential clears what is saved;
 * an access key either keeps the stored secret or states a new one, and a
 * service account key either keeps the stored key or names a new key file,
 * which the Action reads.
 */
export const storageFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      accessKeyId: optionalTrimmedString(128),
      backend: z.preprocess(
        (value) => (isStorageBackend(value) ? value : "s3"),
        z.enum(["s3", "gcs"])
      ),
      bucket: z.preprocess(
        (value) => (isFormText(value) ? value.trim() : ""),
        z.string().min(1, t("platform.storage.form.validation.bucket_required"))
      ),
      credentialMode: z.preprocess(
        (value) =>
          value === "access_key" || value === "service_account_key"
            ? value
            : "ambient",
        z.enum(["access_key", "ambient", "service_account_key"])
      ),
      endpoint: optionalTrimmedString(2048).refine(
        isStoreUrl,
        t("platform.storage.form.validation.endpoint_invalid")
      ),
      forcePathStyle: z.preprocess((value) => value === "on", z.boolean()),
      publicBaseUrl: optionalTrimmedString(2048).refine(
        isStoreUrl,
        t("platform.storage.form.validation.public_base_url_invalid")
      ),
      region: z.preprocess(
        (value) => (isFormText(value) ? value.trim() : ""),
        z.string()
      ),
      revision: revisionFormSchema(
        t("platform.policy.validation.revision_invalid")
      ),
      secretAccessKey: z.preprocess(
        (value) => (isFormText(value) ? value.trim() : ""),
        z.string()
      ),
      secretAccessKeyUpdateMode: updateModeSchema,
      serviceAccountKeyFile: z
        .custom<File>((value) => value instanceof File)
        .refine(
          (file) => file.size <= MAX_SERVICE_ACCOUNT_KEY_BYTES,
          t("platform.storage.form.validation.service_account_key_too_large")
        )
        .optional(),
      serviceAccountKeyUpdateMode: updateModeSchema,
    })
    .superRefine((value, ctx) => {
      const gcs = value.backend === "gcs";

      if (gcs ? !isGcsBucketName(value.bucket) : !isBucketName(value.bucket)) {
        ctx.addIssue({
          code: "custom",
          message: gcs
            ? t("platform.storage.form.validation.bucket_invalid_gcs")
            : t("platform.storage.form.validation.bucket_invalid"),
          path: ["bucket"],
        });
      }

      if (gcs) {
        if (
          value.credentialMode === "service_account_key" &&
          value.serviceAccountKeyUpdateMode === SECRET_UPDATE_MODE_REPLACE &&
          !value.serviceAccountKeyFile
        ) {
          ctx.addIssue({
            code: "custom",
            message: t(
              "platform.storage.form.validation.service_account_key_required"
            ),
            path: ["serviceAccountKeyFile"],
          });
        }

        return;
      }

      if (!value.region) {
        ctx.addIssue({
          code: "custom",
          message: t("platform.storage.form.validation.region_required"),
          path: ["region"],
        });
      } else if (/\s/u.test(value.region)) {
        ctx.addIssue({
          code: "custom",
          message: t("platform.storage.form.validation.region_invalid"),
          path: ["region"],
        });
      }

      if (value.credentialMode !== "access_key") {
        return;
      }

      if (!value.accessKeyId) {
        ctx.addIssue({
          code: "custom",
          message: t("platform.storage.form.validation.access_key_id_required"),
          path: ["accessKeyId"],
        });
      }

      if (
        value.secretAccessKeyUpdateMode === SECRET_UPDATE_MODE_REPLACE &&
        !value.secretAccessKey
      ) {
        ctx.addIssue({
          code: "custom",
          message: t(
            "platform.storage.form.validation.secret_access_key_required"
          ),
          path: ["secretAccessKey"],
        });
      }
    })
    .transform(({ credentialMode, serviceAccountKeyFile, ...value }) => {
      if (value.backend === "gcs") {
        const keepsOrReplacesKey = credentialMode === "service_account_key";

        const replacesKey =
          keepsOrReplacesKey &&
          value.serviceAccountKeyUpdateMode === SECRET_UPDATE_MODE_REPLACE;

        return {
          ...value,
          accessKeyId: "",
          endpoint: "",
          forcePathStyle: false,
          region: "",
          secretAccessKey: "",
          secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
          serviceAccountKeyFile: replacesKey
            ? serviceAccountKeyFile
            : undefined,
          serviceAccountKeyUpdateMode: keepsOrReplacesKey
            ? value.serviceAccountKeyUpdateMode
            : SECRET_UPDATE_MODE_CLEAR,
        };
      }

      const withoutKey = {
        ...value,
        serviceAccountKeyFile: undefined,
        serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
      };

      return credentialMode === "access_key"
        ? {
            ...withoutKey,
            secretAccessKey:
              value.secretAccessKeyUpdateMode === SECRET_UPDATE_MODE_REPLACE
                ? value.secretAccessKey
                : "",
          }
        : {
            ...withoutKey,
            accessKeyId: "",
            secretAccessKey: "",
            secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
          };
    });
};

export type StorageFormValues = z.output<
  Awaited<ReturnType<typeof storageFormSchema>>
>;

/**
 * What the form can tell about a service account key before a round trip:
 * that it is JSON and a service account key. The server stays the authority
 * and checks the private key and the token endpoint too.
 */
const serviceAccountKeySchema = z.object({
  client_email: z.string().trim().min(1),
  private_key: z.string().min(1),
  type: z.literal("service_account"),
});

export type ServiceAccountKeyRead =
  | { key: string; ok: true }
  | { message: string; ok: false };

export const readServiceAccountKey = async (
  file: File,
  locale: Locale
): Promise<ServiceAccountKeyRead> => {
  const [t, key] = await Promise.all([getMessagesFor(locale), file.text()]);
  let parsed: unknown;

  try {
    parsed = JSON.parse(key);
  } catch {
    return {
      message: t(
        "platform.storage.form.validation.service_account_key_not_json"
      ),
      ok: false,
    };
  }

  if (!serviceAccountKeySchema.safeParse(parsed).success) {
    return {
      message: t(
        "platform.storage.form.validation.service_account_key_not_service_account"
      ),
      ok: false,
    };
  }

  return { key, ok: true };
};
