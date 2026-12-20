import { generateKeyPairSync } from "node:crypto";

import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  querySql,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import { fillField } from "../src/forms";
import { STACK_STORAGE, signInAsSeedPlatformSuperAdmin } from "../src/platform";
import {
  platformStorageSettingsTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

const STORAGE_PATH = "/services/storage";

const BUCKET = STACK_STORAGE.bucket;
const REGION = STACK_STORAGE.region;
const ENDPOINT = STACK_STORAGE.endpoint;
const ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID?.trim() || "publira";

const SECRET_ACCESS_KEY =
  process.env.AWS_SECRET_ACCESS_KEY?.trim() || "publirapass";

const WRONG_SECRET_ACCESS_KEY = "e2e-wrong-secret-access-key";

const SAVED_MESSAGE = "Storage settings saved.";
const UNCONFIGURED_MESSAGE = /Object storage isn't configured yet/u;

const TEST_SUCCEEDED_MESSAGE =
  "The connection works. Publira can upload, read, list, and delete objects in this bucket.";

const TEST_FAILED_MESSAGE =
  "The connection test failed. The steps below show where.";

const SECRET_STORED = "Saved (hidden)";

const storedSecretCiphertext = (): string =>
  querySql(`
    SELECT COALESCE(secret_access_key_encrypted, '')
    FROM platform_storage_config;
  `);

const storedColumn = (
  column:
    | "access_key_id"
    | "backend"
    | "public_base_url"
    | "region"
    | "service_account_key_encrypted"
): string =>
  querySql(`SELECT COALESCE(${column}, '') FROM platform_storage_config;`);

/** A Cloud Storage bucket name S3 would refuse, for its underscore. */
const GCS_BUCKET = "publira_e2e_media";

/**
 * A service account key in the shape Google Cloud downloads, around a private
 * key made for the run. Saving one asks nothing of Google; only a connection
 * test would.
 */
const serviceAccountKeyFile = () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();

  return {
    buffer: Buffer.from(
      JSON.stringify({
        client_email: "publira-e2e@publira-e2e.iam.gserviceaccount.com",
        private_key: pem,
        project_id: "publira-e2e",
        token_uri: "https://oauth2.googleapis.com/token",
        type: "service_account",
      })
    ),
    mimeType: "application/json",
    name: "publira-e2e.json",
    pem,
  };
};

const openStorageSettings = async (page: Page): Promise<void> => {
  await signInAsSeedPlatformSuperAdmin(page, STORAGE_PATH);
  await expect(
    page.getByRole("heading", { name: "Object storage" })
  ).toBeVisible();
};

/**
 * Empty the storage row and open the screen until it reads the empty row.
 * The settings are a shared `"use cache"` read, which a write straight to
 * Postgres does not clear, and revalidation serves the stale entry once while
 * the refresh runs behind it.
 */
const openUnconfiguredStorageSettings = async (page: Page): Promise<void> => {
  runSql(`DELETE FROM platform_storage_config;`);
  await revalidatePlatformTags([platformStorageSettingsTag]);

  await openStorageSettings(page);
  const bucket = page.getByRole("textbox", { name: /^Bucket/u });
  await expect
    .poll(
      async () => {
        await page.goto(`${WEB_PLATFORM_BASE_URL}${STORAGE_PATH}`);

        return await bucket.inputValue();
      },
      {
        message: `${STORAGE_PATH} never caught up with the emptied row`,
        timeout: 30_000,
      }
    )
    .toBe("");
};

const save = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Save storage settings" }).click();
  await expect(page.getByText(SAVED_MESSAGE)).toBeVisible();
};

const testConnection = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Test connection" }).click();
};

const checkList = (page: Page) =>
  page.getByRole("list", { name: "Connection test steps" });

/**
 * The Platform Console's storage settings: the single object store every
 * upload and every image read goes to.
 *
 * It snapshots the row `pnpm setup:e2e:db` saved and puts it back afterwards, and
 * every value it saves in between still addresses the stack's own bucket.
 */
