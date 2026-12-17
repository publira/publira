// @vitest-environment jsdom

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
import { PlatformMessagesContextProvider } from "#components/platform-messages-context";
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

const messages = loadPlatformClientMessages("en");

const withMessages = (children: ReactNode) => (
  <Suspense fallback={null}>
    <PlatformMessagesContextProvider messages={messages}>
      {children}
    </PlatformMessagesContextProvider>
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
});
