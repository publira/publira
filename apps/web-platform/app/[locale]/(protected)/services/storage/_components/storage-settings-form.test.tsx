// @vitest-environment jsdom

import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { getMessagesFor, loadPlatformClientMessages } from "#lib/messages";
import type { PlatformMessageAccessor } from "#lib/messages";
import type { PlatformStorageSettings } from "#lib/storage-settings-shared";

import { StorageSettingsForm } from "./storage-settings-form";

/** The catalog the mocked `<Message>` renders from, once a test resolves it. */
interface CatalogState {
  t?: PlatformMessageAccessor;
}

const state = vi.hoisted((): CatalogState => ({}));

// `<Message>` is an async Server Component that only the Next.js compiler can
// render. The catalog is the real one, resolved ahead so the tree renders
// without suspending.
vi.mock("#components/message", () => ({
  Message: ({ message, values }: MessageProps) => state.t?.(message, values),
}));

const actions = vi.hoisted(() => ({
  testPlatformStorageConnectionAction: vi.fn(),
  updatePlatformStorageSettingsAction: vi.fn(),
}));

vi.mock("../_lib/actions", () => actions);

const storedSettings: PlatformStorageSettings = {
  accessKeyId: "",
  backend: "s3",
  bucket: "publira-media",
  endpoint: "",
  forcePathStyle: false,
  hasSecretAccessKey: false,
  hasServiceAccountKey: false,
  publicBaseUrl: "https://media.platform.example",
  region: "us-east-1",
  revision: 1n,
};

const storedAccessKey: PlatformStorageSettings = {
  ...storedSettings,
  accessKeyId: "AKIAEXAMPLE",
  hasSecretAccessKey: true,
};

const messages = loadPlatformClientMessages("en");

const withMessages = (children: ReactNode) => (
  <Suspense fallback={null}>
    <PlatformCatalogProvider locale="en-US" messages={messages}>
      {children}
    </PlatformCatalogProvider>
  </Suspense>
);

const renderForm = async (settings: PlatformStorageSettings) => {
  let rendered: ReturnType<typeof render> | undefined;
  await act(async () => {
    rendered = render(
      withMessages(<StorageSettingsForm settings={settings} />)
    );
    await messages;
  });

  if (!rendered) {
    throw new Error("The form did not render.");
  }

  return rendered;
};