test.describe("web-platform storage settings", () => {
  test.describe.configure({ mode: "serial" });

  let snapshot = "";

  test.beforeAll(() => {
    snapshot = snapshotPlatformSettingsRow("platform_storage_config");
  });

  test.afterAll(async () => {
    if (snapshot) {
      restorePlatformSettingsRow("platform_storage_config", snapshot);
      await revalidatePlatformTags([platformStorageSettingsTag]);
    }
  });

  test("an unconfigured platform says so, and a save is read back", async ({
    page,
  }) => {
    await openUnconfiguredStorageSettings(page);
    await expect(page.getByText(UNCONFIGURED_MESSAGE)).toBeVisible();

    await fillField(page.getByRole("textbox", { name: /^Bucket/u }), BUCKET);
    await fillField(page.getByRole("textbox", { name: /^Region/u }), REGION);
    await fillField(
      page.getByRole("textbox", { name: /^Endpoint/u }),
      ENDPOINT
    );
    await page
      .getByRole("checkbox", { name: "Use path-style addressing" })
      .check();
    await expect(
      page.getByRole("radio", { name: /^Use each server's own credentials/u })
    ).toBeChecked();
    await save(page);

    await page.reload();
    await expect(page.getByText(UNCONFIGURED_MESSAGE)).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /^Bucket/u })).toHaveValue(
      BUCKET
    );
    await expect(page.getByRole("textbox", { name: /^Region/u })).toHaveValue(
      REGION
    );
    await expect(page.getByRole("textbox", { name: /^Endpoint/u })).toHaveValue(
      ENDPOINT
    );
    await expect(
      page.getByRole("checkbox", { name: "Use path-style addressing" })
    ).toBeChecked();
  });

  test("a connection test reports every operation the saved store passed", async ({
    page,
  }) => {
    await openStorageSettings(page);
    await testConnection(page);

    await expect(page.getByText(TEST_SUCCEEDED_MESSAGE)).toBeVisible();
    await expect(checkList(page).getByRole("listitem")).toHaveText([
      /^Upload: Passed/u,
      /^Read back: Passed/u,
      /^List: Passed/u,
      /^Delete: Passed/u,
    ]);
  });

  test("a rejected access key is reported as an authentication failure without echoing it", async ({
    page,
  }) => {
    await openStorageSettings(page);
    await page.getByRole("radio", { name: /^Use an access key/u }).check();
    await fillField(
      page.getByRole("textbox", { name: /^Access key ID/u }),
      ACCESS_KEY_ID
    );
    await fillField(
      page.getByLabel(/^Secret access key/u),
      WRONG_SECRET_ACCESS_KEY
    );
    await testConnection(page);

    await expect(page.getByText(TEST_FAILED_MESSAGE)).toBeVisible();
    const checks = checkList(page).getByRole("listitem");
    await expect(checks.first()).toContainText("Upload: Failed");
    await expect(checks.first()).toContainText(/Authentication failed/u);
    await expect(checks.nth(1)).toContainText("Read back: Not run");
    await expect(checkList(page)).not.toContainText(WRONG_SECRET_ACCESS_KEY);

    // A test saves nothing, so the stored store still signs with the ambient
    // credential.
    expect(storedColumn("access_key_id")).toBe("");
  });

  test("replacing the access key stores the secret encrypted and never shows it again", async ({
    page,
  }) => {
    await openStorageSettings(page);
    await page.getByRole("radio", { name: /^Use an access key/u }).check();
    await fillField(
      page.getByRole("textbox", { name: /^Access key ID/u }),
      ACCESS_KEY_ID
    );
    await fillField(page.getByLabel(/^Secret access key/u), SECRET_ACCESS_KEY);
    await save(page);

    const ciphertext = storedSecretCiphertext();
    expect(ciphertext).not.toBe("");
    expect(ciphertext).not.toContain(SECRET_ACCESS_KEY);
    expect(storedColumn("access_key_id")).toBe(ACCESS_KEY_ID);

    await page.reload();
    await expect(page.getByText(SECRET_STORED)).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: /^Access key ID/u })
    ).toHaveValue(ACCESS_KEY_ID);
    await expect(page.getByLabel(/^Secret access key/u)).toHaveCount(0);
    expect(await page.content()).not.toContain(SECRET_ACCESS_KEY);
  });

  test("a save that leaves the credential alone keeps the stored secret", async ({
    page,
  }) => {
    const ciphertext = storedSecretCiphertext();
    const publicBaseUrl = `${ENDPOINT}/${BUCKET}`;

    await openStorageSettings(page);
    await fillField(
      page.getByRole("textbox", { name: /^Public base URL/u }),
      publicBaseUrl
    );
    await save(page);

    expect(storedSecretCiphertext()).toBe(ciphertext);
    expect(storedColumn("public_base_url")).toBe(publicBaseUrl);

    await page.reload();
    await expect(
      page.getByRole("textbox", { name: /^Public base URL/u })
    ).toHaveValue(publicBaseUrl);
    await expect(page.getByText(SECRET_STORED)).toBeVisible();

    // The test signs with the stored secret, which is what proves the save
    // kept a usable one rather than an empty column.
    await testConnection(page);
    await expect(page.getByText(TEST_SUCCEEDED_MESSAGE)).toBeVisible();
  });

  test("starting a replacement and undoing it keeps the stored key", async ({
    page,
  }) => {
    const ciphertext = storedSecretCiphertext();

    await openStorageSettings(page);
    await page.getByRole("button", { name: "Replace access key" }).click();
    await expect(page.getByLabel(/^Secret access key/u)).toBeVisible();
    await page.getByRole("button", { name: "Keep saved access key" }).click();
    await expect(page.getByText(SECRET_STORED)).toBeVisible();
    await save(page);

    expect(storedSecretCiphertext()).toBe(ciphertext);
  });

  test("a Cloud Storage bucket is saved with its key, shown back without it, and switched back to S3", async ({
    page,
  }) => {
    const key = serviceAccountKeyFile();

    await openStorageSettings(page);
    await page.getByRole("radio", { name: "Google Cloud Storage" }).check();
    await expect(page.getByRole("textbox", { name: /^Region/u })).toHaveCount(
      0
    );
    await fillField(
      page.getByRole("textbox", { name: /^Bucket/u }),
      GCS_BUCKET
    );
    await page
      .getByRole("radio", { name: /^Use a service account key/u })
      .check();
    await page.getByLabel(/^Service account key/u).setInputFiles(key);
    await save(page);

    expect(storedColumn("backend")).toBe("gcs");
    expect(storedColumn("region")).toBe("");
    expect(storedColumn("access_key_id")).toBe("");
    const ciphertext = storedColumn("service_account_key_encrypted");
    expect(ciphertext).not.toBe("");
    expect(ciphertext).not.toContain("PRIVATE KEY");

    await page.reload();
    await expect(
      page.getByRole("radio", { name: "Google Cloud Storage" })
    ).toBeChecked();
    await expect(page.getByRole("textbox", { name: /^Bucket/u })).toHaveValue(
      GCS_BUCKET
    );
    await expect(
      page.getByRole("radio", { name: /^Use a service account key/u })
    ).toBeChecked();
    await expect(page.getByText(SECRET_STORED)).toBeVisible();
    await expect(page.getByLabel(/^Service account key/u)).toHaveCount(0);
    expect(await page.content()).not.toContain(key.pem.split("\n")[1]);

    await page.getByRole("radio", { name: /^S3-compatible storage/u }).check();
    await fillField(page.getByRole("textbox", { name: /^Bucket/u }), BUCKET);
    await fillField(page.getByRole("textbox", { name: /^Region/u }), REGION);
    await fillField(
      page.getByRole("textbox", { name: /^Endpoint/u }),
      ENDPOINT
    );
    await page
      .getByRole("checkbox", { name: "Use path-style addressing" })
      .check();
    await page.getByRole("radio", { name: /^Use an access key/u }).check();
    await fillField(
      page.getByRole("textbox", { name: /^Access key ID/u }),
      ACCESS_KEY_ID
    );
    await fillField(page.getByLabel(/^Secret access key/u), SECRET_ACCESS_KEY);
    await save(page);

    expect(storedColumn("backend")).toBe("s3");
    expect(storedColumn("service_account_key_encrypted")).toBe("");
    await testConnection(page);
    await expect(page.getByText(TEST_SUCCEEDED_MESSAGE)).toBeVisible();
  });
});
