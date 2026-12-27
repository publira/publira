import { toFormDataInput } from "@publira/utils/form-data";
import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { describe, expect, it } from "vitest";

import {
  MAX_SERVICE_ACCOUNT_KEY_BYTES,
  readServiceAccountKey,
  storageFormFields,
  storageFormSchema,
} from "./form-schemas";

const formData = (fields: Record<string, File | string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    bucket: "publira-media",
    region: "us-east-1",
    revision: "3",
    ...fields,
  })) {
    data.set(name, value);
  }

  return data;
};

const keyFile = (contents: string) =>
  new File([contents], "publira-storage.json", { type: "application/json" });

const serviceAccountKey = JSON.stringify({
  client_email: "publira@example.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n",
  type: "service_account",
});

const parse = async (fields: Record<string, File | string>) => {
  const schema = await storageFormSchema("en");

  return schema.safeParse(toFormDataInput(formData(fields), storageFormFields));
};

describe("storageFormSchema", () => {
  it("clears both halves of the credential for the ambient credential", async () => {
    const result = await parse({
      access_key_id: "AKIAEXAMPLE",
      credential_mode: "ambient",
      secret_access_key: "left-in-the-field",
    });

    expect(result.data).toMatchObject({
      accessKeyId: "",
      secretAccessKey: "",
      secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
    });
  });

  it("keeps the stored secret without sending one", async () => {
    const result = await parse({
      access_key_id: "AKIAEXAMPLE",
      credential_mode: "access_key",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_UNCHANGED),
    });

    expect(result.data).toMatchObject({
      accessKeyId: "AKIAEXAMPLE",
      revision: 3n,
      secretAccessKey: "",
      secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
    });
  });

  it("drops a secret submitted while the stored one is kept", async () => {
    const result = await parse({
      access_key_id: "AKIAEXAMPLE",
      credential_mode: "access_key",
      secret_access_key: "stray",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_UNCHANGED),
    });

    expect(result.data).toMatchObject({
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "",
      secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
    });
  });

  it("sends a replacement secret", async () => {
    const result = await parse({
      access_key_id: "AKIANEW",
      credential_mode: "access_key",
      secret_access_key: "new-secret",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.data).toMatchObject({
      accessKeyId: "AKIANEW",
      secretAccessKey: "new-secret",
      secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_REPLACE,
    });
  });

  it("refuses a replacement without its secret", async () => {
    const result = await parse({
      access_key_id: "AKIANEW",
      credential_mode: "access_key",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter the secret access key.",
    ]);
  });

  it("refuses an access key without its id", async () => {
    const result = await parse({
      credential_mode: "access_key",
      secret_access_key: "new-secret",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter the access key ID.",
    ]);
  });

  it.each([
    ["fewer than three characters", "ab"],
    ["uppercase letters", "Publira"],
    ["the shape of an IP address", [10, 0, 0, 1].join(".")],
    ["consecutive dots", "publira..media"],
    ["a trailing hyphen", "publira-"],
  ])("refuses a bucket name with %s", async (_case, bucket) => {
    const result = await parse({ bucket, credential_mode: "ambient" });

    expect(result.success).toBe(false);
  });

  it.each([
    ["endpoint", "s3.example.com"],
    ["endpoint", "ftp://s3.example.com"],
    ["public_base_url", "https://media.example.com/?v=1"],
    ["endpoint", "https://user:pass@s3.example.com"],
    ["endpoint", "https://user@s3.example.com"],
    ["endpoint", "https://@s3.example.com"],
    ["public_base_url", "https://user:pass@media.example.com/objects"],
  ])("refuses %s=%s", async (name, value) => {
    const result = await parse({ credential_mode: "ambient", [name]: value });

    expect(result.success).toBe(false);
  });

  it("takes an @ in the path of a public base URL", async () => {
    const result = await parse({
      credential_mode: "ambient",
      public_base_url: "https://media.example.com/objects@2x",
    });

    expect(result.data).toMatchObject({
      publicBaseUrl: "https://media.example.com/objects@2x",
    });
  });

  it("reads the path-style checkbox", async () => {
    const result = await parse({
      credential_mode: "ambient",
      endpoint: "http://127.0.0.1:9000",
      force_path_style: "on",
    });

    expect(result.data).toMatchObject({
      endpoint: "http://127.0.0.1:9000",
      forcePathStyle: true,
    });
  });

  it("drops a saved service account key on an S3 save", async () => {
    const result = await parse({ credential_mode: "ambient" });

    expect(result.data).toMatchObject({
      backend: "s3",
      serviceAccountKeyFile: undefined,
      serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
    });
  });

  it("refuses an underscore in an S3 bucket name", async () => {
    const result = await parse({
      bucket: "publira_media",
      credential_mode: "ambient",
    });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "A bucket name is 3 to 63 lowercase letters, digits, dots, and hyphens, and starts and ends with a letter or a digit.",
    ]);
  });
});

