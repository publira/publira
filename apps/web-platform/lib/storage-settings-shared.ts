/**
 * How the stored secret access key, or the stored service account key, is
 * treated by a save or a test, matching `publira.platform.v1.SecretUpdateMode`.
 */
export const STORAGE_SECRET_UNCHANGED = 1;
export const STORAGE_SECRET_REPLACE = 2;
export const STORAGE_SECRET_CLEAR = 3;

/**
 * The API the bucket is reached through: an S3-compatible store, or Google
 * Cloud Storage through its own JSON API. Listed in the order the form offers
 * them.
 */
export const storageBackends = ["s3", "gcs"] as const;

export type StorageBackend = (typeof storageBackends)[number];

export const isStorageBackend = (value: unknown): value is StorageBackend =>
  storageBackends.some((backend) => backend === value);

/**
 * Which credential signs requests to an S3-compatible bucket: the one each
 * process finds for itself, or an access key saved here.
 */
export type StorageCredentialMode = "access_key" | "ambient";

/**
 * Which credential signs requests to a Cloud Storage bucket: the one each
 * process finds through Application Default Credentials, or a service account
 * key saved here.
 */
export type GcsCredentialMode = "ambient" | "service_account_key";

export interface PlatformStorageSettings {
  accessKeyId: string;
  backend: StorageBackend;
  bucket: string;
  endpoint: string;
  forcePathStyle: boolean;
  hasSecretAccessKey: boolean;
  hasServiceAccountKey: boolean;
  publicBaseUrl: string;
  /** `0n` means no configuration has been saved yet. */
  revision: bigint;
  region: string;
}

export const storageCredentialMode = (
  settings: Pick<PlatformStorageSettings, "accessKeyId">
): StorageCredentialMode => (settings.accessKeyId ? "access_key" : "ambient");

export const gcsCredentialMode = (
  settings: Pick<PlatformStorageSettings, "hasServiceAccountKey">
): GcsCredentialMode =>
  settings.hasServiceAccountKey ? "service_account_key" : "ambient";