const runPassingTest = async () => {
  actions.testPlatformStorageConnectionAction.mockResolvedValue({
    checks: [{ detail: "", label: "Upload", status: "succeeded" }],
    message: "The connection works.",
    ok: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await screen.findByRole("list", { name: "Connection test steps" });
};

// jsdom's validation does not see a file a test puts on an input, so the
// required key file would hold every submission back.
const chooseKey = (name: string) => {
  const input =
    screen.getByLabelText<HTMLInputElement>(/^Service account key/u);

  input.required = false;

  fireEvent.change(input, {
    target: { files: [new File(["{}"], name)] },
  });
};

const save = async (): Promise<FormData> => {
  actions.updatePlatformStorageSettingsAction.mockResolvedValue({
    message: "Storage settings saved.",
    ok: true,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save storage settings" })
  );
  await screen.findByText("Storage settings saved.");

  const formData =
    actions.updatePlatformStorageSettingsAction.mock.calls.at(-1)?.[1];

  if (!(formData instanceof FormData)) {
    throw new TypeError("The form did not submit.");
  }

  return formData;
};

const expectNoTestResult = () => {
  expect(
    screen.queryByRole("list", { name: "Connection test steps" })
  ).toBeNull();
  expect(screen.queryByText("The connection works.")).toBeNull();
};

beforeEach(async () => {
  state.t = await getMessagesFor("en");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("StorageSettingsForm", () => {
  it("keeps what the operator typed when the save is refused", async () => {
    actions.updatePlatformStorageSettingsAction.mockResolvedValue({
      message: "Could not save.",
      ok: false,
    });
    await renderForm(storedSettings);

    fireEvent.change(screen.getByLabelText(/Public base URL/u), {
      target: { value: "https://cdn.platform.example" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save storage settings" })
    );

    await screen.findByText("Could not save.");
    expect(screen.getByLabelText(/Public base URL/u)).toHaveProperty(
      "value",
      "https://cdn.platform.example"
    );
  });

  // A save refreshes the page with the settings it wrote, which reach the
  // mounted form as new defaults.
  it("shows the saved settings without changing a mounted field's default", async () => {
    const consoleError = vi.spyOn(console, "error");
    const { rerender } = await renderForm(storedSettings);

    rerender(
      withMessages(
        <StorageSettingsForm
          settings={{
            ...storedSettings,
            forcePathStyle: true,
            publicBaseUrl: "https://cdn.platform.example",
            revision: 2n,
          }}
        />
      )
    );

    expect(screen.getByLabelText(/Public base URL/u)).toHaveProperty(
      "value",
      "https://cdn.platform.example"
    );
    expect(
      screen.getByRole("checkbox", { name: /Use path-style addressing/u })
    ).toHaveProperty("ariaChecked", "true");
    expect(consoleError).not.toHaveBeenCalledWith(
      expect.stringContaining("Base UI")
    );
  });

  it("takes the S3-only fields off the form while Cloud Storage is chosen", async () => {
    await renderForm(storedSettings);

    fireEvent.click(
      screen.getByRole("radio", { name: "Google Cloud Storage" })
    );

    expect(screen.queryByLabelText(/^Region/u)).toBeNull();
    expect(screen.queryByLabelText(/^Endpoint/u)).toBeNull();
    expect(
      screen.queryByRole("checkbox", { name: /Use path-style addressing/u })
    ).toBeNull();
    expect(
      screen.getByRole("radio", { name: /Use a service account key/u })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /S3-compatible/u }));

    expect(screen.getByLabelText(/^Region/u)).toHaveProperty(
      "value",
      "us-east-1"
    );
  });

  it("never shows the stored secret access key, and a save that leaves it alone keeps it", async () => {
    await renderForm(storedAccessKey);

    expect(screen.getByLabelText(/^Access key ID/u)).toHaveProperty(
      "readOnly",
      true
    );
    expect(screen.getByText("Saved (hidden)")).toBeTruthy();
    expect(screen.queryByLabelText(/^Secret access key/u)).toBeNull();

    const formData = await save();

    expect(formData.get("credential_mode")).toBe("access_key");
    expect(formData.get("access_key_id")).toBe("AKIAEXAMPLE");
    expect(formData.get("secret_access_key_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_UNCHANGED)
    );
    expect(formData.has("secret_access_key")).toBe(false);
  });

  it("asks for a new secret access key, and sends it, only once the operator replaces the access key", async () => {
    await renderForm(storedAccessKey);

    fireEvent.click(screen.getByRole("button", { name: "Replace access key" }));
    fireEvent.change(screen.getByLabelText(/^Access key ID/u), {
      target: { value: "AKIANEW" },
    });
    fireEvent.change(screen.getByLabelText(/^Secret access key/u), {
      target: { value: "n3w-s3cret" },
    });

    const formData = await save();

    expect(formData.get("access_key_id")).toBe("AKIANEW");
    expect(formData.get("secret_access_key_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_REPLACE)
    );
    expect(formData.get("secret_access_key")).toBe("n3w-s3cret");
  });

  it("keeps the stored secret access key once the operator gives up replacing it", async () => {
    await renderForm(storedAccessKey);

    fireEvent.click(screen.getByRole("button", { name: "Replace access key" }));
    fireEvent.change(screen.getByLabelText(/^Access key ID/u), {
      target: { value: "AKIANEW" },
    });
    fireEvent.change(screen.getByLabelText(/^Secret access key/u), {
      target: { value: "n3w-s3cret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Keep saved access key" })
    );

    const formData = await save();

    expect(formData.get("access_key_id")).toBe("AKIAEXAMPLE");
    expect(formData.get("secret_access_key_update_mode")).toBe(
      String(SECRET_UPDATE_MODE_UNCHANGED)
    );
    expect(formData.has("secret_access_key")).toBe(false);
  });

  it("shows a saved Cloud Storage bucket with its key hidden", async () => {
    await renderForm({
      ...storedSettings,
      backend: "gcs",
      bucket: "publira_media",
      hasServiceAccountKey: true,
      publicBaseUrl: "",
      region: "",
    });

    expect(
      screen.getByRole("radio", { name: "Google Cloud Storage" })
    ).toHaveProperty("ariaChecked", "true");
    expect(
      screen.getByRole("radio", { name: /Use a service account key/u })
    ).toHaveProperty("ariaChecked", "true");
    expect(screen.getByText("Saved (hidden)")).toBeTruthy();
    expect(screen.queryByLabelText(/^Region/u)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Replace key" }));

    expect(screen.getByLabelText(/^Service account key/u)).toHaveProperty(
      "type",
      "file"
    );
  });

  it.each<[string, Partial<PlatformStorageSettings>, () => void]>([
    [
      "the bucket",
      {},
      () => {
        fireEvent.change(screen.getByLabelText(/^Bucket/u), {
          target: { value: "publira-media-2" },
        });
      },
    ],
    [
      "the region",
      {},
      () => {
        fireEvent.change(screen.getByLabelText(/^Region/u), {
          target: { value: "eu-west-1" },
        });
      },
    ],
    [
      "the public base URL",
      {},
      () => {
        fireEvent.change(screen.getByLabelText(/Public base URL/u), {
          target: { value: "https://cdn.platform.example" },
        });
      },
    ],
    [
      "the endpoint",
      {},
      () => {
        fireEvent.change(screen.getByLabelText(/^Endpoint/u), {
          target: { value: "https://s3.example.com" },
        });
      },
    ],
    [
      "the addressing style",
      {},
      () => {
        fireEvent.click(
          screen.getByRole("checkbox", { name: /Use path-style addressing/u })
        );
      },
    ],
    [
      "the store",
      {},
      () => {
        fireEvent.click(
          screen.getByRole("radio", { name: "Google Cloud Storage" })
        );
      },
    ],
    [
      "the S3 credential mode",
      {},
      () => {
        fireEvent.click(
          screen.getByRole("radio", { name: /Use an access key/u })
        );
      },
    ],
    [
      "the saved access key",
      storedAccessKey,
      () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Replace access key" })
        );
      },
    ],
    [
      "the Cloud Storage credential mode",
      { backend: "gcs", region: "" },
      () => {
        fireEvent.click(
          screen.getByRole("radio", { name: /Use a service account key/u })
        );
      },
    ],
    [
      "the saved service account key",
      { backend: "gcs", hasServiceAccountKey: true, region: "" },
      () => {
        fireEvent.click(screen.getByRole("button", { name: "Replace key" }));
      },
    ],
  ])(
    "drops a connection test result once %s it was run with changes",
    async (_value, settings, change) => {
      await renderForm({ ...storedSettings, ...settings });
      await runPassingTest();

      change();

      expectNoTestResult();
    }
  );

  it("drops a connection test result once a replacement access key is edited or given up", async () => {
    await renderForm(storedAccessKey);
    fireEvent.click(screen.getByRole("button", { name: "Replace access key" }));
    fireEvent.change(screen.getByLabelText(/^Secret access key/u), {
      target: { value: "secret-1" },
    });

    await runPassingTest();
    fireEvent.change(screen.getByLabelText(/^Access key ID/u), {
      target: { value: "AKIAEXAMPLE2" },
    });
    expectNoTestResult();

    await runPassingTest();
    fireEvent.change(screen.getByLabelText(/^Secret access key/u), {
      target: { value: "secret-2" },
    });
    expectNoTestResult();

    await runPassingTest();
    fireEvent.click(
      screen.getByRole("button", { name: "Keep saved access key" })
    );
    expectNoTestResult();
  });

  it("drops a connection test result once a replacement service account key is chosen or given up", async () => {
    await renderForm({
      ...storedSettings,
      backend: "gcs",
      hasServiceAccountKey: true,
      region: "",
    });
    fireEvent.click(screen.getByRole("button", { name: "Replace key" }));

    chooseKey("key-1.json");
    await runPassingTest();
    chooseKey("key-2.json");
    expectNoTestResult();

    await runPassingTest();
    fireEvent.click(screen.getByRole("button", { name: "Keep saved key" }));
    expectNoTestResult();
  });
});