describe("storageFormSchema on Cloud Storage", () => {
  it("sends none of the S3-only values, whatever the form still holds", async () => {
    const result = await parse({
      access_key_id: "AKIAEXAMPLE",
      backend: "gcs",
      bucket: "publira_media",
      credential_mode: "ambient",
      endpoint: "https://s3.example.com",
      force_path_style: "on",
      secret_access_key: "left-in-the-field",
      secret_access_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.data).toMatchObject({
      accessKeyId: "",
      backend: "gcs",
      bucket: "publira_media",
      endpoint: "",
      forcePathStyle: false,
      region: "",
      secretAccessKey: "",
      secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
      serviceAccountKeyFile: undefined,
      serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
    });
  });

  it("needs no region", async () => {
    const result = await parse({
      backend: "gcs",
      credential_mode: "ambient",
      region: "",
    });

    expect(result.success).toBe(true);
  });

  it("keeps the stored key without sending one", async () => {
    const result = await parse({
      backend: "gcs",
      credential_mode: "service_account_key",
      service_account_key_update_mode: String(SECRET_UPDATE_MODE_UNCHANGED),
    });

    expect(result.data).toMatchObject({
      serviceAccountKeyFile: undefined,
      serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
    });
  });

  it("sends a replacement key file", async () => {
    const file = keyFile(serviceAccountKey);

    const result = await parse({
      backend: "gcs",
      credential_mode: "service_account_key",
      service_account_key: file,
      service_account_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.data).toMatchObject({
      serviceAccountKeyFile: file,
      serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_REPLACE,
    });
  });

  it("refuses a replacement without its key file", async () => {
    const result = await parse({
      backend: "gcs",
      credential_mode: "service_account_key",
      service_account_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Choose the service account's JSON key file.",
    ]);
  });

  it("refuses a file too large to be a key", async () => {
    const result = await parse({
      backend: "gcs",
      credential_mode: "service_account_key",
      service_account_key: keyFile(
        "x".repeat(MAX_SERVICE_ACCOUNT_KEY_BYTES + 1)
      ),
      service_account_key_update_mode: String(SECRET_UPDATE_MODE_REPLACE),
    });

    expect(result.success).toBe(false);
  });

  it.each([
    ["an underscore", "publira_media"],
    ["a dotted name past 63 characters", `${"a".repeat(63)}.${"b".repeat(63)}`],
  ])("takes a bucket name with %s", async (_case, bucket) => {
    const result = await parse({
      bucket,
      backend: "gcs",
      credential_mode: "ambient",
    });

    expect(result.success).toBe(true);
  });

  it.each([
    ["uppercase letters", "Publira"],
    ["more than 63 characters and no dot", "a".repeat(64)],
    ["a dotted part past 63 characters", `${"a".repeat(64)}.media`],
    ["consecutive dots", "publira..media"],
    ["the shape of an IP address", [10, 0, 0, 1].join(".")],
    ["a trailing underscore", "publira_"],
  ])("refuses a bucket name with %s", async (_case, bucket) => {
    const result = await parse({
      bucket,
      backend: "gcs",
      credential_mode: "ambient",
    });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "A Cloud Storage bucket name is 3 to 63 lowercase letters, digits, hyphens, underscores, and dots, or up to 222 when dots split it into parts of at most 63, and starts and ends with a letter or a digit.",
    ]);
  });
});

describe("readServiceAccountKey", () => {
  it("reads the key a service account key file holds", async () => {
    await expect(
      readServiceAccountKey(keyFile(serviceAccountKey), "en")
    ).resolves.toEqual({ key: serviceAccountKey, ok: true });
  });

  it.each([
    [
      "a file that is not JSON",
      "not json",
      "That file is not JSON. Choose the JSON key file downloaded for the service account.",
    ],
    [
      "another kind of Google credential",
      JSON.stringify({ type: "external_account" }),
      "That file is not a service account key. Choose the JSON key file downloaded for the service account.",
    ],
    [
      "a JSON array",
      "[]",
      "That file is not a service account key. Choose the JSON key file downloaded for the service account.",
    ],
  ])("refuses %s", async (_case, contents, message) => {
    await expect(
      readServiceAccountKey(keyFile(contents), "en")
    ).resolves.toEqual({ message, ok: false });
  });
});
